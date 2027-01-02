/**
 * The shovel in the captain's hands, animated in code (the clip library has no shovel work): strokes are keyframed here
 * and the body is bent onto them with inverse kinematics after the animation mixer has posed it.
 *   hold   over the right shoulder, right fist on the shaft (standing, walking, running);
 *   dig    one full stroke: a small wind-up, stab the blade in, right foot on the tread to drive it down, lever the
 *          handle back, lift the load, swing left and toss it onto the spoil pile, back to the ready pose (strokes chain
 *          without a seam);
 *   test   a quick stab and lift that shows a blade of sand, then tips it off (searching, or digging where nothing is).
 * Both hands always sit on the shaft: the arms are solved to where the stroke wants the grips, then the shaft is laid
 * through the two fists where they ended up, so a grip that cannot quite reach moves the blade, never leaves a hand in
 * the air. The stroke clock and its events run in fixed(); the pose is drawn per frame in pose(), after
 * Character.update().
 */
import * as THREE from 'three/webgpu';
import { clamp, damp } from '../core/math';
import type { Character } from './character';
import { propGeometry } from './gear';
import { rotateWorld } from './ik';

export type StrokeKind = 'dig' | 'test';

/** Shovel model (gear.ts shovel()): shaft along +Y, blade width along X, the scoop (concave) side facing +Z. */
export const SHOVEL = { tip: -0.84, tread: -0.56 };
/** How far in front of the feet the blade goes in (the captain steps to this distance from the dig point). */
export const STANCE = 0.52;
/** Seconds per stroke. */
export const STROKE_TIME: Record<StrokeKind, number> = { dig: 1.45, test: 1.05 };
/** When, in a stroke (0..1), the blade bites, the foot drives it, the load comes up and the load leaves the blade. */
export const STROKE_EVENTS: Record<StrokeKind, { bite: number; push: number; lift: number; toss: number }> = {
  dig: { bite: 0.24, push: 0.43, lift: 0.64, toss: 0.85 },
  test: { bite: 0.27, push: -1, lift: 0.6, toss: 0.79 },
};

/**
 * One instant of a stroke, in the body frame: x to the captain's right, y up from the ground at his feet, z forward.
 * `tip` is where the blade tip is, `aim` a point the shaft points at (beyond the top hand); `roll` turns the blade about
 * the shaft (0: scoop facing away from him); the body bends forward (`bend`), twists left (`twist`), leans right
 * (`side`) and sinks at the knees (`drop`, m); `foot` puts the right foot on the tread (0..1); `gr` and `gl` are where
 * the right and left fists hold the shaft (shovel Y).
 */
export interface StrokePose {
  tip: [number, number, number]; aim: [number, number, number];
  roll: number; bend: number; twist: number; side: number; drop: number; foot: number; gr: number; gl: number;
}

type Vec = [number, number, number];
type Pose = [tip: Vec, aim: Vec, roll: number, bend: number, twist: number, side: number, drop: number, foot: number, gr: number, gl: number];
type Key = [number, ...Pose];

