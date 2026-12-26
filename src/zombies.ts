// Open-world zombies. Pre-placed in the world; idle/wander until aggroed by proximity, running or gunfire.
export type ZombieKind = 'walker' | 'runner' | 'brute';

export interface Zombie {
  x: number; y: number;
  vx: number; vy: number;
  angle: number;
  hp: number; maxHp: number;
  kind: ZombieKind;
  size: number;
  speed: number;
  damage: number;
  attackCooldown: number;
  hitFlash: number;
  dead: boolean;
  deathT: number;
  groanT: number;
  anim: number;
  state: 'idle' | 'wander' | 'chase';
  wanderAngle: number;
  wanderTimer: number;
  aggroTimer: number;
  headshot: boolean;
}

interface ZDef { hp: number; size: number; speed: number; damage: number; color: string; }

const DEFS: Record<ZombieKind, ZDef> = {
  walker: { hp: 30, size: 0.85, speed: 1.9, damage: 8, color: '#6b7a5a' },
  runner: { hp: 18, size: 0.72, speed: 4.2, damage: 6, color: '#7a6a5a' },
  brute: { hp: 90, size: 1.35, speed: 1.3, damage: 18, color: '#5a5a62' },
};

export function makeZombie(x: number, y: number, kind: ZombieKind): Zombie {
  const d = DEFS[kind];
  return {
    x, y, vx: 0, vy: 0, angle: Math.random() * Math.PI * 2,
    hp: d.hp, maxHp: d.hp, kind, size: d.size, speed: d.speed, damage: d.damage,
    attackCooldown: 0, hitFlash: 0, dead: false, deathT: 0, groanT: Math.random() * 2,
    anim: 0, state: 'idle', wanderAngle: Math.random() * Math.PI * 2,
    wanderTimer: 1 + Math.random() * 2, aggroTimer: 0, headshot: false,
  };
}

export function xpFor(z: Zombie, head: boolean): number {
  const base = z.kind === 'brute' ? 35 : z.kind === 'runner' ? 15 : 10;
  return head ? base + 5 : base;
}
