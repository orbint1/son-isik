import * as THREE from 'three';

export const WORLD_HALF = 40;

export type Quality = 'low' | 'medium' | 'high';

export type Collider =
  | { kind: 'box'; minX: number; maxX: number; minZ: number; maxZ: number }
  | { kind: 'circle'; x: number; z: number; r: number };

/** Axis-aligned solid used for bullet ray tests. */
export interface Solid {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
}

export function makeBoxCollider(minX: number, minZ: number, maxX: number, maxZ: number): Collider {
  return { kind: 'box', minX: Math.min(minX, maxX), maxX: Math.max(minX, maxX), minZ: Math.min(minZ, maxZ), maxZ: Math.max(minZ, maxZ) };
}

export function makeCircleCollider(x: number, z: number, r: number): Collider {
  return { kind: 'circle', x, z, r };
}

export interface CirclePos {
  x: number;
  z: number;
}

/** Pushes a circle (x,z,r) out of all colliders and keeps it inside the map. */
export function resolveCircle(pos: CirclePos, radius: number, colliders: Collider[]): void {
  for (let i = 0; i < colliders.length; i++) {
    const c = colliders[i];
    if (c.kind === 'box') {
      if (pos.x < c.minX - radius || pos.x > c.maxX + radius || pos.z < c.minZ - radius || pos.z > c.maxZ + radius) continue;
      const cx = Math.max(c.minX, Math.min(pos.x, c.maxX));
      const cz = Math.max(c.minZ, Math.min(pos.z, c.maxZ));
      let dx = pos.x - cx;
      let dz = pos.z - cz;
      const d2 = dx * dx + dz * dz;
      if (d2 < radius * radius) {
        if (d2 > 1e-8) {
          const d = Math.sqrt(d2);
          const push = radius - d;
          pos.x += (dx / d) * push;
          pos.z += (dz / d) * push;
        } else {
          // Centre is inside the box: exit through the nearest face.
          const pl = pos.x - c.minX;
          const pr = c.maxX - pos.x;
          const pt = pos.z - c.minZ;
          const pb = c.maxZ - pos.z;
          const m = Math.min(pl, pr, pt, pb);
          if (m === pl) pos.x = c.minX - radius;
          else if (m === pr) pos.x = c.maxX + radius;
          else if (m === pt) pos.z = c.minZ - radius;
          else pos.z = c.maxZ + radius;
        }
      }
    } else {
      const rr = radius + c.r;
      const dx = pos.x - c.x;
      const dz = pos.z - c.z;
      const d2 = dx * dx + dz * dz;
      if (d2 < rr * rr) {
        const d = Math.sqrt(d2) || 0.0001;
        const push = rr - d;
        pos.x += (dx / d) * push;
        pos.z += (dz / d) * push;
      }
    }
  }
  const lim = WORLD_HALF - 0.5 - radius;
  if (pos.x < -lim) pos.x = -lim;
  if (pos.x > lim) pos.x = lim;
  if (pos.z < -lim) pos.z = -lim;
  if (pos.z > lim) pos.z = lim;
}

/** Returns true when a point (with a small clearance) is free of colliders. */
export function isFree(x: number, z: number, radius: number, colliders: Collider[]): boolean {
  for (let i = 0; i < colliders.length; i++) {
    const c = colliders[i];
    if (c.kind === 'box') {
      const cx = Math.max(c.minX, Math.min(x, c.maxX));
      const cz = Math.max(c.minZ, Math.min(z, c.maxZ));
      const dx = x - cx;
      const dz = z - cz;
      if (dx * dx + dz * dz < radius * radius) return false;
    } else {
      const dx = x - c.x;
      const dz = z - c.z;
      const rr = radius + c.r;
      if (dx * dx + dz * dz < rr * rr) return false;
    }
  }
  return true;
}

const rayDir = new THREE.Vector3();
const rayOrig = new THREE.Vector3();

/** Nearest solid hit (including the ground plane) along a ray. Returns distance or maxDist. */
export function raycastSolids(origin: THREE.Vector3, dir: THREE.Vector3, maxDist: number, solids: Solid[]): number {
  let best = maxDist;
  rayOrig.copy(origin);
  rayDir.copy(dir);
  const ox = rayOrig.x;
  const oy = rayOrig.y;
  const oz = rayOrig.z;
  const dx = rayDir.x;
  const dy = rayDir.y;
  const dz = rayDir.z;
  for (let i = 0; i < solids.length; i++) {
    const s = solids[i];
    let tmin = 0;
    let tmax = best;
    // X slab
    if (Math.abs(dx) < 1e-7) {
      if (ox < s.minX || ox > s.maxX) continue;
    } else {
      let t1 = (s.minX - ox) / dx;
      let t2 = (s.maxX - ox) / dx;
      if (t1 > t2) {
        const tt = t1;
        t1 = t2;
        t2 = tt;
      }
      if (t1 > tmin) tmin = t1;
      if (t2 < tmax) tmax = t2;
      if (tmin > tmax) continue;
    }
    // Y slab
    if (Math.abs(dy) < 1e-7) {
      if (oy < s.minY || oy > s.maxY) continue;
    } else {
      let t1 = (s.minY - oy) / dy;
      let t2 = (s.maxY - oy) / dy;
      if (t1 > t2) {
        const tt = t1;
        t1 = t2;
        t2 = tt;
      }
      if (t1 > tmin) tmin = t1;
      if (t2 < tmax) tmax = t2;
      if (tmin > tmax) continue;
    }
    // Z slab
    if (Math.abs(dz) < 1e-7) {
      if (oz < s.minZ || oz > s.maxZ) continue;
    } else {
      let t1 = (s.minZ - oz) / dz;
      let t2 = (s.maxZ - oz) / dz;
      if (t1 > t2) {
        const tt = t1;
        t1 = t2;
        t2 = tt;
      }
      if (t1 > tmin) tmin = t1;
      if (t2 < tmax) tmax = t2;
      if (tmin > tmax) continue;
    }
    if (tmin > 0 && tmin < best) best = tmin;
  }
  // ground (y = 0)
  if (dy < -1e-6) {
    const t = -oy / dy;
    if (t > 0 && t < best) best = t;
  }
  return best;
}

/** Ray vs sphere; returns distance or -1. */
export function raySphere(origin: THREE.Vector3, dir: THREE.Vector3, cx: number, cy: number, cz: number, r: number): number {
  const ox = origin.x - cx;
  const oy = origin.y - cy;
  const oz = origin.z - cz;
  const b = ox * dir.x + oy * dir.y + oz * dir.z;
  const c = ox * ox + oy * oy + oz * oz - r * r;
  const disc = b * b - c;
  if (disc < 0) return -1;
  const s = Math.sqrt(disc);
  const t = -b - s;
  if (t > 0) return t;
  const t2 = -b + s;
  if (t2 > 0) return t2;
  return -1;
}