// The strokes, key by key. Both start and end on the same ready pose, so strokes chain without a seam.
const READY: Pose = [[0.02, 0.05, 0.68], [0.1, 1.12, 0.1], 0, 0.32, 0, 0, 0.05, 0, 0.4, 0.1];
const KEYS: Record<StrokeKind, Key[]> = {
  dig: [
    [0, ...READY],
    [0.12, [0.02, 0.2, 0.66], [0.1, 1.25, 0.12], 0, 0.26, 0, 0, 0.03, 0, 0.4, 0.12], // a small lift: the wind-up
    [0.24, [0.02, -0.16, 0.62], [0.06, 1.0, 0.36], 0, 0.55, 0, 0, 0.1, 0, 0.4, 0.15], // stab
    [0.33, [0.02, -0.18, 0.62], [0.06, 1.0, 0.38], 0, 0.48, 0.04, 0.05, 0.05, 1, 0.4, 0.15], // foot on the tread
    [0.44, [0.02, -0.3, 0.63], [0.06, 0.92, 0.42], 0, 0.52, 0.04, 0.03, 0.1, 1, 0.4, 0.15], // drive it down
    [0.54, [0.02, -0.22, 0.74], [0.14, 0.78, -0.02], 0, 0.62, 0, 0, 0.16, 0, 0.4, 0.22], // lever the handle back
    [0.66, [0, 0.3, 0.92], [0.2, 0.92, 0.0], 0, 0.55, 0.05, 0, 0.1, 0, 0.42, 0.02], // lift the load
    [0.78, [-0.5, 0.55, 0.72], [0.2, 1.0, 0.05], -0.4, 0.32, 0.45, -0.05, 0.05, 0, 0.42, 0.02], // swing left
    [0.86, [-0.85, 0.6, 0.35], [0.18, 1.02, 0.08], -1.3, 0.24, 0.6, -0.08, 0.04, 0, 0.42, 0.02], // toss
    [0.94, [-0.2, 0.2, 0.62], [0.1, 1.1, 0.1], -0.3, 0.3, 0.15, 0, 0.05, 0, 0.4, 0.08], // back
    [1, ...READY],
  ],
  test: [
    [0, ...READY],
    [0.28, [0.02, -0.1, 0.64], [0.06, 1.0, 0.34], 0, 0.55, 0, 0, 0.08, 0, 0.4, 0.15],
    [0.45, [0.02, -0.08, 0.74], [0.12, 0.82, 0.0], 0, 0.55, 0, 0, 0.12, 0, 0.4, 0.2],
    [0.62, [0, 0.28, 0.85], [0.18, 0.95, 0], 0, 0.45, 0.03, 0, 0.07, 0, 0.42, 0.04],
    [0.8, [0.05, 0.15, 0.95], [0.16, 1.05, 0.1], 1, 0.4, 0, 0, 0.06, 0, 0.42, 0.06],
    [1, ...READY],
  ],
};

const CHANNELS = 14;
const TABLE: Record<StrokeKind, { t: number[]; v: number[][] }> = { dig: flatten(KEYS.dig), test: flatten(KEYS.test) };
const _row = new Array<number>(CHANNELS).fill(0);

function flatten(keys: Key[]) {
  return { t: keys.map((k) => k[0]), v: keys.map((k) => [...k[1], ...k[2], k[3], k[4], k[5], k[6], k[7], k[8], k[9], k[10]]) };
}

export function newPose(): StrokePose {
  return { tip: [0, 0, 0], aim: [0, 0, 0], roll: 0, bend: 0, twist: 0, side: 0, drop: 0, foot: 0, gr: 0.4, gl: 0.1 };
}

/**
 * The stroke at `t` (0..1): a smooth curve through the keys (Catmull-Rom over the key times, wrapping round the loop),
 * so the motion flows from one key to the next instead of stopping at each.
 */
export function sampleStroke(kind: StrokeKind, t: number, out: StrokePose = newPose()): StrokePose {
  const { t: T, v: V } = TABLE[kind];
  const n = T.length, x = clamp(t, 0, 1);
  let i = 0;
  while (i < n - 2 && x > T[i + 1]) i++;
  // Neighbours wrap round the loop (the first and last keys are the same pose).
  const t0 = i > 0 ? T[i - 1] : T[n - 2] - 1, t1 = T[i], t2 = T[i + 1], t3 = i + 2 < n ? T[i + 2] : T[1] + 1;
  const p0 = V[i > 0 ? i - 1 : n - 2], p1 = V[i], p2 = V[i + 1], p3 = V[i + 2 < n ? i + 2 : 1];
  const d = t2 - t1, s = d > 0 ? (x - t1) / d : 0, s2 = s * s, s3 = s2 * s;
  const h00 = 2 * s3 - 3 * s2 + 1, h10 = s3 - 2 * s2 + s, h01 = -2 * s3 + 3 * s2, h11 = s3 - s2;
  const r = _row;
  for (let c = 0; c < CHANNELS; c++) {
    const m1 = (p2[c] - p0[c]) / (t2 - t0), m2 = (p3[c] - p1[c]) / (t3 - t1);
    r[c] = h00 * p1[c] + h10 * d * m1 + h01 * p2[c] + h11 * d * m2;
  }
  out.tip[0] = r[0]; out.tip[1] = r[1]; out.tip[2] = r[2];
  out.aim[0] = r[3]; out.aim[1] = r[4]; out.aim[2] = r[5];
  out.roll = r[6]; out.bend = r[7]; out.twist = r[8]; out.side = r[9]; out.drop = r[10];
  out.foot = clamp(r[11], 0, 1); out.gr = r[12]; out.gl = r[13];
  return out;
}

// ---------------------------------------------------------------- solvers

