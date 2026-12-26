import * as THREE from 'three';
import { Builder, boxGeo, cylGeo, mat4 } from './geo';
import type { Mats } from './materials';
import { pick, range, type Rng } from './rng';
import { makeCircleCollider, type Collider, type Solid } from './core';
import { makeLightShaft } from './water';
import { shaftTexture, softDotTexture } from './textures';

// ---------------------------------------------------------------------------
// Windows
// ---------------------------------------------------------------------------
export interface WindowOpts {
  x0: number;
  z0: number;
  dirX: number;
  dirZ: number;
  nx: number;
  nz: number;
  length: number;
  y: number;
  count: number;
  ww: number;
  wh: number;
  frame: THREE.Material;
  sill: THREE.Material;
  glass?: THREE.Material;
  litChance?: number;
  coolChance?: number;
  bars?: boolean;
  rng: Rng;
  skip?: (i: number) => boolean;
}

export function addWindow(
  bd: Builder,
  cx: number,
  cy: number,
  cz: number,
  nx: number,
  nz: number,
  ww: number,
  wh: number,
  frame: THREE.Material,
  glass: THREE.Material,
  sill: THREE.Material,
  bars: boolean
): void {
  const ry = Math.atan2(nx, nz);
  bd.addAt(frame, boxGeo(ww + 0.22, wh + 0.22, 0.07, 1), cx + nx * 0.035, cy, cz + nz * 0.035, 0, ry);
  bd.addAt(glass, boxGeo(ww, wh, 0.03, 1), cx + nx * 0.075, cy, cz + nz * 0.075, 0, ry);
  if (bars) {
    bd.addAt(frame, boxGeo(0.04, wh, 0.035, 1), cx + nx * 0.1, cy, cz + nz * 0.1, 0, ry);
    bd.addAt(frame, boxGeo(ww, 0.04, 0.035, 1), cx + nx * 0.1, cy, cz + nz * 0.1, 0, ry);
  }
  bd.addAt(sill, boxGeo(ww + 0.36, 0.08, 0.2, 1), cx + nx * 0.08, cy - wh / 2 - 0.15, cz + nz * 0.08, 0, ry);
}

export function addWindowRow(bd: Builder, mats: Mats, o: WindowOpts): void {
  for (let i = 0; i < o.count; i++) {
    if (o.skip && o.skip(i)) continue;
    const t = ((i + 0.5) * o.length) / o.count;
    const cx = o.x0 + o.dirX * t;
    const cz = o.z0 + o.dirZ * t;
    const r = o.rng();
    let glass: THREE.Material = o.glass ?? mats.glass;
    if (r < (o.litChance ?? 0)) glass = mats.glassLit;
    else if (r < (o.litChance ?? 0) + (o.coolChance ?? 0)) glass = mats.glassCool;
    addWindow(bd, cx, o.y, cz, o.nx, o.nz, o.ww, o.wh, o.frame, glass, o.sill, o.bars ?? false);
  }
}

