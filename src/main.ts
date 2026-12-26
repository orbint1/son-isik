// Son Işık — open-world survival. Single file engine.
import * as THREE from 'three';
import { AudioSys } from './audio';
import { makeZombie, xpFor } from './zombies';
import type { Zombie } from './zombies';

// ---------- XP / LEVEL CONSTANTS (single source of truth) ----------
const XP_WALKER = 10;
const XP_RUNNER = 15;
const XP_BRUTE = 35;
const XP_HEADSHOT = 5;
const XP_PICKUP = 2;
const XP_NIGHT = 25;
const NIGHT_LENGTH = 120; // seconds of run time per "night survived" reward
const XP_BASE = 80;
const XP_PER_LEVEL = 60;
const HP_BASE = 100;
const HP_PER_LEVEL = 8;

function xpToNext(level: number): number {
  return XP_BASE + (level - 1) * XP_PER_LEVEL;
}

// ---------- settings ----------
interface Settings {
  volume: number;
  sens: number;
  quality: 'low' | 'medium' | 'high';
  motionBlur: boolean;
}
const DEFAULT_SETTINGS: Settings = { volume: 0.8, sens: 1.0, quality: 'high', motionBlur: false };
const SETTINGS_KEY = 'son-isik-settings-v1';
const BEST_LEVEL_KEY = 'son-isik-best-level';

function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const p = JSON.parse(raw);
    return { ...DEFAULT_SETTINGS, ...p };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}
function saveSettings(s: Settings): void {
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(s)); } catch { /* ignore */ }
}
function loadBestLevel(): number {
  try { return parseInt(localStorage.getItem(BEST_LEVEL_KEY) ?? '1', 10) || 1; } catch { return 1; }
}
function saveBestLevel(lvl: number): void {
  try { localStorage.setItem(BEST_LEVEL_KEY, String(lvl)); } catch { /* ignore */ }
}

// ---------- game state ----------
type GameState = 'menu' | 'playing' | 'paused' | 'dead';
interface Game {
  state: GameState;
  hp: number; maxHp: number;
  hunger: number; thirst: number;
  food: number; water: number; med: number;
  ammoMag: number; ammoRes: number;
  kills: number;
  xp: number; totalXp: number; level: number;
  bestLevel: number;
  nightsSurvived: number;
  runTime: number;
  nightAccum: number;
  levelUpFlash: number;
  announcedLevel: number;
  time: number;
  paused: boolean;
}
const game: Game = {
  state: 'menu', hp: HP_BASE, maxHp: HP_BASE, hunger: 100, thirst: 100,
  food: 0, water: 0, med: 0, ammoMag: 12, ammoRes: 60, kills: 0,
  xp: 0, totalXp: 0, level: 1, bestLevel: 1, nightsSurvived: 0,
  runTime: 0, nightAccum: 0, levelUpFlash: 0, announcedLevel: 0, time: 0, paused: false,
};

// ---------- scene ----------
const canvas = document.getElementById('game') as HTMLCanvasElement;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0a1218);
scene.fog = new THREE.FogExp2(0x0a1218, 0.012);

const camera = new THREE.PerspectiveCamera(72, window.innerWidth / window.innerHeight, 0.1, 400);
camera.position.set(0, 1.6, 0);

const ambient = new THREE.AmbientLight(0x6a7a8a, 0.55);
scene.add(ambient);
const sun = new THREE.DirectionalLight(0xffd9a3, 1.35);
sun.position.set(40, 60, 30);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.near = 1; sun.shadow.camera.far = 200;
sun.shadow.camera.left = -80; sun.shadow.camera.right = 80;
sun.shadow.camera.top = 80; sun.shadow.camera.bottom = -80;
scene.add(sun);
const hemi = new THREE.HemisphereLight(0x88aacc, 0x2a3a2a, 0.35);
scene.add(hemi);

// ---------- world ----------
const WORLD = 120;
const HALF = WORLD / 2;
const colliders: THREE.Box3[] = [];
const interactables: { mesh: THREE.Object3D; type: 'food' | 'water' | 'med' | 'ammo'; amount: number }[] = [];
const pickups: THREE.Object3D[] = [];

function addCollider(b: THREE.Box3): void { colliders.push(b); }

function makeBox(w: number, h: number, d: number, color: number, x: number, y: number, z: number, opts: { rot?: number; castShadow?: boolean; receiveShadow?: boolean } = {}): THREE.Mesh {
  const g = new THREE.BoxGeometry(w, h, d);
  const m = new THREE.MeshStandardMaterial({ color, roughness: 0.85, metalness: 0.05 });
  const mesh = new THREE.Mesh(g, m);
  mesh.position.set(x, y + h / 2, z);
  if (opts.rot) mesh.rotation.y = opts.rot;
  mesh.castShadow = opts.castShadow ?? true;
  mesh.receiveShadow = opts.receiveShadow ?? true;
  scene.add(mesh);
  addCollider(new THREE.Box3().setFromObject(mesh));
  return mesh;
}

