import * as THREE from 'three';
import { pbrMat, windowInteriorTexture } from './textures';

export interface Mats {
  asphalt: THREE.MeshStandardMaterial;
  concrete: THREE.MeshStandardMaterial;
  concreteDark: THREE.MeshStandardMaterial;
  brick: THREE.MeshStandardMaterial;
  wood: THREE.MeshStandardMaterial;
  woodDark: THREE.MeshStandardMaterial;
  siding: THREE.MeshStandardMaterial;
  metal: THREE.MeshStandardMaterial;
  metalDark: THREE.MeshStandardMaterial;
  rust: THREE.MeshStandardMaterial;
  bark: THREE.MeshStandardMaterial;
  dirt: THREE.MeshStandardMaterial;
  roof: THREE.MeshStandardMaterial;
  glass: THREE.MeshStandardMaterial;
  glassLit: THREE.MeshStandardMaterial;
  glassCool: THREE.MeshStandardMaterial;
  tire: THREE.MeshStandardMaterial;
  plastic: THREE.MeshStandardMaterial;
  foliageA: THREE.MeshStandardMaterial;
  foliageB: THREE.MeshStandardMaterial;
  foliageC: THREE.MeshStandardMaterial;
  rock: THREE.MeshStandardMaterial;
  lampOn: THREE.MeshStandardMaterial;
  lampDead: THREE.MeshStandardMaterial;
  headOn: THREE.MeshStandardMaterial;
  headOff: THREE.MeshStandardMaterial;
  tailOn: THREE.MeshStandardMaterial;
  tailOff: THREE.MeshStandardMaterial;
  lineYellow: THREE.MeshStandardMaterial;
  lineWhite: THREE.MeshStandardMaterial;
  awningRed: THREE.MeshStandardMaterial;
  awningCream: THREE.MeshStandardMaterial;
  sandbag: THREE.MeshStandardMaterial;
  vendingGlow: THREE.MeshStandardMaterial;
}

export function createMats(): Mats {
  const std = (color: number, rough: number, metal = 0, extra: THREE.MeshStandardMaterialParameters = {}) =>
    new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal, ...extra });

  const interior = windowInteriorTexture();
  return {
    asphalt: pbrMat('asphalt', 0xffffff, { normalScale: [0.5, 0.5] }),
    concrete: pbrMat('concrete', 0xd9d6cf, { normalScale: [0.9, 0.9] }),
    concreteDark: pbrMat('concrete', 0x8d8a84, { normalScale: [1.0, 1.0] }),
    brick: pbrMat('brick', 0xe2d0c4, { normalScale: [1.25, 1.25] }),
    wood: pbrMat('wood', 0xd6bfa2),
    woodDark: pbrMat('wood', 0x7d6048),
    siding: pbrMat('siding', 0xffffff),
    metal: pbrMat('metal', 0xbcc2ca, { normalScale: [0.9, 0.9] }),
    metalDark: pbrMat('metal', 0x474d55, { normalScale: [1.0, 1.0] }),
    rust: pbrMat('metal', 0xc27a4a, { normalScale: [1.1, 1.1] }),
    bark: pbrMat('bark', 0xc4b6a2, { normalScale: [1.4, 1.4] }),
    dirt: pbrMat('dirt', 0xcdb79d),
    roof: pbrMat('roof', 0xd8dde6, { normalScale: [1.3, 1.3] }),
    glass: std(0x0d161d, 0.1, 0.65),
    glassLit: std(0x1b0e05, 0.45, 0, { emissive: 0xffa64a, emissiveIntensity: 0.95 }),
    glassCool: std(0x9aa4a8, 0.22, 0.25, { map: interior, emissive: 0xffffff, emissiveMap: interior, emissiveIntensity: 0.6 }),
    tire: std(0x0b0b0d, 0.95, 0),
    plastic: std(0x15181b, 0.62, 0.1),
    foliageA: std(0x2a4226, 0.88, 0, { flatShading: true }),
    foliageB: std(0x36522c, 0.86, 0, { flatShading: true }),
    foliageC: std(0x1f3420, 0.9, 0, { flatShading: true }),
    rock: pbrMat('concrete', 0x7c7f80, { normalScale: [1.3, 1.3] }),
    lampOn: std(0x050505, 0.4, 0, { emissive: 0xffc47a, emissiveIntensity: 6.5 }),
    lampDead: std(0x2c3238, 0.35, 0.4),
    headOn: std(0x0a0a0a, 0.3, 0, { emissive: 0xffe6b8, emissiveIntensity: 7.0 }),
    headOff: std(0x8f9499, 0.2, 0.6, { emissive: 0x3a3a30, emissiveIntensity: 0.25 }),
    tailOn: std(0x150000, 0.35, 0, { emissive: 0xff2a12, emissiveIntensity: 3.2 }),
    tailOff: std(0x4a0a08, 0.35, 0.1),
    lineYellow: std(0xb48a28, 0.78, 0),
    lineWhite: std(0xb9bcbd, 0.8, 0),
    awningRed: std(0x7e2f24, 0.82, 0, { flatShading: true }),
    awningCream: std(0xb2a488, 0.82, 0, { flatShading: true }),
    sandbag: pbrMat('concrete', 0x9a8a6a, { normalScale: [1.5, 1.5] }),
    vendingGlow: std(0x0a1418, 0.3, 0, { emissive: 0x5fbcd4, emissiveIntensity: 0.7 }),
  };
}

/** Creates a glowing billboard sprite (fake bloom for lamps, fires, headlights). */
export function glowSprite(color: number, size: number, opacity = 0.55, tex?: THREE.Texture): THREE.Sprite {
  const mat = new THREE.SpriteMaterial({
    map: tex ?? null,
    color,
    transparent: true,
    opacity,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    fog: true,
  });
  if (!tex) {
    mat.map = glowFallback();
  }
  const s = new THREE.Sprite(mat);
  s.scale.setScalar(size);
  return s;
}

let fallbackTex: THREE.Texture | null = null;
function glowFallback(): THREE.Texture {
  if (!fallbackTex) {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const ctx = c.getContext('2d')!;
    const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.3, 'rgba(255,255,255,0.55)');
    g.addColorStop(0.65, 'rgba(255,255,255,0.14)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);
    fallbackTex = new THREE.CanvasTexture(c);
    fallbackTex.colorSpace = THREE.SRGBColorSpace;
  }
  return fallbackTex;
}
