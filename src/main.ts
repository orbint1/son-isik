import './style.css';
import * as THREE from 'three';
import { buildWorld, type World } from './world';
import { Effects } from './effects';
import { PostFX } from './postfx';
import { AudioSys } from './audio';
import { ZombieManager, type Zombie, type ZombieKind } from './zombies';
import { raycastSolids, resolveCircle, isFree, type Quality } from './core';
import { setTextureAnisotropy, softDotTexture } from './textures';
import { cylGeo } from './geo';
import { clamp, damp, lerp } from './rng';

// ============================================================================
// Helpers & settings
// ============================================================================
const $id = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

const params = new URLSearchParams(location.search);
const isTouchDevice = typeof window !== 'undefined' && ('ontouchstart' in window || navigator.maxTouchPoints > 0 || matchMedia('(pointer: coarse)').matches);
const isMobile = params.get('mobile') === '1' || (isTouchDevice && params.get('mobile') !== '0');

// ---- mobile button layout state ----
const LAYOUT_KEY = 'son-isik-mobile-layout-v1';
let layoutEditing = false;
let btnSizePct = 100;
let btnOpacityPct = 100;
interface BtnPos { x: number; y: number; }
const btnPositions: Record<string, BtnPos> = {};
const BTN_IDS = ['btn-pause', 'joy-zone', 'btn-reload', 'btn-sprint', 'btn-action', 'btn-fire'];
function defaultBtnPos(id: string): BtnPos {
  const w = window.innerWidth; const h = window.innerHeight;
  // defaults: pause top-right, joystick bottom-left, buttons bottom-right column
  if (id === 'btn-pause') return { x: w - 110, y: 10 };
  if (id === 'joy-zone') return { x: 0, y: h - 220 };
  // stack on right
  const idx = ['btn-reload','btn-sprint','btn-action','btn-fire'].indexOf(id);
  return { x: w - 120, y: h - 260 + idx * 52 };
}
function loadLayout(): void {
  try {
    const raw = localStorage.getItem(LAYOUT_KEY);
    if (raw) {
      const p = JSON.parse(raw);
      if (p && typeof p === 'object') {
        if (typeof p.size === 'number') btnSizePct = Math.max(70, Math.min(150, p.size));
        if (typeof p.opacity === 'number') btnOpacityPct = Math.max(20, Math.min(100, p.opacity));
        if (p.pos && typeof p.pos === 'object') {
          for (const id of BTN_IDS) {
            const v = p.pos[id];
            if (v && typeof v.x === 'number' && typeof v.y === 'number') btnPositions[id] = { x: v.x, y: v.y };
          }
        }
      }
    }
  } catch { /* ignore */ }
  for (const id of BTN_IDS) {
    if (!btnPositions[id]) btnPositions[id] = defaultBtnPos(id);
  }
}
function saveLayout(): void {
  try {
    const pos: Record<string, BtnPos> = {};
    for (const id of BTN_IDS) pos[id] = btnPositions[id];
    localStorage.setItem(LAYOUT_KEY, JSON.stringify({ size: btnSizePct, opacity: btnOpacityPct, pos }));
  } catch { /* ignore */ }
}
loadLayout();

interface Settings {
  volume: number;
  sens: number;
  quality: Quality;
  motionBlur: number; // 0..3 (0 off,1 az,2 orta,3 cok)
}

const SETTINGS_KEY = 'son-isik-settings-v1';
const defaultSettings: Settings = {
  volume: 80,
  sens: 100,
  quality: isMobile ? 'medium' : 'high',
  motionBlur: isMobile ? 0 : 3,
};
const settings: Settings = { ...defaultSettings };
try {
  const raw = localStorage.getItem(SETTINGS_KEY);
  if (raw) {
    const p = JSON.parse(raw) as Partial<Settings>;
    if (typeof p.volume === 'number') settings.volume = clamp(p.volume, 0, 100);
    if (typeof p.sens === 'number') settings.sens = clamp(p.sens, 20, 300);
    if (p.quality === 'low' || p.quality === 'medium' || p.quality === 'high') settings.quality = p.quality;
    if (typeof p.motionBlur === 'boolean') settings.motionBlur = p.motionBlur ? 2 : 0;
    else if (typeof p.motionBlur === 'number') settings.motionBlur = Math.max(0, Math.min(3, Math.round(p.motionBlur)));
  }
} catch {
  /* ignore corrupt storage */
}
function saveSettings(): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    /* storage may be unavailable (private mode) */
  }
}

// ============================================================================
// DOM
// ============================================================================
const app = $id<HTMLDivElement>('app');
const canvas = $id<HTMLCanvasElement>('game');
const hud = $id<HTMLDivElement>('hud');
const hpFill = $id<HTMLDivElement>('hp-fill');
const hpNum = $id<HTMLSpanElement>('hp-num');
const hpBox = hpFill.closest('.hp-box') as HTMLDivElement;
const levelNum = $id<HTMLSpanElement>('level-num');
const xpFill = $id<HTMLDivElement>('xp-fill');
const killNum = $id<HTMLSpanElement>('kill-num');
const ammoMag = $id<HTMLSpanElement>('ammo-mag');
const ammoRes = $id<HTMLSpanElement>('ammo-res');
const reloadHint = $id<HTMLDivElement>('reload-hint');
const crosshair = $id<HTMLDivElement>('crosshair');
const hitmarker = $id<HTMLDivElement>('hitmarker');
const announceEl = $id<HTMLDivElement>('announce');
const hintEl = $id<HTMLDivElement>('hint');
const hurtEl = $id<HTMLDivElement>('hurt');
const vignetteEl = $id<HTMLDivElement>('vignette');
const mobileControls = $id<HTMLDivElement>('mobile-controls');
const joyZone = $id<HTMLDivElement>('joy-zone');
const joyBase = $id<HTMLDivElement>('joy-base');
const joyKnob = $id<HTMLDivElement>('joy-knob');
const btnFire = $id<HTMLButtonElement>('btn-fire');
const btnReload = $id<HTMLButtonElement>('btn-reload');
const btnSprint = $id<HTMLButtonElement>('btn-sprint');
const btnAction = $id<HTMLButtonElement>('btn-action');
const actionLabel = $id<HTMLSpanElement>('action-label');
const btnPause = $id<HTMLButtonElement>('btn-pause');
const hungerFill = $id<HTMLDivElement>('hunger-fill');
const thirstFill = $id<HTMLDivElement>('thirst-fill');
const invFoodEl = $id<HTMLSpanElement>('inv-food');
const invWaterEl = $id<HTMLSpanElement>('inv-water');
const invMedEl = $id<HTMLSpanElement>('inv-med');
const menuEl = $id<HTMLDivElement>('menu');
const menuMain = $id<HTMLDivElement>('menu-main');
const pauseEl = $id<HTMLDivElement>('pause');
const deathEl = $id<HTMLDivElement>('death');
const loadingEl = $id<HTMLDivElement>('loading');
const loadingFill = $id<HTMLDivElement>('loading-fill');
const loadingText = $id<HTMLDivElement>('loading-text');
const btnStart = $id<HTMLButtonElement>('btn-start');
const btnSettings = $id<HTMLButtonElement>('btn-settings');
const btnSettingsBack = $id<HTMLButtonElement>('btn-settings-back');
const btnResume = $id<HTMLButtonElement>('btn-resume');
const btnQuit = $id<HTMLButtonElement>('btn-quit');
const btnRestart = $id<HTMLButtonElement>('btn-restart');
const btnDeathMenu = $id<HTMLButtonElement>('btn-death-menu');
const setVolume = $id<HTMLInputElement>('set-volume');
const setVolumeVal = $id<HTMLSpanElement>('set-volume-val');
const setSens = $id<HTMLInputElement>('set-sens');
const setSensVal = $id<HTMLSpanElement>('set-sens-val');
const setQualityEl = $id<HTMLDivElement>('set-quality');
const setMbLevel = $id<HTMLDivElement>('set-mb-level');
const settingsEl = $id<HTMLDivElement>('settings');
const btnPauseSettings = $id<HTMLButtonElement>('btn-pause-settings');
const mobileBtnSettings = $id<HTMLDivElement>('mobile-btn-settings');
const btnEditLayout = $id<HTMLButtonElement>('btn-edit-layout');
const setBtnSize = $id<HTMLInputElement>('set-btn-size');
const setBtnSizeVal = $id<HTMLSpanElement>('set-btn-size-val');
const setBtnOpacity = $id<HTMLInputElement>('set-btn-opacity');
const setBtnOpacityVal = $id<HTMLSpanElement>('set-btn-opacity-val');
const btnResetLayout = $id<HTMLButtonElement>('btn-reset-layout');
const pauseTip = $id<HTMLParagraphElement>('pause-tip');
const deathLevel = $id<HTMLSpanElement>('death-level');
const deathXp = $id<HTMLSpanElement>('death-xp');
const deathWave = $id<HTMLSpanElement>('death-wave');
const deathKills = $id<HTMLSpanElement>('death-kills');

if (isMobile) app.classList.add('mobile');
vignetteEl.classList.toggle('hidden', settings.quality === 'low');

// ============================================================================
// Renderer / scene / camera
// ============================================================================
type State = 'loading' | 'menu' | 'playing' | 'paused' | 'dead';
let state: State = 'loading';

let viewW = window.innerWidth;
let viewH = window.innerHeight;

const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', stencil: false, alpha: false });
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.22;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.enabled = settings.quality !== 'low';
renderer.shadowMap.type = THREE.PCFShadowMap;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(72, viewW / viewH, 0.05, 190);
camera.rotation.order = 'YXZ';
scene.add(camera);

setTextureAnisotropy(Math.min(4, renderer.capabilities.getMaxAnisotropy()));

// world + effects + audio + post + zombies
const world: World = buildWorld(scene, settings.quality);
const effects = new Effects(scene, world.heightAt);
effects.setQuality(settings.quality);
const audio = new AudioSys();
audio.setVolume(settings.volume / 100);
const post = new PostFX(renderer);

// ============================================================================
// Game state
// ============================================================================
const START = { x: 0.4, z: 7.2, yaw: 0, pitch: -0.02 };

const player = {
  x: START.x,
  y: 0,
  z: START.z,
  yaw: START.yaw,
  pitch: START.pitch,
  hp: 100,
  maxHp: 100,
  hunger: 100,
  thirst: 100,
  radius: 0.4,
  eye: 1.68,
  bobT: 0,
  bob: 0,
  speed: 0,
  sprint: 0,
  stepDist: 0,
  alive: true,
};