// ---------------------------------------------------------------------------
// Signs
// ---------------------------------------------------------------------------
export function signMaterial(text: string, sub: string, bgTop: string, bgBottom: string, fg: string, glow = 0.35): THREE.MeshStandardMaterial {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  const g = ctx.createLinearGradient(0, 0, 0, 128);
  g.addColorStop(0, bgTop);
  g.addColorStop(1, bgBottom);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 512, 128);
  // grime
  for (let i = 0; i < 90; i++) {
    const x = (Math.sin(i * 91.7) * 0.5 + 0.5) * 512;
    const y = (Math.sin(i * 47.3 + 1.7) * 0.5 + 0.5) * 128;
    const r = 6 + (Math.sin(i * 13.1) * 0.5 + 0.5) * 26;
    const rg = ctx.createRadialGradient(x, y, 0, x, y, r);
    rg.addColorStop(0, 'rgba(20,14,8,0.16)');
    rg.addColorStop(1, 'rgba(20,14,8,0)');
    ctx.fillStyle = rg;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  ctx.strokeStyle = fg;
  ctx.globalAlpha = 0.55;
  ctx.lineWidth = 4;
  ctx.strokeRect(7, 7, 498, 114);
  ctx.globalAlpha = 1;
  ctx.fillStyle = fg;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  if (sub) {
    ctx.font = '900 52px "Arial Narrow", "Segoe UI", Arial, sans-serif';
    ctx.fillText(text, 256, 50);
    ctx.font = '700 22px "Segoe UI", Arial, sans-serif';
    ctx.globalAlpha = 0.85;
    ctx.fillText(sub, 256, 96);
  } else {
    ctx.font = '900 62px "Arial Narrow", "Segoe UI", Arial, sans-serif';
    ctx.fillText(text, 256, 66);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return new THREE.MeshStandardMaterial({
    map: tex,
    roughness: 0.66,
    metalness: 0.1,
    emissive: 0xffffff,
    emissiveMap: tex,
    emissiveIntensity: glow,
  });
}

// ---------------------------------------------------------------------------
// Street lamps
// ---------------------------------------------------------------------------
export interface LampInfo {
  head: THREE.Vector3;
  glow: THREE.Sprite;
  shaft: THREE.Mesh;
  on: boolean;
  flicker: boolean;
  phase: number;
  baseGlow: number;
  baseShaft: number;
}

export function addLamp(bd: Builder, mats: Mats, x: number, z: number, ry: number, on: boolean, flicker: boolean, colliders: Collider[]): LampInfo {
  const M = mat4(x, 0, z, 0, ry, 0);
  const put = (mat: THREE.Material, geo: THREE.BufferGeometry, lx: number, ly: number, lz: number, rx = 0, lry = 0, rz = 0) => {
    bd.add(mat, geo, M.clone().multiply(mat4(lx, ly, lz, rx, lry, rz)));
  };
  put(mats.concreteDark, cylGeo(0.17, 0.24, 0.55, 10, 1), 0, 0.27, 0);
  put(mats.metalDark, cylGeo(0.065, 0.1, 4.9, 10, 1), 0, 2.75, 0);
  put(mats.metalDark, cylGeo(0.12, 0.12, 0.14, 10, 1), 0, 0.62, 0);
  put(mats.metalDark, boxGeo(0.09, 0.09, 1.6, 1), 0, 5.15, 0.72);
  put(mats.metalDark, boxGeo(0.06, 0.06, 0.9, 1), 0, 5.34, 0.28, -0.62, 0, 0);
  put(mats.metalDark, boxGeo(0.36, 0.14, 0.66, 1), 0, 5.08, 1.42);
  put(on ? mats.lampOn : mats.lampDead, boxGeo(0.28, 0.05, 0.5, 1), 0, 4.995, 1.42);
  colliders.push(makeCircleCollider(x, z, 0.24));

  const head = new THREE.Vector3(0, 4.93, 1.42).applyMatrix4(M);
  const glowMat = new THREE.SpriteMaterial({
    map: softDotTexture(),
    color: on ? 0xffc47a : 0x222222,
    transparent: true,
    opacity: on ? 0.62 : 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    fog: true,
  });
  const glow = new THREE.Sprite(glowMat);
  glow.position.copy(head);
  glow.scale.setScalar(on ? 3.0 : 0.01);
  glow.renderOrder = 8;
  return {
    head,
    glow,
    shaft: null as unknown as THREE.Mesh,
    on,
    flicker,
    phase: 0,
    baseGlow: 0.62,
    baseShaft: 0.11,
  };
}

/** Second-stage lamp placement: adds world-space glow / shaft objects (needs the scene). */
export function finishLamp(scene: THREE.Scene, info: LampInfo): void {
  const head = info.head;
  if (!info.on) return;
  scene.add(info.glow);
  const shaft = makeLightShaft(3.15, 4.9, 0xffb866, 0.1, shaftTexture());
  shaft.position.set(head.x, head.y - 2.45 + 0.1, head.z);
  scene.add(shaft);
  info.shaft = shaft;
  info.baseShaft = 0.1;
}

export function lampFlickerInfo(i: number, rng: Rng): { phase: number; flicker: boolean } {
  return { phase: rng() * 10, flicker: i === 1 || i === 5 };
}

// ---------------------------------------------------------------------------
// Cars
// ---------------------------------------------------------------------------
const paintCache = new Map<number, THREE.MeshStandardMaterial>();

function paint(color: number): THREE.MeshStandardMaterial {
  let m = paintCache.get(color);
  if (!m) {
    const t = new THREE.MeshStandardMaterial({
      color,
      roughness: 0.38,
      metalness: 0.55,
    });
    paintCache.set(color, t);
    m = t;
  }
  return m;
}

export interface CarSpec {
  x: number;
  z: number;
  ry: number;
  color: number;
  type: 'sedan' | 'pickup';
  lightsOn: boolean;
}

export interface CarInfo {
  colliders: Collider[];
  solid: Solid;
  head: THREE.Vector3;
  dir: THREE.Vector3;
  lightsOn: boolean;
}

export function addCar(scene: THREE.Scene, bd: Builder, mats: Mats, s: CarSpec): CarInfo {
  const M = mat4(s.x, 0, s.z, 0, s.ry, 0);
  const put = (mat: THREE.Material, geo: THREE.BufferGeometry, lx: number, ly: number, lz: number, rx = 0, lry = 0, rz = 0) => {
    bd.add(mat, geo, M.clone().multiply(mat4(lx, ly, lz, rx, lry, rz)));
  };
  const body = paint(s.color);
  const headMat = s.lightsOn ? mats.headOn : mats.headOff;
  const tailMat = s.lightsOn ? mats.tailOn : mats.tailOff;
  const isPickup = s.type === 'pickup';
  const L = isPickup ? 4.9 : 4.3; // length along local X
  const W = isPickup ? 1.9 : 1.8;

  // wheels
  const wr = isPickup ? 0.4 : 0.34;
  const wx = isPickup ? 1.52 : 1.36;
  for (const dx of [-wx, wx]) {
    for (const dz of [-(W / 2 - 0.02), W / 2 - 0.02]) {
      put(mats.tire, cylGeo(wr, wr, 0.25, 14, 1), dx, wr, dz, Math.PI / 2, 0, 0);
      put(mats.metalDark, cylGeo(wr * 0.5, wr * 0.5, 0.27, 10, 1), dx, wr, dz, Math.PI / 2, 0, 0);
    }
  }

  if (!isPickup) {
    // sedan / hatchback
    put(body, boxGeo(4.3, 0.5, 1.82, 1), 0, 0.63, 0);
    put(body, boxGeo(1.32, 0.16, 1.7, 1), 1.42, 0.95, 0);
    put(body, boxGeo(0.95, 0.16, 1.7, 1), -1.64, 0.95, 0);
    put(body, boxGeo(1.95, 0.5, 1.56, 1), -0.22, 1.16, 0);
    put(body, boxGeo(1.42, 0.07, 1.5, 1), -0.22, 1.44, 0);
    put(mats.glass, boxGeo(0.05, 0.64, 1.48, 1), 0.76, 1.2, 0, 0, 0, -0.62);
    put(mats.glass, boxGeo(0.05, 0.58, 1.44, 1), -1.22, 1.2, 0, 0, 0, 0.58);
    put(mats.glass, boxGeo(1.62, 0.34, 1.6, 1), -0.22, 1.24, 0);
    // bumpers, grille, plates
    put(mats.metalDark, boxGeo(0.24, 0.2, 1.86, 1), 2.12, 0.5, 0);
    put(mats.metalDark, boxGeo(0.24, 0.2, 1.86, 1), -2.12, 0.5, 0);
    put(mats.plastic, boxGeo(0.06, 0.16, 0.78, 1), 2.16, 0.74, 0);
    put(mats.plastic, boxGeo(0.04, 0.14, 0.5, 1), 2.19, 0.5, 0);
    put(mats.plastic, boxGeo(0.04, 0.14, 0.5, 1), -2.19, 0.56, 0);
    // lights
    for (const dz of [-0.6, 0.6]) {
      put(headMat, boxGeo(0.07, 0.15, 0.3, 1), 2.16, 0.78, dz);
      put(tailMat, boxGeo(0.07, 0.13, 0.34, 1), -2.16, 0.8, dz);
    }
    // mirrors + door seams
    for (const dz of [-0.97, 0.97]) put(body, boxGeo(0.16, 0.09, 0.2, 1), 0.66, 1.1, dz);
    put(mats.plastic, boxGeo(1.9, 0.04, 1.84, 1), -0.22, 0.88, 0);
    // exhaust
    put(mats.metalDark, cylGeo(0.045, 0.045, 0.22, 8, 1), -2.18, 0.32, 0.5, 0, 0, Math.PI / 2);
  } else {
    // pickup
    put(body, boxGeo(4.9, 0.62, 1.92, 1), 0, 0.74, 0);
    put(body, boxGeo(1.4, 0.2, 1.82, 1), 1.74, 1.14, 0);
    put(body, boxGeo(1.72, 0.62, 1.82, 1), -0.5, 1.36, 0);
    put(body, boxGeo(1.44, 0.08, 1.76, 1), -0.5, 1.7, 0);
    put(mats.glass, boxGeo(0.05, 0.6, 1.66, 1), 0.42, 1.4, 0, 0, 0, -0.42);
    put(mats.glass, boxGeo(0.05, 0.5, 1.66, 1), -1.4, 1.42, 0, 0, 0, 0.14);
    put(mats.glass, boxGeo(1.36, 0.4, 1.86, 1), -0.5, 1.46, 0);
    // bed
    put(mats.plastic, boxGeo(2.0, 0.06, 1.66, 1), -1.42, 1.06, 0);
    put(body, boxGeo(2.05, 0.26, 0.12, 1), -1.42, 1.18, 0.9);
    put(body, boxGeo(2.05, 0.26, 0.12, 1), -1.42, 1.18, -0.9);
    put(body, boxGeo(0.1, 0.26, 1.9, 1), -2.42, 1.18, 0);
    // bumpers and grille
    put(mats.metal, boxGeo(0.24, 0.24, 1.98, 1), 2.42, 0.56, 0);
    put(mats.metalDark, boxGeo(0.24, 0.22, 1.98, 1), -2.42, 0.56, 0);
    put(mats.plastic, boxGeo(0.06, 0.26, 1.0, 1), 2.47, 0.9, 0);
    for (const dz of [-0.68, 0.68]) {
      put(headMat, boxGeo(0.07, 0.18, 0.32, 1), 2.46, 0.96, dz);
      put(tailMat, boxGeo(0.07, 0.2, 0.2, 1), -2.46, 1.0, dz);
    }
    for (const dz of [-1.02, 1.02]) put(body, boxGeo(0.16, 0.1, 0.22, 1), 0.5, 1.32, dz);
  }

  const c = Math.cos(s.ry);
  const sn = Math.sin(s.ry);
  const fwd = new THREE.Vector3(c, 0, -sn);
  const headLocal = new THREE.Vector3(L / 2 - 0.03, 0.8, 0);
  const head = headLocal.clone().applyMatrix4(M);
  const solidHalfL = L / 2;
  const colliders: Collider[] = [];
  const off = solidHalfL - 1.0;
  colliders.push(makeCircleCollider(s.x + fwd.x * off, s.z + fwd.z * off, 0.98));
  colliders.push(makeCircleCollider(s.x - fwd.x * off, s.z - fwd.z * off, 0.98));
  const ex = Math.abs(c) * solidHalfL + Math.abs(sn) * (W / 2);
  const ez = Math.abs(sn) * solidHalfL + Math.abs(c) * (W / 2);
  const solid: Solid = { minX: s.x - ex, maxX: s.x + ex, minY: 0, maxY: isPickup ? 1.8 : 1.55, minZ: s.z - ez, maxZ: s.z + ez };

  if (s.lightsOn) {
    // two glowing sprites + volumetric beams from the headlights
    for (const dz of [-0.6, 0.6]) {
      const p = new THREE.Vector3(L / 2 + 0.06, 0.78, dz).applyMatrix4(M);
      const sm = new THREE.SpriteMaterial({
        map: softDotTexture(),
        color: 0xfff0d0,
        transparent: true,
        opacity: 0.8,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: true,
      });
      const sp = new THREE.Sprite(sm);
      sp.position.copy(p);
      sp.scale.setScalar(1.0);
      sp.material.opacity = 0.6;
      sp.renderOrder = 8;
      scene.add(sp);
      // Subtle dust-lit beam: cone apex (top) at the headlight, widening along forward and tilted down.
      const beam = makeLightShaft(1.5, 7.5, 0xffe0b0, 0.042, shaftTexture());
      const bm = new THREE.Matrix4().makeTranslation(p.x + fwd.x * 3.75, 0.66, p.z + fwd.z * 3.75);
      const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, s.ry - Math.PI / 2, 0));
      // ConeGeometry apex is +Y: rotate +Y onto fwd (local +X), then tilt down
      const tilt = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -(Math.PI / 2 - 0.08));
      bm.multiply(new THREE.Matrix4().makeRotationFromQuaternion(q));
      bm.multiply(new THREE.Matrix4().makeRotationFromQuaternion(tilt));
      beam.applyMatrix4(bm);
      scene.add(beam);
    }
    // soft red glow behind
    const tail = new THREE.SpriteMaterial({ map: softDotTexture(), color: 0xff2a12, transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false });
    const ts = new THREE.Sprite(tail);
    ts.position.copy(new THREE.Vector3(-L / 2 - 0.1, 0.8, 0).applyMatrix4(M));
    ts.scale.setScalar(2.2);
    scene.add(ts);
  }

  return { colliders, solid, head, dir: fwd, lightsOn: s.lightsOn };
}