function makeGround(): void {
  const g = new THREE.PlaneGeometry(WORLD, WORLD, 40, 40);
  const m = new THREE.MeshStandardMaterial({ color: 0x2a3328, roughness: 0.98, metalness: 0 });
  const mesh = new THREE.Mesh(g, m);
  mesh.rotation.x = -Math.PI / 2;
  mesh.receiveShadow = true;
  scene.add(mesh);
  // height noise
  const pos = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    const h = (Math.sin(x * 0.07) * Math.cos(z * 0.09) * 0.6) + (Math.sin((x + z) * 0.04) * 0.4);
    pos.setY(i, h);
  }
  g.computeVertexNormals();
}

function buildWorld(): void {
  makeGround();
  // buildings / cover
  const rng = (a: number, b: number) => a + Math.random() * (b - a);
  for (let i = 0; i < 14; i++) {
    const w = rng(4, 9), h = rng(3, 7), d = rng(4, 9);
    const x = rng(-HALF + 8, HALF - 8), z = rng(-HALF + 8, HALF - 8);
    if (Math.hypot(x, z) < 8) continue;
    makeBox(w, h, d, 0x4a4f52, x, 0, z);
  }
  // walls
  for (let i = 0; i < 22; i++) {
    const x = rng(-HALF + 5, HALF - 5), z = rng(-HALF + 5, HALF - 5);
    if (Math.hypot(x, z) < 6) continue;
    const horizontal = Math.random() < 0.5;
    makeBox(horizontal ? rng(6, 14) : 0.6, rng(1.2, 2.2), horizontal ? 0.6 : rng(6, 14), 0x5a5548, x, 0, z);
  }
  // cars
  for (let i = 0; i < 16; i++) {
    const x = rng(-HALF + 6, HALF - 6), z = rng(-HALF + 6, HALF - 6);
    if (Math.hypot(x, z) < 8) continue;
    makeBox(2.2, 1.0, 4.2, 0x3a3f44, x, 0, z, { rot: Math.random() * Math.PI });
  }
  // trees
  for (let i = 0; i < 40; i++) {
    const x = rng(-HALF + 4, HALF - 4), z = rng(-HALF + 4, HALF - 4);
    if (Math.hypot(x, z) < 6) continue;
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.25, 2.4, 7), new THREE.MeshStandardMaterial({ color: 0x3a2a1a, roughness: 1 }));
    trunk.position.set(x, 1.2, z); trunk.castShadow = true; scene.add(trunk);
    addCollider(new THREE.Box3().setFromObject(trunk));
    const canopy = new THREE.Mesh(new THREE.SphereGeometry(1.6, 10, 8), new THREE.MeshStandardMaterial({ color: 0x2a4a2a, roughness: 0.9 }));
    canopy.position.set(x, 3.4, z); canopy.castShadow = true; scene.add(canopy);
  }

  // pickups
  const kinds: Array<'food' | 'water' | 'med' | 'ammo'> = ['food', 'water', 'med', 'ammo'];
  for (let i = 0; i < 60; i++) {
    const x = rng(-HALF + 4, HALF - 4), z = rng(-HALF + 4, HALF - 4);
    if (Math.hypot(x, z) < 6) continue;
    const k = kinds[Math.floor(Math.random() * kinds.length)];
    const col = k === 'food' ? 0xd9a03a : k === 'water' ? 0x3a8ad9 : k === 'med' ? 0xe8e8e8 : 0x8a7a5a;
    const m = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.45, 0.45), new THREE.MeshStandardMaterial({ color: col, emissive: col, emissiveIntensity: 0.2 }));
    m.position.set(x, 0.4, z);
    m.userData.type = k;
    scene.add(m);
    pickups.push(m);
  }
}

// ---------- zombies ----------
const zombies: Zombie[] = [];
function spawnZombies(): void {
  const rng = (a: number, b: number) => a + Math.random() * (b - a);
  // pre-place in 1-4 sized groups
  let placed = 0;
  const target = 38;
  while (placed < target) {
    const gx = rng(-HALF + 6, HALF - 6), gz = rng(-HALF + 6, HALF - 6);
    if (Math.hypot(gx, gz) < 12) continue;
    const size = 1 + Math.floor(Math.random() * 4);
    for (let i = 0; i < size && placed < target; i++) {
      const kind: ZombieKind = Math.random() < 0.55 ? 'walker' : Math.random() < 0.7 ? 'runner' : 'brute';
      const z = makeZombie(gx + rng(-2.5, 2.5), gz + rng(-2.5, 2.5), kind);
      zombies.push(z);
      placed++;
    }
  }
}

