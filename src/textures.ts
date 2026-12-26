import * as THREE from 'three';
import { clamp, fbmT, hash2, noiseT, smoothstep } from './rng';

export type TexKind =
  | 'asphalt'
  | 'concrete'
  | 'brick'
  | 'wood'
  | 'metal'
  | 'bark'
  | 'grass'
  | 'dirt'
  | 'roof'
  | 'skin'
  | 'cloth'
  | 'siding';

export interface TexSet {
  map: THREE.DataTexture;
  normalMap: THREE.DataTexture;
  orm: THREE.DataTexture;
}

// [r, g, b, height, roughness, metalness] in 0..1 (rgb is authored in sRGB-ish space)
type Sample = [number, number, number, number, number, number];

function sampleAsphalt(u: number, v: number): Sample {
  const grain = noiseT(u * 128, v * 128, 128, 128, 3);
  const aggN = noiseT(u * 64, v * 64, 64, 64, 7);
  const agg = aggN > 0.8 ? 1 : 0;
  const blot = fbmT(u, v, 4, 4, 4, 11);
  const crackD = Math.abs(fbmT(u, v, 5, 5, 3, 23) - 0.5);
  const crack = crackD < 0.01 ? 1 : 0;
  let b = 40 + grain * 18 + blot * 16 + agg * 26;
  if (crack) b *= 0.55;
  return [(b * 0.94) / 255, (b * 0.97) / 255, (b * 1.06) / 255, grain * 0.35 + blot * 0.3 + agg * 0.12 - crack * 0.5 + 0.3, clamp(0.84 + grain * 0.1 - agg * 0.12, 0, 1), 0];
}

function sampleConcrete(u: number, v: number): Sample {
  const blot = fbmT(u, v, 3, 3, 5, 31);
  const fine = noiseT(u * 96, v * 96, 96, 96, 41);
  const pore = noiseT(u * 80, v * 80, 80, 80, 53) > 0.87 ? 1 : 0;
  const streak = noiseT(u * 14, v * 3, 14, 3, 61);
  let b = 112 + blot * 36 + fine * 14 - pore * 42 + (streak - 0.5) * 26;
  b = clamp(b, 30, 225);
  return [(b * 1.0) / 255, (b * 0.985) / 255, (b * 0.955) / 255, 0.4 + fine * 0.25 + blot * 0.4 - pore * 0.5, clamp(0.8 + fine * 0.1 + pore * 0.08, 0, 1), 0];
}

function sampleBrick(u: number, v: number): Sample {
  const rows = 16;
  const cols = 4;
  const row = Math.floor(v * rows);
  const fy = v * rows - row;
  const bx = u * cols + (row % 2) * 0.5;
  const col = Math.floor(bx);
  const fx = bx - col;
  const mX = Math.min(fx, 1 - fx);
  const mY = Math.min(fy, 1 - fy);
  const mortar = mX < 0.035 || mY < 0.07;
  const grain = noiseT(u * 128, v * 128, 128, 128, 5);
  const tint = hash2(((col % cols) + cols) % cols + 10, (row % rows) + 10, 91);
  if (mortar) {
    const g = 124 + grain * 24;
    return [(g * 1.0) / 255, (g * 0.96) / 255, (g * 0.88) / 255, 0.12 + grain * 0.08, 0.95, 0];
  }
  const k = 0.72 + tint * 0.5;
  const bevel = Math.min(1, Math.min(mX / 0.09, mY / 0.18));
  return [
    ((118 + grain * 26 + tint * 22) * k) / 255,
    ((52 + grain * 14 + tint * 8) * k) / 255,
    ((38 + grain * 10 + tint * 6) * k) / 255,
    0.25 + bevel * 0.55 + grain * 0.15,
    clamp(0.78 + grain * 0.14 + (1 - tint) * 0.08, 0, 1),
    0,
  ];
}

