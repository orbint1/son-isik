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
