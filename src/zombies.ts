import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { boxGeo, sphereGeo } from './geo';
import { pbrMat } from './textures';
import { angleDelta, clamp } from './rng';
import { raySphere, resolveCircle, type Collider, type Quality } from './core';
import type { Effects } from './effects';
import type { AudioSys } from './audio';

export type ZombieKind = 'walker' | 'runner' | 'brute';

interface ZombieDef {
  hp: number;
  speedMin: number;
  speedMax: number;
  damage: number;
  attackRange: number;
  attackCooldown: number;
  width: number;
  height: number;
  score: number;
  bodyR: number;
  groan: string;
  eye: number;
}

const DEFS: Record<ZombieKind, ZombieDef> = {
  walker: { hp: 72, speedMin: 1.55, speedMax: 2.2, damage: 10, attackRange: 1.75, attackCooldown: 1.25, width: 1.0, height: 1.0, score: 100, bodyR: 0.36, groan: 'walker', eye: 0xffc46a },
  runner: { hp: 46, speedMin: 3.5, speedMax: 4.3, damage: 8, attackRange: 1.65, attackCooldown: 0.95, width: 0.9, height: 0.95, score: 150, bodyR: 0.32, groan: 'runner', eye: 0xff4a2a },
  brute: { hp: 270, speedMin: 1.3, speedMax: 1.55, damage: 24, attackRange: 2.15, attackCooldown: 1.9, width: 1.42, height: 1.3, score: 300, bodyR: 0.5, groan: 'brute', eye: 0xff2a12 },
};

function flat(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const f = g.index ? g.toNonIndexed() : g;
  for (const n of Object.keys(f.attributes)) {
    if (n !== 'position' && n !== 'normal' && n !== 'uv') f.deleteAttribute(n);
  }
  if (!f.attributes.uv) {
    f.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(f.attributes.position.count * 2), 2));
  }
  return f;
}

function merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const g = mergeGeometries(parts.map(flat), false);
  if (!g) throw new Error('zombie geometry merge failed');
  return g;
}

interface ZombieGeo {
  torso: THREE.BufferGeometry;
  head: THREE.BufferGeometry;
  eyes: THREE.BufferGeometry;
  arm: THREE.BufferGeometry;
  leg: THREE.BufferGeometry;
}

let sharedGeo: ZombieGeo | null = null;

function zombieGeo(): ZombieGeo {
  if (sharedGeo) return sharedGeo;
  // All geometry is in "upper body" local space (origin = waist for torso/head/arms, hip for legs).
  const torso = merge([
    flat(boxGeo(0.5, 0.62, 0.3, 1).translate(0, 0.33, 0.02)),
    flat(boxGeo(0.58, 0.2, 0.32, 1).translate(0, 0.58, 0.02)),
    // ripped shirt hem / belly
    flat(boxGeo(0.44, 0.16, 0.26, 1).translate(0, 0.02, 0.03)),
  ]);
  const head = merge([
    flat(sphereGeo(0.165, 12, 10).scale(0.95, 1.12, 1.0).translate(0, 0.83, 0.05)),
    flat(boxGeo(0.17, 0.085, 0.13, 1).translate(0, 0.735, 0.14)),
    // neck
    flat(boxGeo(0.15, 0.14, 0.15, 1).translate(0, 0.66, 0.03)),
  ]);
  const eyes = merge([
    flat(boxGeo(0.056, 0.038, 0.03, 1).translate(-0.066, 0.87, 0.2)),
    flat(boxGeo(0.056, 0.038, 0.03, 1).translate(0.066, 0.87, 0.2)),
  ]);
  const arm = merge([
    flat(boxGeo(0.135, 0.5, 0.145, 1).translate(0, -0.25, 0)),
    flat(boxGeo(0.12, 0.48, 0.13, 1).rotateX(-0.65).translate(0, -0.69, 0.145)),
    flat(sphereGeo(0.078, 8, 6).translate(0, -0.88, 0.31)),
  ]);
  const leg = merge([
    flat(boxGeo(0.19, 0.86, 0.22, 1).translate(0, -0.43, 0)),
    flat(boxGeo(0.2, 0.13, 0.33, 1).translate(0, -0.855, 0.055)),
  ]);
  sharedGeo = { torso, head, eyes, arm, leg };
  return sharedGeo;
}

