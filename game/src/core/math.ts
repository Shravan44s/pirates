import * as THREE from 'three/webgpu';

export const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const invLerp = (a: number, b: number, v: number) => clamp((v - a) / (b - a), 0, 1);
export const smooth = (t: number) => t * t * (3 - 2 * t);
export const smoothstep = (a: number, b: number, v: number) => smooth(invLerp(a, b, v));

/** Frame-rate independent smoothing. `rate` is roughly "how many times per second it closes the gap". Use instead of per-frame lerp. */
export const damp = (a: number, b: number, rate: number, dt: number) => lerp(a, b, 1 - Math.exp(-rate * dt));

/** Shortest signed difference between two angles (radians), in [-PI, PI]. */
export const angleDiff = (from: number, to: number) => {
  let d = (to - from) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
};
export const dampAngle = (a: number, b: number, rate: number, dt: number) => a + angleDiff(a, b) * (1 - Math.exp(-rate * dt));

export const dampVec3 = (v: THREE.Vector3, target: THREE.Vector3, rate: number, dt: number) => v.lerp(target, 1 - Math.exp(-rate * dt));

/** Seeded random numbers (mulberry32). Everything that shapes the world uses one of these, so a seed always gives the same world. */
export class Rng {
  private s: number;
  constructor(seed: number | string = 1) {
    this.s = typeof seed === 'string' ? hashString(seed) : seed >>> 0 || 1;
  }
  next() {
    let t = (this.s = (this.s + 0x6d2b79f5) >>> 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  range(a: number, b: number) { return a + (b - a) * this.next(); }
  int(a: number, b: number) { return Math.floor(this.range(a, b + 1)); }
  pick<T>(list: readonly T[]): T { return list[Math.floor(this.next() * list.length)]; }
  chance(p: number) { return this.next() < p; }
  /** Roughly normal, mean 0, sd 1. */
  gauss() { return (this.next() + this.next() + this.next() + this.next() - 2) * 1.732; }
  fork(salt: number | string) { return new Rng((this.s ^ (typeof salt === 'string' ? hashString(salt) : salt * 2654435761)) >>> 0); }
}

export function hashString(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** Smooth 2D value noise in [-1, 1], deterministic, no allocation. Good enough for terrain shaping and CPU-side wobble. */
export function noise2(x: number, y: number, seed = 0) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const h = (i: number, j: number) => {
    let n = Math.imul(i, 374761393) + Math.imul(j, 668265263) + Math.imul(seed, 2147483647);
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return ((n ^ (n >>> 16)) >>> 0) / 2147483648 - 1;
  };
  return lerp(lerp(h(xi, yi), h(xi + 1, yi), u), lerp(h(xi, yi + 1), h(xi + 1, yi + 1), u), v);
}

/** Fractal value noise in roughly [-1, 1]. */
export function fbm2(x: number, y: number, octaves = 5, seed = 0) {
  let sum = 0, amp = 0.5, freq = 1, norm = 0;
  for (let o = 0; o < octaves; o++) {
    sum += amp * noise2(x * freq, y * freq, seed + o * 17);
    norm += amp;
    amp *= 0.5;
    freq *= 2.03;
  }
  return sum / norm;
}

// Scratch objects for hot paths. Never keep a reference to one across calls.
export const _v1 = new THREE.Vector3();
export const _v2 = new THREE.Vector3();
export const _v3 = new THREE.Vector3();
export const _q1 = new THREE.Quaternion();
export const _m1 = new THREE.Matrix4();
