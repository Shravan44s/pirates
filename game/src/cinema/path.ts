/**
 * Camera-move maths for the director: easing curves, smooth splines through keyframes, key builders for the classic
 * moves (dolly, crane, orbit) and handheld noise. No allocation after a shot is built.
 */
import * as THREE from 'three/webgpu';
import { clamp, lerp, noise2 } from '../core/math';

export type Ease = 'linear' | 'in' | 'out' | 'inOut' | 'gentle';

/** Timing curves. 'gentle' starts and stops softly but keeps moving (a long, floating crane). */
export function ease(kind: Ease, t: number) {
  t = clamp(t, 0, 1);
  switch (kind) {
    case 'linear': return t;
    case 'in': return t * t * t;
    case 'out': return 1 - Math.pow(1 - t, 3);
    case 'inOut': return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
    case 'gentle': return lerp(t, t * t * (3 - 2 * t), 0.6);
  }
}

/** A smooth path through keyframes (centripetal Catmull-Rom: no loops or overshoot). One key holds still. */
export class Path {
  private readonly curve: THREE.CatmullRomCurve3 | null;
  private readonly single: THREE.Vector3;

  constructor(keys: readonly THREE.Vector3[]) {
    this.single = (keys[0] ?? new THREE.Vector3()).clone();
    this.curve = keys.length > 1 ? new THREE.CatmullRomCurve3(keys.map((k) => k.clone()), false, 'centripetal', 0.5) : null;
  }

  /** Point at u (0..1) along the path, evenly by distance so the speed follows the easing alone. */
  at(u: number, out: THREE.Vector3) {
    return this.curve ? this.curve.getPointAt(clamp(u, 0, 1), out) : out.copy(this.single);
  }
}

/** Numbers keyed evenly over the shot (FOV, focus), eased between keys. */
export function keyed(keys: number | readonly number[], u: number) {
  if (typeof keys === 'number') return keys;
  if (keys.length === 1) return keys[0];
  const x = clamp(u, 0, 1) * (keys.length - 1);
  const i = Math.min(keys.length - 2, Math.floor(x));
  const f = x - i;
  return lerp(keys[i], keys[i + 1], f * f * (3 - 2 * f));
}

const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/** A straight push or pull between two points. */
export const dolly = (from: THREE.Vector3, to: THREE.Vector3) => [from.clone(), to.clone()];

/** Rising (or falling) move that also drifts: keys from `from` to `to` bowed upwards by `arc` metres at the middle. */
export function crane(from: THREE.Vector3, to: THREE.Vector3, arc = 0) {
  const mid = from.clone().lerp(to, 0.5);
  mid.y += arc;
  return [from.clone(), mid, to.clone()];
}

/**
 * An arc round a centre: radius and height may change along the way (spiral in, crane up). Angles in radians in the
 * yaw convention (0 = +Z, growing towards +X); the camera sits at centre + (sin a, 0, cos a) * r.
 */
export function orbit(center: THREE.Vector3, a0: number, a1: number, r0: number, r1 = r0, h0 = 0, h1 = h0, steps = 8) {
  const out: THREE.Vector3[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const a = lerp(a0, a1, t), r = lerp(r0, r1, t);
    out.push(v(center.x + Math.sin(a) * r, center.y + lerp(h0, h1, t), center.z + Math.cos(a) * r));
  }
  return out;
}

/**
 * Handheld camera: slow, smooth wander of the aim plus a small positional sway, built from value noise at a few
 * unrelated rates so it never visibly repeats. `amount` 0..1 (0.3 is an operator on a deck, 1 is a storm).
 */
export function handheld(time: number, amount: number, seed: number, pos: THREE.Vector3, rot: THREE.Euler) {
  if (amount <= 0) { pos.set(0, 0, 0); rot.set(0, 0, 0); return; }
  const n = (f: number, k: number) => noise2(time * f, k * 17.31 + seed) * 0.7 + noise2(time * f * 2.7, k * 5.9 + seed) * 0.3;
  rot.set(n(0.55, 1) * 0.011 * amount, n(0.45, 2) * 0.014 * amount, n(0.35, 3) * 0.009 * amount);
  pos.set(n(0.4, 4) * 0.08 * amount, n(0.5, 5) * 0.06 * amount, n(0.42, 6) * 0.08 * amount);
}