function addZombieMeshes(): void {
  for (const z of zombies) {
    const g = new THREE.Group();
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(z.size * 0.35, z.size * 0.9, 6, 8), new THREE.MeshStandardMaterial({ color: 0x6b7a5a, roughness: 0.9 }));
    body.position.y = z.size * 0.9;
    body.castShadow = true;
    g.add(body);
    const head = new THREE.Mesh(new THREE.SphereGeometry(z.size * 0.22, 8, 6), new THREE.MeshStandardMaterial({ color: 0x7a8a6a, roughness: 0.85 }));
    head.position.y = z.size * 1.6;
    head.castShadow = true;
    g.add(head);
    z.userData = { group: g, body, head };
    scene.add(g);
  }
}

// ---------- player ----------
const player = {
  pos: new THREE.Vector3(0, 0, 0),
  yaw: 0, pitch: 0,
  vel: new THREE.Vector3(),
  onGround: true,
  sprinting: false,
  crouching: false,
  hp: HP_BASE,
};

// ---------- input ----------
const keys = new Set<string>();
const mouse = { x: 0, y: 0, locked: false, down: false, rightDown: false };
const isTouch = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
let mobile = false;

function isMobileUA(): boolean { return /Mobi|Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && window.innerWidth < 900); }

// ---------- audio ----------
const audio = new AudioSys();

// ---------- settings wiring ----------
const settings = loadSettings();
function applySettings(): void {
  audio.setVolume(settings.volume);
  renderer.setPixelRatio(settings.quality === 'low' ? 1 : settings.quality === 'medium' ? Math.min(window.devicePixelRatio, 1.5) : Math.min(window.devicePixelRatio, 2));
  sun.castShadow = settings.quality !== 'low';
}
applySettings();

// ---------- HUD refs ----------
const el = (id: string) => document.getElementById(id)!;
const hudHp = el('hp-num');
const hudHpFill = el('hp-fill') as HTMLElement;
const hudHunger = el('hunger-fill') as HTMLElement;
const hudThirst = el('thirst-fill') as HTMLElement;
const hudLevel = el('level-num');
const hudXpFill = el('xp-fill') as HTMLElement;
const hudKills = el('kill-num');
const hudFood = el('inv-food');
const hudWater = el('inv-water');
const hudMed = el('inv-med');
const hudAmmoMag = el('ammo-mag');
const hudAmmoRes = el('ammo-res');
const hudReload = el('reload-hint');
const crosshair = el('crosshair');
const hitmarker = el('hitmarker');
const announce = el('announce');
const hint = el('hint');
const hurt = el('hurt');
const deathLevel = el('death-level');
const deathXp = el('death-xp');
const deathTime = el('death-wave');
const deathKills = el('death-kills');
const hpBox = document.querySelector('.hp-box') as HTMLElement;

// ---------- helpers ----------
function clamp(v: number, a: number, b: number): number { return Math.max(a, Math.min(b, v)); }
function announceText(text: string, sub?: string, dur = 2200): void {
  announce.innerHTML = sub ? `${text}<small>${sub}</small>` : text;
  announce.classList.add('show');
  window.setTimeout(() => announce.classList.remove('show'), dur);
}

function addXp(amount: number): void {
  if (game.state !== 'playing') return;
  game.xp += amount;
  game.totalXp += amount;
  // level up loop
  while (game.xp >= xpToNext(game.level)) {
    game.xp -= xpToNext(game.level);
    game.level++;
    game.maxHp += HP_PER_LEVEL;
    game.hp = Math.min(game.maxHp, game.hp + HP_PER_LEVEL);
    game.levelUpFlash = 1.6;
    announceText(`SEVIYE ${game.level}`, `+${HP_PER_LEVEL} MAX CAN`, 2600);
    audio.levelUp();
    if (game.level > game.bestLevel) { game.bestLevel = game.level; saveBestLevel(game.bestLevel); }
  }
}