const inv = { food: 0, water: 0, med: 0 };

const weapon = {
  mag: 12,
  magSize: 12,
  reserve: 60,
  maxReserve: 120,
  fireCd: 0,
  fireRate: 0.27,
  reloadT: 0,
  reloading: false,
  reloadTime: 1.5,
  meleeCd: 0,
  meleeT: 0,
  meleeHitT: -1,
  kick: 0,
  triggerHeld: false,
  triggerPressed: false,
  autoReloadT: -1,
};

const game = {
  time: 0,
  runTime: 0,
  xp: 0,
  totalXp: 0,
  level: 1,
  kills: 0,
  deathT: 0,
  deathShown: false,
  bestLevel: 1,
  nightsSurvived: 0,
  hitmarkerT: 0,
  hurtFlash: 0,
  shake: 0,
  shakeT: 0,
};
try {
  game.bestLevel = parseInt(localStorage.getItem('son-isik-best-level') || '1', 10) || 1;
} catch {
  game.bestLevel = 1;
}

// ============================================================================
// XP / level constants (single source of truth)
// ============================================================================
const XP_WALKER = 10;
const XP_RUNNER = 15;
const XP_BRUTE = 35;
const XP_HEADSHOT = 5;
const XP_PICKUP = 2;
const XP_NIGHT = 25;
const NIGHT_LENGTH = 120;
const XP_BASE = 80;
const XP_PER_LEVEL = 60;
function xpToNext(level: number): number {
  return XP_BASE + (level - 1) * XP_PER_LEVEL;
}


const zombies = new ZombieManager(
  scene,
  effects,
  audio,
  {
    onKill: (z, head) => {
      game.kills++;
      const base = z.kind === 'walker' ? XP_WALKER : z.kind === 'runner' ? XP_RUNNER : XP_BRUTE;
      addXp(base + (head ? XP_HEADSHOT : 0));
      maybeDrop(z);
    },
    onGroan: (z, vol) => audio.groan(z.kind, vol),
    onDeathSound: () => {},
  },
  settings.quality !== 'low'
) ;

// ============================================================================
// Viewmodel (pistol + knife) parented to the camera
// ============================================================================
const gunMetal = new THREE.MeshStandardMaterial({ color: 0x3c424b, roughness: 0.36, metalness: 0.8 });
const gunPolymer = new THREE.MeshStandardMaterial({ color: 0x1d2026, roughness: 0.7, metalness: 0.05 });
// faint cool fill light so the weapon always reads against the night
const viewLight = new THREE.PointLight(0xc2d4ea, 1.5, 3.4, 2);
viewLight.position.set(0.18, 0.12, 0.08);
camera.add(viewLight);
const bladeMat = new THREE.MeshStandardMaterial({ color: 0xc4c9d0, roughness: 0.22, metalness: 0.95 });
const woodGrip = new THREE.MeshStandardMaterial({ color: 0x5a3a24, roughness: 0.65, metalness: 0.05 });

function part(parent: THREE.Object3D, geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.rotation.set(rx, ry, rz);
  parent.add(m);
  return m;
}

const gunGroup = new THREE.Group();
const gunBase = new THREE.Vector3(0.235, -0.215, -0.44);
gunGroup.position.copy(gunBase);
camera.add(gunGroup);
{
  // slide
  part(gunGroup, new THREE.BoxGeometry(0.04, 0.046, 0.245), gunMetal, 0, 0.034, -0.075);
  part(gunGroup, new THREE.BoxGeometry(0.043, 0.012, 0.03), gunMetal, 0, 0.06, 0.03);
  part(gunGroup, new THREE.BoxGeometry(0.009, 0.015, 0.014), gunMetal, 0, 0.066, -0.188);
  for (let i = 0; i < 4; i++) part(gunGroup, new THREE.BoxGeometry(0.042, 0.034, 0.006), gunPolymer, 0, 0.032, 0.022 + i * 0.012);
  // barrel + muzzle
  part(gunGroup, cylGeo(0.011, 0.011, 0.06, 10), gunMetal, 0, 0.036, -0.21, Math.PI / 2, 0, 0);
  part(gunGroup, new THREE.BoxGeometry(0.03, 0.024, 0.035), gunPolymer, 0, 0.018, -0.2);
  // frame, trigger guard, trigger
  part(gunGroup, new THREE.BoxGeometry(0.038, 0.032, 0.15), gunPolymer, 0, 0.0, -0.035);
  part(gunGroup, new THREE.BoxGeometry(0.034, 0.008, 0.075), gunPolymer, 0, -0.045, -0.012);
  part(gunGroup, new THREE.BoxGeometry(0.008, 0.026, 0.012), gunMetal, 0, -0.028, -0.005, 0.3, 0, 0);
  // grip
  part(gunGroup, new THREE.BoxGeometry(0.04, 0.13, 0.062), woodGrip, 0, -0.088, 0.036, 0.24, 0, 0);
  part(gunGroup, new THREE.BoxGeometry(0.044, 0.02, 0.068), gunMetal, 0, -0.155, 0.052, 0.24, 0, 0);
  // front sight rail hint
  part(gunGroup, new THREE.BoxGeometry(0.02, 0.008, 0.16), gunPolymer, 0, 0.014, -0.14);
}
const gunMag = part(gunGroup, new THREE.BoxGeometry(0.032, 0.115, 0.05), gunMetal, 0, -0.1, 0.03, 0.24, 0, 0);
const muzzleObj = new THREE.Object3D();
muzzleObj.position.set(0, 0.036, -0.25);
gunGroup.add(muzzleObj);
gunGroup.traverse((o) => {
  if ((o as THREE.Mesh).isMesh) {
    o.frustumCulled = false;
    o.renderOrder = 10;
  }
});

const knifeGroup = new THREE.Group();
knifeGroup.visible = false;
camera.add(knifeGroup);
part(knifeGroup, new THREE.BoxGeometry(0.03, 0.05, 0.12), woodGrip, 0, 0, 0.03);
part(knifeGroup, new THREE.BoxGeometry(0.075, 0.018, 0.022), gunMetal, 0, 0, -0.035);
part(knifeGroup, new THREE.BoxGeometry(0.012, 0.038, 0.25), bladeMat, 0, 0.004, -0.17);
part(knifeGroup, cylGeo(0.001, 0.026, 0.07, 4), bladeMat, 0, 0.004, -0.33, -Math.PI / 2, 0, 0);
knifeGroup.traverse((o) => {
  if ((o as THREE.Mesh).isMesh) {
    o.frustumCulled = false;
    o.renderOrder = 10;
  }
});

// short-lived light for the muzzle flash
const muzzleLight = new THREE.PointLight(0xffc47a, 0, 11, 2);
scene.add(muzzleLight);
let muzzleLightT = 0;

// ============================================================================
// Pickups
// ============================================================================
type PickupKind = 'ammo' | 'med' | 'food' | 'water';
interface Pickup {
  kind: PickupKind;
  group: THREE.Group;
  x: number;
  z: number;
  t: number;
}
const pickups: Pickup[] = [];
const pickupAmmoMat = new THREE.MeshStandardMaterial({ color: 0x4a5a38, roughness: 0.55, metalness: 0.45 });
const pickupMedMat = new THREE.MeshStandardMaterial({ color: 0xd6d8d2, roughness: 0.6, metalness: 0.05 });
const pickupStripeMat = new THREE.MeshStandardMaterial({ color: 0x2a2205, emissive: 0xffc040, emissiveIntensity: 1.3, roughness: 0.5 });
const pickupCrossMat = new THREE.MeshStandardMaterial({ color: 0x300505, emissive: 0xff3a2a, emissiveIntensity: 1.5, roughness: 0.5 });
const pickupGlowMat = new THREE.SpriteMaterial({ map: softDotTexture(), color: 0xffd27a, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false });

function spawnPickup(kind: PickupKind, x: number, z: number): void {
  // keep pickups out of walls
  const p = { x, z };
  resolveCircle(p, 0.5, world.colliders);
  const g = new THREE.Group();
  if (kind === 'ammo') {
    part(g, new THREE.BoxGeometry(0.36, 0.2, 0.24), pickupAmmoMat, 0, 0, 0);
    part(g, new THREE.BoxGeometry(0.38, 0.035, 0.26), pickupStripeMat, 0, 0.03, 0);
    part(g, new THREE.BoxGeometry(0.38, 0.035, 0.26), pickupStripeMat, 0, -0.045, 0);
    part(g, new THREE.BoxGeometry(0.05, 0.05, 0.06), gunMetal, 0, 0.12, 0);
  } else if (kind === 'med') {
    part(g, new THREE.BoxGeometry(0.34, 0.25, 0.22), pickupMedMat, 0, 0, 0);
    part(g, new THREE.BoxGeometry(0.2, 0.06, 0.012), pickupCrossMat, 0, 0, 0.115);
    part(g, new THREE.BoxGeometry(0.06, 0.2, 0.012), pickupCrossMat, 0, 0, 0.115);
    part(g, new THREE.BoxGeometry(0.012, 0.06, 0.2), pickupCrossMat, 0.175, 0, 0);
    part(g, new THREE.BoxGeometry(0.012, 0.2, 0.06), pickupCrossMat, 0.175, 0, 0);
  } else if (kind === 'food') {
    part(g, new THREE.BoxGeometry(0.3, 0.2, 0.2), new THREE.MeshStandardMaterial({ color: 0x8a5a2a, roughness: 0.7 }), 0, 0, 0);
    part(g, new THREE.BoxGeometry(0.32, 0.05, 0.22), new THREE.MeshStandardMaterial({ color: 0x5a3a1a, roughness: 0.8 }), 0, 0.12, 0);
  } else {
    part(g, new THREE.CylinderGeometry(0.12, 0.12, 0.3, 10), new THREE.MeshStandardMaterial({ color: 0x3a6a8a, roughness: 0.4, metalness: 0.3 }), 0, 0, 0);
    part(g, new THREE.CylinderGeometry(0.1, 0.1, 0.05, 10), new THREE.MeshStandardMaterial({ color: 0x88b8d0, roughness: 0.3 }), 0, 0.18, 0);
  }
  const glow = new THREE.Sprite(pickupGlowMat);
  glow.scale.setScalar(1.5);
  g.add(glow);
  g.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).castShadow = false;
  });
  scene.add(g);
  pickups.push({ kind, group: g, x: p.x, z: p.z, t: 0 });
}