interface KindMats {
  skin: THREE.MeshStandardMaterial;
  shirt: THREE.MeshStandardMaterial;
  pants: THREE.MeshStandardMaterial;
  eyes: THREE.MeshBasicMaterial;
}

const matsCache = new Map<ZombieKind, KindMats>();

function kindMats(kind: ZombieKind): KindMats {
  let m = matsCache.get(kind);
  if (m) return m;
  const skinTint = kind === 'runner' ? 0xc8c4b8 : kind === 'brute' ? 0xb09080 : 0xc4c8b0;
  const shirtTint = kind === 'runner' ? 0x9a5048 : kind === 'brute' ? 0xa89878 : 0xc2cad8;
  const pantsTint = kind === 'runner' ? 0x4a4a58 : kind === 'brute' ? 0x5c5446 : 0x6e788e;
  m = {
    skin: pbrMat('skin', skinTint, { normalScale: [0.9, 0.9] }),
    shirt: pbrMat('cloth', shirtTint),
    pants: pbrMat('cloth', pantsTint),
    eyes: new THREE.MeshBasicMaterial({ color: DEFS[kind].eye, fog: false }),
  };
  matsCache.set(kind, m);
  return m;
}

export interface ZombieHit {
  zombie: Zombie;
  t: number;
  head: boolean;
}

export class Zombie {
  readonly kind: ZombieKind;
  readonly def: ZombieDef;
  readonly group = new THREE.Group();
  readonly pos = new THREE.Vector3();
  yaw = 0;
  hp: number;
  maxHp: number;
  speed: number;
  walkT = 0;
  phase: number;
  attackT = 0;
  attackCd = 0.5;
  hitDone = true;
  staggerT = 0;
  staggerDur = 0.3;
  dead = false;
  deadT = 0;
  groanT: number;
  kx = 0;
  kz = 0;
  lunge = 0;
  radius: number;
  homeX: number;
  homeZ: number;
  mode: 'idle' | 'wander' | 'chase' = 'idle';
  wanderX: number;
  wanderZ: number;
  wanderTimer: number;
  aggroTimer: number = 0;
  // parts
  private upper: THREE.Group;
  private armL: THREE.Group;
  private armR: THREE.Group;
  private legL: THREE.Mesh;
  private legR: THREE.Mesh;
  private meshes: THREE.Mesh[] = [];
  private fallen = false;

  constructor(kind: ZombieKind, x: number, z: number, y: number, rng: () => number, castShadow: boolean) {
    this.kind = kind;
    const def = DEFS[kind];
    this.def = def;
    this.maxHp = def.hp;
    this.hp = def.hp;
    this.speed = def.speedMin + (def.speedMax - def.speedMin) * rng();
    this.phase = rng() * Math.PI * 2;
    this.groanT = 1.5 + rng() * 4.5;
    this.radius = def.bodyR * (kind === 'brute' ? 1.15 : 1.0);
    this.pos.set(x, y, z);
    this.homeX = x;
    this.homeZ = z;
    this.wanderX = x;
    this.wanderZ = z;
    this.wanderTimer = 1 + rng() * 2;
    const s = def.width;
    const h = def.height;
    this.group.scale.set(s, h, s);

    const geo = zombieGeo();
    const m = kindMats(kind);
    const mk = (g: THREE.BufferGeometry, mat: THREE.Material, parent: THREE.Object3D) => {
      const mesh = new THREE.Mesh(g, mat);
      mesh.castShadow = castShadow;
      mesh.receiveShadow = false;
      parent.add(mesh);
      this.meshes.push(mesh);
      return mesh;
    };

    // legs hang from the hips (group origin is ground level)
    this.legL = mk(geo.leg, m.pants, this.group);
    this.legL.position.set(-0.135, 0.9, 0);
    this.legR = mk(geo.leg, m.pants, this.group);
    this.legR.position.set(0.135, 0.9, 0);

    this.upper = new THREE.Group();
    this.upper.position.set(0, 0.9, 0);
    this.group.add(this.upper);
    mk(geo.torso, m.shirt, this.upper);
    mk(geo.head, m.skin, this.upper);
    mk(geo.eyes, m.eyes, this.upper);

    this.armL = new THREE.Group();
    this.armL.position.set(-0.33, 0.5, 0.02);
    this.upper.add(this.armL);
    mk(geo.arm, m.shirt, this.armL);

    this.armR = new THREE.Group();
    this.armR.position.set(0.33, 0.5, 0.02);
    this.upper.add(this.armR);
    mk(geo.arm, m.shirt, this.armR);

    // bulk up the brute torso a little
    if (kind === 'brute') {
      this.upper.scale.set(1.12, 1.0, 1.1);
      this.armL.position.x = -0.36;
      this.armR.position.x = 0.36;
    }
    this.armL.rotation.x = -1.25;
    this.armR.rotation.x = -1.15;
  }