/** A two-bone limb and its natural hinge, measured once from the animated pose (in the upper bone's frame). */
interface Limb { upper: THREE.Bone; mid: THREE.Bone; end: THREE.Bone; dirL: THREE.Vector3; hingeL: THREE.Vector3 }

const _sa = new THREE.Vector3(), _sb = new THREE.Vector3(), _sc = new THREE.Vector3(), _st = new THREE.Vector3(), _sn = new THREE.Vector3();
const _sj = new THREE.Vector3(), _su = new THREE.Vector3(), _sh = new THREE.Vector3(), _sk = new THREE.Vector3(), _sx = new THREE.Vector3();
const _sq = new THREE.Quaternion(), _sq2 = new THREE.Quaternion(), _sqp = new THREE.Quaternion(), _sqi = new THREE.Quaternion();
const _pa = new THREE.Vector3(), _pb = new THREE.Vector3(), _pc = new THREE.Vector3(), _pd = new THREE.Vector3(), _pe = new THREE.Vector3(), _pf = new THREE.Vector3();
const _m1 = new THREE.Matrix4(), _m2 = new THREE.Matrix4();
const _bk = new THREE.Vector3(), _bx = new THREE.Vector3(), _bm = new THREE.Matrix4();

/** Sets a bone's world rotation (blended by `w` from its current one) and updates everything below it. */
function setWorldQuat(bone: THREE.Object3D, q: THREE.Quaternion, w = 1) {
  bone.parent!.getWorldQuaternion(_sqp);
  _sq2.copy(_sqp).invert().multiply(q);
  if (w >= 1) bone.quaternion.copy(_sq2); else bone.quaternion.slerp(_sq2, w);
  bone.updateMatrixWorld(true);
}

/** The rotation whose Y axis is `y` and whose Z axis is as close to `z` as it can be. */
function basisQuat(y: THREE.Vector3, z: THREE.Vector3, out: THREE.Quaternion) {
  _bk.copy(z).addScaledVector(y, -z.dot(y));
  if (_bk.lengthSq() < 1e-8) _bk.set(y.y, -y.x, 0);
  _bk.normalize();
  _bx.crossVectors(y, _bk);
  _bm.makeBasis(_bx, y, _bk);
  return out.setFromRotationMatrix(_bm);
}

/** The rotation that takes the pair (a1, b1) onto (a2, b2): a exactly, b as close as it can. */
function rotFromPairs(a1: THREE.Vector3, b1: THREE.Vector3, a2: THREE.Vector3, b2: THREE.Vector3, out: THREE.Quaternion) {
  _pa.copy(a1);
  _pb.copy(b1).addScaledVector(a1, -b1.dot(a1)).normalize();
  _pc.crossVectors(_pa, _pb);
  _m1.makeBasis(_pa, _pb, _pc);
  _pd.copy(a2);
  _pe.copy(b2).addScaledVector(a2, -b2.dot(a2)).normalize();
  _pf.crossVectors(_pd, _pe);
  _m2.makeBasis(_pd, _pe, _pf);
  _m2.multiply(_m1.transpose());
  return out.setFromRotationMatrix(_m2);
}

/** Measures a limb's natural bend (`fallback`, world, when it is too straight to tell). */
function makeLimb(upper: THREE.Bone, mid: THREE.Bone, end: THREE.Bone, fallback: THREE.Vector3): Limb {
  upper.getWorldPosition(_sa); mid.getWorldPosition(_sb); end.getWorldPosition(_sc);
  const dir = _su.subVectors(_sb, _sa).normalize();
  const hinge = _sh.crossVectors(dir, _sk.subVectors(_sc, _sb).normalize());
  if (hinge.lengthSq() < 0.02) hinge.copy(fallback);
  hinge.addScaledVector(dir, -hinge.dot(dir)).normalize();
  upper.getWorldQuaternion(_sq).invert();
  return { upper, mid, end, dirL: dir.clone().applyQuaternion(_sq), hingeL: hinge.clone().applyQuaternion(_sq) };
}

/**
 * Two-bone IK with a pole: the joint (elbow, knee) swings towards `pole` (a world direction), the upper bone turns about
 * its own hinge so the joint bends the way it is built, and the end reaches `target` (or as close as the limb allows).
 * `w` blends from the animated pose.
 */