function removePickupAt(i: number): void {
  const p = pickups[i];
  scene.remove(p.group);
  p.group.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh) m.geometry.dispose();
  });
  pickups.splice(i, 1);
}

function clearPickups(): void {
  for (let i = pickups.length - 1; i >= 0; i--) removePickupAt(i);
}

function maybeDrop(z: Zombie): void {
  const r = Math.random();
  if (r < 0.22) {
    spawnPickup('ammo', z.pos.x, z.pos.z);
  } else if (r < 0.32) {
    spawnPickup('med', z.pos.x, z.pos.z);
  } else if (r < 0.44) {
    spawnPickup('food', z.pos.x, z.pos.z);
  } else if (r < 0.56) {
    spawnPickup('water', z.pos.x, z.pos.z);
  }
}

function updatePickups(dt: number, time: number): void {
  for (let i = pickups.length - 1; i >= 0; i--) {
    const p = pickups[i];
    p.t += dt;
    if (p.t > 50) {
      removePickupAt(i);
      continue;
    }
    const gy = world.heightAt(p.x, p.z);
    p.group.position.set(p.x, gy + 0.5 + Math.sin(time * 2.2 + p.x) * 0.08, p.z);
    p.group.rotation.y = time * 1.3 + p.x;
    const dx = player.x - p.x;
    const dz = player.z - p.z;
    if (state === 'playing' && dx * dx + dz * dz < 1.7) {
      if (p.kind === 'ammo') {
        if (weapon.reserve >= weapon.maxReserve) continue;
        weapon.reserve = Math.min(weapon.maxReserve, weapon.reserve + 18);
        audio.pickup(false);
        toast('+18 MERMİ');
        addXp(XP_PICKUP);
      } else if (p.kind === 'med') {
        inv.med++;
        audio.pickup(true);
        toast('+1 İLAÇ');
        addXp(XP_PICKUP);
      } else if (p.kind === 'food') {
        inv.food++;
        audio.pickup(true);
        toast('+1 YİYECEK');
        addXp(XP_PICKUP);
      } else if (p.kind === 'water') {
        inv.water++;
        audio.pickup(true);
        toast('+1 SU');
        addXp(XP_PICKUP);
      }
      removePickupAt(i);
    }
  }
}

// ============================================================================
// Input
// ============================================================================
const keys = new Set<string>();
const joy = { active: false, id: -1, x: 0, y: 0 };
const look = { active: false, id: -1, lastX: 0, lastY: 0 };
const lookSway = { x: 0, y: 0 };
let hintDefault = isMobile
  ? 'Sol joystick: hareket · Sağ ekran: bakış · ATEŞ · ŞARJÖR · BIÇAK'
  : 'WASD hareket · Fare bakış · Sol tık ateş · R şarjör · F / sağ tık bıçak · Shift koş';
let hintT = 0;
let hintPersist = true;

function toast(text: string): void {
  hintEl.textContent = text;
  hintEl.style.opacity = '1';
  hintT = 1.5;
}

function setHintDefault(t: string): void {
  hintDefault = t;
  if (hintT <= 0) hintEl.textContent = t;
}

function requestLock(): void {
  if (isMobile) return;
  try {
    const res = canvas.requestPointerLock() as unknown as Promise<void> | undefined;
    if (res && typeof res.catch === 'function') res.catch(() => {});
  } catch {
    /* pointer lock not available */
  }
}

function isLocked(): boolean {
  return document.pointerLockElement === canvas;
}

window.addEventListener('keydown', (e) => {
  if (e.repeat) {
    if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space', 'ShiftLeft'].includes(e.code)) e.preventDefault();
    return;
  }
  keys.add(e.code);
  if (state !== 'playing') {
    return;
  }
  if (e.code === 'KeyR') startReload();
  else if (e.code === 'KeyF' || e.code === 'KeyV') tryMelee();
  else if (e.code === 'KeyE') useFood();
  else if (e.code === 'KeyQ') useWater();
  else if (e.code === 'KeyH') useMed();
  else if (e.code === 'Escape') {
    // pause handled in the dedicated keydown handler below
  }
  if (['Space', 'Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
});

window.addEventListener('keyup', (e) => {
  keys.delete(e.code);
});

window.addEventListener('blur', () => {
  keys.clear();
  weapon.triggerHeld = false;
  if (!isMobile) {
    joy.active = false;
    joy.x = 0;
    joy.y = 0;
    resetJoystickVisual();
  }
});

canvas.addEventListener('contextmenu', (e) => e.preventDefault());

canvas.addEventListener('mousedown', (e) => {
  if (state !== 'playing' || isMobile) return;
  if (!isLocked()) {
    requestLock();
    return;
  }
  if (e.button === 0) {
    weapon.triggerHeld = true;
    weapon.triggerPressed = true;
  } else if (e.button === 2) {
    tryMelee();
  }
});

window.addEventListener('mouseup', (e) => {
  if (e.button === 0) weapon.triggerHeld = false;
});

document.addEventListener('mousemove', (e) => {
  if (state !== 'playing' || isMobile || !isLocked()) return;
  const k = (settings.sens / 100) * 0.0022;
  player.yaw -= e.movementX * k;
  player.pitch -= e.movementY * k;
  player.pitch = clamp(player.pitch, -1.42, 1.42);
  lookSway.x = clamp(lookSway.x - e.movementX * 0.0014, -0.06, 0.06);
  lookSway.y = clamp(lookSway.y + e.movementY * 0.0014, -0.05, 0.05);
});

document.addEventListener('pointerlockchange', () => {
  if (isLocked()) {
    lookSway.x = 0;
    lookSway.y = 0;
    return;
  }
  if (state === 'playing' && !isMobile) pauseGame();
});

// ---------------------------------------------------------------- touch controls
function resetJoystickVisual(): void {
  joyKnob.style.transform = 'translate(0px, 0px)';
  joyBase.classList.remove('active');
}

function updateJoyFromEvent(e: PointerEvent): void {
  const rect = joyBase.getBoundingClientRect();
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  let dx = e.clientX - cx;
  let dy = e.clientY - cy;
  const maxR = rect.width * 0.36;
  const d = Math.hypot(dx, dy);
  if (d > maxR) {
    dx = (dx / d) * maxR;
    dy = (dy / d) * maxR;
  }
  joy.x = dx / maxR;
  joy.y = dy / maxR;
  // subtle dead zone
  if (Math.hypot(joy.x, joy.y) < 0.12) {
    joy.x = 0;
    joy.y = 0;
  }
  joyKnob.style.transform = `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px)`;
}

joyZone.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  e.stopPropagation();
  if (layoutEditing) {
    startDrag('joy-zone', e);
    return;
  }
  if (state !== 'playing') return;
  if (joy.active) return;
  joy.active = true;
  joy.id = e.pointerId;
  try {
    joyZone.setPointerCapture(e.pointerId);
  } catch {
    /* ignore */
  }
  joyBase.classList.add('active');
  updateJoyFromEvent(e);
});
joyZone.addEventListener('pointermove', (e) => {
  if (!joy.active || e.pointerId !== joy.id) return;
  e.preventDefault();
  updateJoyFromEvent(e);
});
const endJoy = (e: PointerEvent) => {
  if (e.pointerId !== joy.id) return;
  joy.active = false;
  joy.id = -1;
  joy.x = 0;
  joy.y = 0;
  resetJoystickVisual();
};
joyZone.addEventListener('pointerup', endJoy);
joyZone.addEventListener('pointercancel', endJoy);
joyZone.addEventListener('lostpointercapture', endJoy);

canvas.addEventListener('pointerdown', (e) => {
  if (state !== 'playing' || !isMobile || e.pointerType === 'mouse' || layoutEditing) return;
  e.preventDefault();
  e.stopPropagation();
  if (look.active) return;
  if (e.clientX < window.innerWidth * 0.45) return;
  look.active = true;
  look.id = e.pointerId;
  look.lastX = e.clientX;
  look.lastY = e.clientY;
  try {
    canvas.setPointerCapture(e.pointerId);
  } catch {
    /* ignore */
  }
});
canvas.addEventListener('pointermove', (e) => {
  if (!look.active || e.pointerId !== look.id || state !== 'playing') return;
  e.preventDefault();
  const dx = e.clientX - look.lastX;
  const dy = e.clientY - look.lastY;
  look.lastX = e.clientX;
  look.lastY = e.clientY;
  const k = (settings.sens / 100) * 0.0042;
  player.yaw -= dx * k;
  player.pitch -= dy * k;
  player.pitch = clamp(player.pitch, -1.42, 1.42);
  lookSway.x = clamp(lookSway.x - dx * 0.0018, -0.06, 0.06);
  lookSway.y = clamp(lookSway.y + dy * 0.0018, -0.05, 0.05);
});
const endLook = (e: PointerEvent) => {
  if (e.pointerId === look.id) {
    look.active = false;
    look.id = -1;
  }
};
canvas.addEventListener('pointerup', endLook);
canvas.addEventListener('pointercancel', endLook);
canvas.addEventListener('lostpointercapture', endLook);

let firePtr = -1;
btnFire.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  e.stopPropagation();
  if (layoutEditing) { startDrag('btn-fire', e); return; }
  if (state !== 'playing') return;
  if (firePtr !== -1) return;
  firePtr = e.pointerId;
  try { btnFire.setPointerCapture(e.pointerId); } catch { /* ignore */ }
  btnFire.classList.add('active');
  weapon.triggerHeld = true;
  weapon.triggerPressed = true;
});
const endFire = (e: PointerEvent) => {
  if (e.pointerId !== firePtr) return;
  e.preventDefault();
  firePtr = -1;
  btnFire.classList.remove('active');
  weapon.triggerHeld = false;
};
btnFire.addEventListener('pointerup', endFire);
btnFire.addEventListener('pointercancel', endFire);
btnFire.addEventListener('lostpointercapture', endFire);

