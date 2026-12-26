import * as THREE from 'three';
import { Builder, boxGeo } from './geo';
import type { Mats } from './materials';
import type { Collider, Solid } from './core';
import { makeRng } from './rng';

const WATER_VERT = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vWorldPos;
  void main() {
    vUv = uv;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const WATER_FRAG = /* glsl */ `
  uniform float uTime;
  varying vec2 vUv;
  varying vec3 vWorldPos;

  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123); }
  float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
  }
  float fbm(vec2 p) {
    float s = 0.0;
    float a = 0.5;
    for (int i = 0; i < 4; i++) {
      s += a * vnoise(p);
      p = p * 2.03 + vec2(11.3, 7.1);
      a *= 0.5;
    }
    return s;
  }
  float ripples(vec2 uv, float t) {
    vec2 g = floor(uv);
    vec2 f = fract(uv) - 0.5;
    float rnd = hash(g);
    float tt = fract(t * (0.55 + rnd * 0.5) + rnd * 9.0);
    float cx = hash(g + 3.1) - 0.5;
    float cy = hash(g + 7.7) - 0.5;
    float d = length(f - vec2(cx, cy) * 0.5);
    float w = d - tt * 0.46;
    return sin(w * 80.0) * exp(-abs(w) * 26.0) * (1.0 - tt) * step(0.02, tt);
  }

  void main() {
    // Flowing water: the pattern scrolls along -v (down the canal).
    vec2 fuv = vec2(vUv.x * 2.2, vUv.y * 12.0 - uTime * 1.15);
    float base = fbm(fuv + fbm(fuv * 1.6 + vec2(0.0, uTime * 0.25)) * 1.1);
    float n2 = fbm(fuv * 1.9 + vec2(3.7, -uTime * 0.6) + base);
    float rain = ripples(vWorldPos.xz * 1.35, uTime) + 0.6 * ripples(vWorldPos.xz * 2.3 + 4.7, uTime * 1.3);
    float h = base * 0.65 + n2 * 0.35 + rain * 0.22;
    vec3 N = normalize(vec3((base - 0.5) * 1.4 + rain * 0.5, 1.0, (n2 - 0.5) * 1.4 + rain * 0.4));
    vec3 V = normalize(cameraPosition - vWorldPos);
    float fres = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 3.0);
    vec3 deep = vec3(0.005, 0.015, 0.021);
    vec3 mid = vec3(0.012, 0.04, 0.05);
    vec3 sky = vec3(0.028, 0.056, 0.085);
    vec3 col = mix(deep, mid, smoothstep(0.25, 0.8, h));
    col = mix(col, sky, clamp(fres * 0.95 + 0.06, 0.0, 1.0));
    vec3 L = normalize(vec3(-0.42, 0.72, -0.36));
    vec3 H = normalize(L + V);
    float spec = pow(max(dot(N, H), 0.0), 90.0);
    col += vec3(0.5, 0.64, 0.82) * spec * 0.9;
    float glint = pow(max(dot(N, H), 0.0), 14.0);
    col += vec3(0.25, 0.16, 0.08) * glint * 0.12;
    col += vec3(0.16, 0.24, 0.3) * smoothstep(0.78, 0.97, h) * 0.12;
    // Rain ring highlights
    col += vec3(0.26, 0.34, 0.4) * max(rain, 0.0) * 0.24;
    gl_FragColor = vec4(col, 1.0);
  }
`;

export interface WaterSystem {
  mat: THREE.ShaderMaterial;
  uniforms: { uTime: { value: number } };
}

export function createWater(): WaterSystem {
  const uniforms = { uTime: { value: 0 } };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: WATER_VERT,
    fragmentShader: WATER_FRAG,
  });
  return { mat, uniforms };
}

/** Additive, texture-stretched cone used as a volumetric light shaft. */
export function makeLightShaft(radius: number, height: number, color: number, opacity: number, tex: THREE.Texture): THREE.Mesh {
  const geo = new THREE.ConeGeometry(radius, height, 18, 1, true);
  const mat = new THREE.MeshBasicMaterial({
    map: tex,
    color,
    transparent: true,
    opacity,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: true,
  });
  const m = new THREE.Mesh(geo, mat);
  m.renderOrder = 3;
  return m;
}

export interface PuddleSpec {
  x: number;
  z: number;
  rx: number;
  rz: number;
  rot: number;
}

