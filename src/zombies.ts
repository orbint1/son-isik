import * as THREE from 'three';
import type { World } from './world';
import type { Effects } from './effects';
import type { AudioSys } from './audio';
import type { Quality } from './core';

export type ZombieKind = 'walker' | 'runner' | 'brute';

interface ZombieDef {
  kind: ZombieKind;
  hp: number;
  speed: number;
  damage: number;
  radius: number;
  height: number;
  color: number;
  emissive: number;
  xp: number;
}

const ZOMBIE_DEFS: Record<ZombieKind, ZombieDef> = {
  walker: { kind: 'walker', hp: 30, speed: 1.6, damage: 8, radius: 0.35, height: 1.7, color: 0x3a4a3a, emissive: 0x1a2a1a, xp: 10 },
  runner: { kind: 'runner', hp: 18, speed: 3.2, damage: 6, radius: 0.3, height: 1.6, color: 0x4a3a3a, emissive: 0x2a1a1a, xp: 15 },
  brute: { kind: 'brute', hp: 80, speed: 1.1, damage: 18, radius: 0.5, height: 2.0, color: 0x2a3a2a, emissive: 0x1a2a1a, xp: 35 },
};

export interface Zombie {
  kind: ZombieKind;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  hp: number;
  maxHp: number;
  speed: number;
  damage: number;
  radius: number;
  height: number;
  dead: boolean;
  deathTime: number;
  attackCooldown: number;
  mesh: THREE.Group;
  bodyMat: THREE.MeshStandardMaterial;
  headMat: THREE.MeshStandardMaterial;
  anim: number;
  headshot: boolean;
  xp: number;
}

export class ZombieManager {
  scene: THREE.Scene;
  world: World;
  effects: Effects;
  audio: AudioSys;
  quality: Quality;
  zombies: Zombie[] = [];
  onKill?: (z: Zombie, headshot: boolean) => void;

  private tmpV = new THREE.Vector3();
  private tmpV2 = new THREE.Vector3();

  constructor(scene: THREE.Scene, world: World, effects: Effects, audio: AudioSys, quality: Quality) {
    this.scene = scene;
    this.world = world;
    this.effects = effects;
    this.audio = audio;
    this.quality = quality;
  }

  setQuality(q: Quality): void {
    this.quality = q;
  }

  spawn(kind: ZombieKind, x: number, z: number): void {
    const def = ZOMBIE_DEFS[kind];
    const y = this.world.heightAt(x, z);
    const mesh = this.buildMesh(def);
    mesh.position.set(x, y, z);
    this.scene.add(mesh);
    const zom: Zombie = {
      kind,
      pos: mesh.position,
      vel: new THREE.Vector3(),
      hp: def.hp,
      maxHp: def.hp,
      speed: def.speed,
      damage: def.damage,
      radius: def.radius,
      height: def.height,
      dead: false,
      deathTime: 0,
      attackCooldown: 0,
      mesh,
      bodyMat: mesh.userData.bodyMat as THREE.MeshStandardMaterial,
      headMat: mesh.userData.headMat as THREE.MeshStandardMaterial,
      anim: Math.random() * Math.PI * 2,
      headshot: false,
      xp: def.xp,
    };
    this.zombies.push(zom);
  }