let reloadPtr = -1;
btnReload.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  e.stopPropagation();
  if (layoutEditing) { startDrag('btn-reload', e); return; }
  if (reloadPtr !== -1) return;
  reloadPtr = e.pointerId;
  try { btnReload.setPointerCapture(e.pointerId); } catch { /* ignore */ }
  btnReload.classList.add('active');
  if (state === 'playing') startReload();
});
const endReload = (e: PointerEvent) => {
  if (e.pointerId !== reloadPtr) return;
  e.preventDefault();
  reloadPtr = -1;
  btnReload.classList.remove('active');
};
btnReload.addEventListener('pointerup', endReload);
btnReload.addEventListener('pointercancel', endReload);
btnReload.addEventListener('lostpointercapture', endReload);

let sprintPtr = -1;
btnSprint.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  e.stopPropagation();
  if (layoutEditing) { startDrag('btn-sprint', e); return; }
  if (sprintPtr !== -1) return;
  sprintPtr = e.pointerId;
  try { btnSprint.setPointerCapture(e.pointerId); } catch { /* ignore */ }
  btnSprint.classList.add('active');
  if (state === 'playing') mobileSprint = true;
});
const endSprint = (e: PointerEvent) => {
  if (e.pointerId !== sprintPtr) return;
  e.preventDefault();
  sprintPtr = -1;
  btnSprint.classList.remove('active');
  mobileSprint = false;
};
btnSprint.addEventListener('pointerup', endSprint);
btnSprint.addEventListener('pointercancel', endSprint);
btnSprint.addEventListener('lostpointercapture', endSprint);

let actionPtr = -1;
btnAction.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  e.stopPropagation();
  if (layoutEditing) { startDrag('btn-action', e); return; }
  if (actionPtr !== -1) return;
  actionPtr = e.pointerId;
  try { btnAction.setPointerCapture(e.pointerId); } catch { /* ignore */ }
  btnAction.classList.add('active');
  if (state === 'playing') doAction();
});
const endAction = (e: PointerEvent) => {
  if (e.pointerId !== actionPtr) return;
  e.preventDefault();
  actionPtr = -1;
  btnAction.classList.remove('active');
};
btnAction.addEventListener('pointerup', endAction);
btnAction.addEventListener('pointercancel', endAction);
btnAction.addEventListener('lostpointercapture', endAction);

let pausePtr = -1;
btnPause.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  e.stopPropagation();
  if (layoutEditing) { startDrag('btn-pause', e); return; }
  if (pausePtr !== -1) return;
  pausePtr = e.pointerId;
  try { btnPause.setPointerCapture(e.pointerId); } catch { /* ignore */ }
  btnPause.classList.add('active');
  if (state === 'playing') pauseGame();
  else if (state === 'paused') resumeGame();
});
const endPause = (e: PointerEvent) => {
  if (e.pointerId !== pausePtr) return;
  e.preventDefault();
  pausePtr = -1;
  btnPause.classList.remove('active');
};
btnPause.addEventListener('pointerup', endPause);
btnPause.addEventListener('pointercancel', endPause);
btnPause.addEventListener('lostpointercapture', endPause);

// iOS / touch safety: prevent default scroll/zoom on game surface only
app.addEventListener('touchstart', (e) => {
  const t = e.target as HTMLElement | null;
  if (!t) return;
  if (t.closest('#mobile-controls')) {
    e.preventDefault();
    return;
  }
  if (t === canvas) e.preventDefault();
}, { passive: false });
app.addEventListener('touchmove', (e) => {
  const t = e.target as HTMLElement | null;
  if (!t) return;
  if (t.closest('#mobile-controls')) {
    e.preventDefault();
    return;
  }
  if (t === canvas) e.preventDefault();
}, { passive: false });