function sampleWood(u: number, v: number, light: boolean): Sample {
  const planks = 5;
  const bx = u * planks;
  const col = Math.floor(bx);
  const fx = bx - col;
  const gap = Math.min(fx, 1 - fx) < 0.03 ? 1 : 0;
  const grain = fbmT(u, v, 30, 3, 3, 21 + col * 13);
  const rings = 0.5 + 0.5 * Math.sin((fx * 2.2 + grain * 2.6 + col) * Math.PI * 2);
  const blot = fbmT(u, v, 5, 5, 3, 67);
  let b = (light ? 128 : 78) + grain * 46 + rings * 14 + blot * 18;
  let r = b * 1.16;
  let g = b * 0.8;
  let bl = b * 0.52;
  if (gap) {
    r *= 0.26;
    g *= 0.24;
    bl *= 0.22;
  }
  return [
    clamp(r, 0, 255) / 255,
    clamp(g, 0, 255) / 255,
    clamp(bl, 0, 255) / 255,
    gap ? 0.05 : 0.5 + rings * 0.22 + grain * 0.2,
    clamp(0.66 + grain * 0.2 + gap * 0.2, 0, 1),
    0,
  ];
}

function sampleMetal(u: number, v: number): Sample {
  const brush = noiseT(u * 40, v * 256, 40, 256, 3);
  const blot = fbmT(u, v, 5, 5, 4, 33);
  const rustRaw = fbmT(u, v, 3, 3, 4, 47) + noiseT(u * 16, v * 16, 16, 16, 51) * 0.28;
  const rust = smoothstep(0.7, 0.86, rustRaw);
  const scratch = Math.abs(fbmT(u, v, 4, 12, 2, 61) - 0.5) < 0.012 ? 1 : 0;
  const plate = Math.min(Math.min(u, 1 - u), Math.min(v, 1 - v)) < 0.012 ? 1 : 0; // panel seam
  const v0 = 108 + blot * 30 + brush * 24 + scratch * 34 - plate * 60;
  let r = v0 * 0.95;
  let g = v0 * 0.98;
  let b = v0 * 1.03;
  let rough = 0.36 + brush * 0.14 + blot * 0.14;
  let metal = 0.92;
  r = r + (126 + brush * 34 - r) * rust;
  g = g + (62 + brush * 20 - g) * rust;
  b = b + (32 + brush * 10 - b) * rust;
  rough = rough + (0.9 - rough) * rust;
  metal = metal + (0.15 - metal) * rust;
  return [clamp(r, 0, 255) / 255, clamp(g, 0, 255) / 255, clamp(b, 0, 255) / 255, 0.3 + brush * 0.2 + blot * 0.25 + rust * 0.3 + scratch * 0.12 - plate * 0.4, clamp(rough, 0, 1), metal];
}

function sampleBark(u: number, v: number): Sample {
  const ridge = fbmT(u, v, 9, 2, 3, 71);
  const ridge2 = Math.abs(fbmT(u, v, 13, 3, 3, 83) - 0.5) * 2;
  const fine = noiseT(u * 96, v * 96, 96, 96, 5);
  const groove = Math.pow(1 - ridge2, 2.2);
  const k = 0.5 + ridge * 0.55 + fine * 0.16;
  const gk = 1 - groove * 0.62;
  return [
    clamp((84 * k * gk + 10) / 255, 0, 1),
    clamp((68 * k * gk + 8) / 255, 0, 1),
    clamp((52 * k * gk + 6) / 255, 0, 1),
    clamp(0.55 + ridge2 * 0.45 + ridge * 0.25 - groove * 0.4 + fine * 0.08, 0, 1),
    clamp(0.9 + fine * 0.08, 0, 1),
    0,
  ];
}

function sampleGrass(u: number, v: number): Sample {
  const patch = fbmT(u, v, 4, 4, 4, 101);
  const fine = noiseT(u * 160, v * 160, 160, 160, 5);
  const blades = noiseT(u * 220, v * 64, 220, 64, 7);
  const dirtN = smoothstep(0.56, 0.76, fbmT(u, v, 3, 3, 4, 113));
  const g = 54 + patch * 40 + fine * 16 + blades * 14;
  let r = g * 0.7 + patch * 8;
  let gg = g;
  let b = g * 0.38;
  r += (88 + fine * 26 - r) * dirtN;
  gg += (68 + fine * 20 - gg) * dirtN;
  b += (46 + fine * 14 - b) * dirtN;
  return [clamp(r, 0, 255) / 255, clamp(gg, 0, 255) / 255, clamp(b, 0, 255) / 255, 0.35 + fine * 0.3 + blades * 0.3 + patch * 0.3, 0.93, 0];
}