function resetRun(): void {
  game.hp = HP_BASE; game.maxHp = HP_BASE;
  game.hunger = 100; game.thirst = 100;
  game.food = 0; game.water = 0; game.med = 0;
  game.ammoMag = 12; game.ammoRes = 60;
  game.kills = 0;
  game.xp = 0; game.totalXp = 0; game.level = 1;
  game.nightsSurvived = 0; game.runTime = 0; game.nightAccum = 0;
  game.levelUpFlash = 0; game.announcedLevel = 0;
  game.bestLevel = loadBestLevel();
  player.pos.set(0, 0, 0); player.vel.set(0, 0, 0); player.yaw = 0; player.pitch = 0;
  camera.position.copy(player.pos).add(new THREE.Vector3(0, 1.6, 0));
  // clear pickups meshes already in scene; reset interactables
  for (const p of pickups) { if (p.parent) p.parent.remove(p); }
  pickups.length = 0;
  interactables.length = 0;
  // rebuild
  buildWorld();
  // rebuild pickups handled inside buildWorld
  // zombies
  zombies.length = 0;
  for (const z of [...zombies]) { /* noop */ }
  spawnZombies();
  // remove old zombie meshes
  scene.traverse((o) => { if (o.userData && o.userData._zombie) scene.remove(o); });
  addZombieMeshes();
  game.state = 'playing';
  document.getElementById('menu')!.classList.add('hidden');
  document.getElementById('death')!.classList.add('hidden');
  document.getElementById('hud')!.classList.remove('hidden');
  document.getElementById('mobile-controls')!.classList.toggle('hidden', !mobile);
  audio.startAmbience();
  audio.resume();
}

function die(): void {
  if (game.state !== 'playing') return;
  game.state = 'dead';
  if (game.level > game.bestLevel) { game.bestLevel = game.level; saveBestLevel(game.bestLevel); }
  deathLevel.textContent = String(game.level);
  deathXp.textContent = String(game.totalXp);
  deathTime.textContent = `${Math.floor(game.runTime)}s`;
  deathKills.textContent = String(game.kills);
  document.getElementById('hud')!.classList.add('hidden');
  document.getElementById('mobile-controls')!.classList.add('hidden');
  document.getElementById('death')!.classList.remove('hidden');
  audio.playerDeath();
  try { (document as any).exitPointerLock?.(); } catch { /* ignore */ }
}

// ---------- collision ----------
function collides(pos: THREE.Vector3, radius: number): boolean {
  const box = new THREE.Box3().setFromCenterAndSize(pos, new THREE.Vector3(radius * 2, 1.8, radius * 2));
  for (const c of colliders) { if (c.intersectsBox(box)) return true; }
  return false;
}

// ---------- movement ----------
function updatePlayer(dt: number): void {
  if (game.state !== 'playing') return;
  const speed = (game.kills > 0 ? 0 : 0) + (player.sprinting ? 6.2 : 3.6) * (player.crouching ? 0.55 : 1);
  const fwd = new THREE.Vector3(Math.sin(player.yaw), 0, Math.cos(player.yaw));
  const right = new THREE.Vector3(Math.cos(player.yaw), 0, -Math.sin(player.yaw));
  const move = new THREE.Vector3();
  if (keys.has('w') || keys.has('W')) move.add(fwd);
  if (keys.has('s') || keys.has('S')) move.sub(fwd);
  if (keys.has('a') || keys.has('A')) move.sub(right);
  if (keys.has('d') || keys.has('D')) move.add(right);
  if (move.lengthSq() > 0) move.normalize();
  player.vel.x = move.x * speed;
  player.vel.z = move.z * speed;
  // gravity
  player.vel.y -= 18 * dt;
  if (player.onGround) player.vel.y = Math.max(player.vel.y, 0);
  // apply
  const next = player.pos.clone().addScaledVector(player.vel, dt);
  if (!collides(new THREE.Vector3(next.x, player.pos.y, player.pos.z), 0.4)) player.pos.x = next.x;
  if (!collides(new THREE.Vector3(player.pos.x, player.pos.y, next.z), 0.4)) player.pos.z = next.z;
  player.pos.y += player.vel.y * dt;
  if (player.pos.y <= 0) { player.pos.y = 0; player.vel.y = 0; player.onGround = true; }
  else player.onGround = false;
  if (move.lengthSq() > 0 && player.onGround) audio.step();
  // running aggro
  if (player.sprinting && move.lengthSq() > 0) aggroNear(14);
}

// ---------- aggro ----------
function aggroNear(radius: number): void {
  for (const z of zombies) {
    if (z.dead) continue;
    const dx = z.x - player.pos.x, dz = z.z - player.pos.z;
    if (dx * dx + dz * dz < radius * radius) {
      z.state = 'chase'; z.aggroTimer = 6;
    }
  }
}