// drag handling for layout editing
let dragId: string | null = null;
let dragOffset = { x: 0, y: 0 };
function startDrag(id: string, e: PointerEvent): void {
  dragId = id;
  const el = document.getElementById(id);
  if (!el) return;
  const rect = el.getBoundingClientRect();
  dragOffset = { x: e.clientX - rect.left, y: e.clientY - rect.top };
  try { el.setPointerCapture(e.pointerId); } catch { /* ignore */ }
}
function onDragMove(e: PointerEvent): void {
  if (!dragId) return;
  const el = document.getElementById(dragId);
  if (!el) return;
  const w = window.innerWidth; const h = window.innerHeight;
  const rect = el.getBoundingClientRect();
  let x = e.clientX - dragOffset.x;
  let y = e.clientY - dragOffset.y;
  // snap to edges
  if (x < 16) x = 0;
  if (y < 16) y = 0;
  if (x + rect.width > w - 16) x = w - rect.width;
  if (y + rect.height > h - 16) y = h - rect.height;
  x = Math.max(0, Math.min(w - rect.width, x));
  y = Math.max(0, Math.min(h - rect.height, y));
  btnPositions[dragId] = { x, y };
  applyLayout();
}
function onDragEnd(e: PointerEvent): void {
  if (!dragId) return;
  const el = document.getElementById(dragId);
  if (el) try { el.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
  // resolve overlaps: push dragged away from others
  resolveOverlaps(dragId);
  saveLayout();
  dragId = null;
  applyLayout();
}
window.addEventListener('pointermove', onDragMove);
window.addEventListener('pointerup', onDragEnd);
window.addEventListener('pointercancel', onDragEnd);

function resolveOverlaps(dragged: string): void {
  const ids = BTN_IDS.filter((i) => i !== dragged);
  let moved = true;
  let guard = 0;
  while (moved && guard < 20) {
    moved = false; guard++;
    const a = document.getElementById(dragged);
    if (!a) return;
    const ra = a.getBoundingClientRect();
    const pa = btnPositions[dragged];
    for (const id of ids) {
      const b = document.getElementById(id);
      if (!b) continue;
      const rb = b.getBoundingClientRect();
      const pb = btnPositions[id];
      if (!pb) continue;
      // overlap test using stored positions + sizes
      const overlapX = Math.min(pa.x + ra.width, pb.x + rb.width) - Math.max(pa.x, pb.x);
      const overlapY = Math.min(pa.y + ra.height, pb.y + rb.height) - Math.max(pa.y, pb.y);
      if (overlapX > 0 && overlapY > 0) {
        // push dragged right/down
        pa.x += overlapX + 4;
        pa.y += overlapY + 4;
        const w = window.innerWidth; const h = window.innerHeight;
        if (pa.x + ra.width > w) pa.x = Math.max(0, w - ra.width);
        if (pa.y + ra.height > h) pa.y = Math.max(0, h - ra.height);
        moved = true;
      }
    }
    btnPositions[dragged] = pa;
  }
}

function applyLayout(): void {
  const scale = btnSizePct / 100;
  const opacity = btnOpacityPct / 100;
  if (mobileControls) {
    mobileControls.style.setProperty('--tbtn-scale', String(scale));
    mobileControls.style.setProperty('--tbtn-opacity', String(opacity));
  }
  for (const id of BTN_IDS) {
    const el = document.getElementById(id);
    const pos = btnPositions[id];
    if (!el || !pos) continue;
    el.style.left = pos.x + 'px';
    el.style.top = pos.y + 'px';
    el.style.right = 'auto';
    el.style.bottom = 'auto';
  }
}

// mobile sprint flag
let mobileSprint = false;

function doAction(): void {
  // find nearest pickup
  let bestIdx = -1; let bestD = 2.6;
  for (let i = 0; i < pickups.length; i++) {
    const p = pickups[i];
    const d = Math.hypot(player.x - p.x, player.z - p.z);
    if (d < bestD) { bestD = d; bestIdx = i; }
  }
  if (bestIdx >= 0) {
    const p = pickups[bestIdx];
    if (p.kind === 'ammo') {
      if (weapon.reserve < weapon.maxReserve) {
        weapon.reserve = Math.min(weapon.maxReserve, weapon.reserve + 18);
        audio.pickup(false);
        toast('+18 MERMİ');
        addXp(XP_PICKUP);
        removePickupAt(bestIdx);
      }
    } else if (p.kind === 'med') {
      inv.med++; audio.pickup(true); toast('+1 İLAÇ'); addXp(XP_PICKUP); removePickupAt(bestIdx);
    } else if (p.kind === 'food') {
      inv.food++; audio.pickup(true); toast('+1 YİYECEK'); addXp(XP_PICKUP); removePickupAt(bestIdx);
    } else if (p.kind === 'water') {
      inv.water++; audio.pickup(true); toast('+1 SU'); addXp(XP_PICKUP); removePickupAt(bestIdx);
    }
    return;
  }
  // decide use item
  const needs = [
    { key: 'food', val: player.hunger, fn: useFood, has: inv.food > 0 },
    { key: 'water', val: player.thirst, fn: useWater, has: inv.water > 0 },
    { key: 'med', val: player.hp / player.maxHp * 100, fn: useMed, has: inv.med > 0 },
  ];
  // pick lowest ratio need that has item
  let pick = null;
  let bestRatio = Infinity;
  for (const n of needs) {
    if (!n.has) continue;
    const ratio = n.val;
    if (ratio < bestRatio) { bestRatio = ratio; pick = n; }
  }
  if (pick) pick.fn();
  else toast('ENVANTER BOŞ');
}

function updateActionLabel(): void {
  if (!actionLabel) return;
  let nearPickup = false;
  for (const p of pickups) {
    if (Math.hypot(player.x - p.x, player.z - p.z) < 2.6) { nearPickup = true; break; }
  }
  if (nearPickup) { actionLabel.textContent = 'AL'; return; }
  // decide
  if (inv.food > 0 && (player.hunger <= player.thirst && player.hunger < 60)) { actionLabel.textContent = 'YE'; return; }
  if (inv.water > 0 && (player.thirst <= player.hunger && player.thirst < 60)) { actionLabel.textContent = 'İÇ'; return; }
  if (inv.med > 0 && player.hp < player.maxHp * 0.8) { actionLabel.textContent = 'İLAÇ'; return; }
  if (inv.food > 0) { actionLabel.textContent = 'YE'; return; }
  if (inv.water > 0) { actionLabel.textContent = 'İÇ'; return; }
  if (inv.med > 0) { actionLabel.textContent = 'İLAÇ'; return; }
  actionLabel.textContent = 'AKSİYON';
}

// sprint integration: mobile sprint flag used in updateGame


// ============================================================================
// Combat
// ============================================================================
const tmpV1 = new THREE.Vector3();
const tmpV2 = new THREE.Vector3();
const tmpDir = new THREE.Vector3();
const tmpRight = new THREE.Vector3();
const tmpUp = new THREE.Vector3();
const tmpHit = new THREE.Vector3();

function addXp(n: number): void {
  game.xp += n;
  game.totalXp += n;
  // level up loop
  while (game.xp >= xpToNext(game.level)) {
    game.xp -= xpToNext(game.level);
    game.level++;
    player.maxHp += 8;
    player.hp = Math.min(player.maxHp, player.hp + 8);
    announceEl.textContent = `SEVIYE ${game.level}`;
    announceEl.classList.add('show');
    annT = 2.0;
    audio.levelUp();
    toast(`SEVIYE ${game.level}  +8 CAN`);
  }
}

function showHitmarker(head: boolean): void {
  hitmarker.classList.add('show');
  hitmarker.classList.toggle('head', head);
  game.hitmarkerT = 0.16;
}

function startReload(): void {
  if (state !== 'playing' || weapon.reloading || weapon.mag >= weapon.magSize || weapon.reserve <= 0) return;
  if (weapon.meleeT > 0) return;
  weapon.reloading = true;
  weapon.reloadT = weapon.reloadTime;
  audio.reloadStart();
}

function finishReload(): void {
  weapon.reloading = false;
  const need = weapon.magSize - weapon.mag;
  const take = Math.min(need, weapon.reserve);
  weapon.mag += take;
  weapon.reserve -= take;
  audio.reloadEnd();
}

function tryMelee(): void {
  if (state !== 'playing' || weapon.meleeCd > 0 || weapon.meleeT > 0) return;
  weapon.meleeCd = 0.66;
  weapon.meleeT = 0.34;
  zombies.aggroNear(player.x, player.z, 16, 5);
  weapon.meleeHitT = 0.11;
  weapon.reloading = false;
  audio.meleeSwing();
}

function applyMelee(): void {
  const fx = -Math.sin(player.yaw);
  const fz = -Math.cos(player.yaw);
  const hits = zombies.melee(tmpV1.set(player.x, 0, player.z), fx, fz, 2.5, 0.72, 64);
  if (hits > 0) {
    audio.meleeHit();
    game.shake = Math.min(1, game.shake + 0.25);
    showHitmarker(false);
  }
}

function useFood(): void {
  if (state !== 'playing' || inv.food <= 0) return;
  inv.food--;
  player.hunger = Math.min(100, player.hunger + 35);
  audio.pickup(true);
  toast('YEDİN');
}
function useWater(): void {
  if (state !== 'playing' || inv.water <= 0) return;
  inv.water--;
  player.thirst = Math.min(100, player.thirst + 40);
  audio.pickup(true);
  toast('İÇTİN');
}
function useMed(): void {
  if (state !== 'playing' || inv.med <= 0) return;
  inv.med--;
  player.hp = Math.min(player.maxHp, player.hp + 40);
  audio.pickup(true);
  toast('+40 CAN');
}

function fireShot(): void {
  if (weapon.mag <= 0) {
    if (!weapon.reloading) audio.dryFire();
    return;
  }
  weapon.mag--;
  weapon.fireCd = weapon.fireRate;
  weapon.kick = 1;
  // recoil
  player.pitch = clamp(player.pitch + 0.015 + Math.random() * 0.009, -1.42, 1.42);
  player.yaw += (Math.random() - 0.5) * 0.012;
  game.shake = Math.min(1, game.shake + 0.12);
  audio.shoot();

  // aim direction from the camera
  camera.getWorldDirection(tmpDir);
  camera.getWorldPosition(tmpV1);

  // light aim assist on touch controls
  if (isMobile) {
    let best: Zombie | null = null;
    let bestDot = 0.985;
    for (const z of zombies.zombies) {
      if (z.dead) continue;
      tmpV2.set(z.pos.x - tmpV1.x, z.pos.y + 1.2 * z.def.height - tmpV1.y, z.pos.z - tmpV1.z);
      const d = tmpV2.length();
      if (d > 42 || d < 0.5) continue;
      tmpV2.divideScalar(d);
      const dot = tmpV2.dot(tmpDir);
      if (dot > bestDot) {
        bestDot = dot;
        best = z;
      }
    }
    if (best) {
      tmpV2.set(best.pos.x - tmpV1.x, best.pos.y + 1.25 * best.def.height - tmpV1.y, best.pos.z - tmpV1.z).normalize();
      tmpDir.lerp(tmpV2, 0.55).normalize();
    }
  }

  // small spread
  tmpRight.set(1, 0, 0).applyQuaternion(camera.quaternion);
  tmpUp.set(0, 1, 0).applyQuaternion(camera.quaternion);
  const spread = 0.006;
  tmpDir.addScaledVector(tmpRight, (Math.random() - 0.5) * spread * 2).addScaledVector(tmpUp, (Math.random() - 0.5) * spread * 2).normalize();

  const maxRange = 85;
  const wallT = raycastSolids(tmpV1, tmpDir, maxRange, world.solids);
  const zh = zombies.raycast(tmpV1, tmpDir, wallT);

  // muzzle flash + tracer origin (world space of the gun's muzzle)
  muzzleObj.getWorldPosition(tmpV2);
  effects.muzzleFlash(tmpV2.x, tmpV2.y, tmpV2.z, 1);
  muzzleLight.position.copy(tmpV2);
  muzzleLight.intensity = 26;
  muzzleLightT = 0.07;
  effects.muzzleSmoke(tmpV2.x, tmpV2.y, tmpV2.z, tmpDir.x, tmpDir.y, tmpDir.z);

  if (zh) {
    tmpHit.copy(tmpV1).addScaledVector(tmpDir, zh.t);
    const dmg = 34 * (zh.head ? 2.2 : 1);
    const killed = zombies.hit(zh.zombie, dmg, tmpDir.x, tmpDir.y, tmpDir.z, zh.head, tmpHit, 3.4);
    effects.tracer(tmpV2, tmpHit);
    audio.hit(zh.head);
    showHitmarker(zh.head || killed);
    if (zh.head && !killed) effects.blood(tmpHit.x, tmpHit.y, tmpHit.z, -tmpDir.x, 0.3, -tmpDir.z, 6, true);
  } else {
    tmpHit.copy(tmpV1).addScaledVector(tmpDir, wallT);
    effects.tracer(tmpV2, tmpHit);
    if (wallT < maxRange) {
      const isGround = tmpHit.y <= 0.06;
      const nx = isGround ? 0 : -tmpDir.x;
      const ny = isGround ? 1 : -tmpDir.y;
      const nz = isGround ? 0 : -tmpDir.z;
      effects.sparks(tmpHit.x, tmpHit.y, tmpHit.z, nx, ny, nz, isGround ? 4 : 7, 3.2);
      effects.dustPuff(tmpHit.x, tmpHit.y, tmpHit.z, nx, ny, nz, isGround ? 3 : 4, 0.9);
    }
  }

  zombies.aggroNear(player.x, player.z, 32, 8);

  if (weapon.mag === 0 && weapon.reserve > 0) {
    // auto reload after the last round (slight delay handled by cooldown)
    weapon.autoReloadT = 0.3;
  }
}

function damagePlayer(amount: number, fromX: number, fromZ: number): void {
  if (state !== 'playing' || !player.alive) return;
  player.hp = Math.max(0, player.hp - amount);
  game.hurtFlash = Math.min(1, game.hurtFlash + 0.55 + amount / 60);
  game.shake = Math.min(1, game.shake + 0.4);
  audio.hurt();
  // small knock back away from the attacker
  const dx = player.x - fromX;
  const dz = player.z - fromZ;
  const d = Math.hypot(dx, dz) || 1;
  const p = { x: player.x + (dx / d) * 0.22, z: player.z + (dz / d) * 0.22 };
  resolveCircle(p, player.radius, world.colliders);
  player.x = p.x;
  player.z = p.z;
  if (player.hp <= 0) die();
}

function die(): void {
  if (state === 'dead') return;
  state = 'dead';
  player.alive = false;
  weapon.triggerHeld = false;
  game.deathT = 0;
  game.deathShown = false;
  btnFire.classList.remove('active');
  audio.playerDeath();
  if (game.level > game.bestLevel) {
    game.bestLevel = game.level;
    try {
      localStorage.setItem('son-isik-best-level', String(game.bestLevel));
    } catch {
      /* ignore */
    }
  }
  if (isLocked()) document.exitPointerLock();
  mobileControls.classList.add('hidden');
  reloadHint.classList.add('hidden');
}

let annT = 0;

// ============================================================================
// Update logic
// ============================================================================
function updateGame(dt: number): void {
  game.time += dt;
  game.runTime += dt;
  // night survival XP: every NIGHT_LENGTH seconds survived
  while (game.runTime >= (game.nightsSurvived + 1) * NIGHT_LENGTH) {
    game.nightsSurvived++;
    addXp(XP_NIGHT);
    toast('GECE ATLATILDI +25 XP');
  }
  const time = game.time;

  // ------------------------------------------------ input → movement
  let inF = 0;
  let inR = 0;
  if (isMobile) {
    inF = -joy.y;
    inR = joy.x;
  }
  if (keys.has('KeyW') || keys.has('ArrowUp')) inF += 1;
  if (keys.has('KeyS') || keys.has('ArrowDown')) inF -= 1;
  if (keys.has('KeyD') || keys.has('ArrowRight')) inR += 1;
  if (keys.has('KeyA') || keys.has('ArrowLeft')) inR -= 1;
  const mag = Math.hypot(inF, inR);
  if (mag > 1) {
    inF /= mag;
    inR /= mag;
  }
  const wantsSprint = ((keys.has('ShiftLeft') || keys.has('ShiftRight')) && !isMobile || (isMobile && mobileSprint)) && inF > 0.2;
  const targetSpeed = mag > 0.05 ? (wantsSprint ? 5.5 : 3.7) * Math.min(1, mag) : 0;
  player.speed = damp(player.speed, targetSpeed, 12, dt);
  player.sprint = damp(player.sprint, wantsSprint && mag > 0.05 ? 1 : 0, 9, dt);

  const sinY = Math.sin(player.yaw);
  const cosY = Math.cos(player.yaw);
  const fx = -sinY;
  const fz = -cosY;
  const rx = cosY;
  const rz = -sinY;
  let vx = 0;
  let vz = 0;
  if (mag > 0.05) {
    vx = (fx * inF + rx * inR) * player.speed;
    vz = (fz * inF + rz * inR) * player.speed;
    player.x += vx * dt;
    player.z += vz * dt;
    resolveCircle(player, player.radius, world.colliders);
    player.bobT += dt * player.speed * 1.85;
    player.stepDist += player.speed * dt;
    const stride = player.sprint > 0.5 ? 2.5 : 2.0;
    if (player.stepDist > stride) {
      player.stepDist = 0;
      audio.step();
      // running dust puffs (vapor trails)
      if (player.sprint > 0.4 || Math.random() < 0.35) {
        effects.footDust(player.x, world.heightAt(player.x, player.z), player.z, vx, vz);
      }
    }
  } else {
    player.stepDist = Math.min(player.stepDist, 1.2);
  }
  const moveAmt = clamp(player.speed / 3.7, 0, 1);
  player.bob = Math.sin(player.bobT * 2) * 0.032 * moveAmt;
  player.y = world.heightAt(player.x, player.z);

  // ------------------------------------------------ camera + shake
  game.shakeT += dt * (8 + 26 * game.shake);
  game.shake = Math.max(0, game.shake - dt * 2.4);
  const sh = game.shake * game.shake;
  const shX = Math.sin(game.shakeT * 1.3) * 0.035 * sh;
  const shY = Math.sin(game.shakeT * 1.7 + 1.3) * 0.045 * sh;
  const shZ = Math.sin(game.shakeT * 2.1 + 0.4) * 0.03 * sh;
  camera.position.set(player.x, player.y + player.eye + player.bob, player.z);
  camera.rotation.set(player.pitch + shY, player.yaw + shX, shZ);

  // ------------------------------------------------ weapon logic
  weapon.fireCd = Math.max(0, weapon.fireCd - dt);
  weapon.meleeCd = Math.max(0, weapon.meleeCd - dt);
  weapon.kick = damp(weapon.kick, 0, 13, dt);
  lookSway.x = damp(lookSway.x, 0, 7, dt);
  lookSway.y = damp(lookSway.y, 0, 7, dt);

  if (weapon.reloading) {
    weapon.reloadT -= dt;
    if (weapon.reloadT <= 0) finishReload();
  } else if (weapon.autoReloadT >= 0) {
    weapon.autoReloadT -= dt;
    if (weapon.autoReloadT <= 0) {
      weapon.autoReloadT = -1;
      startReload();
    }
  }

  if (weapon.meleeT > 0) {
    weapon.meleeT -= dt;
    if (weapon.meleeHitT >= 0) {
      weapon.meleeHitT -= dt;
      if (weapon.meleeHitT < 0) applyMelee();
    }
    if (weapon.meleeT <= 0) {
      weapon.meleeT = 0;
      weapon.meleeHitT = -1;
    }
  }

  if (weapon.fireCd <= 0 && !weapon.reloading && weapon.meleeT <= 0) {
    if (weapon.triggerPressed || (weapon.triggerHeld && weapon.mag > 0)) {
      fireShot();
    } else if (weapon.triggerHeld && weapon.mag === 0 && weapon.autoReloadT < 0) {
      startReload();
    }
  }
  weapon.triggerPressed = false;

  // muzzle light
  if (muzzleLightT > 0) {
    muzzleLightT -= dt;
    muzzleLight.intensity = Math.max(0, 26 * (muzzleLightT / 0.07));
  } else {
    muzzleLight.intensity = 0;
  }

  // ------------------------------------------------ zombies
  zombies.update(dt, time, player, player.speed, false, world.colliders, world.heightAt, (z, dmg) => {
    if (state !== 'playing') return;
    const d = Math.hypot(z.pos.x - player.x, z.pos.z - player.z);
    audio.zombieAttack(z.kind, clamp(1 - d / 26, 0.1, 1));
    damagePlayer(dmg, z.pos.x, z.pos.z);
  });
  // keep corpses below the player's feet on slopes (they settle at spawn height)

  // ------------------------------------------------ survival decay
  if (state === 'playing') {
    player.hunger = Math.max(0, player.hunger - 0.45 * dt);
    player.thirst = Math.max(0, player.thirst - 0.7 * dt);
    if (player.hunger <= 0 || player.thirst <= 0) {
      damagePlayer(1.6 * dt, player.x + Math.sin(player.yaw), player.z + Math.cos(player.yaw));
    }
  }

  // ------------------------------------------------ pickups
  updatePickups(dt, time);

  // ------------------------------------------------ viewmodel animation
  updateViewModel(dt);

  // ------------------------------------------------ HUD timers
  if (annT > 0) {
    annT -= dt;
    if (annT <= 0) announceEl.classList.remove('show');
  }
  if (hintT > 0) {
    hintT -= dt;
    if (hintT <= 0) {
      hintEl.textContent = hintDefault;
      hintEl.style.opacity = '0.82';
    }
  }
  hintPersist = game.runTime < 16 || hintT > 0;
}

function updateViewModel(dt: number): void {
  const moveAmt = clamp(player.speed / 3.7, 0, 1);
  const bobX = Math.cos(player.bobT) * 0.007 * moveAmt;
  const bobY = Math.sin(player.bobT * 2) * 0.006 * moveAmt;

  let gunDip = 0;
  let gunRoll = 0;
  if (weapon.reloading) {
    const p = 1 - weapon.reloadT / weapon.reloadTime;
    const e = Math.sin(clamp(p * 1.08, 0, 1) * Math.PI);
    gunDip = e * 0.16;
    gunRoll = e * 0.55;
    gunMag.position.y = -0.1 - Math.sin(clamp((p - 0.12) / 0.62, 0, 1) * Math.PI) * 0.18;
  } else {
    gunMag.position.y = damp(gunMag.position.y, -0.1, 20, dt);
  }

  const melee = weapon.meleeT > 0;
  gunGroup.visible = !melee;
  knifeGroup.visible = melee;

  if (melee) {
    const p = clamp(1 - weapon.meleeT / 0.34, 0, 1);
    const e = 1 - Math.pow(1 - p, 2.4);
    const arc = Math.sin(p * Math.PI);
    knifeGroup.position.set(lerp(0.36, -0.3, e), lerp(-0.16, -0.26, e) + arc * 0.13, -0.42 - arc * 0.06);
    knifeGroup.rotation.set(lerp(-0.25, 0.35, e), lerp(1.05, -1.1, e), lerp(0.95, -0.75, e));
  }

  const sp = player.sprint;
  gunGroup.position.set(
    gunBase.x + bobX + lookSway.x * 0.4 + sp * 0.03,
    gunBase.y + bobY + lookSway.y * 0.32 - gunDip - sp * 0.05,
    gunBase.z + weapon.kick * 0.05
  );
  gunGroup.rotation.set(0.02 + lookSway.y * 1.3 + weapon.kick * 0.17 - gunDip * 2.4 + sp * 0.12, 0.075 + lookSway.x * 1.4 + sp * 0.3, gunRoll);
}

function updateAttract(dt: number): void {
  // menu / dead background: keep the world alive
  game.time += dt;
  const t = game.time;
  if (state === 'menu') {
    const sway = Math.sin(t * 0.07) * 0.22;
    camera.position.set(-2.6 + Math.sin(t * 0.05) * 0.8, 2.35 + Math.sin(t * 0.11) * 0.08, 11.0);
    camera.rotation.set(-0.075 + Math.sin(t * 0.09) * 0.015, 0.2 + sway, 0);
  } else if (state === 'dead') {
    game.deathT += dt;
    const gy = world.heightAt(player.x, player.z);
    const k = clamp(game.deathT / 1.1, 0, 1);
    const e = 1 - (1 - k) * (1 - k);
    camera.position.set(player.x, gy + lerp(player.eye, 0.42, e), player.z);
    camera.rotation.set(player.pitch * (1 - e) + 0.12 * e, player.yaw + Math.sin(game.deathT * 0.4) * 0.03 * e, 0.55 * e);
    if (game.deathShown) {
      zombies.update(dt, t, player, 0, false, world.colliders, world.heightAt, () => {});
    }
    if (!game.deathShown && game.deathT > 0.95) {
      game.deathShown = true;
      deathLevel.textContent = String(game.level);
      deathXp.textContent = String(game.totalXp);
      deathWave.textContent = String(Math.floor(game.runTime));
      deathKills.textContent = String(game.kills);
      deathEl.classList.remove('hidden');
      hud.classList.add('hidden');
    }
  }
  updatePickups(dt, t);
}

// ============================================================================
// HUD update
// ============================================================================
let lastHud = '';
let lowHpClass = false;
function updateHud(dt: number): void {
  game.hitmarkerT -= dt;
  if (game.hitmarkerT <= 0) hitmarker.classList.remove('show');

  game.hurtFlash = Math.max(0, game.hurtFlash - dt * 1.6);
  hurtEl.style.opacity = game.hurtFlash.toFixed(3);
  if (state === 'dead' && game.deathT < 1.4) hurtEl.style.opacity = '0.85';

  const hp = Math.ceil(player.hp);
  hpFill.style.width = `${clamp((player.hp / player.maxHp) * 100, 0, 100)}%`;
  if (hp !== parseInt(hpNum.textContent || '-1', 10)) hpNum.textContent = String(hp);
  const low = player.hp < 32;
  if (low !== lowHpClass) {
    lowHpClass = low;
    hpBox.classList.toggle('low', low);
    vignetteEl.style.background = low
      ? 'radial-gradient(ellipse at center, rgba(120,0,0,0) 42%, rgba(140,8,4,0.62) 100%)'
      : '';
  }

  hungerFill.style.width = `${clamp(player.hunger, 0, 100)}%`;
  thirstFill.style.width = `${clamp(player.thirst, 0, 100)}%`;
  invFoodEl.textContent = String(inv.food);
  invWaterEl.textContent = String(inv.water);
  invMedEl.textContent = String(inv.med);

  const key = `${game.level}|${game.xp}|${game.kills}|${zombies.aliveCount}|${weapon.mag}|${weapon.reserve}|${inv.food}|${inv.water}|${inv.med}`;
  if (key !== lastHud) {
    lastHud = key;
    levelNum.textContent = String(game.level);
    xpFill.style.width = `${clamp((game.xp / xpToNext(game.level)) * 100, 0, 100)}%`;
    killNum.textContent = String(game.kills);
    ammoMag.textContent = String(weapon.mag);
    ammoRes.textContent = String(weapon.reserve);
    ammoMag.classList.toggle('empty', weapon.mag === 0);
  }
  reloadHint.classList.toggle('hidden', !weapon.reloading);
  crosshair.classList.toggle('wide', weapon.reloading || player.speed > 0.8);
  hintEl.style.opacity = hintPersist ? '0.92' : '0';
  if (isMobile) updateActionLabel();
}

// ============================================================================
// Render loop
// ============================================================================
let pixelRatio = 1;
function computePixelRatio(): number {
  const dpr = window.devicePixelRatio || 1;
  const cap = settings.quality === 'high' ? 2 : settings.quality === 'medium' ? 1.5 : 1;
  const scale = settings.quality === 'low' ? 0.85 : 1;
  return Math.max(0.6, Math.min(dpr, cap) * scale);
}

function onResize(): void {
  viewW = Math.max(2, window.innerWidth);
  viewH = Math.max(2, window.innerHeight);
  pixelRatio = computePixelRatio();
  renderer.setPixelRatio(pixelRatio);
  renderer.setSize(viewW, viewH, false);
  const aspect = viewW / viewH;
  camera.aspect = aspect;
  camera.fov = aspect < 0.85 ? 86 : isMobile ? 76 : 72;
  camera.updateProjectionMatrix();
  const samples = settings.quality === 'high' ? 4 : settings.quality === 'medium' ? 2 : 0;
  post.resize(viewW, viewH, pixelRatio, samples);
  applyLayout();
}
window.addEventListener('resize', onResize);
window.addEventListener('orientationchange', () => setTimeout(onResize, 120));

function applyQuality(): void {
  const q = settings.quality;
  const shadow = q !== 'low';
  if (renderer.shadowMap.enabled !== shadow) {
    renderer.shadowMap.enabled = shadow;
    scene.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
      if (!m) return;
      if (Array.isArray(m)) m.forEach((mm) => (mm.needsUpdate = true));
      else m.needsUpdate = true;
    });
  }
  world.setQuality(q);
  zombies.setQuality(q);
  effects.setQuality(q);
  effects.rainEnabled = true;
  vignetteEl.classList.toggle('hidden', q === 'low');
  onResize();
  post.resetHistory();
  syncSettingsUI();
}

