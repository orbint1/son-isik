import * as THREE from 'three';
import { Builder, boxGeo, cylGeo, mat4 } from './geo';
import { createMats, type Mats } from './materials';
import { buildCanal, buildPuddles, createWater, makeLightShaft, type WaterSystem } from './water';
import { addBush, addCar, addLamp, addRock, addTree, addWindow, addWindowRow, finishLamp, gableGeometry, signMaterial, type CarInfo, type LampInfo } from './props';
import { fbm2, makeRng, noise2, range, smoothstep, type Rng } from './rng';
import { isFree, makeCircleCollider, type Collider, type Quality, type Solid } from './core';
import { pbrMat, potholeTexture, softDotTexture, tireTrackTexture } from './textures';
import type { Effects } from './effects';

/** Terrain height used for the ground mesh, props, decals and actors. */
export function terrainHeight(x: number, z: number): number {
  const dRoad = Math.min(Math.abs(x), Math.abs(z));
  let m = smoothstep(5.3, 9.5, dRoad);
  const rectDist = Math.max(Math.abs(x) - 22, Math.abs(z) - 24, 0);
  m = Math.min(m, smoothstep(0, 8, rectDist));
  // canal basin stays flat
  if (x > 21.5 && x < 31.5 && z > 5.5 && z < 39.5) m = 0;
  if (m <= 0) return 0;
  const big = (fbm2(x * 0.075 + 3.1, z * 0.075 + 7.7, 3, 5) - 0.42) * 1.5;
  const small = (noise2(x * 0.4, z * 0.4, 9) - 0.5) * 0.16;
  return (big + small) * m;
}

interface FireEmitter {
  x: number;
  y: number;
  z: number;
  scale: number;
  smokeOnly?: boolean;
  smokeScale?: number;
}

interface LightSource {
  pos: THREE.Vector3;
  color: number;
  intensity: number;
  distance: number;
  mode: 0 | 1 | 2; // 0 steady, 1 lamp flicker, 2 fire
  phase: number;
}

export interface World {
  colliders: Collider[];
  solids: Solid[];
  spawnPoints: THREE.Vector3[];
  heightAt(x: number, z: number): number;
  update(dt: number, time: number, playerPos: THREE.Vector3, effects: Effects): void;
  setQuality(q: Quality): void;
}

function flickerVal(phase: number, t: number): number {
  const a = Math.sin(t * 11 + phase) * 0.07 + Math.sin(t * 23.7 + phase * 1.7) * 0.06 + Math.sin(t * 5.3 + phase) * 0.04;
  const dip = Math.sin(t * 1.9 + phase * 3.1) > 0.93 ? 0.5 : 1;
  return Math.max(0.2, 1 + a) * dip;
}

