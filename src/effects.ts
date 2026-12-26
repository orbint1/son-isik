import * as THREE from 'three';
import { bloodSplatTexture, flameTexture, shaftTexture, smokePuffTexture, softDotTexture } from './textures';
import type { Quality } from './core';

const PARTICLE_VERT = /* glsl */ `
  attribute float aSize;
  attribute float aAlpha;
  varying vec3 vColor;
  varying float vAlpha;
  uniform float uScale;
  void main() {
    vColor = color;
    vAlpha = aAlpha;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = min(320.0, aSize * uScale / max(0.15, -mv.z));
    gl_Position = projectionMatrix * mv;
  }
`;

const PARTICLE_FRAG = /* glsl */ `
  uniform sampler2D uMap;
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    float a = texture2D(uMap, gl_PointCoord).a * vAlpha;
    if (a < 0.004) discard;
    gl_FragColor = vec4(vColor, a);
  }
`;

export interface Spawn {
  x: number;
  y: number;
  z: number;
  vx?: number;
  vy?: number;
  vz?: number;
  life: number;
  size0: number;
  size1: number;
  r0: number;
  g0: number;
  b0: number;
  r1?: number;
  g1?: number;
  b1?: number;
  a0: number;
  a1: number;
  gravity?: number;
  drag?: number;
  floor?: number;
}

class PointPool {
  readonly points: THREE.Points;
  readonly mat: THREE.ShaderMaterial;
  private max: number;
  private pos: Float32Array;
  private col: Float32Array;
  private alp: Float32Array;
  private siz: Float32Array;
  private vel: Float32Array;
  private life: Float32Array;
  private maxLife: Float32Array;
  private c0: Float32Array;
  private c1: Float32Array;
  private s0: Float32Array;
  private s1: Float32Array;
  private a0: Float32Array;
  private a1: Float32Array;
  private grav: Float32Array;
  private drag: Float32Array;
  private floor: Float32Array;
  private cursor = 0;
  private posAttr: THREE.BufferAttribute;
  private colAttr: THREE.BufferAttribute;
  private alpAttr: THREE.BufferAttribute;
  private sizAttr: THREE.BufferAttribute;