function sampleDirt(u: number, v: number): Sample {
  const clump = fbmT(u, v, 5, 5, 4, 201);
  const fine = noiseT(u * 140, v * 140, 140, 140, 9);
  const pebble = noiseT(u * 70, v * 70, 70, 70, 15) > 0.84 ? 1 : 0;
  const ruts = Math.abs(fbmT(u, v, 2, 6, 2, 211) - 0.5) < 0.03 ? 0.6 : 0;
  const b = (62 + clump * 40 + fine * 18 + pebble * 34) * (1 - ruts * 0.4);
  return [(b * 1.08) / 255, (b * 0.86) / 255, (b * 0.64) / 255, 0.4 + clump * 0.4 + fine * 0.2 + pebble * 0.3 - ruts * 0.4, clamp(0.88 + fine * 0.1 - pebble * 0.1, 0, 1), 0];
}

function sampleRoof(u: number, v: number): Sample {
  const rows = 8;
  const cols = 6;
  const row = Math.floor(v * rows);
  const fy = v * rows - row;
  const bx = u * cols + (row % 2) * 0.5;
  const col = Math.floor(bx);
  const fx = bx - col;
  const mX = Math.min(fx, 1 - fx);
  const edge = smoothstep(0.0, 0.08, mX) * smoothstep(0.0, 0.1, 1 - fy) * (0.35 + 0.65 * smoothstep(0.0, 0.14, fy));
  const grain = noiseT(u * 110, v * 110, 110, 110, 17);
  const tint = hash2(((col % cols) + cols) % cols + 5, (row % rows) + 5, 223);
  const moss = smoothstep(0.6, 0.8, fbmT(u, v, 4, 4, 3, 227));
  const k = 0.75 + tint * 0.45;
  let r = (60 + grain * 20) * k;
  let g = (62 + grain * 20) * k;
  let b = (70 + grain * 22) * k;
  r += (58 - r) * moss * 0.5;
  g += (72 - g) * moss * 0.5;
  b += (40 - b) * moss * 0.5;
  const dark = 0.42 + 0.58 * edge;
  return [(r * dark) / 255, (g * dark) / 255, (b * dark) / 255, 0.15 + edge * 0.7 + grain * 0.12, clamp(0.7 + grain * 0.2, 0, 1), 0.15];
}

function sampleSkin(u: number, v: number): Sample {
  const blot = fbmT(u, v, 4, 4, 4, 131);
  const veinD = Math.abs(fbmT(u, v, 6, 6, 3, 137) - 0.5);
  const vein = veinD < 0.018 ? 1 : 0;
  const fine = noiseT(u * 110, v * 110, 110, 110, 9);
  const wound = smoothstep(0.66, 0.78, fbmT(u, v, 5, 5, 4, 149)) * 0.85;
  let r = 104 + blot * 34 + fine * 10 - vein * 34;
  let g = 118 + blot * 36 + fine * 10 - vein * 30;
  let b = 92 + blot * 24 + fine * 8 - vein * 22;
  r += (86 - r) * wound;
  g += (16 - g) * wound;
  b += (14 - b) * wound;
  return [clamp(r, 0, 255) / 255, clamp(g, 0, 255) / 255, clamp(b, 0, 255) / 255, 0.4 + blot * 0.3 + fine * 0.2 + vein * 0.15, clamp(0.66 + fine * 0.16 + wound * 0.1, 0, 1), 0];
}

function sampleCloth(u: number, v: number, baseR: number, baseG: number, baseB: number): Sample {
  const grime = fbmT(u, v, 5, 5, 4, 151);
  const weave = noiseT(u * 128, v * 128, 128, 128, 155);
  const bloodN = fbmT(u, v, 4, 4, 4, 157) + noiseT(u * 24, v * 24, 24, 24, 161) * 0.15;
  const blood = smoothstep(0.62, 0.72, bloodN);
  const k = 0.55 + grime * 0.65 + weave * 0.16;
  let r = baseR * k;
  let g = baseG * k;
  let b = baseB * k;
  r += (82 + grime * 26 - r) * blood;
  g += (15 - g) * blood;
  b += (13 - b) * blood;
  return [clamp(r, 0, 255) / 255, clamp(g, 0, 255) / 255, clamp(b, 0, 255) / 255, 0.35 + weave * 0.35 + grime * 0.25, clamp(0.82 + grime * 0.12, 0, 1), 0];
}