function solveLimb(L: Limb, target: THREE.Vector3, pole: THREE.Vector3, w: number) {
  if (w <= 0.001) return;
  L.upper.getWorldPosition(_sa); L.mid.getWorldPosition(_sb); L.end.getWorldPosition(_sc);
  const l1 = _sa.distanceTo(_sb), l2 = _sb.distanceTo(_sc);
  const dir = _st.subVectors(target, _sa);
  const len = dir.length();
  if (len < 1e-4) return;
  dir.divideScalar(len);
  const d = clamp(len, Math.abs(l1 - l2) + 0.01, (l1 + l2) * 0.998);
  // The bend plane: the pole's part square to the reach.
  _sn.copy(pole).addScaledVector(dir, -pole.dot(dir));
  if (_sn.lengthSq() < 1e-6) _sn.subVectors(_sb, _sa).addScaledVector(dir, -_sk.subVectors(_sb, _sa).dot(dir));
  _sn.normalize();
  const cosA = clamp((l1 * l1 + d * d - l2 * l2) / (2 * l1 * d), -1, 1), sinA = Math.sqrt(1 - cosA * cosA);
  // Which way the upper bone goes, and the hinge that bends the limb towards the pole.
  _sj.copy(dir).multiplyScalar(cosA).addScaledVector(_sn, sinA);
  _sh.crossVectors(_sn, dir).normalize();
  rotFromPairs(L.dirL, L.hingeL, _sj, _sh, _sq);
  setWorldQuat(L.upper, _sq, w);
  // The lower bone points the end at the target.
  L.mid.getWorldPosition(_sb); L.end.getWorldPosition(_sc);
  _sk.subVectors(_sc, _sb).normalize();
  _sx.subVectors(target, _sb).normalize();
  _sq.setFromUnitVectors(_sk, _sx);
  if (w < 1) _sq.slerp(_sqi.identity(), 1 - w);
  rotateWorld(L.mid, _sq);
}

// ---------------------------------------------------------------- the rig

export interface StrokeEvents {
  /** The blade bites into the sand (world point of the tip). */
  bite?: (at: THREE.Vector3) => void;
  /** The right foot drives the blade down. */
  push?: (at: THREE.Vector3) => void;
  /** The blade comes out of the ground loaded. */
  lift?: (at: THREE.Vector3) => void;
  /** The load leaves the blade: where, and its velocity. */
  toss?: (at: THREE.Vector3, vel: THREE.Vector3) => void;
  /** The stroke is over, or was cut short (`cut`). */
  end?: (cut: boolean) => void;
}

interface Stroke { kind: StrokeKind; t: number; prev: number; events: StrokeEvents; fired: number }

/** Finger poses of a fist, sampled once from the helmsman clip (both hands round the spokes). */
interface Fist { bones: THREE.Bone[]; quats: THREE.Quaternion[]; right: boolean[] }

const FINGER = /^(thumb|index|middle|ring|pinky)_0[123]_[lr]$/;
const UP = new THREE.Vector3(0, 1, 0);
/** Where the shaft runs through each fist, in the hand bone's frame (gear.ts gripMatrix). */
const GRIP_R = new THREE.Vector3(-0.028, 0.085, 0.004), GRIP_L = new THREE.Vector3(0.028, 0.085, 0.004);
/** Along the shaft (shovel Y) where the right fist holds it on the shoulder. */
const HOLD_GRIP = 0.34;
const fists = new WeakMap<object, Fist>();

function fistFor(c: Character): Fist {
  const clip = c.template.body.clips.get('drive');
  const key = clip ?? c.template;
  const cached = fists.get(key);
  if (cached) return cached;
  const f: Fist = { bones: [], quats: [], right: [] };
  for (const track of clip?.tracks ?? []) {
    const [bone, prop] = track.name.split('.');
    if (prop !== 'quaternion' || !FINGER.test(bone) || !c.bones[bone]) continue;
    const values = track.values, n = track.times.length;
    // A frame a third of the way in: the grip is closed there.
    const i = Math.min(n - 1, Math.floor(n / 3)) * 4;
    f.bones.push(c.bones[bone]);
    f.quats.push(new THREE.Quaternion(values[i], values[i + 1], values[i + 2], values[i + 3]));
    f.right.push(bone.endsWith('_r'));
  }
  fists.set(key, f);
  return f;
}

function smooth(x: number) { const k = clamp(x, 0, 1); return k * k * (3 - 2 * k); }

/**
 * The shovel and the body that works it, one per captain. `want` says whether the shovel should be out; begin() starts a
 * stroke. The owner calls fixed() every step and pose() after the character's animation each frame.
 */