  get forwardX(): number {
    return Math.sin(this.yaw);
  }

  get forwardZ(): number {
    return Math.cos(this.yaw);
  }

  /** Head / chest / leg spheres in world space for bullet tests. */
  hitTest(origin: THREE.Vector3, dir: THREE.Vector3, maxDist: number): { t: number; head: boolean } | null {
    const w = this.def.width;
    const h = this.def.height;
    const fx = this.forwardX;
    const fz = this.forwardZ;
    const bx = this.pos.x + fx * 0.12 * w;
    const bz = this.pos.z + fz * 0.12 * w;
    const headT = raySphere(origin, dir, bx, this.pos.y + 1.73 * h, bz, 0.215 * h);
    if (headT > 0 && headT < maxDist) return { t: headT, head: true };
    const chestT = raySphere(origin, dir, this.pos.x, this.pos.y + 1.22 * h, this.pos.z, this.def.bodyR * 1.02 * w);
    if (chestT > 0 && chestT < maxDist) return { t: chestT, head: false };
    const legT = raySphere(origin, dir, this.pos.x, this.pos.y + 0.55 * h, this.pos.z, 0.37 * w);
    if (legT > 0 && legT < maxDist) return { t: legT, head: false };
    return null;
  }

  update(
    dt: number,
    time: number,
    px: number,
    pz: number,
    playerSpeed: number,
    noisePulse: boolean,
    colliders: Collider[],
    heightAt: (x: number, z: number) => number,
    onAttack: (z: Zombie, dmg: number) => void
  ): void {
    const def = this.def;
    if (this.dead) {
      this.deadT += dt;
      const k = clamp(this.deadT / 0.5, 0, 1);
      const e = 1 - (1 - k) * (1 - k);
      if (!this.fallen) {
        this.group.rotation.x = -e * (Math.PI / 2) * 0.96;
        this.group.position.y = this.pos.y + 0.1 * e;
        if (k >= 1) this.fallen = true;
      }
      // limbs relax
      this.armL.rotation.x += (-0.5 - this.armL.rotation.x) * Math.min(1, dt * 6);
      this.armR.rotation.x += (-0.4 - this.armR.rotation.x) * Math.min(1, dt * 6);
      return;
    }

    const dx = px - this.pos.x;
    const dz = pz - this.pos.z;
    const dist = Math.hypot(dx, dz) || 0.0001;

    // aggro bookkeeping
    if (noisePulse && dist < 34) this.aggroTimer = Math.max(this.aggroTimer, 7);
    if (playerSpeed > 4.0 && dist < 19) this.aggroTimer = Math.max(this.aggroTimer, 4);
    if (dist < 7.5) this.aggroTimer = Math.max(this.aggroTimer, 3);
    if (this.aggroTimer > 0) this.aggroTimer = Math.max(0, this.aggroTimer - dt);
    const chasing = this.aggroTimer > 0 || dist < 6;
    if (chasing) this.mode = 'chase';
    else if (this.mode === 'chase') {
      // deaggro once the player is far enough
      if (dist > 24) this.mode = 'wander';
    } else {
      this.mode = 'wander';
    }

    // stagger / knockback
    if (this.staggerT > 0) {
      this.staggerT -= dt;
      this.lunge += (0 - this.lunge) * Math.min(1, dt * 10);
    } else if (chasing) {
      // turn toward the player
      const targetYaw = Math.atan2(dx, dz);
      const d = angleDelta(this.yaw, targetYaw);
      this.yaw += clamp(d, -5.5 * dt, 5.5 * dt);

      if (this.attackT > 0) {
        this.attackT -= dt;
        const p = 1 - Math.max(0, this.attackT) / 0.5;
        this.lunge = Math.sin(Math.min(1, p * 1.15) * Math.PI) * 0.55;
        if (!this.hitDone && p > 0.52) {
          this.hitDone = true;
          if (dist < def.attackRange + 0.55) onAttack(this, def.damage);
        }
        if (this.attackT <= 0) this.lunge = 0;
      } else {
        this.attackCd -= dt;
        this.lunge += (0 - this.lunge) * Math.min(1, dt * 10);
        if (dist < def.attackRange && this.attackCd <= 0) {
          this.attackT = 0.5;
          this.attackCd = def.attackCooldown * (0.9 + Math.random() * 0.25);
          this.hitDone = false;
        } else if (dist > def.attackRange * 0.86) {
          // chase
          const vx = (dx / dist) * this.speed;
          const vz = (dz / dist) * this.speed;
          this.pos.x += vx * dt;
          this.pos.z += vz * dt;
          // gentle sideways wobble so a pack does not stack into a single line
          const wob = Math.sin(time * 0.9 + this.phase) * 0.35;
          this.pos.x += -dz / dist * wob * dt;
          this.pos.z += dx / dist * wob * dt;
        }
      }
    } else {
      // wander slowly around home
      this.attackCd -= dt;
      this.lunge += (0 - this.lunge) * Math.min(1, dt * 10);
      this.wanderTimer -= dt;
      if (this.wanderTimer <= 0) {
        const r = 2.6;
        this.wanderX = this.homeX + (Math.random() * 2 - 1) * r;
        this.wanderZ = this.homeZ + (Math.random() * 2 - 1) * r;
        this.wanderTimer = 3.5 + Math.random() * 4;
      }
      const wx = this.wanderX - this.pos.x;
      const wz = this.wanderZ - this.pos.z;
      const wd = Math.hypot(wx, wz) || 0.0001;
      if (wd > 0.45) {
        const targetYaw = Math.atan2(wx, wz);
        const d = angleDelta(this.yaw, targetYaw);
        this.yaw += clamp(d, -3.2 * dt, 3.2 * dt);
        const wspeed = def.speedMin * 0.32;
        this.pos.x += (wx / wd) * wspeed * dt;
        this.pos.z += (wz / wd) * wspeed * dt;
      }
    }

    // knockback impulse
    if (Math.abs(this.kx) + Math.abs(this.kz) > 0.02) {
      this.pos.x += this.kx * dt;
      this.pos.z += this.kz * dt;
      const f = Math.max(0, 1 - 9 * dt);
      this.kx *= f;
      this.kz *= f;
    }

    resolveCircle(this.pos, this.radius, colliders);
    const gy = heightAt(this.pos.x, this.pos.z);
    this.pos.y += (gy - this.pos.y) * Math.min(1, dt * 12);

    // animation
    const moving = this.attackT <= 0 && this.staggerT <= 0;
    const sp = moving ? this.speed : this.speed * 0.25;
    this.walkT += dt * sp * 2.5;
    const swing = Math.sin(this.walkT);
    const amp = this.kind === 'runner' ? 0.85 : 0.62;
    this.legL.rotation.x = swing * amp;
    this.legR.rotation.x = -swing * amp;
    const baseLean = this.kind === 'runner' ? 0.42 : this.kind === 'brute' ? 0.24 : 0.17 + Math.sin(time * 0.8 + this.phase) * 0.03;
    const stag = this.staggerT > 0 ? 0.55 * (this.staggerT / this.staggerDur) : 0;
    const atk = this.attackT > 0 ? Math.sin((1 - this.attackT / 0.5) * Math.PI) : 0;
    this.upper.rotation.x = baseLean - stag + atk * 0.42;
    this.upper.rotation.z = Math.sin(this.walkT * 0.5 + this.phase) * 0.07;
    this.group.rotation.y = this.yaw;
    this.group.rotation.x = 0;
    const fx = this.forwardX;
    const fz = this.forwardZ;
    const lungeD = this.lunge;
    this.group.position.set(this.pos.x + fx * lungeD * 0.55, this.pos.y, this.pos.z + fz * lungeD * 0.55);

    const reach = this.kind === 'runner' ? -1.45 : this.kind === 'brute' ? -1.1 : -1.28;
    const sway = Math.sin(this.walkT * 0.5 + this.phase) * 0.13;
    this.armL.rotation.x = reach - atk * 1.05 + sway - stag * 0.4;
    this.armR.rotation.x = reach - atk * 1.0 - sway - stag * 0.4 + (this.kind === 'runner' ? -0.1 : 0);
    this.armL.rotation.z = -0.08;
    this.armR.rotation.z = 0.08;

    if (this.staggerT > 0 && this.staggerT < 0.05) this.staggerT = 0;
  }
}