function sampleSiding(u: number, v: number): Sample {
  // Horizontal wooden house siding, 8 boards.
  const boards = 8;
  const fy = v * boards - Math.floor(v * boards);
  const gap = fy < 0.06 ? 1 : 0;
  const grain = fbmT(u, v, 4, 34, 3, 171);
  const stain = fbmT(u, v, 4, 4, 4, 173);
  const k = 0.6 + grain * 0.5 + stain * 0.25;
  let r = 96 * k;
  let g = 58 * k;
  let b = 36 * k;
  if (gap) {
    r *= 0.3;
    g *= 0.3;
    b *= 0.3;
  }
  // peeling paint patches (pale teal-gray)
  const peel = smoothstep(0.62, 0.7, fbmT(u, v, 6, 6, 4, 179));
  r += (112 - r) * peel * 0.75;
  g += (122 - g) * peel * 0.75;
  b += (118 - b) * peel * 0.75;
  return [clamp(r, 0, 255) / 255, clamp(g, 0, 255) / 255, clamp(b, 0, 255) / 255, gap ? 0.08 : 0.45 + fy * 0.35 + grain * 0.15, clamp(0.72 + grain * 0.18, 0, 1), 0];
}

function sampler(kind: TexKind): (u: number, v: number) => Sample {
  switch (kind) {
    case 'asphalt':
      return sampleAsphalt;
    case 'concrete':
      return sampleConcrete;
    case 'brick':
      return sampleBrick;
    case 'wood':
      return (u, v) => sampleWood(u, v, false);
    case 'metal':
      return sampleMetal;
    case 'bark':
      return sampleBark;
    case 'grass':
      return sampleGrass;
    case 'dirt':
      return sampleDirt;
    case 'roof':
      return sampleRoof;
    case 'skin':
      return sampleSkin;
    case 'cloth':
      return (u, v) => sampleCloth(u, v, 74, 82, 104);
    case 'siding':
      return sampleSiding;
  }
}

const cache = new Map<string, TexSet>();
let globalAniso = 4;

export function setTextureAnisotropy(a: number): void {
  globalAniso = Math.max(1, Math.min(8, a));
  const caps = 8;
  for (const set of cache.values()) {
    set.map.anisotropy = Math.min(globalAniso, caps);
    set.normalMap.anisotropy = Math.min(globalAniso, caps);
    set.orm.anisotropy = Math.min(globalAniso, caps);
  }
}

function buildTexSet(kind: TexKind, size: number, bump: number): TexSet {
  const spp = sampler(kind);
  const n = size * size;
  const albedo = new Uint8Array(n * 4);
  const orm = new Uint8Array(n * 4);
  const normal = new Uint8Array(n * 4);
  const height = new Float32Array(n);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const s = spp((x + 0.5) / size, (y + 0.5) / size);
      const i = y * size + x;
      albedo[i * 4] = clamp(s[0], 0, 1) * 255;
      albedo[i * 4 + 1] = clamp(s[1], 0, 1) * 255;
      albedo[i * 4 + 2] = clamp(s[2], 0, 1) * 255;
      albedo[i * 4 + 3] = 255;
      height[i] = s[3];
      orm[i * 4] = 255;
      orm[i * 4 + 1] = clamp(s[4], 0, 1) * 255;
      orm[i * 4 + 2] = clamp(s[5], 0, 1) * 255;
      orm[i * 4 + 3] = 255;
    }
  }
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;
      const ym = (y - 1 + size) % size;
      const yp = (y + 1) % size;
      const dx = (height[y * size + xp] - height[y * size + xm]) * bump * 2.2;
      const dy = (height[yp * size + x] - height[ym * size + x]) * bump * 2.2;
      // Normal in tangent space: (-dx, -dy, 1)
      const inv = 1 / Math.sqrt(dx * dx + dy * dy + 1);
      const i = (y * size + x) * 4;
      normal[i] = Math.round(clamp(-dx * inv * 0.5 + 0.5, 0, 1) * 255);
      normal[i + 1] = Math.round(clamp(dy * inv * 0.5 + 0.5, 0, 1) * 255);
      normal[i + 2] = Math.round(clamp(inv * 0.5 + 0.5, 0, 1) * 255);
      normal[i + 3] = 255;
    }
  }
  const make = (data: Uint8Array, srgb: boolean): THREE.DataTexture => {
    const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.anisotropy = globalAniso;
    t.needsUpdate = true;
    return t;
  };
  return {
    map: make(albedo, true),
    normalMap: make(normal, false),
    orm: make(orm, false),
  };
}