// ---------- zombies update ----------
function updateZombies(dt: number): void {
  if (game.state !== 'playing') return;
  for (const z of zombies) {
    if (z.dead) { z.deathT += dt; continue; }
    // proximity aggro
    const dx = player.pos.x - z.x, dz = player.pos.z - z.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 9) { z.state = 'chase'; z.aggroTimer = 5; }
    if (z.aggroTimer > 0) { z.aggroTimer -= dt; if (z.aggroTimer <= 0 && z.state === 'chase' && dist > 16) z.state = 'wander'; }
    // state machine
    let tx = z.x, tz = z.z;
    if (z.state === 'chase') { tx = player.pos.x; tz = player.pos.z; }
    else if (z.state === 'wander') {
      z.wanderTimer -= dt;
      if (z.wanderTimer <= 0) { z.wanderAngle = Math.random() * Math.PI * 2; z.wanderTimer = 2 + Math.random() * 3; }
      tx = z.x + Math.cos(z.wanderAngle) * 4; tz = z.z + Math.sin(z.wanderAngle) * 4;
    } else {
      // idle: small drift
      z.wanderTimer -= dt;
      if (z.wanderTimer <= 0) { z.wanderAngle = Math.random() * Math.PI * 2; z.wanderTimer = 3 + Math.random() * 4; }
      tx = z.x + Math.cos(z.wanderAngle) * 1.5; tz = z.z + Math.sin(z.wanderAngle) * 1.5;
    }
    const ax = tx - z.x, az = tz - z.z;
    const al = Math.hypot(ax, az) || 1;
    const targetSpeed = z.state === 'chase' ? z.speed : z.state === 'wander' ? z.speed * 0.45 : z.speed * 0.15;
    z.vx = (ax / al) * targetSpeed;
    z.vy = (az / al) * targetSpeed;
    // avoid colliders roughly
    z.x += z.vx * dt; z.z += z.vy * dt;
    z.angle = Math.atan2(z.vy, z.vx);
    z.anim += dt * (z.state === 'chase' ? 8 : 3);
    // groan
    z.groanT -= dt;
    if (z.groanT <= 0) { audio.groan(z.kind, 0.6); z.groanT = 3 + Math.random() * 4; }
    // attack
    z.attackCooldown -= dt;
    if (dist < 1.5 && z.attackCooldown <= 0) {
      z.attackCooldown = 1.1;
      game.hp -= z.damage;
      audio.zombieAttack(z.kind, 0.9);
      audio.hurt();
      hurt.style.opacity = '1';
      window.setTimeout(() => (hurt.style.opacity = '0'), 180);
      if (game.hp <= 0) { game.hp = 0; die(); }
    }
    // deaggro: if chase but far, drop
    if (z.state === 'chase' && dist > 22) { z.state = 'wander'; z.aggroTimer = 0; }
  }
}

// ---------- shooting ----------
let reloadTimer = 0;
let reloading = false;
let meleeCooldown = 0;
function shoot(): void {
  if (game.state !== 'playing') return;
  if (reloading) return;
  if (game.ammoMag <= 0) { audio.dryFire(); return; }
  game.ammoMag--;
  audio.shoot();
  // raycast
  const ray = new THREE.Raycaster();
  ray.setFromCamera(new THREE.Vector2(0, 0), camera);
  const targets = zombies.filter((z) => !z.dead).map((z) => z.userData.group as THREE.Object3D);
  const hits = ray.intersectObjects(targets, true);
  if (hits.length) {
    const h = hits[0];
    const z = zombies.find((zz) => zz.userData.group === (h.object.parent?.parent ?? h.object.parent));
    if (z) {
      const head = h.object === z.userData.head;
      z.hp -= head ? 60 : 22;
      z.hitFlash = 0.15;
      audio.hit(head);
      hitmarker.classList.remove('head');
      if (head) hitmarker.classList.add('head');
      hitmarker.classList.add('show');
      window.setTimeout(() => hitmarker.classList.remove('show'), 120);
      aggroNear(20);
      if (z.hp <= 0) {
        z.dead = true; z.deathT = 0;
        game.kills++;
        addXp(xpFor(z, head));
        audio.death(0.9);
      }
    }
  }
  crosshair.classList.add('wide');
  window.setTimeout(() => crosshair.classList.remove('wide'), 80);
}

function melee(): void {
  if (game.state !== 'playing') return;
  if (meleeCooldown > 0) return;
  meleeCooldown = 0.45;
  audio.meleeSwing();
  const fwd = new THREE.Vector3(Math.sin(player.yaw), 0, Math.cos(player.yaw));
  let hit = false;
  for (const z of zombies) {
    if (z.dead) continue;
    const dx = z.x - player.pos.x, dz = z.z - player.pos.z;
    if (Math.hypot(dx, dz) < 1.9 && (dx * fwd.x + dz * fwd.z) > 0) {
      z.hp -= 35; z.hitFlash = 0.15; audio.meleeHit(); hit = true;
      aggroNear(16);
      if (z.hp <= 0) { z.dead = true; z.deathT = 0; game.kills++; addXp(xpFor(z, false)); audio.death(0.9); }
    }
  }
  if (!hit) { /* miss */ }
}