let prevYaw = 0;
let prevPitch = 0;
let firstFrame = true;

function render(dt: number): void {
  const usePost = settings.quality !== 'low';
  const blurStrength = (settings.quality === 'low') ? 0 : (settings.motionBlur / 3);
  const blur = blurStrength > 0 && usePost;
  const grade = usePost;

  // view velocity → motion blur vector in UV space
  let velX = 0;
  let velY = 0;
  if (!firstFrame && dt > 0.0005 && blur) {
    let dyaw = camera.rotation.y - prevYaw;
    while (dyaw > Math.PI) dyaw -= Math.PI * 2;
    while (dyaw < -Math.PI) dyaw += Math.PI * 2;
    const dpitch = camera.rotation.x - prevPitch;
    const k = 0.85;
    const fovScale = 70 / camera.fov;
    velX = dyaw * k * fovScale * blurStrength;
    velY = dpitch * k * fovScale * 0.9 * blurStrength;
    const len = Math.hypot(velX, velY);
    const maxLen = 0.05;
    if (len > maxLen) {
      velX *= maxLen / len;
      velY *= maxLen / len;
    }
    if (len < 0.0006) {
      velX = 0;
      velY = 0;
    }
  }
  prevYaw = camera.rotation.y;
  prevPitch = camera.rotation.x;
  firstFrame = false;

  effects.updatePointScale(viewH * pixelRatio, camera.projectionMatrix.elements[5]);
  post.render(scene, camera, game.time, velX, velY, { grade, blur, blurStrength });
}