export class ShovelRig {
  readonly mesh: THREE.Mesh;
  /** 0..1: how far the shovel is drawn (it comes off the back into the hand, and goes back). */
  out = 0;
  /** Whether the owner wants it out. */
  want = false;
  /** The dig point of the current stroke (world). */
  readonly at = new THREE.Vector3();
  /** World position of the blade tip (for the head to watch, and the sand). */
  readonly tip = new THREE.Vector3();
  /** Pose a stroke by hand (benches): kind and time, or null. */
  scrub: { kind: StrokeKind; t: number } | null = null;

  private stroke: Stroke | null = null;
  /** 0..1 blend into stroke poses (in at the start, out after the last one). */
  private ws = 0;
  private lastKind: StrokeKind = 'dig';
  private lastT = 0;
  private limbs: { armR: Limb; armL: Limb; legR: Limb; legL: Limb } | null = null;
  /**
   * The bones the rig bends, and their values before it did (restored by unpose() before the next animation step, so
   * the mixer, the secondary motion and the foot IK always start from their own pose and nothing piles up).
   */
  private touched: THREE.Bone[] = [];
  private readonly saved: THREE.Quaternion[] = [];
  private readonly savedHip = new THREE.Vector3();
  private posed = false;
  private readonly P = newPose();
  private readonly blade = new THREE.Vector3();
  private readonly bladeVel = new THREE.Vector3();
  private readonly prevBlade = new THREE.Vector3();
  // Per-frame working values, made once.
  private readonly f = new THREE.Vector3();
  private readonly r = new THREE.Vector3();
  private readonly l = new THREE.Vector3();
  private readonly footR = new THREE.Vector3();
  private readonly footL = new THREE.Vector3();
  private readonly footRq = new THREE.Quaternion();
  private readonly footLq = new THREE.Quaternion();
  private readonly tipW = new THREE.Vector3();
  private readonly axis = new THREE.Vector3();
  private readonly face = new THREE.Vector3();
  private readonly tmp = new THREE.Vector3();
  private readonly tmp2 = new THREE.Vector3();
  private readonly tmp3 = new THREE.Vector3();
  private readonly tmp4 = new THREE.Vector3();
  private readonly wantR = new THREE.Vector3();
  private readonly wantL = new THREE.Vector3();
  private readonly poleR = new THREE.Vector3();
  private readonly poleL = new THREE.Vector3();
  private readonly gripR = new THREE.Vector3();
  private readonly gripL = new THREE.Vector3();
  private readonly wrist = new THREE.Vector3();
  private readonly fistQ = new THREE.Quaternion();
  private readonly nowQ = new THREE.Quaternion();
  private readonly twistQ = new THREE.Quaternion();
  private readonly rq = new THREE.Quaternion();

  constructor(scene: THREE.Scene, material: THREE.Material, private char: Character) {
    this.mesh = new THREE.Mesh(propGeometry('shovel'), material);
    this.mesh.castShadow = true;
    this.mesh.visible = false;
    this.mesh.name = 'shovel';
    scene.add(this.mesh);
  }

  get busy() { return this.stroke !== null; }
  get kind() { return this.stroke?.kind ?? null; }
  /** 0..1 through the current stroke. */
  get progress() { return this.stroke?.t ?? 0; }

  /** Starts a stroke with the blade going in at `at`. False while one is still going. */
  begin(kind: StrokeKind, at: THREE.Vector3, events: StrokeEvents) {
    if (this.stroke) return false;
    this.at.copy(at);
    this.stroke = { kind, t: 0, prev: 0, events, fired: 0 };
    this.lastKind = kind;
    return true;
  }

  /** Cuts the stroke short (a hit, a roll): no more events but `end(true)`. */
  cancel() {
    const s = this.stroke;
    if (!s) return;
    this.stroke = null;
    this.lastT = 0;
    s.events.end?.(true);
  }

