/**
 * The powder bomb as a hand item. Drawn (key 3) it sits in the right fist, fuse cold; aiming (right mouse) cocks the arm,
 * lights the fuse and shows where it will come down: a dotted arc and the blast ring on the ground. Attack throws it, and
 * G throws one from any weapon. One bomb at a time: the next is ready after the grenade upgrade's reload.
 * The flight maths here is the same the thrown bomb follows (combat.ts: gravity 9.81), so the arc is honest.
 */
import * as THREE from 'three/webgpu';
import { clamp } from '../core/math';
import type { AudioAPI, VfxAPI } from '../core/types';
import type { Character, GroundFn } from './character';
import type { CombatMarks } from './marks';

/** Blast radius (m) and fuse (s). */
export const BLAST = 4.5, FUSE = 1.5;
const G = 9.81;
/** The fuse tip in the right hand bone's frame (gear.ts powderBomb in the grip). */
const FUSE_TIP = new THREE.Vector3(-0.028, 0.125, 0.104);
const ARC_DOTS = 16, RING = 20;
const ARC = new THREE.Color(1, 0.78, 0.38), RING_COL = new THREE.Color(1, 0.42, 0.16);

/** The launch velocity that lobs a bomb from `from` onto `to`; returns the flight time (longer throws fly higher). */
export function lob(from: THREE.Vector3, to: THREE.Vector3, out: THREE.Vector3) {
  const T = clamp(Math.hypot(to.x - from.x, to.z - from.z) / 13, 0.45, 1.3);
  out.set((to.x - from.x) / T, (to.y + 0.1 - from.y) / T + 0.5 * G * T, (to.z - from.z) / T);
  return T;
}

/** Where a lob is `t` seconds after it leaves the hand. */
export function lobAt(from: THREE.Vector3, vel: THREE.Vector3, t: number, out: THREE.Vector3) {
  return out.set(from.x + vel.x * t, from.y + vel.y * t - 0.5 * G * t * t, from.z + vel.z * t);
}

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _v = new THREE.Vector3();

/** The lit fuse while the bomb is in hand, and the aiming arc. */
export class BombHand {
  /** The fuse is burning (aiming, or winding up to throw). */
  lit = false;
  /** Show the arc this frame (set by the player while aiming with the bomb). */
  preview = false;
  /** Where the arc starts and the throw velocity / flight time (set by the player). */
  readonly from = new THREE.Vector3();
  readonly vel = new THREE.Vector3();
  flight = 1;
  private hiss: { stop(): void } | null = null;
  private spark = 0;

  constructor(private char: Character, private vfx: VfxAPI, private audio: AudioAPI) {}

  /** The fuse tip (world). */
  fuseTip(out: THREE.Vector3) { return out.copy(FUSE_TIP).applyMatrix4(this.char.bones.hand_r.matrixWorld); }

  /** Sparks off the fuse and its hiss (per frame). `held` is false once the bomb has left the hand. */
  update(dt: number, held: boolean) {
    const burning = held && this.lit;
    if (burning && !this.hiss) this.hiss = this.audio.play('bomb_fuse', { pos: this.fuseTip(_a), volume: 0.45, loop: true });
    if (!burning && this.hiss) { this.hiss.stop(); this.hiss = null; }
    if (!burning) return;
    this.fuseTip(_a);
    this.spark -= dt;
    if (this.spark <= 0) {
      this.spark = 0.05;
      this.vfx.emit('ember', _a, { count: 1, scale: 0.22 });
    }
  }

  /** The dotted arc to the landing point and the blast ring there (between marks.begin() and end()). */
  draw(marks: CombatMarks, ground: GroundFn, time: number) {
    if (!this.preview) return;
    const T = this.flight;
    // Dashes along the flight, drifting forward so the arc reads as motion.
    const drift = (time * 1.6) % 1;
    let land = T;
    for (let i = 0; i < ARC_DOTS; i++) {
      const t0 = ((i + drift) / ARC_DOTS) * T, t1 = Math.min(T, t0 + T * 0.028);
      lobAt(this.from, this.vel, t0, _a);
      lobAt(this.from, this.vel, t1, _b);
      if (_a.y < ground(_a.x, _a.z) - 0.05) { land = t0; break; }
      marks.tracer(_a, _b, ARC, 0.9 - 0.4 * (i / ARC_DOTS), 0.035);
    }
    lobAt(this.from, this.vel, land, _v);
    _v.y = ground(_v.x, _v.z);
    // The blast ring, a little above the sand so it does not sink into slopes.
    for (let i = 0; i < RING; i++) {
      const a0 = (i / RING) * Math.PI * 2, a1 = a0 + (Math.PI * 2) / RING * 0.6;
      _a.set(_v.x + Math.sin(a0) * BLAST, 0, _v.z + Math.cos(a0) * BLAST);
      _a.y = ground(_a.x, _a.z) + 0.12;
      _b.set(_v.x + Math.sin(a1) * BLAST, 0, _v.z + Math.cos(a1) * BLAST);
      _b.y = ground(_b.x, _b.z) + 0.12;
      marks.tracer(_a, _b, RING_COL, 0.7, 0.05);
    }
    _a.copy(_v).setY(_v.y + 0.15);
    marks.glint(_a, RING_COL, 0.8 + 0.2 * Math.sin(time * 9), 0.45);
  }

  dispose() {
    this.hiss?.stop();
    this.hiss = null;
  }
}