export interface ZombieEvents {
  onKill(z: Zombie, head: boolean): void;
  onGroan(z: Zombie, volume: number): void;
  onDeathSound(z: Zombie, volume: number): void;
}

/** Owns all live zombies, their spawn, separation, hit tests and rendering setup. */
export class ZombieManager {
  private scene: THREE.Scene;
  private effects: Effects;
  private audio: AudioSys;
  private events: ZombieEvents;
  private rng: () => number = Math.random;
  private castShadow: boolean;
  private list: Zombie[] = [];

  constructor(scene: THREE.Scene, effects: Effects, audio: AudioSys, events: ZombieEvents, castShadow: boolean) {
    this.scene = scene;
    this.effects = effects;
    this.audio = audio;
    this.events = events;
    this.castShadow = castShadow;
  }

  get zombies(): Zombie[] {
    return this.list;
  }

  get aliveCount(): number {
    let n = 0;
    for (const z of this.list) if (!z.dead) n++;
    return n;
  }

  spawn(kind: ZombieKind, x: number, z: number, y: number): Zombie {
    const zb = new Zombie(kind, x, z, y, this.rng, this.castShadow);
    zb.yaw = Math.atan2(-x, -z);
    this.scene.add(zb.group);
    this.list.push(zb);
    return zb;
  }