  /** Advances the stroke (60 Hz); `hold` keeps it at its start (still stepping into place). */
  fixed(dt: number, hold = false) {
    this.out = clamp(this.out + (this.want || this.stroke ? dt / 0.25 : -dt / 0.3), 0, 1);
    const s = this.stroke;
    if (!s) return;
    s.prev = s.t;
    if (!hold && this.out >= 1) s.t = Math.min(1, s.t + dt / STROKE_TIME[s.kind]);
    const ev = STROKE_EVENTS[s.kind], e = s.events;
    if (this.due(s, 0, ev.bite)) e.bite?.(this.tip);
    if (this.due(s, 1, ev.push)) e.push?.(this.tip);
    if (this.due(s, 2, ev.lift)) e.lift?.(this.blade);
    if (this.due(s, 3, ev.toss)) e.toss?.(this.blade, this.bladeVel);
    if (s.t >= 1 && this.stroke === s) {
      this.stroke = null;
      this.lastT = 0;
      e.end?.(false);
    }
  }

  private due(s: Stroke, bit: number, at: number) {
    if (at < 0 || s.fired & (1 << bit) || s.t < at || this.stroke !== s) return false;
    s.fired |= 1 << bit;
    return true;
  }

  /** Puts back the bones as the animation left them (call before Character.update()). */
  unpose() {
    if (!this.posed) return;
    this.posed = false;
    for (let i = 0; i < this.touched.length; i++) this.touched[i].quaternion.copy(this.saved[i]);
    this.char.bones.pelvis.position.copy(this.savedHip);
  }