// ---------------------------------------------------------------------------
// Trees, bushes, rocks
// ---------------------------------------------------------------------------
export function addTree(bd: Builder, mats: Mats, rng: Rng, x: number, z: number, baseY: number, colliders: Collider[], solids: Solid[]): void {
  const sc = range(rng, 0.82, 1.32);
  const h = range(rng, 3.6, 5.4) * (0.75 + sc * 0.25);
  const tiltX = (rng() - 0.5) * 0.1;
  const tiltZ = (rng() - 0.5) * 0.1;
  const rot = rng() * Math.PI * 2;
  bd.add(mats.bark, cylGeo(0.15 * sc, 0.33 * sc, h + 0.6, 8, 1.1), mat4(x, baseY + h / 2 - 0.3, z, tiltX, rot, tiltZ));
  // root flare
  bd.add(mats.bark, cylGeo(0.3 * sc, 0.5 * sc, 0.5, 8, 1.1), mat4(x, baseY + 0.18, z));
  const topY = baseY + h - 0.15;
  const blobs = 6;
  for (let i = 0; i < blobs; i++) {
    const ang = (i / blobs) * Math.PI * 2 + rng() * 0.7;
    const rad = i === 0 ? 0 : range(rng, 0.75, 1.55) * sc;
    const y = i === 0 ? topY + 1.25 * sc : topY + range(rng, -0.25, 1.5) * sc;
    const r = (i === 0 ? range(rng, 1.65, 2.05) : range(rng, 1.0, 1.55)) * sc;
    const geo = new THREE.IcosahedronGeometry(r, 1);
    geo.scale(range(rng, 0.86, 1.2), range(rng, 0.68, 0.95), range(rng, 0.86, 1.2));
    const mat = pick(rng, [mats.foliageA, mats.foliageB, mats.foliageC, mats.foliageB]);
    bd.add(mat, geo, mat4(x + Math.cos(ang) * rad, y, z + Math.sin(ang) * rad, rng() * 3, rng() * 3, rng() * 3));
  }
  colliders.push(makeCircleCollider(x, z, 0.3 * sc + 0.14));
  solids.push({ minX: x - 0.3, maxX: x + 0.3, minY: 0, maxY: topY + 2, minZ: z - 0.3, maxZ: z + 0.3 });
}