/** Adds the stone canal with flowing water in the south-east corner. */
export function buildCanal(scene: THREE.Scene, bd: Builder, mats: Mats, water: WaterSystem, colliders: Collider[], solids: Solid[]): void {
  const x0 = 24.0;
  const x1 = 29.0;
  const z0 = 7.0;
  const z1 = 38.6;
  const cx = (x0 + x1) / 2;
  const cz = (z0 + z1) / 2;
  const len = z1 - z0;
  const bankH = 0.5;
  // banks
  bd.addAt(mats.concreteDark, boxGeo(0.55, bankH + 0.4, len + 0.6, 2), x0 - 0.27, bankH / 2 - 0.2, cz);
  bd.addAt(mats.concreteDark, boxGeo(0.55, bankH + 0.4, len + 0.6, 2), x1 + 0.27, bankH / 2 - 0.2, cz);
  bd.addAt(mats.concreteDark, boxGeo(x1 - x0 + 1.1, bankH + 0.4, 0.55, 2), cx, bankH / 2 - 0.2, z1 + 0.27);
  bd.addAt(mats.concreteDark, boxGeo(x1 - x0 + 1.1, bankH + 0.4, 0.55, 2), cx, bankH / 2 - 0.2, z0 - 0.27);
  // cap stones every few metres for a weathered, uneven edge
  const rng = makeRng(4242);
  for (let z = z0 + 1; z < z1; z += 2.6) {
    for (const bx of [x0 - 0.27, x1 + 0.27]) {
      const bump = 0.04 + rng() * 0.05;
      bd.addAt(mats.concrete, boxGeo(0.66, 0.1, 1.15, 1.5), bx, bankH + 0.02 + bump, z + (rng() - 0.5) * 0.2, 0, (rng() - 0.5) * 0.04, 0);
    }
  }
  // Colliders around the basin (0.5 m high walls)
  colliders.push({ kind: 'box', minX: x0 - 0.55, maxX: x0, minZ: z0 - 0.55, maxZ: z1 + 0.55 });
  colliders.push({ kind: 'box', minX: x1, maxX: x1 + 0.55, minZ: z0 - 0.55, maxZ: z1 + 0.55 });
  colliders.push({ kind: 'box', minX: x0, maxX: x1, minZ: z0 - 0.55, maxZ: z0 });
  colliders.push({ kind: 'box', minX: x0, maxX: x1, minZ: z1, maxZ: z1 + 0.55 });
  solids.push({ minX: x0 - 0.55, maxX: x1 + 0.55, minY: 0, maxY: bankH, minZ: z0 - 0.55, maxZ: z0 });
  solids.push({ minX: x0 - 0.55, maxX: x0, minY: 0, maxY: bankH, minZ: z0, maxZ: z1 + 0.55 });
  solids.push({ minX: x1, maxX: x1 + 0.55, minY: 0, maxY: bankH, minZ: z0, maxZ: z1 + 0.55 });

  // water surface (slotted into the basin)
  const wGeo = new THREE.PlaneGeometry(x1 - x0 + 0.3, len + 0.3, 1, 1);
  wGeo.rotateX(-Math.PI / 2);
  const wMesh = new THREE.Mesh(wGeo, water.mat);
  wMesh.position.set(cx, 0.26, cz);
  wMesh.renderOrder = 1;
  scene.add(wMesh);

  // dark bed so no ground texture shows through gaps
  bd.addAt(mats.plastic, boxGeo(x1 - x0 + 0.6, 0.05, len + 0.6), cx, 0.03, cz);

  // a small drain pipe on the east bank
  const pipeGeo = new THREE.CylinderGeometry(0.28, 0.28, 0.7, 12, 1, true);
  pipeGeo.rotateZ(Math.PI / 2);
  bd.add(mats.rust, pipeGeo, new THREE.Matrix4().makeTranslation(x1 + 0.45, 0.34, z0 + 6.5));
  const disc = new THREE.CircleGeometry(0.27, 12);
  disc.rotateY(-Math.PI / 2);
  bd.add(mats.plastic, disc, new THREE.Matrix4().makeTranslation(x1 + 0.1, 0.34, z0 + 6.5));
}

/** Adds reflective puddles on roads and the parking pad (all share the water shader). */
export function buildPuddles(scene: THREE.Scene, water: WaterSystem, puddles: PuddleSpec[]): void {
  const rng = makeRng(777);
  const geo = new THREE.CircleGeometry(1, 26);
  // irregular outline
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const uv = geo.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const r = Math.hypot(x, y);
    if (r > 0.01) {
      const k = 0.82 + 0.3 * Math.sin(Math.atan2(y, x) * 3 + 1.3) + (rng() - 0.5) * 0.08;
      pos.setXY(i, x * k, y * k);
      uv.setXY(i, (x * k + 1) * 0.5, (y * k + 1) * 0.5);
    }
  }
  geo.rotateX(-Math.PI / 2);
  geo.computeVertexNormals();
  for (const p of puddles) {
    const m = new THREE.Mesh(geo, water.mat);
    m.position.set(p.x, 0.045, p.z);
    m.scale.set(p.rx, 1, p.rz);
    m.rotation.y = p.rot;
    m.renderOrder = 1;
    scene.add(m);
  }
}