/** Returns cached PBR texture set (albedo + normal + ORM with roughness/metalness). */
export function getTex(kind: TexKind, size = 256): TexSet {
  const key = kind + ':' + size;
  let set = cache.get(key);
  if (!set) {
    const bump = kind === 'bark' || kind === 'brick' || kind === 'roof' || kind === 'wood' ? 1.3 : kind === 'metal' ? 0.8 : kind === 'asphalt' ? 0.5 : 0.9;
    set = buildTexSet(kind, size, bump);
    cache.set(key, set);
  }
  return set;
}

/** Standard PBR material bound to one of the procedural texture sets. */
export function pbrMat(kind: TexKind, color: number, opts: { rough?: number; metal?: number; emissive?: number; emissiveIntensity?: number; normalScale?: number | [number, number]; side?: THREE.Side; vertexColors?: boolean } = {}): THREE.MeshStandardMaterial {
  const tex = getTex(kind);
  const ns: [number, number] = Array.isArray(opts.normalScale) ? opts.normalScale : [opts.normalScale ?? 1, opts.normalScale ?? 1];
  const m = new THREE.MeshStandardMaterial({
    map: tex.map,
    normalMap: tex.normalMap,
    roughnessMap: tex.orm,
    metalnessMap: tex.orm,
    color,
    roughness: opts.rough ?? 1,
    metalness: opts.metal ?? 1,
    normalScale: new THREE.Vector2(ns[0], ns[1]),
    emissive: opts.emissive ?? 0x000000,
    emissiveIntensity: opts.emissiveIntensity ?? 0,
    side: opts.side ?? THREE.FrontSide,
    vertexColors: opts.vertexColors ?? false,
  });
  return m;
}

// ---------------------------------------------------------------------------
// Sprite / decal helper textures (canvas based, no files needed)
// ---------------------------------------------------------------------------
function canvasTex(w: number, h: number, draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void, srgb = true): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  draw(ctx, w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.needsUpdate = true;
  return t;
}

const spriteCache = new Map<string, THREE.Texture>();

export function softDotTexture(): THREE.Texture {
  let t = spriteCache.get('dot');
  if (!t) {
    t = canvasTex(64, 64, (ctx, w) => {
      const g = ctx.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2);
      g.addColorStop(0, 'rgba(255,255,255,1)');
      g.addColorStop(0.35, 'rgba(255,255,255,0.62)');
      g.addColorStop(0.7, 'rgba(255,255,255,0.16)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, w);
    });
    spriteCache.set('dot', t);
  }
  return t;
}

export function smokePuffTexture(): THREE.Texture {
  let t = spriteCache.get('smoke');
  if (!t) {
    t = canvasTex(128, 128, (ctx, w) => {
      const rng = (i: number) => hash2(i, 7, 3);
      for (let i = 0; i < 26; i++) {
        const a = rng(i) * Math.PI * 2;
        const d = (0.1 + rng(i + 50) * 0.24) * w;
        const x = w / 2 + Math.cos(a) * d;
        const y = w / 2 + Math.sin(a) * d;
        const r = (0.16 + rng(i + 90) * 0.2) * w;
        const g = ctx.createRadialGradient(x, y, 0, x, y, r);
        g.addColorStop(0, 'rgba(255,255,255,0.22)');
        g.addColorStop(0.6, 'rgba(255,255,255,0.09)');
        g.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
      }
      // fade edges to keep a clean round silhouette
      const edge = ctx.createRadialGradient(w / 2, w / 2, w * 0.28, w / 2, w / 2, w * 0.5);
      edge.addColorStop(0, 'rgba(0,0,0,0)');
      edge.addColorStop(1, 'rgba(0,0,0,0.55)');
      ctx.globalCompositeOperation = 'destination-out';
      ctx.fillStyle = edge;
      ctx.fillRect(0, 0, w, w);
      ctx.globalCompositeOperation = 'source-over';
    });
    spriteCache.set('smoke', t);
  }
  return t;
}

