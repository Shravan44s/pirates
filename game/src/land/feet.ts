/**
 * Feet that stay where they are put, laid over the animation by Character.post() after every animation layer:
 *  - a foot the cycle has planted is locked to the ground in world space from the moment it comes down until the cycle
 *    lifts it: the point it stands on (the heel, then the ball of the foot) stays put while the animation rolls the
 *    foot over it, and the foot keeps its heading while the body turns over it (so blends between cycles, turns,
 *    starts and stops never skate);
 *  - standing, a foot left behind in a stride or twisted by a turn on the spot steps back under the body (one foot at
 *    a time, a quick lift and set-down), which is how people turn in place and settle after stopping;
 *  - on slopes and steps the hips drop so the lower foot reaches the ground, the legs bend by two-bone IK and planted
 *    feet tilt to the ground.
 */
import * as THREE from 'three/webgpu';
import { angleDiff, clamp, damp, smooth, smoothstep } from '../core/math';
import { solveTwoBone } from './ik';

type GroundFn = (x: number, z: number) => number;

/** One leg: its bones and two points of the sole (the heel under the ankle, the tread under the ball of the foot). */
export interface Leg {
  thigh: THREE.Bone;
  calf: THREE.Bone;
  foot: THREE.Bone;
  ball: THREE.Bone;
  /** The heel on the ground, in the foot bone's space. */
  heel: THREE.Vector3;
  /** The tread under the ball of the foot, in the ball bone's space. */
  tread: THREE.Vector3;
  /** The figure's sideways axis in the foot bone's space: it stays level while the foot rolls heel to toe. */
  side: THREE.Vector3;
}

/** A locked foot lets go when the body has left it further behind than this (m). */
const LET_GO = 0.34;
/** Standing: a foot further than this from where the pose wants it (m), or turned further (rad), steps. */
const STEP_AT = 0.12, STEP_TURN = 0.5;
/** How long a step takes (s) and how high the foot lifts (m). */
const STEP_T = 0.28, LIFT = 0.075;
/** The most a locked foot turns against the body (rad) before it just turns with it. */
const MAX_TWIST = 0.9;
/** A pose holds a foot as planted when its sole is this low above the figure's ground (m). */
const DOWN = 0.05;
/** The steepest a planted foot tilts to the ground (rad). */
const MAX_TILT = 0.42;
/** How high a swinging foot's sole clears the ground at mid-swing at least (m). */
const CLEAR = 0.05;

class Foot {
  locked = false;
  /** Let go while still down (left behind): it follows the animation until it next lifts. */
  free = false;
  /** 0: standing on the heel, 1: on the ball of the foot. */
  on = 1;
  /** World point the sole must not leave while locked. */
  readonly anchor = new THREE.Vector3();
  /** World heading the foot keeps while locked. */
  heading = 0;
  /** World offset (x, z) and turn (about up) applied to the animated foot. */
  readonly off = new THREE.Vector3();
  turn = 0;
  /** Seconds into a step (-1: not stepping), and where it started. */
  stepT = -1;
  readonly from = new THREE.Vector3();
  fromTurn = 0;
  lift = 0;
  /** Ground offset of the target this frame (for the hip drop), and how far it is raised off or out of the ground. */
  drop = 0;
  raise = 0;
}

const _a = new THREE.Vector3(), _h = new THREE.Vector3(), _b = new THREE.Vector3(), _p = new THREE.Vector3(), _t = new THREE.Vector3();
const _n = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0), _s = new THREE.Vector3();
const _q = new THREE.Quaternion(), _qt = new THREE.Quaternion(), _qf = [new THREE.Quaternion(), new THREE.Quaternion()], _qp = new THREE.Quaternion();
const _targets = [new THREE.Vector3(), new THREE.Vector3()];

export class Feet {
  private readonly foot = [new Foot(), new Foot()];
  private hipDrop = 0;
  /** Seconds before the other foot may start a step. */
  private pause = 0;