function reload(): void {
  if (game.state !== 'playing' || reloading || game.ammoRes <= 0 || game.ammoMag >= 12) return;
  reloading = true; reloadTimer = 1.6; audio.reloadStart();
  hudReload.classList.remove('hidden');
}

// ---------- pickups ----------
function updatePickups(dt: number): void {
  if (game.state !== 'playing') return;
  for (let i = pickups.length - 1; i >= 0; i--) {
    const p = pickups[i];
    const dx = p.position.x - player.pos.x, dz = p.position.z - player.pos.z;
    const dist = Math.hypot(dx, dz);
    p.rotation.y += dt * 1.6;
    p.position.y = 0.4 + Math.sin(game.time * 2 + i) * 0.12;
    if (dist < 1.6) {
      const type = p.userData.type as 'food' | 'water' | 'med' | 'ammo';
      if (type === 'food') game.food++;
      else if (type === 'water') game.water++;
      else if (type === 'med') game.med++;
      else game.ammoRes = Math.min(120, game.ammoRes + 12);
      audio.pickup(type === 'med');
      addXp(XP_PICKUP);
      scene.remove(p);
      pickups.splice(i, 1);
      // interactables cleanup not needed
    }
  }
}

// ---------- hunger/thirst ----------
function updateNeeds(dt: number): void {
  if (game.state !== 'playing') return;
  game.hunger = Math.max(0, game.hunger - dt * 0.6);
  game.thirst = Math.max(0, game.thirst - dt * 1.0);
  if (game.hunger <= 0 || game.thirst <= 0) {
    game.hp = Math.max(0, game.hp - dt * 4);
    if (game.hp <= 0) die();
  }
}

// ---------- eat/drink/heal ----------
function tryEat(): void {
  if (game.state !== 'playing') return;
  if (game.food <= 0) return;
  game.food--; game.hunger = Math.min(100, game.hunger + 35);
  audio.pickup(false);
}
function tryDrink(): void {
  if (game.state !== 'playing') return;
  if (game.water <= 0) return;
  game.water--; game.thirst = Math.min(100, game.thirst + 40);
  audio.pickup(false);
}
function tryHeal(): void {
  if (game.state !== 'playing') return;
  if (game.med <= 0) return;
  game.med--; game.hp = Math.min(game.maxHp, game.hp + 40);
  audio.pickup(true);
}

// ---------- night survival ----------
function updateNight(dt: number): void {
  if (game.state !== 'playing') return;
  game.runTime += dt;
  game.nightAccum += dt;
  if (game.nightAccum >= NIGHT_LENGTH) {
    game.nightAccum -= NIGHT_LENGTH;
    game.nightsSurvived++;
    addXp(XP_NIGHT);
    announceText('GECE ATLATILDI', `+${XP_NIGHT} XP`, 2400);
  }
}

// ---------- HUD update ----------
function updateHUD(): void {
  if (game.state !== 'playing') return;
  hudHp.textContent = String(Math.ceil(game.hp));
  hudHpFill.style.width = `${(game.hp / game.maxHp) * 100}%`;
  hudHunger.style.width = `${game.hunger}%`;
  hudThirst.style.width = `${game.thirst}%`;
  hudLevel.textContent = String(game.level);
  const need = xpToNext(game.level);
  hudXpFill.style.width = `${Math.min(100, (game.xp / need) * 100)}%`;
  hudKills.textContent = String(game.kills);
  hudFood.textContent = String(game.food);
  hudWater.textContent = String(game.water);
  hudMed.textContent = String(game.med);
  hudAmmoMag.textContent = String(game.ammoMag);
  hudAmmoRes.textContent = String(game.ammoRes);
  hudAmmoMag.classList.toggle('empty', game.ammoMag === 0);
  hpBox.classList.toggle('low', game.hp / game.maxHp < 0.3);
  // level up flash overlay
  if (game.levelUpFlash > 0) {
    game.levelUpFlash -= 0.016;
    announce.style.opacity = String(Math.min(1, game.levelUpFlash));
  }
}