export function bloodSplatTexture(): THREE.Texture {
  let t = spriteCache.get('blood');
  if (!t) {
    t = canvasTex(256, 256, (ctx, w) => {
      ctx.clearRect(0, 0, w, w);
      const rng = (i: number) => hash2(i, 13, 29);
      // central pool
      const cx = w / 2;
      const cy = w / 2;
      ctx.fillStyle = 'rgba(74, 6, 6, 0.92)';
      ctx.beginPath();
      for (let i = 0; i <= 40; i++) {
        const a = (i / 40) * Math.PI * 2;
        const r = w * (0.2 + rng(i) * 0.1 + 0.05 * Math.sin(a * 3));
        const x = cx + Math.cos(a) * r;
        const y = cy + Math.sin(a) * r * 0.82;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.fill();
      // droplets
      for (let i = 0; i < 46; i++) {
        const a = rng(i + 100) * Math.PI * 2;
        const d = w * (0.24 + rng(i + 200) * 0.2);
        const r = w * (0.008 + rng(i + 300) * 0.028) * (1.2 - d / (w * 0.75));
        ctx.fillStyle = `rgba(${60 + rng(i + 400) * 30 | 0}, 5, 5, ${0.6 + rng(i + 500) * 0.3})`;
        ctx.beginPath();
        ctx.arc(cx + Math.cos(a) * d, cy + Math.sin(a) * d * 0.82, Math.max(1.2, r), 0, Math.PI * 2);
        ctx.fill();
      }
      // dark dried edges inside the pool
      const g = ctx.createRadialGradient(cx, cy, w * 0.04, cx, cy, w * 0.3);
      g.addColorStop(0, 'rgba(120, 14, 12, 0.35)');
      g.addColorStop(0.7, 'rgba(40, 2, 2, 0.1)');
      g.addColorStop(1, 'rgba(0,0,0,0.25)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(cx, cy, w * 0.3, 0, Math.PI * 2);
      ctx.fill();
    });
    spriteCache.set('blood', t);
  }
  return t;
}

/** Lit shop interior seen through a window (used as albedo + emissive map). */
export function windowInteriorTexture(): THREE.Texture {
  let t = spriteCache.get('interior');
  if (!t) {
    t = canvasTex(256, 256, (ctx, w, h) => {
      const g = ctx.createLinearGradient(0, 0, 0, h);
      g.addColorStop(0, '#8fd8e4');
      g.addColorStop(0.42, '#58b2c6');
      g.addColorStop(1, '#1c4e5e');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
      // shelves
      ctx.fillStyle = 'rgba(8, 28, 36, 0.6)';
      for (let i = 0; i < 4; i++) ctx.fillRect(0, 78 + i * 46, w, 7);
      // goods
      const cols = ['#f2e2b0', '#d97a4a', '#7fd08a', '#e8c95a', '#c05a5a', '#e8eef0'];
      for (let i = 0; i < 64; i++) {
        const s = (k: number) => hash2(i, k, 77);
        const row = Math.floor(s(1) * 4);
        const x = s(2) * (w - 20);
        const bh = 12 + s(3) * 24;
        const bw = 7 + s(4) * 13;
        ctx.globalAlpha = 0.5 + s(6) * 0.35;
        ctx.fillStyle = cols[Math.floor(s(5) * cols.length)];
        ctx.fillRect(x, 78 + row * 46 - bh, bw, bh);
      }
      ctx.globalAlpha = 1;
      // shelf uprights
      ctx.fillStyle = 'rgba(6, 20, 26, 0.8)';
      for (let i = 0; i <= 3; i++) ctx.fillRect(i * (w / 3) - 3, 46, 6, h - 46);
      // ceiling shadow + floor fog
      const top = ctx.createLinearGradient(0, 0, 0, 72);
      top.addColorStop(0, 'rgba(5, 16, 22, 0.9)');
      top.addColorStop(1, 'rgba(5, 16, 22, 0)');
      ctx.fillStyle = top;
      ctx.fillRect(0, 0, w, 72);
      const bot = ctx.createLinearGradient(0, h - 46, 0, h);
      bot.addColorStop(0, 'rgba(6, 22, 28, 0)');
      bot.addColorStop(1, 'rgba(6, 22, 28, 0.88)');
      ctx.fillStyle = bot;
      ctx.fillRect(0, h - 46, w, 46);
      // hanging lights
      for (const lx of [w * 0.22, w * 0.74]) {
        const lg = ctx.createRadialGradient(lx, 30, 0, lx, 30, 34);
        lg.addColorStop(0, 'rgba(255, 250, 232, 0.95)');
        lg.addColorStop(1, 'rgba(255, 250, 232, 0)');
        ctx.fillStyle = lg;
        ctx.fillRect(lx - 34, 0, 68, 64);
      }
    });
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
    spriteCache.set('interior', t);
  }
  return t;
}

export function potholeTexture(): THREE.Texture {
  let t = spriteCache.get('pothole');
  if (!t) {
    t = canvasTex(256, 256, (ctx, w) => {
      ctx.clearRect(0, 0, w, w);
      const rng = (i: number) => hash2(i, 3, 71);
      const cx = w / 2;
      const cy = w / 2;
      ctx.fillStyle = 'rgba(6, 7, 9, 0.88)';
      ctx.beginPath();
      for (let i = 0; i <= 36; i++) {
        const a = (i / 36) * Math.PI * 2;
        const r = w * (0.26 + rng(i) * 0.14);
        const x = cx + Math.cos(a) * r;
        const y = cy + Math.sin(a) * r * 0.7;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = 'rgba(150, 146, 136, 0.45)';
      ctx.lineWidth = 5;
      ctx.setLineDash([22, 14, 8, 12]);
      ctx.stroke();
    });
    spriteCache.set('pothole', t);
  }
  return t;
}

export function tireTrackTexture(): THREE.Texture {
  let t = spriteCache.get('tire');
  if (!t) {
    t = canvasTex(128, 512, (ctx, w, h) => {
      ctx.clearRect(0, 0, w, h);
      const rng = (i: number) => hash2(i, 5, 91);
      for (let y = 0; y < h; y += 2) {
        const a = 0.1 + rng(y) * 0.22 * Math.sin((y / h) * Math.PI);
        ctx.fillStyle = `rgba(5, 5, 6, ${a})`;
        ctx.fillRect(w * 0.12, y, w * 0.3, 2);
        ctx.fillRect(w * 0.58, y, w * 0.3, 2);
      }
    });
    spriteCache.set('tire', t);
  }
  return t;
}

export function flameTexture(): THREE.Texture {
  let t = spriteCache.get('flame');
  if (!t) {
    t = canvasTex(128, 128, (ctx, w, h) => {
      const g = ctx.createRadialGradient(w / 2, h * 0.62, 2, w / 2, h * 0.55, w * 0.46);
      g.addColorStop(0, 'rgba(255,255,225,1)');
      g.addColorStop(0.22, 'rgba(255,214,110,0.95)');
      g.addColorStop(0.5, 'rgba(255,120,25,0.6)');
      g.addColorStop(1, 'rgba(120,20,0,0)');
      ctx.fillStyle = g;
      // teardrop
      ctx.beginPath();
      ctx.moveTo(w / 2, h * 0.04);
      ctx.bezierCurveTo(w * 0.86, h * 0.42, w * 0.9, h * 0.9, w / 2, h * 0.94);
      ctx.bezierCurveTo(w * 0.1, h * 0.9, w * 0.14, h * 0.42, w / 2, h * 0.04);
      ctx.fill();
    });
    spriteCache.set('flame', t);
  }
  return t;
}

/** Linear gradient used by volumetric light cones (bright at top, fades down). */
export function shaftTexture(): THREE.Texture {
  let t = spriteCache.get('shaft');
  if (!t) {
    t = canvasTex(64, 256, (ctx, w, h) => {
      const g = ctx.createLinearGradient(0, 0, 0, h);
      g.addColorStop(0, 'rgba(255,255,255,0.95)');
      g.addColorStop(0.16, 'rgba(255,255,255,0.6)');
      g.addColorStop(0.55, 'rgba(255,255,255,0.2)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
      // soften the sides
      ctx.globalCompositeOperation = 'destination-in';
      const s = ctx.createLinearGradient(0, 0, w, 0);
      s.addColorStop(0, 'rgba(0,0,0,0)');
      s.addColorStop(0.3, 'rgba(0,0,0,0.85)');
      s.addColorStop(0.5, 'rgba(0,0,0,1)');
      s.addColorStop(0.7, 'rgba(0,0,0,0.85)');
      s.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = s;
      ctx.fillRect(0, 0, w, h);
    });
    spriteCache.set('shaft', t);
  }
  return t;
}