  /** Draws the shovel and bends the body onto it, right after Character.update(). */
  pose(dt: number, alpha: number) {
    const c = this.char, s = this.stroke;
    this.ws = damp(this.ws, s || this.scrub ? 1 : 0, s ? 12 : 7, dt);
    const visible = this.out > 0.01 || !!this.scrub;
    this.mesh.visible = visible;
    c.setGear('shovelBack', !visible);
    if (!visible) return;
    const b = c.bones;
    if (!this.touched.length) {
      const names = ['pelvis', 'spine_01', 'spine_02', 'spine_03', 'upperarm_r', 'lowerarm_r', 'hand_r', 'upperarm_l', 'lowerarm_l', 'hand_l', 'thigh_r', 'calf_r', 'foot_r', 'thigh_l', 'calf_l', 'foot_l'];
      this.touched = [...names.map((n) => b[n]), ...fistFor(c).bones].filter((x) => !!x);
      for (let i = this.saved.length; i < this.touched.length; i++) this.saved.push(new THREE.Quaternion());
    }
    for (let i = 0; i < this.touched.length; i++) this.saved[i].copy(this.touched[i].quaternion);
    this.savedHip.copy(b.pelvis.position);
    this.posed = true;
    c.root.updateMatrixWorld(true);
    const yaw = c.root.rotation.y, root = c.root.position;
    const f = this.f.set(Math.sin(yaw), 0, Math.cos(yaw)), r = this.r.set(-Math.cos(yaw), 0, Math.sin(yaw)), l = this.l.copy(r).negate();
    this.limbs ??= {
      armR: makeLimb(b.upperarm_r, b.lowerarm_r, b.hand_r, r),
      armL: makeLimb(b.upperarm_l, b.lowerarm_l, b.hand_l, r),
      legR: makeLimb(b.thigh_r, b.calf_r, b.foot_r, l),
      legL: makeLimb(b.thigh_l, b.calf_l, b.foot_l, l),
    };
    const L = this.limbs;
    const kind = this.scrub?.kind ?? s?.kind ?? this.lastKind;
    const t = this.scrub ? this.scrub.t : s ? s.prev + (s.t - s.prev) * alpha : this.lastT;
    if (s) this.lastT = t;
    const P = sampleStroke(kind, t, this.P);
    const ws = this.scrub ? 1 : this.ws, wo = this.scrub ? 1 : smooth(this.out);
    const inBody = (x: number, y: number, z: number, out: THREE.Vector3) => out.copy(root).addScaledVector(r, x).addScaledVector(f, z).addScaledVector(UP, y);

    // Feet where the animation planted them, before the hips move.
    b.foot_r.getWorldPosition(this.footR); b.foot_l.getWorldPosition(this.footL);
    b.foot_r.getWorldQuaternion(this.footRq); b.foot_l.getWorldQuaternion(this.footLq);

    // 1) Hips down at the knees, then the spine bends, twists and leans, spread over three bones.
    if (ws > 0.001) {
      const pelvis = b.pelvis;
      pelvis.getWorldPosition(this.tmp).addScaledVector(UP, -P.drop * ws).addScaledVector(l, P.side * 0.15 * ws);
      pelvis.position.copy(pelvis.parent!.worldToLocal(this.tmp));
      pelvis.updateMatrixWorld(true);
      const spine = [b.spine_01, b.spine_02, b.spine_03], share = [0.25, 0.35, 0.4];
      for (let i = 0; i < 3; i++) {
        const k = share[i] * ws;
        this.rq.setFromAxisAngle(UP, P.twist * k);
        this.rq.multiply(this.twistQ.setFromAxisAngle(l, P.bend * k));
        this.rq.multiply(this.twistQ.setFromAxisAngle(f, P.side * k));
        rotateWorld(spine[i], this.rq);
      }
    }

    // 2) Where the shovel wants to be: blended from the shoulder carry into the stroke.
    const tip = inBody(P.tip[0], P.tip[1], P.tip[2], this.tipW);
    const axis = inBody(P.aim[0], P.aim[1], P.aim[2], this.axis).sub(tip).normalize();
    const face = this.face.copy(f).addScaledVector(axis, -f.dot(axis)).normalize().applyAxisAngle(axis, P.roll);
    // The stroke's blade, kept for the foot before the carry blend moves it.
    const tread = this.tmp4.copy(tip).addScaledVector(axis, SHOVEL.tread - SHOVEL.tip);
    if (ws < 0.999) {
      // Shoulder carry: the right fist in front of the right shoulder, the shaft over it, the blade up behind.
      b.spine_03.getWorldPosition(this.tmp);
      const gripH = this.tmp.addScaledVector(r, 0.17).addScaledVector(f, 0.24).addScaledVector(UP, 0.1);
      const axisH = this.tmp2.copy(f).multiplyScalar(0.95).addScaledVector(UP, -0.3).normalize();
      const tipH = this.tmp3.copy(gripH).addScaledVector(axisH, SHOVEL.tip - HOLD_GRIP);
      axis.lerp(axisH, 1 - ws).normalize();
      tip.lerp(tipH, 1 - ws);
      face.lerp(this.tmp.copy(UP).addScaledVector(axisH, -axisH.y).normalize(), 1 - ws).normalize();
    }
    const gr = HOLD_GRIP + (P.gr - HOLD_GRIP) * ws, gl = P.gl;
    this.wantR.copy(tip).addScaledVector(axis, gr - SHOVEL.tip);
    this.wantL.copy(tip).addScaledVector(axis, gl - SHOVEL.tip);

    // 3) Legs: the left foot stays planted, the right one steps onto the tread while the stroke drives the blade.
    if (ws > 0.001) {
      const k = smooth(P.foot) * ws;
      const onTread = tread.addScaledVector(f, -0.08).addScaledVector(r, 0.05).addScaledVector(UP, 0.08);
      // The foot lifts on its way up to the tread and back down.
      const lift = Math.sin(Math.PI * P.foot) * 0.1 * ws;
      const target = onTread.lerp(this.footR, 1 - k).addScaledVector(UP, lift * (1 - k));
      solveLimb(L.legR, target, this.poleR.copy(f).addScaledVector(r, 0.2).addScaledVector(UP, 0.1), 1);
      setWorldQuat(b.foot_r, this.rq.setFromAxisAngle(r, -0.3 * k).multiply(this.footRq));
      solveLimb(L.legL, this.footL, this.poleL.copy(f).addScaledVector(l, 0.2).addScaledVector(UP, 0.1), 1);
      setWorldQuat(b.foot_l, this.footLq);
    }

    // 4) Arms: each fist to its grip, elbows out and down. The left hand joins only for strokes.
    const wr = wo, wl = ws * wo;
    this.poleR.copy(r).multiplyScalar(0.8).addScaledVector(f, -0.3).addScaledVector(UP, -0.5);
    this.poleL.copy(l).multiplyScalar(0.8).addScaledVector(f, -0.3).addScaledVector(UP, -0.5);
    this.reach(L.armR, b.hand_r, this.wantR, axis, GRIP_R, this.poleR, wr);
    if (wl > 0.001) this.reach(L.armL, b.hand_l, this.wantL, axis, GRIP_L, this.poleL, wl);
    this.wrap(b.lowerarm_r, b.hand_r, axis, wr);
    this.wrap(b.lowerarm_l, b.hand_l, axis, wl);

    // 5) Lay the shaft through the fists where they ended up.
    this.gripR.copy(GRIP_R).applyMatrix4(b.hand_r.matrixWorld);
    if (wl > 0.001) {
      this.gripL.copy(GRIP_L).applyMatrix4(b.hand_l.matrixWorld);
      const span = this.tmp.subVectors(this.gripR, this.gripL);
      // The right fist is further up the shaft than the left, so the span points the way the shaft runs.
      if (span.length() > 0.12) axis.lerp(span.normalize(), wl).normalize();
      this.wrap(b.lowerarm_r, b.hand_r, axis, wr);
      this.wrap(b.lowerarm_l, b.hand_l, axis, wl);
      this.gripR.copy(GRIP_R).applyMatrix4(b.hand_r.matrixWorld);
    }
    const origin = this.tmp.copy(this.gripR).addScaledVector(axis, -gr);
    // Coming off the back (or going back), the shovel travels from where it hangs into the fist.
    if (wo < 1) {
      b.spine_03.getWorldPosition(this.tmp2).addScaledVector(f, -0.24).addScaledVector(UP, 0.05);
      origin.lerp(this.tmp2, 1 - wo);
    }
    basisQuat(axis, face, this.mesh.quaternion);
    this.mesh.position.copy(origin);
    this.mesh.updateMatrixWorld(true);

    // Fingers closed round the shaft.
    const fist = fistFor(c);
    for (let i = 0; i < fist.bones.length; i++) {
      const w = fist.right[i] ? wr : wl;
      if (w > 0.001) fist.bones[i].quaternion.slerp(fist.quats[i], w);
    }

    // The blade (the load sits just above the tip) and how fast it moves: for the sand.
    this.tip.copy(origin).addScaledVector(axis, SHOVEL.tip);
    this.blade.copy(origin).addScaledVector(axis, SHOVEL.tip + 0.14).addScaledVector(face, 0.05);
    if (dt > 0) this.bladeVel.subVectors(this.blade, this.prevBlade).divideScalar(dt);
    this.prevBlade.copy(this.blade);
  }