  constructor(private readonly legs: [Leg, Leg], private readonly pelvis: THREE.Bone, private readonly root: THREE.Object3D) {}

  /** Forgets every lock (after a teleport, or while the legs are not on the ground). */
  reset() {
    for (const f of this.foot) { f.locked = f.free = false; f.stepT = -1; f.off.set(0, 0, 0); f.turn = 0; f.lift = 0; }
  }

  /** Is either foot stepping right now (for tests and the look of a turn on the spot). */
  get stepping() { return this.foot[0].stepT >= 0 || this.foot[1].stepT >= 0; }

  /**
   * Plants, steps and bends the legs. `weight` (0..1) fades the whole layer; `stance` is how planted the pose holds
   * each foot and `swing` how far through its time in the air it is (0..1 each, from the locomotion blend); `standing`
   * allows steps on the spot. Bones must have up-to-date world matrices.
   */
  solve(dt: number, ground: GroundFn, weight: number, stance: readonly [number, number], swing: readonly [number, number], standing: boolean) {
    const rootY = this.root.position.y;
    this.pause = Math.max(0, this.pause - dt);
    let lowest = 0;
    for (let i = 0; i < 2; i++) {
      const leg = this.legs[i], f = this.foot[i];
      leg.foot.getWorldPosition(_a);
      _h.copy(leg.heel).applyMatrix4(leg.foot.matrixWorld);
      _b.copy(leg.tread).applyMatrix4(leg.ball.matrixWorld);
      leg.foot.getWorldQuaternion(_qf[i]);
      // Heights of the sole above the figure's own ground: what the clip means by planted.
      const hh = _h.y - rootY, hb = _b.y - rootY;
      const down = stance[i] > 0.5 && Math.min(hh, hb) < DOWN;
      // Which way the foot points, from its sideways axis: the line from ankle to toe stands almost upright on the
      // ball of the foot in a sprint, and its heading would spin.
      _s.copy(leg.side).applyQuaternion(_qf[i]);
      const heading = Math.atan2(-_s.z, _s.x);
      if (!down) f.free = false;
      if (f.stepT >= 0) this.advanceStep(f, dt);
      else if (down && !f.free) {
        const on = f.locked ? (f.on === 1 ? (hh < hb - 0.012 ? 0 : 1) : (hb < hh - 0.004 ? 1 : 0)) : (hh < hb ? 0 : 1);
        if (!f.locked) {
          // Comes down: lock where it is (with whatever offset it still carries, so nothing jumps).
          f.locked = true;
          f.on = on;
          this.soleAt(on, f.turn, _p);
          f.anchor.set(_p.x + f.off.x, 0, _p.z + f.off.z);
          f.heading = heading + f.turn;
        } else if (on !== f.on) {
          // Weight rolls from heel to ball: the new point is pinned where it is now.
          this.soleAt(on, f.turn, _p);
          f.anchor.set(_p.x + f.off.x, 0, _p.z + f.off.z);
          f.on = on;
        }
        f.turn = clamp(angleDiff(heading, f.heading), -MAX_TWIST, MAX_TWIST);
        this.soleAt(f.on, f.turn, _p);
        f.off.set(f.anchor.x - _p.x, 0, f.anchor.z - _p.z);
        if (f.off.length() > LET_GO) {
          // Left too far behind: step it if standing, else let the cycle carry it.
          if (standing) this.startStep(f);
          else { f.locked = false; f.free = true; }
        }
      } else {
        // Lifting off: back onto the animated path as it clears the ground (sliding it back sooner drags the toe).
        f.locked = false;
        const k = 16 * Math.max(smoothstep(0.015, 0.06, Math.min(hh, hb)), swing[i]);
        f.off.x = damp(f.off.x, 0, k, dt);
        f.off.z = damp(f.off.z, 0, k, dt);
        f.turn = damp(f.turn, 0, k, dt);
      }
      const t = _targets[i].set(_a.x + f.off.x, _a.y, _a.z + f.off.z);
      const g = ground(t.x, t.z);
      f.drop = clamp(g - rootY, -0.45, 0.45);
      lowest = Math.min(lowest, f.drop);
      // A sole the blended pose pushes into the ground stands on it instead, and a swinging foot clears it: a slow
      // walk is half idle and would scuff its feet along.
      f.raise = Math.max(0, CLEAR * swing[i] - Math.min(hh, hb));
      t.y += f.drop + f.lift + f.raise;
    }
    // Standing: a foot left in a stride or twisted by a turn steps back under the body, one at a time.
    if (standing && this.pause <= 0 && !this.stepping) {
      let worst = -1, bad = 0;
      for (let i = 0; i < 2; i++) {
        const f = this.foot[i];
        if (!f.locked) continue;
        const e = Math.max(f.off.length() / STEP_AT, Math.abs(f.turn) / STEP_TURN);
        if (e > 1 && e > bad && this.foot[1 - i].locked) { bad = e; worst = i; }
      }
      if (worst >= 0) this.startStep(this.foot[worst]);
    }
    // Drop the hips so the lower foot can reach; the capsule already stands on the higher ground.
    this.hipDrop = damp(this.hipDrop, lowest * weight, 12, dt);
    if (this.hipDrop < -0.001) {
      const pelvis = this.pelvis;
      pelvis.parent!.getWorldQuaternion(_q).invert();
      const s = pelvis.parent!.getWorldScale(_s);
      pelvis.position.add(_t.set(0, this.hipDrop / s.y, 0).applyQuaternion(_q));
      pelvis.updateMatrixWorld(true);
    }
    for (let i = 0; i < 2; i++) {
      const leg = this.legs[i], f = this.foot[i];
      solveTwoBone(leg.thigh, leg.calf, leg.foot, _targets[i], weight);
      // The foot's own turn (locked heading) and tilt to the ground while it is down.
      const t = _targets[i];
      const e = 0.18, gx = ground(t.x + e, t.z) - ground(t.x - e, t.z), gz = ground(t.x, t.z + e) - ground(t.x, t.z - e);
      _n.set(-gx, 2 * e, -gz).normalize();
      const low = smoothstep(0.14, 0.04, t.y - f.drop - f.lift - f.raise - rootY) * weight;
      _qt.setFromUnitVectors(_up, _n);
      const tilt = Math.min(1, MAX_TILT / Math.max(1e-4, 2 * Math.acos(clamp(_qt.w, -1, 1))));
      _qt.slerp(_q.identity(), 1 - tilt * low);
      _q.setFromAxisAngle(_up, f.turn * weight);
      _qt.multiply(_q).multiply(_qf[i]);
      leg.foot.parent!.getWorldQuaternion(_qp).invert();
      leg.foot.quaternion.copy(_qp.multiply(_qt));
      leg.foot.updateMatrixWorld(true);
    }
  }

  /** World position of the heel (0) or tread (1) of the foot being solved, with the foot turned `turn` about its ankle. */
  private soleAt(on: number, turn: number, out: THREE.Vector3) {
    out.copy(on === 0 ? _h : _b).sub(_a);
    if (turn) out.applyAxisAngle(_up, turn);
    return out.add(_a);
  }

  private startStep(f: Foot) {
    f.locked = false;
    f.stepT = 0;
    f.from.copy(f.off);
    f.fromTurn = f.turn;
    this.pause = STEP_T * 0.85;
  }

  private advanceStep(f: Foot, dt: number) {
    f.stepT += dt;
    const u = Math.min(1, f.stepT / STEP_T), k = smooth(u);
    f.off.copy(f.from).multiplyScalar(1 - k);
    f.turn = f.fromTurn * (1 - k);
    f.lift = LIFT * Math.sin(Math.PI * u) * Math.min(1, f.from.length() / 0.1 + 0.4);
    if (u >= 1) { f.stepT = -1; f.lift = 0; f.off.set(0, 0, 0); f.turn = 0; }
  }
}