export function addBush(bd: Builder, mats: Mats, rng: Rng, x: number, z: number, baseY: number): void {
  const n = 1 + Math.floor(rng() * 3);
  for (let i = 0; i < n; i++) {
    const r = range(rng, 0.45, 0.9);
    const geo = new THREE.IcosahedronGeometry(r, 1);
    geo.scale(range(rng, 0.9, 1.4), range(rng, 0.65, 0.9), range(rng, 0.9, 1.4));
    const mat = pick(rng, [mats.foliageA, mats.foliageC, mats.foliageB]);
    bd.add(mat, geo, mat4(x + (rng() - 0.5) * 1.1, baseY + r * 0.45, z + (rng() - 0.5) * 1.1, rng(), rng() * 3, rng()));
  }
}

export function addRock(bd: Builder, mats: Mats, rng: Rng, x: number, z: number, baseY: number, r: number, colliders?: Collider[]): void {
  const geo = new THREE.DodecahedronGeometry(r, 0);
  geo.scale(range(rng, 0.85, 1.35), range(rng, 0.6, 0.95), range(rng, 0.85, 1.3));
  bd.add(mats.rock, geo, mat4(x, baseY + r * 0.35, z, rng() * 3, rng() * 3, rng() * 3));
  if (colliders && r > 0.5) colliders.push(makeCircleCollider(x, z, r * 0.8));
}

export function gableGeometry(w: number, rise: number, depth: number): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(-w / 2, 0);
  shape.lineTo(w / 2, 0);
  shape.lineTo(0, rise);
  shape.closePath();
  const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, steps: 1 });
  g.translate(0, 0, -depth / 2);
  return g;
}