  /**
   * One arm to a grip: the wrist goes where the fist, turned round the shaft, holds the shaft at `want`. Twice, because
   * the fist's turn depends on where the forearm ends up.
   */
  private reach(arm: Limb, hand: THREE.Bone, want: THREE.Vector3, axis: THREE.Vector3, grip: THREE.Vector3, pole: THREE.Vector3, w: number) {
    for (let pass = 0; pass < 2; pass++) {
      this.fistQuat(arm.mid, hand, axis, this.fistQ);
      this.wrist.copy(grip).applyQuaternion(this.fistQ).negate().add(want);
      solveLimb(arm, this.wrist, pole, w);
    }
  }

  /** A fist's world rotation round the shaft: thumb up it (towards the grip end), knuckles along the forearm. */
  private fistQuat(forearm: THREE.Bone, hand: THREE.Bone, axis: THREE.Vector3, out: THREE.Quaternion) {
    forearm.getWorldPosition(_sa);
    hand.getWorldPosition(_sb);
    const fore = _sc.subVectors(_sb, _sa).normalize();
    const knuckles = _sk.copy(fore).addScaledVector(axis, -fore.dot(axis));
    if (knuckles.lengthSq() < 0.01) knuckles.copy(this.f).addScaledVector(axis, -this.f.dot(axis));
    knuckles.normalize();
    _sx.crossVectors(knuckles, axis);
    _m1.makeBasis(_sx, knuckles, axis);
    return out.setFromRotationMatrix(_m1);
  }

  /** Turns a fist round the shaft; half its roll goes to the forearm so the wrist does not wring. */
  private wrap(forearm: THREE.Bone, hand: THREE.Bone, axis: THREE.Vector3, w: number) {
    if (w <= 0.001) return;
    const want = this.fistQuat(forearm, hand, axis, this.fistQ);
    hand.getWorldQuaternion(this.nowQ);
    forearm.getWorldPosition(_sa); hand.getWorldPosition(_sb);
    const fore = _sc.subVectors(_sb, _sa).normalize();
    // The twist part of (want * now^-1) about the forearm.
    const delta = this.nowQ.invert().premultiply(want);
    const dot = delta.x * fore.x + delta.y * fore.y + delta.z * fore.z;
    this.twistQ.set(fore.x * dot, fore.y * dot, fore.z * dot, delta.w);
    if (this.twistQ.lengthSq() < 1e-8) this.twistQ.identity(); else this.twistQ.normalize();
    rotateWorld(forearm, this.rq.identity().slerp(this.twistQ, 0.5 * w));
    setWorldQuat(hand, want, w);
  }

  dispose() {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
  }
}