  private buildMesh(def: ZombieDef): THREE.Group {
    const g = new THREE.Group();
    const bodyMat = new THREE.MeshStandardMaterial({
      color: def.color,
      emissive: def.emissive,
      emissiveIntensity: 0.4,
      roughness: 0.85,
      metalness: 0.05,
    });
    const headMat = new THREE.MeshStandardMaterial({
      color: def.color,
      emissive: def.emissive,
      emissiveIntensity: 0.6,
      roughness: 0.7,
    });
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(def.radius, def.height * 0.55, 6, 10), bodyMat);
    body.position.y = def.height * 0.5;
    body.castShadow = true;
    g.add(body);
    const head = new THREE.Mesh(new THREE.SphereGeometry(def.radius * 0.75, 12, 8), headMat);
    head.position.y = def.height * 0.95;
    head.castShadow = true;
    g.add(head);
    const eyeMat = new THREE.MeshBasicMaterial({ color: 0xff3333, toneMapped: false });
    const eyeL = new THREE.Mesh(new THREE.SphereGeometry(0.04, 6, 4), eyeMat);
    const eyeR = new THREE.Mesh(new THREE.SphereGeometry(0.04, 6, 4), eyeMat);
    eyeL.position.set(-0.08, def.height * 0.98, def.radius * 0.6);
    eyeR.position.set(0.08, def.height * 0.98, def.radius * 0.6);
    g.add(eyeL, eyeR);
    g.userData.bodyMat = bodyMat;
    g.userData.headMat = headMat;
    return g;
  }

  update(dt: number, playerPos: THREE.Vector3): void {
    const night = this.world.isNight();
    const speedMul = night ? 1.35 : 1.0;
    for (const z of this.zombies) {
      if (z.dead) {
        z.deathTime += dt;
        z.mesh.position.y -= dt * 0.6;
        z.mesh.rotation.x += dt * 1.2;
        const fade = Math.max(0, 1 - z.deathTime / 1.6);
        z.bodyMat.opacity = fade;
        z.bodyMat.transparent = true;
        z.headMat.opacity = fade;
        z.headMat.transparent = true;
        if (z.deathTime > 1.6) {
          this.scene.remove(z.mesh);
          z.mesh.traverse((o) => {
            if ((o as THREE.Mesh).isMesh) {
              const m = (o as THREE.Mesh).material as THREE.Material;
              m.dispose();
            }
          });
          (z as { _remove?: boolean })._remove = true;
        }
        continue;
      }
      const dx = playerPos.x - z.pos.x;
      const dz = playerPos.z - z.pos.z;
      const dist = Math.hypot(dx, dz);
      if (dist > 0.01) {
        z.vel.x = (dx / dist) * z.speed * speedMul;
        z.vel.z = (dz / dist) * z.speed * speedMul;
      } else {
        z.vel.x = 0;
        z.vel.z = 0;
      }
      z.pos.x += z.vel.x * dt;
      z.pos.z += z.vel.z * dt;
      const y = this.world.heightAt(z.pos.x, z.pos.z);
      z.pos.y = y;
      z.mesh.position.copy(z.pos);
      z.mesh.rotation.y = Math.atan2(z.vel.x, z.vel.z);
      z.anim += dt * 4;
      const bob = Math.sin(z.anim) * 0.04;
      z.mesh.position.y += bob;
      if (z.attackCooldown > 0) z.attackCooldown -= dt;
    }
    this.zombies = this.zombies.filter((z) => !(z as { _remove?: boolean })._remove);
  }

  hit(z: Zombie, damage: number, hitX: number, hitY: number, hitZ: number, headshot: boolean, point: THREE.Vector3, impulse: number): boolean {
    if (z.dead) return false;
    z.hp -= damage;
    z.headshot = headshot || z.headshot;
    this.effects.hitFlash(point);
    this.audio.hit();
    if (z.hp <= 0) {
      z.dead = true;
      z.deathTime = 0;
      if (headshot) z.xp += 5;
      this.effects.blood(point);
      this.audio.zombieDeath();
      if (this.onKill) this.onKill(z, headshot);
      return true;
    }
    return false;
  }

  tryAttack(z: Zombie, playerPos: THREE.Vector3, onHit: (dmg: number) => void): void {
    if (z.dead) return;
    const dx = playerPos.x - z.pos.x;
    const dz = playerPos.z - z.pos.z;
    const dist = Math.hypot(dx, dz);
    if (dist < z.radius + 0.5 && z.attackCooldown <= 0) {
      z.attackCooldown = 1.0;
      onHit(z.damage);
      this.audio.zombieAttack();
    }
  }

  clear(): void {
    for (const z of this.zombies) {
      this.scene.remove(z.mesh);
      z.mesh.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) {
          const m = (o as THREE.Mesh).material as THREE.Material;
          m.dispose();
        }
      });
    }
    this.zombies = [];
  }
}