// ---------- render loop ----------
let last = performance.now();
function loop(now: number): void {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  if (game.state === 'playing' && !game.paused) {
    game.time += dt;
    updatePlayer(dt);
    updateZombies(dt);
    updatePickups(dt);
    updateNeeds(dt);
    updateNight(dt);
    if (reloading) { reloadTimer -= dt; if (reloadTimer <= 0) { reloading = false; const take = Math.min(12 - game.ammoMag, game.ammoRes); game.ammoMag += take; game.ammoRes -= take; hudReload.classList.add('hidden'); audio.reloadEnd(); } }
    if (meleeCooldown > 0) meleeCooldown -= dt;
    updateHUD();
  }
  // render zombies meshes
  for (const z of zombies) {
    const ud = z.userData as { group: THREE.Group; body: THREE.Mesh; head: THREE.Mesh };
    if (!ud) continue;
    if (z.dead) {
      ud.group.position.set(z.x, 0, z.z);
      ud.group.rotation.y = z.angle;
      ud.group.scale.y = Math.max(0.05, 1 - z.deathT * 1.2);
      ud.body.material = new THREE.MeshStandardMaterial({ color: 0x2a2a2a, transparent: true, opacity: Math.max(0, 1 - z.deathT) });
      if (z.deathT > 1.6) { if (ud.group.parent) ud.group.parent.remove(ud.group); }
    } else {
      ud.group.position.set(z.x, 0, z.z);
      ud.group.rotation.y = z.angle;
      const bob = Math.sin(z.anim) * 0.06;
      ud.body.position.y = z.size * 0.9 + bob;
      if (z.hitFlash > 0) { z.hitFlash -= dt; ud.body.material = new THREE.MeshStandardMaterial({ color: 0xff6644, emissive: 0xff3300, emissiveIntensity: 0.6 }); }
      else { ud.body.material = new THREE.MeshStandardMaterial({ color: z.kind === 'brute' ? 0x5a5a62 : z.kind === 'runner' ? 0x7a6a5a : 0x6b7a5a, roughness: 0.9 }); }
    }
  }
  camera.position.copy(player.pos).add(new THREE.Vector3(0, 1.6 - (player.crouching ? 0.5 : 0), 0));
  camera.rotation.order = 'YXZ';
  camera.rotation.y = player.yaw;
  camera.rotation.x = player.pitch;
  renderer.render(scene, camera);
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);

// ---------- input wiring ----------
window.addEventListener('keydown', (e) => {
  keys.add(e.key);
  if (e.key === 'Escape') {
    if (game.state === 'playing') { game.paused = true; game.state = 'paused'; document.getElementById('pause')!.classList.remove('hidden'); try { (document as any).exitPointerLock?.(); } catch {} }
    else if (game.state === 'paused') { game.paused = false; game.state = 'playing'; document.getElementById('pause')!.classList.add('hidden'); }
  }
  if (e.key === 'r' || e.key === 'R') reload();
  if (e.key === 'e' || e.key === 'E') tryEat();
  if (e.key === 'q' || e.key === 'Q') tryDrink();
  if (e.key === 'h' || e.key === 'H') tryHeal();
  if (e.key === 'Shift') player.sprinting = true;
  if (e.key === 'Control') player.crouching = true;
});
window.addEventListener('keyup', (e) => {
  keys.delete(e.key);
  if (e.key === 'Shift') player.sprinting = false;
  if (e.key === 'Control') player.crouching = false;
});

window.addEventListener('mousedown', (e) => {
  if (e.button === 0) { mouse.down = true; shoot(); }
  if (e.button === 2) { mouse.rightDown = true; melee(); }
});
window.addEventListener('mouseup', (e) => {
  if (e.button === 0) mouse.down = false;
  if (e.button === 2) mouse.rightDown = false;
});
window.addEventListener('contextmenu', (e) => e.preventDefault());

window.addEventListener('mousemove', (e) => {
  if (!mouse.locked) return;
  const sens = settings.sens * 0.002;
  player.yaw -= e.movementX * sens;
  player.pitch -= e.movementY * sens;
  player.pitch = clamp(player.pitch, -1.4, 1.4);
});