export function buildWorld(scene: THREE.Scene, initialQuality: Quality): World {
  const mats: Mats = createMats();
  const colliders: Collider[] = [];
  const solids: Solid[] = [];
  const bd = new Builder();
  const rng: Rng = makeRng(20261226);
  const water: WaterSystem = createWater();
  const sources: LightSource[] = [];
  const lamps: LampInfo[] = [];
  const fires: FireEmitter[] = [];
  const glows: { sprite: THREE.Sprite; base: number; mode: 0 | 1 | 2; phase: number }[] = [];
  const heightAt = terrainHeight;

  // ---------------------------------------------------------------- sky & global light
  scene.background = new THREE.Color(0x060d14);
  const fog = new THREE.FogExp2(0x0a151e, 0.02);
  scene.fog = fog;

  const hemi = new THREE.HemisphereLight(0x44658a, 0x10141a, 0.95);
  scene.add(hemi);

  const moon = new THREE.DirectionalLight(0x9fbce4, 0.72);
  moon.position.set(-24, 36, -20);
  moon.target.position.set(0, 0, 0);
  scene.add(moon);
  scene.add(moon.target);
  moon.castShadow = initialQuality !== 'low';
  moon.shadow.mapSize.set(initialQuality === 'high' ? 2048 : 1024, initialQuality === 'high' ? 2048 : 1024);
  moon.shadow.camera.left = -30;
  moon.shadow.camera.right = 30;
  moon.shadow.camera.top = 30;
  moon.shadow.camera.bottom = -30;
  moon.shadow.camera.near = 1;
  moon.shadow.camera.far = 95;
  moon.shadow.bias = -0.0007;
  moon.shadow.normalBias = 0.045;

  // stars
  {
    const n = 460;
    const pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const a = rng() * Math.PI * 2;
      const el = 0.12 + rng() * 1.35;
      const r = 140;
      pos[i * 3] = Math.cos(a) * Math.cos(el) * r;
      pos[i * 3 + 1] = Math.sin(el) * r;
      pos[i * 3 + 2] = Math.sin(a) * Math.cos(el) * r;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const m = new THREE.PointsMaterial({
      map: softDotTexture(),
      color: 0xcfe0ff,
      size: 0.85,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      fog: false,
      sizeAttenuation: true,
    });
    const stars = new THREE.Points(g, m);
    stars.frustumCulled = false;
    scene.add(stars);

    const moonMat = new THREE.SpriteMaterial({
      map: softDotTexture(),
      color: 0xc6d8ff,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    });
    const moonSprite = new THREE.Sprite(moonMat);
    const dir = new THREE.Vector3(-24, 36, -20).normalize();
    moonSprite.position.copy(dir.multiplyScalar(128));
    moonSprite.scale.setScalar(17);
    scene.add(moonSprite);
  }

  // ---------------------------------------------------------------- ground
  {
    const g = new THREE.PlaneGeometry(80, 80, 120, 120);
    g.rotateX(-Math.PI / 2);
    const pos = g.attributes.position as THREE.BufferAttribute;
    const uv = g.attributes.uv as THREE.BufferAttribute;
    const colors = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      const y = heightAt(x, z);
      pos.setY(i, y);
      uv.setXY(i, x / 3.4 + 0.5, z / 3.4 + 0.5);
      const v = 0.74 + fbm2(x * 0.17 + 2.3, z * 0.17 + 9.1, 3, 33) * 0.4 - Math.max(0, -y) * 0.22;
      colors[i * 3] = v * 0.94;
      colors[i * 3 + 1] = v * 1.0;
      colors[i * 3 + 2] = v * 0.84;
    }
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    g.computeVertexNormals();
    const ground = new THREE.Mesh(g, pbrMat('grass', 0xe2e8d4, { vertexColors: true }));
    ground.receiveShadow = true;
    ground.matrixAutoUpdate = false;
    scene.add(ground);
  }

  // ---------------------------------------------------------------- roads & sidewalks
  const planeGeo = (w: number, l: number, tile: number): THREE.PlaneGeometry => {
    const g = new THREE.PlaneGeometry(w, l);
    const uv = g.attributes.uv as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getX(i) * w) / tile, (uv.getY(i) * l) / tile);
    g.rotateX(-Math.PI / 2);
    return g;
  };
  const addSlab = (mat: THREE.Material, w: number, l: number, x: number, y: number, z: number, tile: number) => {
    const m = new THREE.Mesh(planeGeo(w, l, tile), mat);
    m.position.set(x, y, z);
    m.receiveShadow = true;
    m.matrixAutoUpdate = false;
    m.updateMatrix();
    scene.add(m);
  };
  addSlab(mats.asphalt, 80, 9.2, 0, 0.02, 0, 6);
  addSlab(mats.asphalt, 8, 80, 0, 0.016, 0, 6);
  addSlab(mats.concrete, 6, 10, 10, 0.03, 14, 2.4); // parking pad in front of the market
  // sidewalks: [x, z, w, l]
  const walks: [number, number, number, number][] = [
    [-22, -5.75, 36, 2.3],
    [22, -5.75, 36, 2.3],
    [-22, 5.75, 36, 2.3],
    [22, 5.75, 36, 2.3],
    [-5.7, -23.45, 2.3, 33.1],
    [-5.7, 23.45, 2.3, 33.1],
    [5.7, -23.45, 2.3, 33.1],
    [5.7, 23.45, 2.3, 33.1],
  ];
  for (const [x, z, w, l] of walks) addSlab(mats.concrete, w, l, x, 0.036, z, 2.2);

  // curbs (visual only, 0.15 m high)
  bd.addAt(mats.concreteDark, boxGeo(36, 0.2, 0.2, 2), -22, 0.06, -4.55);
  bd.addAt(mats.concreteDark, boxGeo(36, 0.2, 0.2, 2), 22, 0.06, -4.55);
  bd.addAt(mats.concreteDark, boxGeo(36, 0.2, 0.2, 2), -22, 0.06, 4.55);
  bd.addAt(mats.concreteDark, boxGeo(36, 0.2, 0.2, 2), 22, 0.06, 4.55);
  bd.addAt(mats.concreteDark, boxGeo(0.2, 0.2, 33.1, 2), -4.55, 0.06, -23.45);
  bd.addAt(mats.concreteDark, boxGeo(0.2, 0.2, 33.1, 2), -4.55, 0.06, 23.45);
  bd.addAt(mats.concreteDark, boxGeo(0.2, 0.2, 33.1, 2), 4.55, 0.06, -23.45);
  bd.addAt(mats.concreteDark, boxGeo(0.2, 0.2, 33.1, 2), 4.55, 0.06, 23.45);

  // lane markings
  const flat = (w: number, l: number) => new THREE.PlaneGeometry(w, l).rotateX(-Math.PI / 2);
  for (let x = -37; x <= 37; x += 4) {
    if (Math.abs(x) < 7.5) continue;
    bd.add(mats.lineYellow, flat(1.9, 0.16), mat4(x, 0.027, 0));
  }
  for (let z = -37; z <= 37; z += 4) {
    if (Math.abs(z) < 7.5) continue;
    bd.add(mats.lineYellow, flat(0.16, 1.9), mat4(0, 0.026, z));
  }
  // crosswalks around the intersection
  for (const side of [-1, 1]) {
    for (let z = -3.6; z <= 3.61; z += 1.44) {
      bd.add(mats.lineWhite, flat(1.7, 0.55), mat4(side * 6.9, 0.027, z));
    }
    for (let x = -3.2; x <= 3.21; x += 1.28) {
      bd.add(mats.lineWhite, flat(0.55, 1.7), mat4(x, 0.026, side * 6.6));
    }
    // stop lines
    bd.add(mats.lineWhite, flat(0.35, 3.3), mat4(side * 8.4, 0.027, side * 2.2));
    bd.add(mats.lineWhite, flat(3.3, 0.35), mat4(side * 2.0, 0.026, side * 8.1));
  }

  // potholes & tyre tracks (erosion feel)
  {
    const potholeMat = new THREE.MeshBasicMaterial({ map: potholeTexture(), transparent: true, depthWrite: false, opacity: 0.9, color: 0xbbbbbb });
    const spots: [number, number, number][] = [
      [-9, 2.9, 1.8],
      [5, -2.5, 1.4],
      [20, 3.3, 2.1],
      [-24, -2.2, 1.6],
      [2.3, 20, 1.7],
      [-2.6, -26, 1.9],
      [31, 3.5, 1.5],
      [-31, -3.1, 1.7],
      [1.9, -9, 1.2],
    ];
    for (const [x, z, s] of spots) {
      bd.add(potholeMat, new THREE.PlaneGeometry(s, s).rotateX(-Math.PI / 2), mat4(x, 0.027, z, 0, rng() * 6.28, 0));
    }
    const tireMat = new THREE.MeshBasicMaterial({ map: tireTrackTexture(), transparent: true, depthWrite: false, opacity: 0.75, color: 0x9a9a9a });
    const tracks: [number, number, number, number, number][] = [
      [-14, 1.4, 8, 1, 0],
      [16, -1.4, 9, 1, 0],
      [-30, 1.4, 7, 1, 0.03],
      [30, -1.4, 7, 1, -0.03],
      [1.7, -18, 9, 0, 0],
      [-1.7, 17, 9, 0, 0.04],
      [10.6, 12.5, 7, 2, 0.55],
      [10.9, 15.4, 6, 2, 2.1],
    ];
    for (const [x, z, len, axis, rot] of tracks) {
      const g = new THREE.PlaneGeometry(1.45, len).rotateX(-Math.PI / 2);
      if (axis === 1) g.rotateY(Math.PI / 2);
      bd.add(tireMat, g, mat4(x, 0.028, z, 0, rot, 0));
    }
  }

  // ---------------------------------------------------------------- buildings
  // 1) Brick apartment (north-west)
  {
    const cx = -20;
    const cz = -20;
    const w = 16;
    const d = 11;
    bd.addAt(mats.concreteDark, boxGeo(w + 0.5, 1.0, d + 0.5, 2), cx, 0.5, cz);
    bd.addAt(mats.brick, boxGeo(w, 8.7, d, 1.3), cx, 5.25, cz);
    bd.addAt(mats.concrete, boxGeo(w + 0.6, 0.35, d + 0.6, 2), cx, 9.775, cz);
    // parapet
    bd.addAt(mats.concreteDark, boxGeo(w + 0.6, 0.75, 0.28, 2), cx, 10.3, cz - d / 2 - 0.16);
    bd.addAt(mats.concreteDark, boxGeo(w + 0.6, 0.75, 0.28, 2), cx, 10.3, cz + d / 2 + 0.16);
    bd.addAt(mats.concreteDark, boxGeo(0.28, 0.75, d + 0.6, 2), cx - w / 2 - 0.16, 10.3, cz);
    bd.addAt(mats.concreteDark, boxGeo(0.28, 0.75, d + 0.6, 2), cx + w / 2 + 0.16, 10.3, cz);
    bd.addAt(mats.roof, boxGeo(w - 0.1, 0.08, d - 0.1, 2), cx, 10.0, cz);
    // water tank on legs
    for (const [ox, oz] of [
      [-0.75, -0.75],
      [0.75, -0.75],
      [-0.75, 0.75],
      [0.75, 0.75],
    ]) {
      bd.addAt(mats.metalDark, cylGeo(0.06, 0.06, 1.25, 6, 1), cx - 5.4 + ox, 10.65, cz - 2.8 + oz);
    }
    bd.addAt(mats.metal, cylGeo(1.15, 1.15, 1.9, 14, 1.2), cx - 5.4, 12.2, cz - 2.8);
    bd.addAt(mats.metalDark, cylGeo(0.15, 1.2, 0.4, 14, 1), cx - 5.4, 13.35, cz - 2.8);
    // antenna
    bd.addAt(mats.metalDark, cylGeo(0.035, 0.05, 4.0, 6, 1), cx + 4.4, 12.0, cz - 2.4);
    bd.addAt(mats.metalDark, boxGeo(1.5, 0.04, 0.04, 1), cx + 4.4, 12.6, cz - 2.4);
    bd.addAt(mats.metalDark, boxGeo(1.1, 0.04, 0.04, 1), cx + 4.4, 13.1, cz - 2.4);
    bd.addAt(mats.metalDark, boxGeo(0.8, 0.04, 0.04, 1), cx + 4.4, 13.55, cz - 2.4);
    // door (south face) + steps + canopy
    const zS = cz + d / 2;
    bd.addAt(mats.concreteDark, boxGeo(1.7, 2.5, 0.12, 1), cx, 2.15, zS + 0.05);
    bd.addAt(mats.woodDark, boxGeo(1.25, 2.25, 0.1, 1), cx, 2.03, zS + 0.11);
    bd.addAt(mats.metal, cylGeo(0.035, 0.035, 0.12, 8, 1), cx + 0.42, 2.0, zS + 0.2, Math.PI / 2, 0, 0);
    bd.addAt(mats.concrete, boxGeo(2.3, 0.45, 0.85, 2), cx, 0.225, zS + 0.55);
    bd.addAt(mats.concrete, boxGeo(2.6, 0.22, 0.6, 2), cx, 0.11, zS + 1.15);
    bd.addAt(mats.concreteDark, boxGeo(2.5, 0.1, 1.3, 2), cx, 3.7, zS + 0.65);
    bd.addAt(mats.metalDark, boxGeo(0.07, 0.07, 1.35, 1), cx - 1.05, 3.52, zS + 0.66, 0.42, 0, 0);
    bd.addAt(mats.metalDark, boxGeo(0.07, 0.07, 1.35, 1), cx + 1.05, 3.52, zS + 0.66, 0.42, 0, 0);
    // name plate
    const plate = signMaterial('KEREM APARTMANI', 'NO: 7', '#2b2f36', '#14171c', '#e0cda6', 0.35);
    bd.add(plate, new THREE.PlaneGeometry(2.6, 0.62), mat4(cx, 4.25, zS + 0.02));
    // drainpipe
    bd.addAt(mats.metalDark, cylGeo(0.055, 0.055, 8.7, 8, 1), cx + w / 2 + 0.1, 5.25, zS - 0.1);
    // windows
    const ys = [2.65, 5.5, 8.3];
    for (let f = 0; f < 3; f++) {
      const y = ys[f];
      const barred = f === 0;
      addWindowRow(bd, mats, { x0: cx - w / 2, z0: zS, dirX: 1, dirZ: 0, nx: 0, nz: 1, length: w, y, count: 5, ww: 1.0, wh: 1.45, frame: mats.concreteDark, sill: mats.concrete, litChance: 0.22, coolChance: 0.06, bars: barred, rng, skip: (i) => (f === 0 && i === 2) || (f === 2 && i === 4) });
      addWindowRow(bd, mats, { x0: cx - w / 2, z0: cz - d / 2, dirX: 1, dirZ: 0, nx: 0, nz: -1, length: w, y, count: 5, ww: 1.0, wh: 1.45, frame: mats.concreteDark, sill: mats.concrete, litChance: 0.22, coolChance: 0.06, bars: barred, rng, skip: (i) => f === 2 && i === 0 });
      addWindowRow(bd, mats, { x0: cx + w / 2, z0: cz - d / 2, dirX: 0, dirZ: 1, nx: 1, nz: 0, length: d, y, count: 3, ww: 1.0, wh: 1.45, frame: mats.concreteDark, sill: mats.concrete, litChance: 0.25, coolChance: 0.05, bars: false, rng });
      addWindowRow(bd, mats, { x0: cx - w / 2, z0: cz - d / 2, dirX: 0, dirZ: 1, nx: -1, nz: 0, length: d, y, count: 3, ww: 1.0, wh: 1.45, frame: mats.concreteDark, sill: mats.concrete, litChance: 0.25, coolChance: 0.05, bars: barred, rng });
    }
    // one lit ground-floor window also casts real light
    sources.push({ pos: new THREE.Vector3(cx + 3.2, 2.5, zS + 1.2), color: 0xffb055, intensity: 22, distance: 12, mode: 0, phase: 0 });
    colliders.push({ kind: 'box', minX: cx - w / 2 - 0.3, maxX: cx + w / 2 + 0.3, minZ: cz - d / 2 - 0.3, maxZ: cz + d / 2 + 0.35 });
    solids.push({ minX: cx - w / 2 - 0.3, maxX: cx + w / 2 + 0.3, minY: 0, maxY: 10.7, minZ: cz - d / 2 - 0.3, maxZ: cz + d / 2 + 0.35 });
  }

  // 2) Concrete garage (north-east)
  {
    const cx = 20;
    const cz = -22;
    const w = 18;
    const d = 12;
    const zS = cz + d / 2;
    bd.addAt(mats.concreteDark, boxGeo(w + 0.3, 0.7, d + 0.3, 2), cx, 0.35, cz);
    bd.addAt(mats.concrete, boxGeo(w, 5.75, d, 2.2), cx, 3.55, cz);
    bd.addAt(mats.concreteDark, boxGeo(w + 1.0, 0.3, d + 1.0, 2), cx, 6.38, cz);
    bd.addAt(mats.roof, boxGeo(w + 0.6, 0.1, d + 0.6, 2.4), cx, 6.58, cz);
    // roller door
    bd.addAt(mats.concreteDark, boxGeo(0.36, 4.5, 0.36, 1), cx - 2.7, 2.25, zS + 0.16);
    bd.addAt(mats.concreteDark, boxGeo(0.36, 4.5, 0.36, 1), cx + 2.7, 2.25, zS + 0.16);
    bd.addAt(mats.concreteDark, boxGeo(5.76, 0.45, 0.36, 1), cx, 4.68, zS + 0.16);
    for (let i = 0; i < 9; i++) {
      bd.addAt(mats.metal, boxGeo(4.6, 0.36, 0.08, 1), cx, 0.4 + i * 0.43, zS + 0.08);
      bd.addAt(mats.metalDark, boxGeo(4.62, 0.04, 0.12, 1), cx, 0.6 + i * 0.43, zS + 0.09);
    }
    bd.addAt(mats.metalDark, boxGeo(4.7, 0.16, 0.14, 1), cx, 0.14, zS + 0.1);
    // side door (east)
    bd.addAt(mats.concreteDark, boxGeo(0.14, 2.5, 1.5, 1), cx + w / 2 + 0.05, 1.25, cz + 3.2);
    bd.addAt(mats.metalDark, boxGeo(0.1, 2.3, 1.25, 1), cx + w / 2 + 0.1, 1.15, cz + 3.2);
    // windows
    addWindowRow(bd, mats, { x0: cx - w / 2, z0: zS, dirX: 1, dirZ: 0, nx: 0, nz: 1, length: w, y: 5.35, count: 5, ww: 1.1, wh: 0.75, frame: mats.metalDark, sill: mats.concreteDark, litChance: 0.14, coolChance: 0.05, rng, skip: (i) => i === 1 || i === 2 });
    addWindowRow(bd, mats, { x0: cx - w / 2, z0: cz - d / 2, dirX: 1, dirZ: 0, nx: 0, nz: -1, length: w, y: 5.35, count: 5, ww: 1.1, wh: 0.75, frame: mats.metalDark, sill: mats.concreteDark, litChance: 0.14, coolChance: 0.05, rng });
    addWindowRow(bd, mats, { x0: cx + w / 2, z0: cz - d / 2, dirX: 0, dirZ: 1, nx: 1, nz: 0, length: d, y: 5.35, count: 3, ww: 1.1, wh: 0.75, frame: mats.metalDark, sill: mats.concreteDark, litChance: 0.14, coolChance: 0.05, rng });
    addWindowRow(bd, mats, { x0: cx - w / 2, z0: cz - d / 2, dirX: 0, dirZ: 1, nx: -1, nz: 0, length: d, y: 5.35, count: 3, ww: 1.1, wh: 0.75, frame: mats.metalDark, sill: mats.concreteDark, litChance: 0.03, coolChance: 0.0, rng });
    // AC units on the east wall
    for (const az of [-25.4, -22.7]) {
      bd.addAt(mats.metal, boxGeo(0.62, 0.92, 1.2, 1), cx + w / 2 + 0.31, 1.45, az);
      bd.addAt(mats.plastic, cylGeo(0.34, 0.34, 0.07, 14, 1), cx + w / 2 + 0.65, 1.45, az, 0, 0, Math.PI / 2);
      for (let k = -1; k <= 1; k++) bd.addAt(mats.metalDark, boxGeo(0.03, 0.62, 0.04, 1), cx + w / 2 + 0.7, 1.45, az + k * 0.11);
      bd.addAt(mats.metalDark, boxGeo(0.5, 0.06, 0.06, 1), cx + w / 2 + 0.25, 0.92, az);
      bd.addAt(mats.rust, cylGeo(0.035, 0.035, 0.7, 6, 1), cx + w / 2 + 0.12, 0.6, az + 0.4);
    }
    // pipes on the west wall
    bd.addAt(mats.rust, cylGeo(0.07, 0.07, 5.9, 8, 1), cx - w / 2 - 0.1, 3.2, cz + 2.2);
    bd.addAt(mats.metalDark, cylGeo(0.05, 0.05, 1.2, 8, 1), cx - w / 2 - 0.1, 5.9, cz + 2.8, Math.PI / 2, 0, 0);
    // sign + wall lamp
    const sign = signMaterial('OTO GARAJ', 'TAMİR · YAĞ · LASTİK', '#28323a', '#131a20', '#e8c47a', 0.45);
    bd.add(sign, new THREE.PlaneGeometry(5.8, 1.3), mat4(cx, 5.7, zS + 0.03));
    bd.addAt(mats.metalDark, boxGeo(0.62, 0.18, 0.34, 1), cx + 6.3, 5.05, zS + 0.18);
    bd.addAt(mats.lampOn, boxGeo(0.46, 0.08, 0.22, 1), cx + 6.3, 4.93, zS + 0.26);
    const lp = new THREE.Vector3(cx + 6.3, 4.8, zS + 0.75);
    const gs = new THREE.SpriteMaterial({ map: softDotTexture(), color: 0xffc47a, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false });
    const gsp = new THREE.Sprite(gs);
    gsp.position.set(cx + 6.3, 4.9, zS + 0.32);
    gsp.scale.setScalar(2.0);
    scene.add(gsp);
    sources.push({ pos: lp, color: 0xffbe72, intensity: 46, distance: 17, mode: 0, phase: 0 });
    colliders.push({ kind: 'box', minX: cx - w / 2 - 0.15, maxX: cx + w / 2 + 0.65, minZ: cz - d / 2 - 0.5, maxZ: zS + 0.25 });
    solids.push({ minX: cx - w / 2 - 0.2, maxX: cx + w / 2 + 0.6, minY: 0, maxY: 6.7, minZ: cz - d / 2 - 0.5, maxZ: zS + 0.25 });
  }

  // 3) Wooden forest shop (south-west)
  {
    const cx = -22;
    const cz = 18;
    const w = 11;
    const d = 9;
    const wallH = 3.3;
    const rise = 2.1;
    const zS = cz + d / 2;
    bd.addAt(mats.concreteDark, boxGeo(w + 0.25, 0.35, d + 0.25, 2), cx, 0.175, cz);
    bd.addAt(mats.siding, boxGeo(w, wallH, d, 1.1), cx, wallH / 2, cz);
    bd.add(mats.siding, gableGeometry(w, rise, d), mat4(cx, wallH, cz));
    // roof panels
    const slope = Math.sqrt((w / 2) * (w / 2) + rise * rise);
    const ang = Math.atan2(rise, w / 2);
    bd.addAt(mats.roof, boxGeo(slope + 0.55, 0.16, d + 1.1, 1.6), cx - (slope / 2) * Math.cos(ang) - 0.03, wallH + rise - (slope / 2) * Math.sin(ang) + 0.09, cz, 0, 0, ang);
    bd.addAt(mats.roof, boxGeo(slope + 0.55, 0.16, d + 1.1, 1.6), cx + (slope / 2) * Math.cos(ang) + 0.03, wallH + rise - (slope / 2) * Math.sin(ang) + 0.09, cz, 0, 0, -ang);
    bd.addAt(mats.metalDark, boxGeo(0.36, 0.12, d + 1.15, 1), cx, wallH + rise + 0.16, cz);
    // chimney
    bd.addAt(mats.brick, boxGeo(0.75, 2.6, 0.75, 1), cx - 3.3, 5.6, cz - 2.0);
    bd.addAt(mats.concreteDark, boxGeo(0.95, 0.12, 0.95, 1), cx - 3.3, 6.95, cz - 2.0);
    // porch
    bd.addAt(mats.wood, boxGeo(4.3, 0.2, 2.2, 1.2), cx, 0.1, zS + 1.1);
    bd.addAt(mats.woodDark, boxGeo(0.16, 2.45, 0.16, 1), cx - 1.95, 1.225, zS + 2.05);
    bd.addAt(mats.woodDark, boxGeo(0.16, 2.45, 0.16, 1), cx + 1.95, 1.225, zS + 2.05);
    bd.addAt(mats.roof, boxGeo(4.8, 0.12, 2.8, 1.6), cx, 2.76, zS + 1.05, 0.19, 0, 0);
    bd.addAt(mats.woodDark, boxGeo(4.6, 0.16, 0.14, 1), cx, 2.47, zS + 2.05);
    bd.addAt(mats.concrete, boxGeo(1.9, 0.12, 0.55, 2), cx, 0.06, zS + 2.45);
    colliders.push(makeCircleCollider(cx - 1.95, zS + 2.05, 0.14));
    colliders.push(makeCircleCollider(cx + 1.95, zS + 2.05, 0.14));
    // door
    bd.addAt(mats.woodDark, boxGeo(1.38, 2.25, 0.1, 1), cx, 1.2, zS + 0.05);
    bd.addAt(mats.wood, boxGeo(1.15, 2.02, 0.09, 1), cx, 1.16, zS + 0.1);
    bd.addAt(mats.metal, cylGeo(0.04, 0.04, 0.12, 8, 1), cx + 0.4, 1.12, zS + 0.19, Math.PI / 2, 0, 0);
    // windows
    addWindowRow(bd, mats, { x0: cx - w / 2, z0: zS, dirX: 1, dirZ: 0, nx: 0, nz: 1, length: w, y: 1.9, count: 4, ww: 0.95, wh: 1.25, frame: mats.woodDark, sill: mats.woodDark, litChance: 0.42, coolChance: 0.08, rng });
    addWindowRow(bd, mats, { x0: cx - w / 2, z0: cz - d / 2, dirX: 1, dirZ: 0, nx: 0, nz: -1, length: w, y: 1.9, count: 4, ww: 0.95, wh: 1.25, frame: mats.woodDark, sill: mats.woodDark, litChance: 0.42, coolChance: 0.08, rng });
    addWindowRow(bd, mats, { x0: cx + w / 2, z0: cz - d / 2, dirX: 0, dirZ: 1, nx: 1, nz: 0, length: d, y: 1.9, count: 2, ww: 1.0, wh: 1.25, frame: mats.woodDark, sill: mats.woodDark, litChance: 0.45, coolChance: 0.05, rng });
    addWindowRow(bd, mats, { x0: cx - w / 2, z0: cz - d / 2, dirX: 0, dirZ: 1, nx: -1, nz: 0, length: d, y: 1.9, count: 2, ww: 1.0, wh: 1.25, frame: mats.woodDark, sill: mats.woodDark, litChance: 0.45, coolChance: 0.05, rng });
    addWindow(bd, cx, 4.05, zS, 0, 1, 0.75, 0.85, mats.woodDark, mats.glassLit, mats.woodDark, false);
    // sign on the gable
    const sign = signMaterial('ORMAN EVİ', 'BAKKAL · ODUN · GAZ', '#3a2a1c', '#1a110a', '#f2dba8', 0.55);
    bd.add(sign, new THREE.PlaneGeometry(3.7, 0.82), mat4(cx, 4.35, zS + 0.06));
    // warm light from the windows
    sources.push({ pos: new THREE.Vector3(cx, 2.2, zS + 1.5), color: 0xffa850, intensity: 34, distance: 15, mode: 0, phase: 0 });
    // firewood stack at the east wall
    for (let row = 0; row < 3; row++) {
      for (let k = 0; k < 3 - row; k++) {
        bd.addAt(mats.bark, cylGeo(0.1, 0.1, 1.4, 8, 1), cx + w / 2 + 0.28, 0.13 + row * 0.19, cz + 1.9 + (k - (2 - row) / 2) * 0.21, Math.PI / 2, 0, 0);
      }
    }
    colliders.push({ kind: 'box', minX: cx - w / 2 - 0.2, maxX: cx + w / 2 + 0.5, minZ: cz - d / 2 - 0.2, maxZ: zS + 0.2 });
    solids.push({ minX: cx - w / 2 - 0.2, maxX: cx + w / 2 + 0.5, minY: 0, maxY: 5.6, minZ: cz - d / 2 - 0.2, maxZ: zS + 0.2 });
    fires.push({ x: cx - 3.3, y: 7.15, z: cz - 2.0, scale: 0, smokeOnly: true, smokeScale: 1.3 });
  }

  // 4) Concrete market (south-east)
  {
    const cx = 18;
    const cz = 14;
    const w = 10;
    const d = 8;
    const xW = cx - w / 2;
    bd.addAt(mats.concreteDark, boxGeo(w + 0.3, 0.5, d + 0.3, 2), cx, 0.25, cz);
    bd.addAt(mats.concrete, boxGeo(w, 4.0, d, 2), cx, 2.5, cz);
    bd.addAt(mats.concreteDark, boxGeo(w + 0.5, 0.25, d + 0.5, 2), cx, 4.55, cz);
    bd.addAt(mats.concreteDark, boxGeo(w + 0.5, 0.5, 0.25, 2), cx, 4.9, cz - d / 2 - 0.12);
    bd.addAt(mats.concreteDark, boxGeo(w + 0.5, 0.5, 0.25, 2), cx, 4.9, cz + d / 2 + 0.12);
    bd.addAt(mats.concreteDark, boxGeo(0.25, 0.5, d + 0.5, 2), cx - w / 2 - 0.12, 4.9, cz);
    bd.addAt(mats.concreteDark, boxGeo(0.25, 0.5, d + 0.5, 2), cx + w / 2 + 0.12, 4.9, cz);
    bd.addAt(mats.roof, boxGeo(w - 0.1, 0.08, d - 0.1, 2), cx, 4.7, cz);
    bd.addAt(mats.metal, boxGeo(1.3, 0.9, 1.0, 1), cx + 2.8, 5.2, cz - 1.2);
    bd.addAt(mats.plastic, cylGeo(0.36, 0.36, 0.06, 14, 1), cx + 2.8, 5.68, cz - 1.2);
    // door + shop window on the west face
    bd.addAt(mats.concreteDark, boxGeo(0.12, 2.4, 1.35, 1), xW - 0.04, 1.45, cz + 2.6);
    bd.addAt(mats.metalDark, boxGeo(0.1, 2.15, 1.1, 1), xW - 0.09, 1.4, cz + 2.6);
    bd.addAt(mats.glassCool, boxGeo(0.04, 0.9, 0.7, 1), xW - 0.15, 1.75, cz + 2.6);
    bd.addAt(mats.metal, cylGeo(0.035, 0.035, 0.1, 8, 1), xW - 0.17, 1.25, cz + 2.25, 0, 0, Math.PI / 2);
    addWindow(bd, xW, 2.15, cz - 0.9, -1, 0, 3.4, 1.9, mats.metalDark, mats.glassCool, mats.concreteDark, true);
    // awning
    bd.addAt(mats.awningCream, boxGeo(1.5, 0.07, 6.6, 1), xW - 0.68, 3.42, cz + 0.6, 0, 0, 0.32);
    for (const az of [-2.2, -0.6, 1.0, 2.6]) bd.addAt(mats.awningRed, boxGeo(1.52, 0.075, 0.55, 1), xW - 0.68, 3.42, cz + 0.6 + az, 0, 0, 0.32);
    // sign
    const sign = signMaterial('SON MARKET', '24 SAAT · SU · İLAÇ', '#5a1d14', '#2a0d08', '#ffe2a8', 0.8);
    bd.add(sign, new THREE.PlaneGeometry(5.4, 1.0), mat4(xW - 0.06, 4.2, cz + 0.6, 0, -Math.PI / 2, 0));
    // window glow + light
    const ws = new THREE.SpriteMaterial({ map: softDotTexture(), color: 0x8fd8e6, transparent: true, opacity: 0.32, blending: THREE.AdditiveBlending, depthWrite: false });
    const wsp = new THREE.Sprite(ws);
    wsp.position.set(xW - 0.35, 2.2, cz - 0.9);
    wsp.scale.setScalar(4.6);
    scene.add(wsp);
    sources.push({ pos: new THREE.Vector3(xW - 1.3, 2.4, cz - 0.9), color: 0x8fd8e6, intensity: 30, distance: 15, mode: 0, phase: 0 });
    // other windows
    addWindowRow(bd, mats, { x0: cx - w / 2, z0: cz + d / 2, dirX: 1, dirZ: 0, nx: 0, nz: 1, length: w, y: 2.35, count: 3, ww: 1.0, wh: 1.1, frame: mats.metalDark, sill: mats.concreteDark, litChance: 0.12, coolChance: 0.0, bars: true, rng });
    addWindowRow(bd, mats, { x0: cx - w / 2, z0: cz - d / 2, dirX: 1, dirZ: 0, nx: 0, nz: -1, length: w, y: 2.35, count: 3, ww: 1.0, wh: 1.1, frame: mats.metalDark, sill: mats.concreteDark, litChance: 0.12, coolChance: 0.0, bars: true, rng });
    addWindowRow(bd, mats, { x0: cx + w / 2, z0: cz - d / 2, dirX: 0, dirZ: 1, nx: 1, nz: 0, length: d, y: 2.35, count: 2, ww: 1.0, wh: 1.1, frame: mats.metalDark, sill: mats.concreteDark, litChance: 0.12, coolChance: 0.0, bars: true, rng });
    // vending machine near the corner
    const vx = 14.3;
    const vz = cz + d / 2 + 0.5;
    bd.addAt(mats.metalDark, boxGeo(1.0, 1.95, 0.85, 1), vx, 0.975, vz);
    bd.addAt(mats.vendingGlow, boxGeo(0.8, 1.25, 0.04, 1), vx, 1.18, vz + 0.43);
    bd.addAt(mats.plastic, boxGeo(0.5, 0.18, 0.05, 1), vx, 0.36, vz + 0.43);
    const vs = new THREE.SpriteMaterial({ map: softDotTexture(), color: 0x69c8e0, transparent: true, opacity: 0.3, blending: THREE.AdditiveBlending, depthWrite: false });
    const vsp = new THREE.Sprite(vs);
    vsp.position.set(vx, 1.2, vz + 0.55);
    vsp.scale.setScalar(2.3);
    scene.add(vsp);
    glows.push({ sprite: vsp, base: 0.3, mode: 0, phase: 0 });
    sources.push({ pos: new THREE.Vector3(vx, 1.3, vz + 0.9), color: 0x7fd2e2, intensity: 11, distance: 8, mode: 0, phase: 0 });
    colliders.push({ kind: 'box', minX: vx - 0.55, maxX: vx + 0.55, minZ: vz - 0.48, maxZ: vz + 0.48 });
    solids.push({ minX: vx - 0.55, maxX: vx + 0.55, minY: 0, maxY: 2.0, minZ: vz - 0.48, maxZ: vz + 0.48 });
    colliders.push({ kind: 'box', minX: xW - 0.3, maxX: cx + w / 2 + 0.25, minZ: cz - d / 2 - 0.25, maxZ: cz + d / 2 + 0.25 });
    solids.push({ minX: xW - 0.3, maxX: cx + w / 2 + 0.25, minY: 0, maxY: 5.2, minZ: cz - d / 2 - 0.25, maxZ: cz + d / 2 + 0.25 });
  }

  // 5) Small wooden shed (north-east of the crossroads)
  {
    const cx = 10.5;
    const cz = -11.5;
    const w = 3.6;
    const d = 3.0;
    bd.addAt(mats.concreteDark, boxGeo(w + 0.2, 0.25, d + 0.2, 2), cx, 0.125, cz);
    bd.addAt(mats.siding, boxGeo(w, 2.4, d, 1.1), cx, 1.2, cz);
    bd.addAt(mats.roof, boxGeo(w + 0.8, 0.14, d + 0.7, 1.6), cx, 2.58, cz, 0, 0, 0.17);
    bd.addAt(mats.woodDark, boxGeo(1.05, 1.95, 0.09, 1), cx, 1.22, cz + d / 2 + 0.03);
    bd.addAt(mats.woodDark, boxGeo(1.25, 0.1, 0.12, 1), cx, 2.22, cz + d / 2 + 0.04);
    bd.addAt(mats.woodDark, boxGeo(1.25, 0.1, 0.12, 1), cx, 0.22, cz + d / 2 + 0.04);
    bd.addAt(mats.metal, cylGeo(0.035, 0.035, 0.1, 8, 1), cx + 0.36, 1.15, cz + d / 2 + 0.11, Math.PI / 2, 0, 0);
    addWindow(bd, cx - w / 2, 1.55, cz, -1, 0, 0.7, 0.7, mats.woodDark, mats.glass, mats.woodDark, true);
    colliders.push({ kind: 'box', minX: cx - w / 2 - 0.2, maxX: cx + w / 2 + 0.2, minZ: cz - d / 2 - 0.2, maxZ: cz + d / 2 + 0.2 });
    solids.push({ minX: cx - w / 2 - 0.2, maxX: cx + w / 2 + 0.2, minY: 0, maxY: 2.9, minZ: cz - d / 2 - 0.2, maxZ: cz + d / 2 + 0.2 });
  }

  // ---------------------------------------------------------------- canal, puddles
  buildCanal(scene, bd, mats, water, colliders, solids);
  buildPuddles(scene, water, [
    { x: -6, z: 1.9, rx: 2.3, rz: 1.1, rot: 0.3 },
    { x: 9, z: -2.2, rx: 1.8, rz: 0.9, rot: -0.2 },
    { x: -19, z: -1.3, rx: 2.6, rz: 1.2, rot: 0.1 },
    { x: 24, z: 2.5, rx: 1.9, rz: 0.85, rot: 0.2 },
    { x: 2.1, z: 12, rx: 0.85, rz: 1.9, rot: 0.1 },
    { x: -1.5, z: -13, rx: 1.05, rz: 2.1, rot: -0.15 },
    { x: 10.2, z: 11.6, rx: 1.8, rz: 1.2, rot: 0.5 },
    { x: 11.3, z: 15.9, rx: 1.4, rz: 1.0, rot: -0.4 },
    { x: 1.2, z: 21, rx: 1.0, rz: 1.8, rot: 0.0 },
    { x: -15, z: -2.6, rx: 1.5, rz: 0.8, rot: -0.3 },
    { x: 30, z: -1.5, rx: 1.4, rz: 0.9, rot: 0.4 },
    { x: -3.4, z: 31, rx: 1.0, rz: 1.6, rot: 0.0 },
  ]);

  // ---------------------------------------------------------------- lamps
  const lampDefs: [number, number, number, boolean, boolean][] = [
    [-28, 5.7, Math.PI, true, false],
    [-12, -5.7, 0, true, true],
    [12, 5.7, Math.PI, true, false],
    [28, -5.7, 0, false, false],
    [5.7, -20, -Math.PI / 2, true, false],
    [-5.7, 22, Math.PI / 2, true, true],
    [5.7, -34, -Math.PI / 2, true, false],
  ];
  for (const [lx, lz, ry, on, flick] of lampDefs) {
    const info = addLamp(bd, mats, lx, lz, ry, on, flick, colliders);
    finishLamp(scene, info);
    info.phase = rng() * 10;
    lamps.push(info);
    if (on) {
      sources.push({ pos: new THREE.Vector3(info.head.x, info.head.y - 0.4, info.head.z), color: 0xffbe72, intensity: 62, distance: 23, mode: flick ? 1 : 0, phase: info.phase });
      glows.push({ sprite: info.glow, base: info.baseGlow, mode: flick ? 1 : 0, phase: info.phase });
    }
  }

  // ---------------------------------------------------------------- cars
  const carInfos: CarInfo[] = [];
  const cars: { x: number; z: number; ry: number; color: number; type: 'sedan' | 'pickup'; lightsOn: boolean }[] = [
    { x: -13, z: 3.1, ry: 0, color: 0x2c4d78, type: 'sedan', lightsOn: false },
    { x: 14, z: -3.1, ry: Math.PI, color: 0x7a2a22, type: 'sedan', lightsOn: true },
    { x: 2.9, z: -17, ry: Math.PI / 2, color: 0x5c6268, type: 'pickup', lightsOn: false },
    { x: -2.9, z: 24, ry: -Math.PI / 2, color: 0x2f4a34, type: 'sedan', lightsOn: false },
  ];
  for (const c of cars) {
    const info = addCar(scene, bd, mats, c);
    carInfos.push(info);
    colliders.push(...info.colliders);
    solids.push(info.solid);
  }
  // headlight spotlight for the car with lights on
  const litCar = carInfos.find((c) => c.lightsOn)!;
  const spot = new THREE.SpotLight(0xffe2b4, 0, 36, 0.62, 0.75, 1.3);
  spot.position.set(litCar.head.x + litCar.dir.x * 0.4, 0.95, litCar.head.z + litCar.dir.z * 0.4);
  spot.target.position.set(litCar.head.x + litCar.dir.x * 11, 0.1, litCar.head.z + litCar.dir.z * 11);
  scene.add(spot);
  scene.add(spot.target);
  spot.visible = initialQuality !== 'low';

  // ---------------------------------------------------------------- campfire, barrel, sandbags
  const emberMat = new THREE.MeshStandardMaterial({ color: 0x2a0f04, roughness: 0.9, emissive: 0xff5a1a, emissiveIntensity: 2.6 });
  {
    const fx = -8.5;
    const fz = -8.6;
    // stone ring
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + 0.2;
      const g = new THREE.DodecahedronGeometry(0.17 + rng() * 0.06, 0);
      g.scale(1.1, 0.7, 1.0);
      bd.add(mats.rock, g, mat4(fx + Math.cos(a) * 0.68, 0.1, fz + Math.sin(a) * 0.68, rng() * 3, a, rng() * 2));
    }
    // charred logs
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI + 0.4;
      bd.add(mats.bark, cylGeo(0.065, 0.075, 1.05, 7, 1), mat4(fx + Math.cos(a) * 0.12, 0.16 + (i % 2) * 0.05, fz + Math.sin(a) * 0.12, Math.PI / 2 - 0.32, a, 0));
    }
    bd.addAt(emberMat, boxGeo(0.55, 0.08, 0.55, 1), fx, 0.07, fz);
    const glowMat = new THREE.SpriteMaterial({ map: softDotTexture(), color: 0xff9040, transparent: true, opacity: 0.6, blending: THREE.AdditiveBlending, depthWrite: false });
    const gs = new THREE.Sprite(glowMat);
    gs.position.set(fx, 0.55, fz);
    gs.scale.setScalar(3.6);
    scene.add(gs);
    const shaft = makeLightShaft(2.3, 3.6, 0xff8a3a, 0.075, glowTex());
    shaft.position.set(fx, 1.8, fz);
    scene.add(shaft);
    const phase = rng() * 10;
    glows.push({ sprite: gs, base: 0.6, mode: 2, phase });
    fires.push({ x: fx, y: 0.2, z: fz, scale: 1.15 });
    sources.push({ pos: new THREE.Vector3(fx, 1.05, fz), color: 0xff8a3a, intensity: 64, distance: 21, mode: 2, phase });
    colliders.push(makeCircleCollider(fx, fz, 0.6));
    // sandbags for cover
    const bags: [number, number, number][] = [
      [-9.9, -6.9, 0.5],
      [-8.9, -6.5, 0.15],
      [-10.7, -7.7, 1.0],
      [-7.2, -10.4, 0.5],
      [-6.4, -9.9, 0.3],
      [-8.2, -11.0, 1.25],
    ];
    for (const [bx, bz, rot] of bags) {
      bd.addAt(mats.sandbag, boxGeo(0.82, 0.34, 0.46, 0.7), bx, 0.17, bz, 0, rot, 0);
      bd.addAt(mats.sandbag, boxGeo(0.8, 0.3, 0.44, 0.7), bx + 0.06, 0.46, bz + 0.03, 0, rot + 0.15, 0);
      colliders.push(makeCircleCollider(bx, bz, 0.42));
    }
  }
  {
    // burning barrel on the north-east corner
    const bx = 8.6;
    const bz = -8.6;
    bd.addAt(mats.rust, cylGeo(0.31, 0.3, 0.95, 16, 1), bx, 0.475, bz);
    bd.addAt(mats.metalDark, cylGeo(0.33, 0.33, 0.06, 16, 1), bx, 0.3, bz);
    bd.addAt(mats.metalDark, cylGeo(0.33, 0.33, 0.06, 16, 1), bx, 0.72, bz);
    bd.addAt(mats.metalDark, cylGeo(0.3, 0.3, 0.04, 16, 1), bx, 0.93, bz);
    bd.addAt(emberMat, cylGeo(0.3, 0.3, 0.06, 16, 1), bx, 0.9, bz);
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + 0.5;
      bd.addAt(emberMat, boxGeo(0.06, 0.11, 0.04, 1), bx + Math.cos(a) * 0.305, 0.52, bz + Math.sin(a) * 0.305, 0, -a + Math.PI / 2, 0);
    }
    const glowMat = new THREE.SpriteMaterial({ map: softDotTexture(), color: 0xff8438, transparent: true, opacity: 0.6, blending: THREE.AdditiveBlending, depthWrite: false });
    const gs = new THREE.Sprite(glowMat);
    gs.position.set(bx, 1.35, bz);
    gs.scale.setScalar(3.2);
    scene.add(gs);
    const shaft = makeLightShaft(2.0, 3.4, 0xff7a30, 0.06, glowTex());
    shaft.position.set(bx, 2.3, bz);
    scene.add(shaft);
    const phase = rng() * 10 + 3;
    glows.push({ sprite: gs, base: 0.6, mode: 2, phase });
    fires.push({ x: bx, y: 0.96, z: bz, scale: 0.95 });
    sources.push({ pos: new THREE.Vector3(bx, 1.55, bz), color: 0xff7a30, intensity: 58, distance: 19, mode: 2, phase });
    colliders.push(makeCircleCollider(bx, bz, 0.45));
  }

  // ---------------------------------------------------------------- forest, bushes, rocks
  const inCanal = (x: number, z: number) => x > 22.2 && x < 30.8 && z > 5.5 && z < 39.6;
  const tryPlace = (x0: number, x1: number, z0: number, z1: number, clearance: number): [number, number] | null => {
    for (let k = 0; k < 24; k++) {
      const x = range(rng, x0, x1);
      const z = range(rng, z0, z1);
      if (inCanal(x, z)) continue;
      if (!isFree(x, z, clearance, colliders)) continue;
      return [x, z];
    }
    return null;
  };
  const treeRegions: [number, number, number, number, number][] = [
    [-38, -13, -38, -29, 11],
    [-38, -13, 26, 38, 11],
    [-38, -30.5, 8, 25, 7],
    [12, 38, 26, 38, 9],
    [31, 38, 9, 26, 6],
    [12, 38, -38, -30, 7],
    [31, 38, -29, -17, 4],
  ];
  for (const [x0, x1, z0, z1, count] of treeRegions) {
    for (let i = 0; i < count; i++) {
      const p = tryPlace(x0, x1, z0, z1, 2.4);
      if (!p) continue;
      addTree(bd, mats, rng, p[0], p[1], heightAt(p[0], p[1]), colliders, solids);
    }
  }
  for (let i = 0; i < 26; i++) {
    const region = treeRegions[Math.floor(rng() * treeRegions.length)];
    const p = tryPlace(region[0], region[1], region[2], region[3], 1.0);
    if (p) addBush(bd, mats, rng, p[0], p[1], heightAt(p[0], p[1]));
  }
  for (let i = 0; i < 18; i++) {
    const region = treeRegions[Math.floor(rng() * treeRegions.length)];
    const x = range(rng, region[0], region[1]);
    const z = range(rng, region[2], region[3]);
    if (inCanal(x, z) || !isFree(x, z, 1.2, colliders)) continue;
    addRock(bd, mats, rng, x, z, heightAt(x, z), range(rng, 0.3, 0.85), colliders);
  }
  // a few rocks / bushes around the edges of the paved core
  for (const [x, z, r] of [
    [-9.5, 24.5, 0.55],
    [10.3, 24.8, 0.5],
    [-24.5, 6.2, 0.45],
    [24.6, -6.4, 0.5],
  ] as [number, number, number][]) {
    addRock(bd, mats, rng, x, z, heightAt(x, z), r, colliders);
  }
  for (const [x, z] of [
    [-12.2, -11.8],
    [12.4, 24.0],
  ] as [number, number][]) {
    addBush(bd, mats, rng, x, z, heightAt(x, z));
  }

  // ---------------------------------------------------------------- debris
  {
    // concrete chunks & bricks near the buildings
    for (let i = 0; i < 46; i++) {
      const fi = Math.floor(rng() * 4);
      let x = 0;
      let z = 0;
      if (fi === 0) {
        x = range(rng, -29, -11);
        z = range(rng, -15.6, -12.6);
      } else if (fi === 1) {
        x = range(rng, 10, 29.5);
        z = range(rng, -15.4, -13.2);
      } else if (fi === 2) {
        x = range(rng, -28, -15.5);
        z = range(rng, 23.2, 25.6);
      } else {
        x = range(rng, 6.8, 12.8);
        z = range(rng, 9.0, 19.2);
      }
      if (!isFree(x, z, 0.35, colliders)) continue;
      if (rng() < 0.5) {
        bd.add(mats.concreteDark, new THREE.BoxGeometry(range(rng, 0.18, 0.42), range(rng, 0.06, 0.16), range(rng, 0.14, 0.3)), mat4(x, 0.07, z, rng() * 0.4, rng() * 3.14, rng() * 0.4));
      } else {
        bd.add(mats.brick, new THREE.BoxGeometry(0.24, 0.07, 0.11), mat4(x, 0.04, z, 0, rng() * 3.14, 0));
      }
    }
    // wooden planks
    for (const [x, z, rot] of [
      [-11.5, 8.6, 0.4],
      [13.8, 21.0, 1.1],
      [24.8, 27.2, 0.2],
      [-15.2, -12.4, 2.2],
    ] as [number, number, number][]) {
      if (!isFree(x, z, 0.4, colliders)) continue;
      bd.add(mats.woodDark, new THREE.BoxGeometry(1.7, 0.05, 0.19), mat4(x, 0.05, z, 0, rot, 0));
    }
    // old tyres
    for (const [x, z, y] of [
      [-27.4, 8.6, 0.12],
      [27.2, -13.0, 0.12],
      [9.3, 21.5, 0.12],
    ] as [number, number, number][]) {
      if (!isFree(x, z, 0.5, colliders)) continue;
      bd.add(mats.tire, new THREE.TorusGeometry(0.3, 0.12, 8, 16), mat4(x, y, z, Math.PI / 2, 0, rng() * 3));
    }
    // trash bags near the market
    for (const [x, z] of [
      [12.4, 9.2],
      [12.95, 9.55],
      [20.2, 19.0],
    ] as [number, number][]) {
      if (!isFree(x, z, 0.4, colliders)) continue;
      const g = new THREE.IcosahedronGeometry(0.34, 1);
      g.scale(1, 0.85, 1);
      bd.add(mats.plastic, g, mat4(x, 0.28, z, rng(), rng() * 3, rng()));
    }
  }

  // ---------------------------------------------------------------- boundary wall
  {
    const wallMat = mats.concreteDark;
    const capMat = mats.concrete;
    const H = 3.2;
    const y = H / 2 - 0.7;
    // north & south
    for (const z of [-39.8, 39.8]) {
      for (const [xa, xb] of [
        [-40, -4.6],
        [4.6, 40],
      ]) {
        const len = xb - xa;
        bd.addAt(wallMat, boxGeo(len, H, 0.5, 2.4), (xa + xb) / 2, y, z);
        bd.addAt(capMat, boxGeo(len, 0.22, 0.74, 2), (xa + xb) / 2, H - 0.7 + 0.1, z);
      }
    }
    // east & west
    for (const x of [-39.8, 39.8]) {
      for (const [za, zb] of [
        [-40, -5.0],
        [5.0, 40],
      ]) {
        const len = zb - za;
        bd.addAt(wallMat, boxGeo(0.5, H, len, 2.4), x, y, (za + zb) / 2);
        bd.addAt(capMat, boxGeo(0.74, 0.22, len, 2), x, H - 0.7 + 0.1, (za + zb) / 2);
      }
    }
  }

  // ---------------------------------------------------------------- build static geometry
  const castStatic = initialQuality !== 'low';
  const meshes = bd.build(scene, castStatic, true);
  for (const m of meshes) m.updateMatrix();
  // moveable objects (lamps' sprites) were added to the scene already when finished

  // ---------------------------------------------------------------- light pool
  const poolCount = initialQuality === 'high' ? 9 : initialQuality === 'medium' ? 6 : 2;
  const pool: { light: THREE.PointLight; src: LightSource | null; cur: number }[] = [];
  for (let i = 0; i < poolCount; i++) {
    const l = new THREE.PointLight(0xffffff, 0, 20, 2);
    l.position.set(0, -60, 0);
    scene.add(l);
    pool.push({ light: l, src: null, cur: 0 });
  }
  let assignT = 0;
  const playerTmp = new THREE.Vector3();

  const spawnPoints: [number, number][] = [
    [-36, 1.6],
    [36, -1.6],
    [1.8, -36],
    [-1.8, 36],
    [-36, -12],
    [36, 14],
    [-20, 36],
    [20, -36],
    [-36, 24],
    [36, -22],
    [-14, -36],
    [14, 36],
    [-30, 34],
    [32, 32],
  ];

  let quality = initialQuality;

  return {
    colliders,
    solids,
    spawnPoints: spawnPoints.map(([x, z]) => new THREE.Vector3(x, heightAt(x, z), z)),
    heightAt,
    update(dt, time, playerPos, effects) {
      water.uniforms.uTime.value = time;

      // fires and chimney smoke
      for (const f of fires) {
        if (f.smokeOnly) {
          if (Math.random() < dt * 3.2 * (f.smokeScale ?? 1)) effects.smokePuff(f.x + (Math.random() - 0.5) * 0.15, f.y, f.z + (Math.random() - 0.5) * 0.15, f.smokeScale ?? 1);
        } else {
          effects.emitFire(f.x, f.y, f.z, f.scale, dt);
        }
      }

      // flickering glows
      for (const g of glows) {
        let f = 1;
        if (g.mode === 1) f = flickerVal(g.phase, time);
        else if (g.mode === 2) f = 0.85 + 0.12 * Math.sin(time * 11 + g.phase) * Math.sin(time * 6.7 + g.phase * 2.1) + Math.random() * 0.06;
        (g.sprite.material as THREE.SpriteMaterial).opacity = g.base * f;
      }
      for (const l of lamps) {
        if (!l.on || !l.shaft) continue;
        if (l.flicker) {
          const f = flickerVal(l.phase, time);
          (l.shaft.material as THREE.MeshBasicMaterial).opacity = l.baseShaft * f;
        }
      }

      // light pool assignment
      assignT -= dt;
      if (assignT <= 0) {
        assignT = 0.4;
        playerTmp.copy(playerPos);
        const ranked = sources
          .map((s) => ({ s, d: s.pos.distanceTo(playerTmp) }))
          .filter((o) => o.d < o.s.distance + 9)
          .sort((a, b) => a.d - b.d);
        for (let i = 0; i < pool.length; i++) pool[i].src = ranked[i] ? ranked[i].s : null;
      }
      for (const p of pool) {
        let target = 0;
        if (p.src) {
          const s = p.src;
          if (p.light.color.getHex() !== s.color) p.light.color.setHex(s.color);
          if (p.light.distance !== s.distance) p.light.distance = s.distance;
          let f = 1;
          if (s.mode === 1) f = flickerVal(s.phase, time);
          else if (s.mode === 2) f = 0.84 + 0.12 * Math.sin(time * 9 + s.phase) * Math.sin(time * 5.3 + s.phase * 2) + (Math.random() - 0.5) * 0.08;
          target = s.intensity * f;
          p.light.position.set(s.pos.x, s.pos.y, s.pos.z);
        }
        p.cur += (target - p.cur) * Math.min(1, dt * 9);
        p.light.intensity = p.cur;
      }

      // moon + shadow frustum follow the player
      moon.position.set(playerPos.x - 24, 36, playerPos.z - 20);
      moon.target.position.set(playerPos.x, 0, playerPos.z);
      moon.target.updateMatrixWorld();
      spot.intensity = quality === 'low' ? 0 : 130;
    },
    setQuality(q) {
      quality = q;
      const shadow = q !== 'low';
      moon.castShadow = shadow;
      const size = q === 'high' ? 2048 : 1024;
      if (moon.shadow.mapSize.x !== size) {
        moon.shadow.mapSize.set(size, size);
        if (moon.shadow.map) {
          moon.shadow.map.dispose();
          moon.shadow.map = null;
        }
      }
      spot.visible = q !== 'low';
      fog.density = q === 'low' ? 0.017 : q === 'medium' ? 0.02 : 0.021;
    },
  };
}

let glowTexCache: THREE.Texture | null = null;
function glowTex(): THREE.Texture {
  if (!glowTexCache) {
    // soft vertical falloff used for fire light shafts
    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 256;
    const ctx = c.getContext('2d')!;
    const g = ctx.createLinearGradient(0, 0, 0, 256);
    g.addColorStop(0, 'rgba(255,255,255,0.0)');
    g.addColorStop(0.45, 'rgba(255,255,255,0.55)');
    g.addColorStop(0.85, 'rgba(255,255,255,0.85)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 256);
    ctx.globalCompositeOperation = 'destination-in';
    const s = ctx.createLinearGradient(0, 0, 64, 0);
    s.addColorStop(0, 'rgba(0,0,0,0)');
    s.addColorStop(0.35, 'rgba(0,0,0,0.9)');
    s.addColorStop(0.5, 'rgba(0,0,0,1)');
    s.addColorStop(0.65, 'rgba(0,0,0,0.9)');
    s.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = s;
    ctx.fillRect(0, 0, 64, 256);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    glowTexCache = t;
  }
  return glowTexCache;
}