  constructor(max: number, map: THREE.Texture, additive: boolean) {
    this.max = max;
    this.pos = new Float32Array(max * 3);
    this.col = new Float32Array(max * 3);
    this.vel = new Float32Array(max * 3);
    this.c0 = new Float32Array(max * 3);
    this.c1 = new Float32Array(max * 3);
    this.alp = new Float32Array(max);
    this.siz = new Float32Array(max);
    this.life = new Float32Array(max);
    this.maxLife = new Float32Array(max);
    this.s0 = new Float32Array(max);
    this.s1 = new Float32Array(max);
    this.a0 = new Float32Array(max);
    this.a1 = new Float32Array(max);
    this.grav = new Float32Array(max);
    this.drag = new Float32Array(max);
    this.floor = new Float32Array(max);

    const geo = new THREE.BufferGeometry();
    this.posAttr = new THREE.BufferAttribute(this.pos, 3);
    this.posAttr.setUsage(THREE.DynamicDrawUsage);
    this.colAttr = new THREE.BufferAttribute(this.col, 3);
    this.colAttr.setUsage(THREE.DynamicDrawUsage);
    this.alpAttr = new THREE.BufferAttribute(this.alp, 1);
    this.alpAttr.setUsage(THREE.DynamicDrawUsage);
    this.sizAttr = new THREE.BufferAttribute(this.siz, 1);
    this.sizAttr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', this.posAttr);
    geo.setAttribute('color', this.colAttr);
    geo.setAttribute('aAlpha', this.alpAttr);
    geo.setAttribute('aSize', this.sizAttr);

    this.mat = new THREE.ShaderMaterial({
      uniforms: { uMap: { value: map }, uScale: { value: 600 } },
      vertexShader: PARTICLE_VERT,
      fragmentShader: PARTICLE_FRAG,
      transparent: true,
      depthWrite: false,
      vertexColors: true,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.points = new THREE.Points(geo, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = additive ? 6 : 5;
  }

  spawn(s: Spawn): void {
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % this.max;
    const i3 = i * 3;
    this.pos[i3] = s.x;
    this.pos[i3 + 1] = s.y;
    this.pos[i3 + 2] = s.z;
    this.vel[i3] = s.vx ?? 0;
    this.vel[i3 + 1] = s.vy ?? 0;
    this.vel[i3 + 2] = s.vz ?? 0;
    this.c0[i3] = s.r0;
    this.c0[i3 + 1] = s.g0;
    this.c0[i3 + 2] = s.b0;
    this.c1[i3] = s.r1 ?? s.r0;
    this.c1[i3 + 1] = s.g1 ?? s.g0;
    this.c1[i3 + 2] = s.b1 ?? s.b0;
    this.s0[i] = s.size0;
    this.s1[i] = s.size1;
    this.a0[i] = s.a0;
    this.a1[i] = s.a1;
    this.life[i] = s.life;
    this.maxLife[i] = s.life;
    this.grav[i] = s.gravity ?? 0;
    this.drag[i] = s.drag ?? 0;
    this.floor[i] = s.floor ?? -100;
  }

  update(dt: number): void {
    let any = false;
    for (let i = 0; i < this.max; i++) {
      let l = this.life[i];
      if (l <= 0) continue;
      any = true;
      l -= dt;
      const i3 = i * 3;
      if (l <= 0) {
        this.life[i] = 0;
        this.alp[i] = 0;
        this.siz[i] = 0;
        continue;
      }
      this.life[i] = l;
      const t = 1 - l / this.maxLife[i];
      const dragK = Math.max(0, 1 - this.drag[i] * dt);
      this.vel[i3] *= dragK;
      this.vel[i3 + 1] = this.vel[i3 + 1] * dragK - this.grav[i] * dt;
      this.vel[i3 + 2] *= dragK;
      let x = this.pos[i3] + this.vel[i3] * dt;
      let y = this.pos[i3 + 1] + this.vel[i3 + 1] * dt;
      let z = this.pos[i3 + 2] + this.vel[i3 + 2] * dt;
      if (y < this.floor[i]) {
        y = this.floor[i];
        this.vel[i3 + 1] = 0;
        this.vel[i3] *= 0.5;
        this.vel[i3 + 2] *= 0.5;
      }
      this.pos[i3] = x;
      this.pos[i3 + 1] = y;
      this.pos[i3 + 2] = z;
      this.col[i3] = this.c0[i3] + (this.c1[i3] - this.c0[i3]) * t;
      this.col[i3 + 1] = this.c0[i3 + 1] + (this.c1[i3 + 1] - this.c0[i3 + 1]) * t;
      this.col[i3 + 2] = this.c0[i3 + 2] + (this.c1[i3 + 2] - this.c0[i3 + 2]) * t;
      this.alp[i] = this.a0[i] + (this.a1[i] - this.a0[i]) * t;
      this.siz[i] = this.s0[i] + (this.s1[i] - this.s0[i]) * t;
    }
    if (any) {
      this.posAttr.needsUpdate = true;
      this.colAttr.needsUpdate = true;
      this.alpAttr.needsUpdate = true;
      this.sizAttr.needsUpdate = true;
    }
  }

  clear(): void {
    this.life.fill(0);
    this.alp.fill(0);
    this.siz.fill(0);
    this.posAttr.needsUpdate = true;
    this.alpAttr.needsUpdate = true;
    this.sizAttr.needsUpdate = true;
  }
}

interface Tracer {
  line: THREE.Line;
  mat: THREE.LineBasicMaterial;
  life: number;
  max: number;
}

/** All transient visual effects: particles, decals, tracers, rain and muzzle flash. */
export class Effects {
  private pSparks: PointPool;
  private pFire: PointPool;
  private pGore: PointPool;
  private pSmoke: PointPool;
  private pDust: PointPool;
  private allPools: PointPool[];

  private decals: THREE.Mesh[] = [];
  private decalIdx = 0;
  private tracers: Tracer[] = [];
  private tracerIdx = 0;

  private muzzle: THREE.Sprite;
  private muzzleLife = 0;

  private rain: THREE.LineSegments;
  private rainPos: Float32Array;
  private rainBase: Float32Array;
  private rainCount: number;
  private rainTime = 0;
  rainEnabled = true;
  private groundY: (x: number, z: number) => number;

  constructor(scene: THREE.Scene, groundY: (x: number, z: number) => number) {
    this.groundY = groundY;
    const dot = softDotTexture();
    const smoke = smokePuffTexture();
    const flame = flameTexture();

    this.pSparks = new PointPool(700, dot, true);
    this.pFire = new PointPool(420, flame, true);
    this.pGore = new PointPool(420, dot, false);
    this.pSmoke = new PointPool(260, smoke, false);
    this.pDust = new PointPool(220, smoke, false);
    this.allPools = [this.pSparks, this.pFire, this.pGore, this.pSmoke, this.pDust];
    for (const p of this.allPools) scene.add(p.points);

    // Blood decal pool
    const splat = bloodSplatTexture();
    const dGeo = new THREE.PlaneGeometry(1, 1);
    for (let i = 0; i < 44; i++) {
      const mat = new THREE.MeshBasicMaterial({
        map: splat,
        transparent: true,
        depthWrite: false,
        opacity: 0.92,
        color: 0xffffff,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      });
      const m = new THREE.Mesh(dGeo, mat);
      m.visible = false;
      m.renderOrder = 2;
      m.frustumCulled = true;
      scene.add(m);
      this.decals.push(m);
    }

    // Tracers
    for (let i = 0; i < 12; i++) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
      const mat = new THREE.LineBasicMaterial({
        color: 0xffd9a0,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false,
      });
      const line = new THREE.Line(geo, mat);
      line.visible = false;
      line.frustumCulled = false;
      line.renderOrder = 7;
      scene.add(line);
      this.tracers.push({ line, mat, life: 0, max: 0.06 });
    }

    // Muzzle flash sprite
    const flashMat = new THREE.SpriteMaterial({
      map: flame,
      color: 0xffb45a,
      blending: THREE.AdditiveBlending,
      transparent: true,
      depthWrite: false,
      depthTest: false,
      fog: false,
    });
    this.muzzle = new THREE.Sprite(flashMat);
    this.muzzle.visible = false;
    this.muzzle.renderOrder = 20;
    scene.add(this.muzzle);

    // Rain
    this.rainCount = 1400;
    this.rainPos = new Float32Array(this.rainCount * 6);
    this.rainBase = new Float32Array(this.rainCount * 3);
    const rnd = (i: number) => {
      const x = Math.sin(i * 127.1 + 311.7) * 43758.5453;
      return x - Math.floor(x);
    };
    for (let i = 0; i < this.rainCount; i++) {
      this.rainBase[i * 3] = rnd(i * 3) * 40;
      this.rainBase[i * 3 + 1] = rnd(i * 3 + 1) * 24;
      this.rainBase[i * 3 + 2] = rnd(i * 3 + 2) * 40;
    }
    const rGeo = new THREE.BufferGeometry();
    const rAttr = new THREE.BufferAttribute(this.rainPos, 3);
    rAttr.setUsage(THREE.DynamicDrawUsage);
    rGeo.setAttribute('position', rAttr);
    const rMat = new THREE.LineBasicMaterial({
      color: 0x9cb8cc,
      transparent: true,
      opacity: 0.26,
      depthWrite: false,
      blending: THREE.NormalBlending,
      fog: true,
    });
    this.rain = new THREE.LineSegments(rGeo, rMat);
    this.rain.frustumCulled = false;
    this.rain.renderOrder = 4;
    scene.add(this.rain);
  }

  setQuality(q: Quality): void {
    this.rainCount = q === 'high' ? 1500 : q === 'medium' ? 950 : 520;
    this.rain.geometry.setDrawRange(0, this.rainCount * 2);
    (this.rain.material as THREE.LineBasicMaterial).opacity = q === 'low' ? 0.2 : 0.26;
  }

  updatePointScale(viewportHeight: number, projElement: number): void {
    const s = viewportHeight * 0.5 * projElement;
    for (const p of this.allPools) p.mat.uniforms.uScale.value = s;
  }

  // ------------------------------------------------------------------ effects
  sparks(x: number, y: number, z: number, nx: number, ny: number, nz: number, count: number, speed = 4): void {
    for (let i = 0; i < count; i++) {
      const sp = speed * (0.35 + Math.random() * 0.9);
      this.pSparks.spawn({
        x,
        y,
        z,
        vx: (nx + (Math.random() - 0.5) * 1.6) * sp,
        vy: (ny + (Math.random() - 0.5) * 1.6 + 0.35) * sp,
        vz: (nz + (Math.random() - 0.5) * 1.6) * sp,
        life: 0.2 + Math.random() * 0.35,
        size0: 0.07 + Math.random() * 0.07,
        size1: 0.01,
        r0: 1.0,
        g0: 0.72,
        b0: 0.3,
        r1: 1.0,
        g1: 0.25,
        b1: 0.05,
        a0: 1,
        a1: 0,
        gravity: 11,
        drag: 1.5,
        floor: 0.03,
      });
    }
  }

  blood(x: number, y: number, z: number, dx: number, dy: number, dz: number, count: number, big = false): void {
    const sp0 = big ? 3.2 : 2.2;
    for (let i = 0; i < count; i++) {
      const sp = sp0 * (0.3 + Math.random() * 1.1);
      this.pGore.spawn({
        x,
        y,
        z,
        vx: (dx + (Math.random() - 0.5) * 1.3) * sp,
        vy: (dy + (Math.random() - 0.3) * 1.2) * sp,
        vz: (dz + (Math.random() - 0.5) * 1.3) * sp,
        life: 0.45 + Math.random() * 0.55,
        size0: (big ? 0.16 : 0.11) * (0.6 + Math.random() * 0.7),
        size1: 0.025,
        r0: 0.5,
        g0: 0.03,
        b0: 0.03,
        r1: 0.22,
        g1: 0.01,
        b1: 0.01,
        a0: 0.95,
        a1: 0,
        gravity: 10,
        drag: 0.8,
        floor: 0.04,
      });
    }
    // lingering mist
    this.pSmoke.spawn({
      x,
      y,
      z,
      vx: dx * 0.4,
      vy: 0.25,
      vz: dz * 0.4,
      life: 0.55 + Math.random() * 0.3,
      size0: big ? 0.5 : 0.32,
      size1: big ? 1.3 : 0.8,
      r0: 0.34,
      g0: 0.03,
      b0: 0.03,
      a0: 0.34,
      a1: 0,
      gravity: -0.2,
      drag: 1.5,
    });
  }

  dustPuff(x: number, y: number, z: number, nx: number, ny: number, nz: number, count: number, tint = 1): void {
    for (let i = 0; i < count; i++) {
      this.pDust.spawn({
        x,
        y,
        z,
        vx: (nx + (Math.random() - 0.5) * 0.8) * (0.5 + Math.random()),
        vy: (ny + (Math.random() - 0.2) * 0.7) * (0.5 + Math.random()),
        vz: (nz + (Math.random() - 0.5) * 0.8) * (0.5 + Math.random()),
        life: 0.6 + Math.random() * 0.7,
        size0: 0.18 + Math.random() * 0.12,
        size1: 0.9 + Math.random() * 0.5,
        r0: 0.52 * tint,
        g0: 0.48 * tint,
        b0: 0.42 * tint,
        a0: 0.32,
        a1: 0,
        gravity: -0.1,
        drag: 2.2,
      });
    }
  }

  footDust(x: number, y: number, z: number, vx: number, vz: number): void {
    this.pDust.spawn({
      x: x + (Math.random() - 0.5) * 0.3,
      y: y + 0.08,
      z: z + (Math.random() - 0.5) * 0.3,
      vx: -vx * 0.35 + (Math.random() - 0.5) * 0.3,
      vy: 0.35 + Math.random() * 0.3,
      vz: -vz * 0.35 + (Math.random() - 0.5) * 0.3,
      life: 0.55 + Math.random() * 0.35,
      size0: 0.14,
      size1: 0.62,
      r0: 0.42,
      g0: 0.4,
      b0: 0.37,
      a0: 0.2,
      a1: 0,
      gravity: -0.12,
      drag: 2.6,
    });
  }

  emitFire(x: number, y: number, z: number, scale: number, dt: number): void {
    const r = Math.random;
    const flames = dt * 34 * scale;
    let n = Math.floor(flames);
    if (r() < flames - n) n++;
    for (let i = 0; i < n; i++) {
      const a = r() * Math.PI * 2;
      const rad = r() * 0.16 * scale;
      this.pFire.spawn({
        x: x + Math.cos(a) * rad,
        y: y + r() * 0.12 * scale,
        z: z + Math.sin(a) * rad,
        vx: (r() - 0.5) * 0.35 + 0.25,
        vy: (1.1 + r() * 1.3) * scale,
        vz: (r() - 0.5) * 0.35,
        life: 0.35 + r() * 0.5,
        size0: (0.42 + r() * 0.3) * scale,
        size1: (0.08 + r() * 0.1) * scale,
        r0: 1.0,
        g0: 0.78,
        b0: 0.4,
        r1: 1.0,
        g1: 0.28,
        b1: 0.06,
        a0: 0.9,
        a1: 0,
        gravity: -0.8,
        drag: 0.6,
      });
    }
    const embers = dt * 7 * scale;
    if (r() < embers) {
      this.pSparks.spawn({
        x: x + (r() - 0.5) * 0.3 * scale,
        y: y + 0.3 * scale,
        z: z + (r() - 0.5) * 0.3 * scale,
        vx: (r() - 0.5) * 0.9 + 0.35,
        vy: 1.4 + r() * 1.6,
        vz: (r() - 0.5) * 0.9,
        life: 0.8 + r() * 0.9,
        size0: 0.055,
        size1: 0.01,
        r0: 1.0,
        g0: 0.6,
        b0: 0.2,
        r1: 1.0,
        g1: 0.2,
        b1: 0.05,
        a0: 1,
        a1: 0,
        gravity: -0.5,
        drag: 0.7,
      });
    }
    const puffs = dt * 9 * scale;
    if (r() < puffs) {
      this.pSmoke.spawn({
        x: x + (r() - 0.5) * 0.3 * scale,
        y: y + 0.75 * scale + r() * 0.3,
        z: z + (r() - 0.5) * 0.3 * scale,
        vx: (r() - 0.5) * 0.3 + 0.25,
        vy: 0.85 + r() * 0.6,
        vz: (r() - 0.5) * 0.3,
        life: 1.8 + r() * 1.4,
        size0: 0.5 * scale,
        size1: 2.3 * scale,
        r0: 0.16,
        g0: 0.15,
        b0: 0.14,
        a0: 0.3,
        a1: 0,
        gravity: -0.15,
        drag: 0.55,
      });
    }
  }

  /** Small dark powder puff in front of the muzzle. */
  muzzleSmoke(x: number, y: number, z: number, dx: number, dy: number, dz: number): void {
    const r = Math.random;
    this.pSmoke.spawn({
      x, y, z,
      vx: dx * 1.6 + (r() - 0.5) * 0.3,
      vy: dy * 1.6 + 0.35 + (r() - 0.5) * 0.2,
      vz: dz * 1.6 + (r() - 0.5) * 0.3,
      life: 0.4 + r() * 0.35,
      size0: 0.07,
      size1: 0.5 + r() * 0.25,
      r0: 0.5, g0: 0.47, b0: 0.44,
      a0: 0.2, a1: 0,
      gravity: -0.2,
      drag: 2.4,
    });
  }

  /** Single rising smoke puff (chimney). */
  smokePuff(x: number, y: number, z: number, scale = 1): void {
    const r = Math.random;
    this.pSmoke.spawn({
      x: x + (r() - 0.5) * 0.2,
      y,
      z: z + (r() - 0.5) * 0.2,
      vx: 0.35 + (r() - 0.5) * 0.3,
      vy: 0.75 + r() * 0.5,
      vz: 0.12 + (r() - 0.5) * 0.3,
      life: 2.4 + r() * 1.6,
      size0: 0.45 * scale,
      size1: 2.6 * scale,
      r0: 0.2,
      g0: 0.2,
      b0: 0.21,
      a0: 0.26,
      a1: 0,
      gravity: -0.2,
      drag: 0.5,
    });
  }

  muzzleFlash(x: number, y: number, z: number, scale = 1): void {
    this.muzzle.position.set(x, y, z);
    this.muzzle.scale.setScalar(0.11 * scale + Math.random() * 0.05);
    (this.muzzle.material as THREE.SpriteMaterial).rotation = Math.random() * Math.PI * 2;
    this.muzzle.visible = true;
    this.muzzleLife = 0.055;
  }

  tracer(from: THREE.Vector3, to: THREE.Vector3): void {
    const t = this.tracers[this.tracerIdx];
    this.tracerIdx = (this.tracerIdx + 1) % this.tracers.length;
    // Start a bit ahead of the muzzle so it does not look like it comes from the camera itself.
    const attr = t.line.geometry.attributes.position as THREE.BufferAttribute;
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const dz = to.z - from.z;
    attr.setXYZ(0, from.x + dx * 0.04, from.y + dy * 0.04, from.z + dz * 0.04);
    attr.setXYZ(1, to.x, to.y, to.z);
    attr.needsUpdate = true;
    t.line.visible = true;
    t.life = t.max;
    t.mat.opacity = 0.85;
  }

  bloodDecal(x: number, z: number, size: number): void {
    const m = this.decals[this.decalIdx];
    this.decalIdx = (this.decalIdx + 1) % this.decals.length;
    const gy = this.groundY(x, z);
    m.position.set(x, gy + 0.03 + (this.decalIdx % 9) * 0.0015, z);
    m.rotation.set(-Math.PI / 2, 0, Math.random() * Math.PI * 2);
    m.scale.set(size, size * (0.82 + Math.random() * 0.3), 1);
    m.visible = true;
  }

  clearDecals(): void {
    for (const d of this.decals) d.visible = false;
  }

  reset(): void {
    for (const p of this.allPools) p.clear();
    for (const t of this.tracers) {
      t.life = 0;
      t.line.visible = false;
    }
    this.muzzle.visible = false;
    this.muzzleLife = 0;
    this.clearDecals();
  }

  update(dt: number, camera: THREE.Camera, cameraPos: THREE.Vector3): void {
    for (const p of this.allPools) p.update(dt);

    for (const t of this.tracers) {
      if (t.life > 0) {
        t.life -= dt;
        t.mat.opacity = Math.max(0, (t.life / t.max) * 0.85);
        if (t.life <= 0) t.line.visible = false;
      }
    }
    if (this.muzzleLife > 0) {
      this.muzzleLife -= dt;
      if (this.muzzleLife <= 0) this.muzzle.visible = false;
    }

    // Rain follows the camera in a repeating 40x24x40 box.
    if (this.rainEnabled) {
      this.rain.visible = true;
      this.rainTime += dt;
      const R = 40;
      const H = 24;
      const fall = 26;
      const windX = 3.2;
      const windZ = 1.2;
      const n = this.rainCount;
      const pos = this.rainPos;
      const base = this.rainBase;
      const cx = cameraPos.x;
      const cz = cameraPos.z;
      const t = this.rainTime;
      for (let i = 0; i < n; i++) {
        const bx = base[i * 3];
        const by = base[i * 3 + 1];
        const bz = base[i * 3 + 2];
        const y = ((by - t * fall) % H + H) % H;
        const x = (((bx + t * windX - cx) % R) + R) % R - R * 0.5 + cx;
        const z = (((bz + t * windZ - cz) % R) + R) % R - R * 0.5 + cz;
        const i6 = i * 6;
        pos[i6] = x;
        pos[i6 + 1] = y;
        pos[i6 + 2] = z;
        pos[i6 + 3] = x - windX * 0.032;
        pos[i6 + 4] = y + 0.62;
        pos[i6 + 5] = z - windZ * 0.032;
      }
      (this.rain.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    } else {
      this.rain.visible = false;
    }
    void camera;
  }
}

export { shaftTexture };