canvas.addEventListener('click', () => {
  if (game.state === 'playing' && !mouse.locked) {
    canvas.requestPointerLock?.();
  }
});
document.addEventListener('pointerlockchange', () => {
  mouse.locked = document.pointerLockElement === canvas;
});

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// ---------- mobile ----------
function setupMobile(): void {
  mobile = true;
  document.getElementById('app')!.classList.add('mobile');
  const joyZone = document.getElementById('joy-zone')!;
  const knob = document.getElementById('joy-knob')!;
  let cx = 0, cy = 0, active = false, baseX = 0, baseY = 0;
  const start = (x: number, y: number) => {
    active = true; baseX = x; baseY = y; cx = 0; cy = 0;
    knob.style.transform = 'translate(0px,0px)';
  };
  const move = (x: number, y: number) => {
    if (!active) return;
    const dx = x - baseX, dy = y - baseY;
    const d = Math.hypot(dx, dy);
    const r = 50;
    const k = d > r ? r / d : 1;
    cx = dx * k; cy = dy * k;
    knob.style.transform = `translate(${cx}px,${cy}px)`;
    // map to keys
    keys.clear();
    if (cy < -15) keys.add('w');
    if (cy > 15) keys.add('s');
    if (cx < -15) keys.add('a');
    if (cx > 15) keys.add('d');
    player.sprinting = d > 42;
  };
  const end = () => { active = false; cx = 0; cy = 0; knob.style.transform = 'translate(0px,0px)'; keys.clear(); player.sprinting = false; };
  joyZone.addEventListener('touchstart', (e) => { const t = e.changedTouches[0]; start(t.clientX, t.clientY); e.preventDefault(); }, { passive: false });
  joyZone.addEventListener('touchmove', (e) => { const t = e.changedTouches[0]; move(t.clientX, t.clientY); e.preventDefault(); }, { passive: false });
  joyZone.addEventListener('touchend', (e) => { end(); e.preventDefault(); }, { passive: false });
  // buttons
  const bindBtn = (id: string, fn: () => void) => {
    const b = document.getElementById(id)!;
    b.addEventListener('touchstart', (e) => { b.classList.add('active'); fn(); e.preventDefault(); }, { passive: false });
    b.addEventListener('touchend', () => b.classList.remove('active'));
  };
  bindBtn('btn-fire', shoot);
  bindBtn('btn-melee', melee);
  bindBtn('btn-reload', reload);
  bindBtn('btn-eat', tryEat);
  bindBtn('btn-drink', tryDrink);
  bindBtn('btn-heal', tryHeal);
}
if (isMobileUA()) setupMobile();

// ---------- menu wiring ----------
function showMenu(): void {
  game.state = 'menu';
  document.getElementById('hud')!.classList.add('hidden');
  document.getElementById('mobile-controls')!.classList.add('hidden');
  document.getElementById('pause')!.classList.add('hidden');
  document.getElementById('death')!.classList.add('hidden');
  document.getElementById('menu')!.classList.remove('hidden');
}

el('btn-start').addEventListener('click', () => { audio.unlock(); resetRun(); });
const btnSettings = el('btn-settings');
const menuMain = el('menu-main');
const menuSettings = el('menu-settings');
btnSettings.addEventListener('click', () => { menuMain.classList.add('hidden'); menuSettings.classList.remove('hidden'); document.getElementById('menu')!.classList.add('sub'); });

// settings controls
const volSlider = el('set-volume') as HTMLInputElement;
const sensSlider = el('set-sens') as HTMLInputElement;
const volVal = el('set-volume-val');
const sensVal = el('set-sens-val');
volSlider.value = String(Math.round(settings.volume * 100));
volVal.textContent = volSlider.value;
volSlider.addEventListener('input', () => { settings.volume = parseInt(volSlider.value) / 100; volVal.textContent = volSlider.value; audio.setVolume(settings.volume); saveSettings(settings); });
sensSlider.value = String(Math.round(settings.sens * 100));
sensVal.textContent = (settings.sens).toFixed(1);
sensSlider.addEventListener('input', () => { settings.sens = parseInt(sensSlider.value) / 100; sensVal.textContent = settings.sens.toFixed(1); saveSettings(settings); });

const qBtns = document.querySelectorAll('#set-quality button');
qBtns.forEach((b) => {
  if ((b as HTMLElement).dataset.q === settings.quality) b.classList.add('active');
  b.addEventListener('click', () => {
    qBtns.forEach((x) => x.classList.remove('active'));
    b.classList.add('active');
    settings.quality = (b as HTMLElement).dataset.q as Settings['quality'];
    applySettings(); saveSettings(settings);
  });
});

const mbToggle = el('set-mb') as HTMLButtonElement;
mbToggle.setAttribute('aria-pressed', String(settings.motionBlur));
mbToggle.addEventListener('click', () => { settings.motionBlur = !settings.motionBlur; mbToggle.setAttribute('aria-pressed', String(settings.motionBlur)); saveSettings(settings); });

el('btn-settings-back').addEventListener('click', () => { menuMain.classList.remove('hidden'); menuSettings.classList.add('hidden'); document.getElementById('menu')!.classList.remove('sub'); });
el('btn-resume').addEventListener('click', () => { game.paused = false; game.state = 'playing'; el('pause').classList.add('hidden'); audio.resume(); });
el('btn-quit').addEventListener('click', () => { showMenu(); });
el('btn-restart').addEventListener('click', () => { audio.unlock(); resetRun(); });
el('btn-death-menu').addEventListener('click', () => { showMenu(); });

// ---------- init ----------
buildWorld();
spawnZombies();
addZombieMeshes();
game.bestLevel = loadBestLevel();
// loading fade
window.setTimeout(() => { const l = document.getElementById('loading')!; l.classList.add('fade'); window.setTimeout(() => l.classList.add('hidden'), 600); }, 400);

// ---------- cleanup dead zombies meshes ----------
// (handled in loop)