let lastNow = performance.now();
function frame(now: number): void {
  requestAnimationFrame(frame);
  let dt = (now - lastNow) / 1000;
  lastNow = now;
  if (!(dt > 0)) dt = 0.016;
  if (dt > 0.05) dt = 0.05;

  if (state === 'playing') {
    updateGame(dt);
  } else if (state === 'menu' || state === 'dead') {
    updateAttract(dt);
  }
  if (state !== 'paused' && state !== 'loading') {
    world.update(state === 'playing' ? dt : dt * 0.6, game.time, camera.position, effects);
    effects.update(dt, camera, camera.position);
    updateHud(dt);
  }
  render(dt);
}

// ============================================================================
// State transitions
// ============================================================================
function resetRun(): void {
  zombies.clear();
  clearPickups();
  effects.reset();
  world.update(0.016, game.time, camera.position, effects);
  game.xp = 0;
  game.totalXp = 0;
  game.level = 1;
  game.kills = 0;
  game.nightsSurvived = 0;
  player.maxHp = 100;
  inv.food = 0;
  inv.water = 0;
  inv.med = 0;
  game.runTime = 0;
  game.deathT = 0;
  game.deathShown = false;
  game.hurtFlash = 0;
  game.shake = 0;
  player.x = START.x;
  player.z = START.z;
  player.yaw = START.yaw;
  player.pitch = START.pitch;
  player.hp = player.maxHp;
  player.hunger = 100;
  player.thirst = 100;
  player.alive = true;
  player.speed = 0;
  player.sprint = 0;
  player.stepDist = 0;
  player.bobT = 0;
  weapon.mag = weapon.magSize;
  weapon.reserve = 60;
  weapon.fireCd = 0;
  weapon.reloading = false;
  weapon.reloadT = 0;
  weapon.meleeCd = 0;
  weapon.meleeT = 0;
  weapon.meleeHitT = -1;
  weapon.kick = 0;
  weapon.triggerHeld = false;
  weapon.triggerPressed = false;
  weapon.autoReloadT = -1;
  muzzleLight.intensity = 0;
  muzzleLightT = 0;
  hintT = 0;
  hintPersist = true;
  annT = 0;
  announceEl.classList.remove('show');
  hitmarker.classList.remove('show');
  hurtEl.style.opacity = '0';
  lookSway.x = 0;
  lookSway.y = 0;
  joy.x = 0;
  joy.y = 0;
  joy.active = false;
  resetJoystickVisual();
  post.resetHistory();
  firstFrame = true;
  lastHud = '';
  prevYaw = START.yaw;
  prevPitch = START.pitch;
  // make sure the camera is at the player before anything renders
  camera.position.set(player.x, world.heightAt(player.x, player.z) + player.eye, player.z);
  camera.rotation.set(player.pitch, player.yaw, 0);
}

function populateWorld(): void {
  zombies.clear();
  clearPickups();
  // pre-placed zombies in small groups
  let placed = 0;
  let attempts = 0;
  while (placed < 44 && attempts < 2500) {
    attempts++;
    const x = Math.random() * 70 - 35;
    const z = Math.random() * 70 - 35;
    if (Math.hypot(x - START.x, z - START.z) < 13) continue;
    if (!isFree(x, z, 0.6, world.colliders)) continue;
    const size = Math.random() < 0.45 ? 1 : Math.random() < 0.75 ? 2 : Math.random() < 0.92 ? 3 : 4;
    for (let i = 0; i < size && placed < 44; i++) {
      const ox = x + (Math.random() - 0.5) * 2.4;
      const oz = z + (Math.random() - 0.5) * 2.4;
      if (!isFree(ox, oz, 0.6, world.colliders)) continue;
      const r = Math.random();
      const kind: ZombieKind = r < 0.62 ? 'walker' : r < 0.86 ? 'runner' : 'brute';
      zombies.spawn(kind, ox, oz, world.heightAt(ox, oz));
      placed++;
    }
  }
  // fixed pickups scattered on the ground
  const spots: [number, number, PickupKind][] = [
    [ -8, 7, 'ammo' ], [ 8, -7, 'ammo' ], [ -20, 18, 'food' ], [ 18, 14, 'water' ],
    [ -22, -20, 'med' ], [ 20, -22, 'food' ], [ -10, -9, 'water' ], [ 10, 11, 'med' ],
    [ 0, 25, 'ammo' ], [ 0, -25, 'food' ], [ 25, 0, 'water' ], [ -25, 0, 'med' ],
    [ -30, 30, 'food' ], [ 30, -30, 'water' ], [ -6, 1.9, 'ammo' ], [ 9, -2.2, 'med' ],
  ];
  for (const [x, z, k] of spots) spawnPickup(k, x, z);
  // extra random pickups
  for (let i = 0; i < 18; i++) {
    const x = Math.random() * 60 - 30;
    const z = Math.random() * 60 - 30;
    if (!isFree(x, z, 0.5, world.colliders)) continue;
    const r = Math.random();
    const k: PickupKind = r < 0.3 ? 'ammo' : r < 0.5 ? 'food' : r < 0.7 ? 'water' : 'med';
    spawnPickup(k, x, z);
  }
}

function startGame(): void {
  audio.unlock();
  audio.uiClick();
  resetRun();
  populateWorld();
  state = 'playing';
  menuEl.classList.add('hidden');
  deathEl.classList.add('hidden');
  pauseEl.classList.add('hidden');
  hud.classList.remove('hidden');
  if (isMobile) mobileControls.classList.remove('hidden');
  else mobileControls.classList.add('hidden');
  applyLayout();
  setHintDefault(
    isMobile ? 'Sol joystick: hareket · Sağ ekran: bakış · ATEŞ · ŞARJÖR · BIÇAK' : 'WASD hareket · Fare bakış · Sol tık ateş · R şarjör · F / sağ tık bıçak · Shift koş'
  );
  hintEl.textContent = hintDefault;
  hintEl.style.opacity = '0.92';
  hintPersist = true;
  audio.startAmbience();
  audio.resume();
  requestLock();
}

function quitToMenu(): void {
  audio.uiClick();
  resetRun();
  state = 'menu';
  deathEl.classList.add('hidden');
  pauseEl.classList.add('hidden');
  hud.classList.add('hidden');
  mobileControls.classList.add('hidden');
  menuEl.classList.remove('hidden');
  menuMain.classList.remove('hidden');
  menuEl.classList.remove('sub');
  if (isLocked()) document.exitPointerLock();
  audio.resume();
}

function pauseGame(): void {
  if (state !== 'playing') return;
  state = 'paused';
  weapon.triggerHeld = false;
  weapon.triggerPressed = false;
  btnFire.classList.remove('active');
  joy.x = 0;
  joy.y = 0;
  joy.active = false;
  resetJoystickVisual();
  pauseEl.classList.remove('hidden');
  pauseTip.textContent = isMobile ? 'Devam etmek için dokun.' : 'Devam etmek için DEVAM ET düğmesine bas. Fare imleci serbest kalır.';
  audio.suspend();
  if (isLocked()) document.exitPointerLock();
  if (isMobile) mobileControls.classList.add('hidden');
}