  update(dt: number, time: number, player: { x: number; y: number; z: number }, playerSpeed: number, noisePulse: boolean, colliders: Collider[], heightAt: (x: number, z: number) => number, onAttack: (z: Zombie, dmg: number) => void): void {
    const list = this.list;
    for (let i = list.length - 1; i >= 0; i--) {
      const z = list[i];
      z.update(dt, time, player.x, player.z, playerSpeed, noisePulse, colliders, heightAt, onAttack);
      if (z.dead && z.deadT > 5.5) {
        this.scene.remove(z.group);
        list.splice(i, 1);
        continue;
      }
      // groans
      if (!z.dead) {
        z.groanT -= dt;
        if (z.groanT <= 0) {
          z.groanT = (z.kind === 'brute' ? 2.5 : 3.2) + Math.random() * 4.5;
          const d = Math.hypot(player.x - z.pos.x, player.z - z.pos.z);
          const vol = clamp(1 - d / 30, 0, 1);
          if (vol > 0.03) this.events.onGroan(z, vol);
        }
      }
    }
    // separation between zombies
    for (let i = 0; i < list.length; i++) {
      const a = list[i];
      if (a.dead) continue;
      for (let j = i + 1; j < list.length; j++) {
        const b = list[j];
        if (b.dead) continue;
        const dx = b.pos.x - a.pos.x;
        const dz = b.pos.z - a.pos.z;
        const min = a.radius + b.radius;
        const d2 = dx * dx + dz * dz;
        if (d2 < min * min && d2 > 1e-6) {
          const d = Math.sqrt(d2);
          const push = (min - d) * 0.5;
          const nx = dx / d;
          const nz = dz / d;
          const ma = a.kind === 'brute' ? 0.2 : 1;
          const mb = b.kind === 'brute' ? 0.2 : 1;
          a.pos.x -= nx * push * ma;
          a.pos.z -= nz * push * ma;
          b.pos.x += nx * push * mb;
          b.pos.z += nz * push * mb;
        }
      }
    }
  }