function resumeGame(): void {
  if (state !== 'paused') return;
  audio.unlock();
  audio.uiClick();
  state = 'playing';
  pauseEl.classList.add('hidden');
  if (isMobile) mobileControls.classList.remove('hidden');
  audio.resume();
  lastNow = performance.now();
  requestLock();
}

// ============================================================================
// Menus & settings UI
// ============================================================================
function syncSettingsUI(): void {
  setVolume.value = String(settings.volume);
  setVolumeVal.textContent = String(settings.volume);
  setSens.value = String(settings.sens);
  setSensVal.textContent = (settings.sens / 100).toFixed(1);
  for (const b of Array.from(setQualityEl.querySelectorAll<HTMLButtonElement>('button'))) {

    b.classList.toggle('active', b.dataset.q === settings.quality);
  }
  for (const b of Array.from(setMbLevel.querySelectorAll<HTMLButtonElement>('button'))) {
    b.classList.toggle('active', parseInt(b.dataset.mb || '-1', 10) === settings.motionBlur);
  }
  // mobile button settings only on touch/mobile
  if (mobileBtnSettings) {
    mobileBtnSettings.classList.toggle('hidden', !isMobile);
  }
  // layout editing state
  if (btnEditLayout) {
    btnEditLayout.setAttribute('aria-pressed', String(layoutEditing));
    btnEditLayout.textContent = layoutEditing ? 'DÜZENLE (AÇIK)' : 'DÜZENLE';
  }
  // apply saved layout size/opacity to sliders
  if (setBtnSize && setBtnSizeVal) {
    setBtnSize.value = String(btnSizePct);
    setBtnSizeVal.textContent = String(btnSizePct);
  }
  if (setBtnOpacity && setBtnOpacityVal) {
    setBtnOpacity.value = String(btnOpacityPct);
    setBtnOpacityVal.textContent = String(btnOpacityPct);
  }
}

btnStart.addEventListener('click', () => startGame());
let settingsReturnTo: 'menu' | 'pause' = 'menu';
function openSettings(returnTo: 'menu' | 'pause'): void {
  settingsReturnTo = returnTo;
  audio.uiClick();
  syncSettingsUI();
  if (returnTo === 'menu') menuEl.classList.add('hidden');
  if (returnTo === 'pause') pauseEl.classList.add('hidden');
  settingsEl.classList.remove('hidden');
}
function closeSettings(): void {
  audio.uiClick();
  settingsEl.classList.add('hidden');
  saveSettings();
  if (settingsReturnTo === 'menu') menuEl.classList.remove('hidden');
  if (settingsReturnTo === 'pause') pauseEl.classList.remove('hidden');
}

btnSettings.addEventListener('click', () => {
  audio.unlock();
  audio.uiClick();
  openSettings('menu');
});
btnSettingsBack.addEventListener('click', () => closeSettings());
btnPauseSettings.addEventListener('click', () => {
  audio.uiClick();
  openSettings('pause');
});
btnResume.addEventListener('click', () => resumeGame());
btnQuit.addEventListener('click', () => quitToMenu());
btnRestart.addEventListener('click', () => startGame());
btnDeathMenu.addEventListener('click', () => quitToMenu());
btnFire.addEventListener('contextmenu', (e) => e.preventDefault());

setVolume.addEventListener('input', () => {
  settings.volume = clamp(parseInt(setVolume.value, 10) || 0, 0, 100);
  setVolumeVal.textContent = String(settings.volume);
  audio.setVolume(settings.volume / 100);
  saveSettings();
});
setSens.addEventListener('input', () => {
  settings.sens = clamp(parseInt(setSens.value, 10) || 100, 20, 300);
  setSensVal.textContent = (settings.sens / 100).toFixed(1);
  saveSettings();
});
btnEditLayout.addEventListener('click', () => {
  layoutEditing = !layoutEditing;
  mobileControls.classList.toggle('hidden', !layoutEditing && state !== 'playing');
  mobileControls.classList.toggle('editing', layoutEditing);
  if (layoutEditing) mobileControls.classList.remove('hidden');
  syncSettingsUI();
  audio.uiClick();
  saveLayout();
});
setBtnSize.addEventListener('input', () => {
  btnSizePct = clamp(parseInt(setBtnSize.value, 10) || 100, 70, 150);
  setBtnSizeVal.textContent = String(btnSizePct);
  applyLayout();
  saveLayout();
});
setBtnOpacity.addEventListener('input', () => {
  btnOpacityPct = clamp(parseInt(setBtnOpacity.value, 10) || 100, 20, 100);
  setBtnOpacityVal.textContent = String(btnOpacityPct);
  applyLayout();
  saveLayout();
});
btnResetLayout.addEventListener('click', () => {
  btnSizePct = 100;
  btnOpacityPct = 100;
  for (const id of BTN_IDS) btnPositions[id] = defaultBtnPos(id);
  applyLayout();
  saveLayout();
  syncSettingsUI();
  audio.uiClick();
});

setQualityEl.addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest('button');
  if (!b || !b.dataset.q) return;
  const q = b.dataset.q as Quality;
  if (q === settings.quality) return;
  audio.uiClick();
  settings.quality = q;
  applyQuality();
  saveSettings();
});
setMbLevel.addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest('button');
  if (!b || b.dataset.mb === undefined) return;
  const lvl = parseInt(b.dataset.mb, 10);
  if (isNaN(lvl)) return;
  if (lvl > 0 && settings.quality === 'low') {
    settings.quality = 'medium';
    applyQuality();
  }
  settings.motionBlur = lvl;
  syncSettingsUI();
  audio.uiClick();
  saveSettings();
});
pauseEl.addEventListener('click', (e) => {
  if (e.target === pauseEl) resumeGame();
});
// keep keyboard focus off buttons after clicking, so Space/Enter do not re-trigger menus
document.addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest('button');
  if (b) b.blur();
});

window.addEventListener('keydown', (e) => {
  if (e.code === 'Escape') {
    if (!settingsEl.classList.contains('hidden')) { closeSettings(); return; }
    if (state === 'paused') resumeGame();
    else if (state === 'playing') pauseGame();
  }
});

// ============================================================================
// Boot
// ============================================================================
function setLoading(p: number, text: string): void {
  loadingFill.style.width = `${Math.round(p * 100)}%`;
  loadingText.textContent = text;
}

function boot(): void {
  setLoading(0.35, 'Dokular üretiliyor…');
  // buildWorld runs synchronously above; split the remaining steps across frames
  // so the loading screen can paint.
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      try {
        syncSettingsUI();
        applyQuality();
        applyLayout();
        updateHud(0.016);
        // warm up shaders so the first shot does not hitch
        camera.position.set(-2.6, 2.35, 11);
        camera.rotation.set(-0.075, 0.2, 0);
        renderer.compile(scene, camera);
        setLoading(1, 'Hazır.');
      } catch (err) {
        console.error('boot error', err);
      }
      setTimeout(() => {
        loadingEl.classList.add('fade');
        setTimeout(() => loadingEl.classList.add('hidden'), 520);
        state = 'menu';
        lastNow = performance.now();
        if (isMobile) app.classList.add('mobile');
      }, 180);
      requestAnimationFrame(frame);
    });
  });
}

// resize before first render so targets have the right size
onResize();
boot();

// ============================================================================
// Test / debug hooks (kept small; used for automated checks)
// ============================================================================
declare global {
  interface Window {
    __sonIsik?: {
      getState: () => State;
      start: () => void;
      player: typeof player;
      weapon: typeof weapon;
      game: typeof game;
      inv: typeof inv;
      pickups: typeof pickups;
      settings: typeof settings;
      zombies: ZombieManager;
      world: World;
      scene: THREE.Scene;
      effects: Effects;
      audio: AudioSys;
      camera: THREE.PerspectiveCamera;
      renderer: THREE.WebGLRenderer;
      debug: {
        teleport: (x: number, z: number, yaw?: number, pitch?: number) => void;
        lookAt: (x: number, y: number, z: number) => void;
        shoot: () => void;
        melee: () => void;
        reload: () => void;
        spawn: (kind: ZombieKind, x: number, z: number) => void;
        setHp: (hp: number) => void;
        damage: (n: number) => void;
        killAll: () => void;
        pause: () => void;
        resume: () => void;
        forceLock: (v: boolean) => void;
      };
    };
  }
}

window.__sonIsik = {
  getState: () => state,
  start: () => startGame(),
  player,
  weapon,
  game,
  inv,
  pickups,
  settings,
  zombies,
  world,
  scene,
  effects,
  audio,
  camera,
  renderer,
  debug: {
    teleport: (x, z, yaw, pitch) => {
      player.x = x;
      player.z = z;
      if (yaw !== undefined) player.yaw = yaw;
      if (pitch !== undefined) player.pitch = pitch;
      resolveCircle(player, player.radius, world.colliders);
    },
    lookAt: (x, y, z) => {
      const ex = player.x;
      const ey = world.heightAt(player.x, player.z) + player.eye;
      const ez = player.z;
      const dx = x - ex;
      const dy = y - ey;
      const dz = z - ez;
      player.yaw = Math.atan2(-dx, -dz);
      player.pitch = clamp(Math.atan2(dy, Math.hypot(dx, dz)), -1.42, 1.42);
    },
    shoot: () => {
      weapon.triggerPressed = true;
    },
    melee: () => tryMelee(),
    reload: () => startReload(),
    spawn: (kind, x, z) => {
      zombies.spawn(kind, x, z, world.heightAt(x, z));
    },
    setHp: (hp) => {
      player.hp = clamp(hp, 0, player.maxHp);
    },
    damage: (n) => damagePlayer(n, player.x + Math.sin(player.yaw), player.z + Math.cos(player.yaw)),
    killAll: () => {
      for (const z of [...zombies.zombies]) {
        if (!z.dead) zombies.hit(z, 99999, 0, 0, -1, false, tmpHit.set(z.pos.x, z.pos.y + 1.2, z.pos.z), 0);
      }
    },
    pause: () => pauseGame(),
    resume: () => resumeGame(),
    forceLock: (v) => {
      (window as unknown as { __forceLock?: boolean }).__forceLock = v;
    },
  },
};