  /** Nearest zombie hit by a ray (alive ones only). */
  raycast(origin: THREE.Vector3, dir: THREE.Vector3, maxDist: number): ZombieHit | null {
    let best: ZombieHit | null = null;
    for (const z of this.list) {
      if (z.dead) continue;
      const h = z.hitTest(origin, dir, best ? best.t : maxDist);
      if (h && (!best || h.t < best.t)) best = { zombie: z, t: h.t, head: h.head };
    }
    return best;
  }

  /** Applies bullet / melee damage at a world point. Returns true when the zombie died. */
  hit(z: Zombie, dmg: number, dirX: number, dirY: number, dirZ: number, head: boolean, hitPoint: THREE.Vector3, knock: number): boolean {
    if (z.dead) return false;
    z.hp -= dmg;
    this.effects.blood(hitPoint.x, hitPoint.y, hitPoint.z, dirX, dirY + 0.2, dirZ, head ? 16 : 10, head);
    const killed = z.hp <= 0;
    if (killed) {
      z.dead = true;
      z.deadT = 0;
      z.kx = dirX * knock * 1.6;
      z.kz = dirZ * knock * 1.6;
      const n = z.kind === 'brute' ? 3 : 2;
      for (let i = 0; i < n; i++) {
        this.effects.bloodDecal(z.pos.x + (Math.random() - 0.5) * 1.8, z.pos.z + (Math.random() - 0.5) * 1.8, (z.kind === 'brute' ? 2.0 : 1.4) * (0.8 + Math.random() * 0.5));
      }
      this.effects.blood(z.pos.x, z.pos.y + 1.0, z.pos.z, 0, 0.8, 0, z.kind === 'brute' ? 26 : 18, true);
      this.audio.death(z.kind === 'brute' ? 0.9 : 0.65);
      this.events.onDeathSound(z, 0.7);
      this.events.onKill(z, head);
    } else {
      z.staggerDur = z.kind === 'runner' ? 0.42 : z.kind === 'brute' ? 0.16 : 0.3;
      z.staggerT = z.staggerDur;
      z.attackT = 0;
      z.lunge = 0;
      const mass = z.kind === 'brute' ? 0.25 : z.kind === 'runner' ? 1.2 : 1;
      z.kx += dirX * knock * mass;
      z.kz += dirZ * knock * mass;
    }
    return killed;
  }

  /** Cone melee attack. Returns the number of zombies hit. */
  melee(origin: THREE.Vector3, fx: number, fz: number, range: number, cosCone: number, dmg: number): number {
    let hits = 0;
    for (const z of this.list) {
      if (z.dead) continue;
      const dx = z.pos.x - origin.x;
      const dz = z.pos.z - origin.z;
      const d = Math.hypot(dx, dz);
      if (d > range + z.radius) continue;
      const nx = dx / (d || 1);
      const nz = dz / (d || 1);
      if (nx * fx + nz * fz < cosCone) continue;
      const hp = new THREE.Vector3(z.pos.x - nx * z.radius * 0.6, z.pos.y + 1.25 * z.def.height, z.pos.z - nz * z.radius * 0.6);
      this.hit(z, z.kind === 'brute' ? dmg * 0.75 : dmg, nx, 0.15, nz, false, hp, 4.2);
      hits++;
    }
    return hits;
  }

  aggroNear(x: number, z: number, radius: number, dur: number): void {
    for (const zb of this.list) {
      if (zb.dead) continue;
      const d = Math.hypot(zb.pos.x - x, zb.pos.z - z);
      if (d < radius) {
        zb.aggroTimer = Math.max(zb.aggroTimer, dur);
        zb.mode = 'chase';
      }
    }
  }

  clear(): void {
    for (const z of this.list) this.scene.remove(z.group);
    this.list.length = 0;
  }

  setQuality(q: Quality): void {
    this.castShadow = q !== 'low';
    for (const z of this.list) {
      z.group.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).castShadow = this.castShadow;
      });
    }
  }
}
