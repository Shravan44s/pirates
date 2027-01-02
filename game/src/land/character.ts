/**
 * One animated pirate. Owns a clone of a template (shared geometry, own bones), an AnimationMixer, and a small layered
 * animation controller:
 *   base layer    locomotion blend space (idle / walk, march or chest-carrying walk / jog / sprint: foot-locked cycles
 *                 phase-synced by ground speed, with each cycle's stride measured on this body), air (jump start,
 *                 fall, land), swim, or a one-shot action (slash, roll, dig, chest open ...), all crossfaded by weight;
 *   upper layers  sampled after the mixer and blended onto the spine and arms only: a held pose (pistol aim with pitch,
 *                 cutlass guard, carrying) and a one-shot flinch or reload;
 *   post          the legs turned towards the way of travel when the chest faces elsewhere (aiming, guarding:
 *                 sidesteps and backpedals), feet locked to the ground while planted and stepping when the body
 *                 turns on the spot (land/feet.ts), hips dropped and legs bent to slopes, and a head look-at.
 * Far away it updates less often, skips IK and hides the small meshes.
 */
import * as THREE from 'three/webgpu';
import { angleDiff, clamp, damp, dampAngle, smoothstep } from '../core/math';
import { GAITS, LOOPS, UPPER, type ClipName } from './clips';
import { Feet } from './feet';
import { GearSlot, type GearSlotName } from './gear';
import { rotateWorld } from './ik';
import { fitGait, gaitBlend, strafeHips, type Blend, type FootSample, type GaitClip, type GaitFit } from './locomotion';
import type { Look } from './materials';
import type { Template } from './variants';
import { Face } from './face';
import { Secondary } from './secondary';

export type GroundFn = (x: number, z: number) => number;

interface OneShot {
  clip: ClipName;
  action: THREE.AnimationAction;
  speed: number;
  /** Seconds before the end at which the base layer starts blending back. */
  blendOut: number;
  hold: boolean;
  done: boolean;
}

interface UpperLayer {
  clip: ClipName | null;
  time: number;
  speed: number;
  loop: boolean;
  weight: number;
  target: number;
  fade: number;
  /** For pistol aim: -1 (down) .. 1 (up). */
  pitch: number;
  onDone?: () => void;
}

type Base = 'loco' | 'air' | 'swim' | 'action';

/** The ways of walking: the walk cycle the blend starts from (then jog and sprint). */
type WalkSet = 'walk' | 'march' | 'carry';

/** One body's locomotion as its clips really move its feet (measured once per body: the female clips are adapted). */
interface BodyGait {
  /** The heel and the tread of each foot (left, right) in the foot and ball bones' spaces. */
  heel: [THREE.Vector3, THREE.Vector3];
  tread: [THREE.Vector3, THREE.Vector3];
  /** The figure's sideways axis in each foot bone's space (the foot's heading, whatever its pitch). */
  side: [THREE.Vector3, THREE.Vector3];
  fits: Partial<Record<ClipName, GaitFit>>;
  /** The cycles blended by speed, slowest first, for each way of walking. */
  sets: Record<WalkSet, GaitClip[]>;
}
const MEASURED = new WeakMap<object, BodyGait>();

/** What a fighter is doing right now, for expressions and secondary motion (set by player.ts / enemies.ts). */
export type CombatState = 'idle' | 'alert' | 'attack' | 'block' | 'aim' | 'fire' | 'reload' | 'hit' | 'down' | 'dead';

const _v = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion();
const _up = new THREE.Vector3(0, 1, 0);
/** The walk cycles that can fill the blend's slowest slot. */
const WALKS: ClipName[] = ['walk', 'march', 'carry'];

export class Character {
  readonly root = new THREE.Group();
  readonly model: THREE.Object3D;
  readonly look: Look;
  readonly template: Template;
  readonly mixer: THREE.AnimationMixer;
  readonly bones: Record<string, THREE.Bone> = {};
  readonly meshes: THREE.SkinnedMesh[] = [];
  readonly skeleton: THREE.Skeleton;

  /** Set by the owner every frame. */
  speed = 0;
  grounded = true;
  swimming = false;
  carrying = false;
  /** Vertical velocity (m/s) while airborne, for fall vs rise. */
  vy = 0;
  /** Ground sampler for foot planting (null = flat at root height). */
  ground: GroundFn | null = null;
  /** Where the head looks (world), or null. */
  lookTarget: THREE.Vector3 | null = null;
  /** Distance to the camera, set by the owner; drives the level of detail. */
  cameraDistance = 0;
  /** Use the formal march instead of the walk (marines on patrol). */
  march = false;
  /**
   * The chest faces somewhere else than the way of travel (aiming, guarding, loading on the move): the legs turn
   * towards the way of travel and backpedal when it is behind. Otherwise they only lead turns a little.
   */
  strafe = false;

  // ---- Combat state, written by the owner every step, read by face and secondary motion. ----
  /** What the fighter is doing (see CombatState). */
  combatState: CombatState = 'idle';
  /** How fast the body is turning (rad/s, + = left). */
  turnRate = 0;
  /** Counts shots fired; `onRecoil` runs on each (muzzle kick, coat jolt). */
  shotsFired = 0;
  onRecoil: ((gun: 'pistol' | 'musket' | 'blunderbuss') => void) | null = null;

  /** A gun went off in this character's hands. */
  recoil(gun: 'pistol' | 'musket' | 'blunderbuss') {
    this.shotsFired++;
    this.onRecoil?.(gun);
    // The pistol clip kicks by itself; long guns kick the chest and arm harder.
    if (gun !== 'pistol') this.secondary.kick(gun === 'blunderbuss' ? 1.3 : 1);
    this.face.express('angry', 0.6);
  }

  /** Playback speed of the current one-shot (a slow wind-up, then a fast cut). */
  setActionSpeed(speed: number) {
    if (this.shot && !this.shot.done) { this.shot.action.timeScale = speed; this.shot.speed = speed; }
  }

  /** Shadows on or off for every mesh (far figures skip the shadow passes). */
  setShadows(on: boolean) {
    if (this.shadowsOn === on) return;
    this.shadowsOn = on;
    for (const m of this.meshes) {
      if (m.userData.castShadow0 === undefined) m.userData.castShadow0 = m.castShadow;
      m.castShadow = on && m.userData.castShadow0 === true;
    }
  }
  private shadowsOn = true;

  // ---- face and secondary motion: land/face.ts and land/secondary.ts (characters-look agent) ----
  /** Blinks, gaze, expressions, speech (`face.say(line)`, `face.express('angry')`). */
  readonly face = new Face(this);
  /** Spring sway of loose parts, breathing, leaning, gun recoil (`secondary.kick()`). */
  readonly secondary = new Secondary(this);

  private actions = new Map<ClipName, THREE.AnimationAction>();
  private base: Base = 'loco';
  private weights: Record<Base, number> = { loco: 1, air: 0, swim: 0, action: 0 };
  private phase = 0;
  private locoSmooth = 0;
  private shot: OneShot | null = null;
  private airTime = 0;
  private landT = -1;
  private hold: UpperLayer = { clip: null, time: 0, speed: 1, loop: true, weight: 0, target: 0, fade: 0.2, pitch: 0 };
  private react: UpperLayer = { clip: null, time: 0, speed: 1, loop: false, weight: 0, target: 0, fade: 0.08, pitch: 0 };
  private upperTracks = new Map<ClipName, { bone: THREE.Bone; w: number; interp: THREE.Interpolant }[]>();
  private ikWeight = 0;
  private readonly gait: BodyGait;
  private readonly feet: Feet;
  /** People who came into the world together do not breathe in step. */
  private readonly idleRate = 0.9 + Math.random() * 0.2;
  /** Every bone as the mixer last left it (see update()). */
  private readonly mixed: { q: THREE.Quaternion; p: THREE.Vector3 }[];
  private readonly blend: Blend = { idle: 1, w: [], rate: 0, stance: [1, 1], swing: [0, 0] };
  /** How planted each foot's pose is this frame, and whether the figure stands (feet may step). */
  private readonly stance: [number, number] = [1, 1];
  private readonly swing: [number, number] = [0, 0];
  private standing = true;
  /** Which way the root travels (world yaw), whether the cycle plays backwards, and the legs' turn off the chest. */
  private readonly lastRoot = new THREE.Vector3(NaN, 0, 0);
  private travelYaw = 0;
  private back = false;
  private hips = 0;
  private headTurn = new THREE.Quaternion();
  private accum = 0;
  private frame = Math.floor(Math.random() * 8);
  private restEye: number;

  constructor(tpl: Template, look: Look) {
    this.template = tpl;
    this.look = look;
    this.model = cloneTemplate(tpl.root);
    this.root.add(this.model);
    this.model.traverse((o) => {
      if ((o as THREE.Bone).isBone) this.bones[o.name] = o as THREE.Bone;
      if ((o as THREE.SkinnedMesh).isSkinnedMesh) this.meshes.push(o as THREE.SkinnedMesh);
    });
    // All meshes share one skeleton so bone matrices are computed once per frame.
    this.skeleton = new THREE.Skeleton(tpl.body.meshes.body.skeleton.bones.map((b) => this.bones[b.name]), this.meshes[0].skeleton.boneInverses);
    for (const m of this.meshes) {
      m.bind(this.skeleton, m.bindMatrix);
      m.userData.look = look;
      // The bind-pose bounds miss raised arms and swords; a generous fixed sphere is cheaper than recomputing.
      m.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.9, 0), 1.5);
    }
    this.mixer = new THREE.AnimationMixer(this.model);
    for (const [name, clip] of tpl.body.clips) {
      const a = this.mixer.clipAction(clip);
      a.setLoop(LOOPS.has(name) ? THREE.LoopRepeat : THREE.LoopOnce, Infinity);
      a.clampWhenFinished = true;
      a.enabled = true;
      a.setEffectiveWeight(0);
      a.play();
      this.actions.set(name, a);
    }
    this.restEye = tpl.eyeHeight;
    let g = MEASURED.get(tpl.body);
    if (!g) MEASURED.set(tpl.body, (g = this.measureGaits()));
    this.gait = g;
    const b = this.bones;
    const leg = (s: 'l' | 'r', i: number) => ({ thigh: b[`thigh_${s}`], calf: b[`calf_${s}`], foot: b[`foot_${s}`], ball: b[`ball_${s}`], heel: g.heel[i], tread: g.tread[i], side: g.side[i] });
    this.feet = new Feet([leg('l', 0), leg('r', 1)], b.pelvis, this.root);
    this.mixed = this.skeleton.bones.map((bone) => ({ q: bone.quaternion.clone(), p: bone.position.clone() }));
    const idle = this.actions.get('idle');
    if (idle) idle.time = Math.random() * idle.getClip().duration;
    this.update(0);
  }

  /** Stride and stance of each locomotion cycle on this body (for tests and tuning). */
  get gaitFits(): Readonly<Partial<Record<ClipName, GaitFit>>> { return this.gait.fits; }

  /** A foot is stepping on the spot (turning in place, settling after a stop). */
  get stepping() { return this.feet.stepping; }

  /**
   * Measures every foot-locked cycle on this body: the clip is sampled round its cycle and the soles tracked, which
   * gives the stride the feet really cover (the female copies of the clips are shorter in the leg) and when each foot
   * is down. Uses this figure's own mixer before it is first shown.
   */
  private measureGaits(): BodyGait {
    const b = this.bones, sides = ['l', 'r'] as const;
    this.model.updateMatrixWorld(true);
    // Sole points in the rest pose, where the figure stands on y = 0 facing +Z.
    const heel = sides.map((s) => { const f = b[`foot_${s}`], p = f.getWorldPosition(new THREE.Vector3()); return f.worldToLocal(p.set(p.x, 0, p.z - 0.07)); }) as [THREE.Vector3, THREE.Vector3];
    const tread = sides.map((s) => { const k = b[`ball_${s}`], p = k.getWorldPosition(new THREE.Vector3()); return k.worldToLocal(p.set(p.x, 0, p.z + 0.02)); }) as [THREE.Vector3, THREE.Vector3];
    const side = sides.map((s) => new THREE.Vector3(1, 0, 0).applyQuaternion(b[`foot_${s}`].getWorldQuaternion(_q).invert())) as [THREE.Vector3, THREE.Vector3];
    for (const a of this.actions.values()) a.setEffectiveWeight(0);
    const fits: Partial<Record<ClipName, GaitFit>> = {};
    const K = 48, feet: FootSample[][] = [[], []];
    for (const name of Object.keys(GAITS) as ClipName[]) {
      const a = this.actions.get(name);
      if (!a) continue;
      a.setEffectiveWeight(1);
      feet[0].length = feet[1].length = 0;
      for (let k = 0; k < K; k++) {
        a.time = (k / K) * a.getClip().duration;
        this.mixer.update(0);
        this.model.updateMatrixWorld(true);
        sides.forEach((s, i) => {
          _v.copy(heel[i]).applyMatrix4(b[`foot_${s}`].matrixWorld);
          _v2.copy(tread[i]).applyMatrix4(b[`ball_${s}`].matrixWorld);
          feet[i].push({ heelY: _v.y, heelZ: _v.z, ballY: _v2.y, ballZ: _v2.z });
        });
      }
      a.setEffectiveWeight(0);
      const fit = fitGait(feet);
      // A cycle that does not measure like a walk keeps the numbers it was built with.
      fits[name] = fit.stride > 0.3 && fit.duty > 0.08 ? fit : { stride: GAITS[name]!.stride, duty: 0.4, stance: [[0, 0.4], [0.5, 0.9]] };
    }
    const cycle = (n: ClipName): GaitClip => ({ speed: GAITS[n]!.speed, fit: fits[n]! });
    const fast = [cycle('jog'), cycle('sprint')];
    return { heel, tread, side, fits, sets: { walk: [cycle('walk'), ...fast], march: [cycle('march'), ...fast], carry: [cycle('carry'), ...fast] } };
  }

  get eyeHeight() { return this.restEye; }

  /** Current one-shot action: its clip and progress (0..1), or null. */
  get action() {
    if (!this.shot) return null;
    const d = this.shot.action.getClip().duration;
    return { clip: this.shot.clip, time: this.shot.action.time, duration: d, progress: clamp(this.shot.action.time / d, 0, 1), done: this.shot.done };
  }

  /** Shows or hides a gear slot (sword in hand vs on the hip ...). */
  setGear(slot: GearSlotName, on: boolean) {
    const bit = 1 << GearSlot[slot];
    this.look.gearMask = on ? this.look.gearMask | bit : this.look.gearMask & ~bit;
  }

  hasGear(slot: GearSlotName) { return (this.look.gearMask & (1 << GearSlot[slot])) !== 0; }

  /**
   * Plays a full-body clip once (or looping for loop clips until `stop()`), then blends back to locomotion.
   * `speed` scales playback; `from` starts part-way (seconds); `hold` keeps the last frame (death).
   */
  play(clip: ClipName, o: { speed?: number; fade?: number; from?: number; blendOut?: number; hold?: boolean } = {}) {
    const action = this.actions.get(clip);
    if (!action) return;
    if (this.shot && this.shot.action !== action) this.shot.action.setEffectiveWeight(0);
    action.reset();
    action.time = o.from ?? 0;
    action.timeScale = o.speed ?? 1;
    this.shot = { clip, action, speed: o.speed ?? 1, blendOut: o.blendOut ?? 0.18, hold: !!o.hold, done: false };
    this.travelAt = this.travelPos();
    this.fadeRate = 1 / Math.max(0.01, o.fade ?? 0.12);
    this.base = 'action';
  }

  /** Ends the current one-shot (or looping action) and blends back. */
  stop(fade = 0.2) {
    if (!this.shot) return;
    this.shot.done = true;
    this.fadeRate = 1 / Math.max(0.01, fade);
  }

  isPlaying(clip?: ClipName) { return !!this.shot && !this.shot.done && (!clip || this.shot.clip === clip); }

  /** Holds an upper-body pose or loop over whatever the legs do (null to release). */
  setUpper(clip: ClipName | null, o: { fade?: number; speed?: number; loop?: boolean; at?: number } = {}) {
    const h = this.hold;
    if (clip === h.clip && h.target === (clip ? 1 : 0)) return;
    h.fade = o.fade ?? 0.2;
    if (clip) {
      if (clip !== h.clip) { h.time = 0; if (h.weight > 0.01) h.weight = Math.min(h.weight, 0.5); }
      h.clip = clip;
      h.target = 1;
      h.speed = o.speed ?? 1;
      h.loop = o.loop ?? LOOPS.has(clip);
      // A frozen frame of a clip (the guard pose of the block clip).
      if (o.at !== undefined) { h.time = o.at; h.speed = 0; }
    } else h.target = 0;
  }

  /** Aim pitch for the pistol pose, -1 (down) .. 1 (up). */
  setAimPitch(p: number) { this.hold.pitch = clamp(p, -1, 1); }

  /** A one-shot upper-body clip on top of everything (flinch, reload, shot recoil). */
  flinch(clip: ClipName, o: { speed?: number; onDone?: () => void } = {}) {
    const r = this.react;
    r.clip = clip;
    r.time = 0;
    r.speed = o.speed ?? 1;
    r.target = 1;
    r.loop = false;
    r.onDone = o.onDone;
  }

  get upperBusy() { return this.react.target > 0; }

  /** Fades out a flinch early (a swing started while recoiling); its onDone does not run. */
  cancelFlinch() {
    this.react.target = 0;
    this.react.onDone = undefined;
  }

  private fadeRate = 8;
  private travelAt = 0;
  private travelSum = 0;

  /** Forward metres the current action has carried the body since the last call (root motion). */
  takeRootMotion() {
    const d = this.travelSum;
    this.travelSum = 0;
    return d;
  }

  private travelPos() {
    const list = this.shot && this.template.body.travel[this.shot.clip];
    if (!list || !this.shot) return 0;
    const a = this.shot.action, f = clamp(a.time / a.getClip().duration, 0, 1) * (list.length - 1);
    const i = Math.min(list.length - 2, Math.floor(f));
    return list[i] + (list[i + 1] - list[i]) * (f - i);
  }

  /** World position of a point along the cutlass blade (0 = hand, 1 = tip). */
  bladePoint(t: number, out: THREE.Vector3) {
    return out.set(-0.028, 0.085, 0.004 + 0.07 + t * 0.66).applyMatrix4(this.bones.hand_r.matrixWorld);
  }

  /** World position of the pistol muzzle in the right hand. */
  muzzlePoint(out: THREE.Vector3) {
    return out.set(-0.028, 0.385, 0.071).applyMatrix4(this.bones.hand_r.matrixWorld);
  }

  /** World position between the palms (carrying, shovel grip). */
  handsPoint(out: THREE.Vector3) {
    this.bones.hand_l.getWorldPosition(out);
    return out.add(this.bones.hand_r.getWorldPosition(_v3)).multiplyScalar(0.5);
  }

  update(dt: number) {
    // Level of detail: far characters animate at a lower rate and skip IK.
    const d = this.cameraDistance;
    const every = d > 90 ? 8 : d > 45 ? 4 : d > 22 ? 2 : 1;
    this.accum += dt;
    if (++this.frame % every !== 0 && dt > 0) return;
    const step = this.accum;
    this.accum = 0;
    this.advance(step);
    // The mixer only writes a bone whose animated value changed since its last write, so the layers laid over the
    // mix below (upper body, hips, feet, look-at, lean) would pile up frame after frame on a bone that holds still in
    // its clip: every frame starts again from the mixer's own pose.
    const bones = this.skeleton.bones, mixed = this.mixed;
    for (let i = 0; i < bones.length; i++) { bones[i].quaternion.copy(mixed[i].q); bones[i].position.copy(mixed[i].p); }
    this.mixer.update(step);
    for (let i = 0; i < bones.length; i++) { mixed[i].q.copy(bones[i].quaternion); mixed[i].p.copy(bones[i].position); }
    this.applyUpper(this.hold, step);
    this.applyUpper(this.react, step);
    if (every <= 2 && this.root.parent) this.post(step);
    // Face and secondary motion, after everything above (land/face.ts, land/secondary.ts).
    if (this.root.parent) { this.secondary.update(step); this.face.update(step); }
  }

  private advance(dt: number) {
    // Which base state the body wants.
    let want: Base = this.swimming ? 'swim' : !this.grounded ? 'air' : 'loco';
    if (this.shot) {
      const a = this.shot.action, dur = a.getClip().duration;
      const left = (dur - a.time) / Math.max(0.01, this.shot.speed);
      if (!this.shot.done && !LOOPS.has(this.shot.clip) && !this.shot.hold && left <= this.shot.blendOut) this.shot.done = true;
      if (this.shot.done) { this.fadeRate = Math.max(this.fadeRate, 1 / Math.max(0.05, this.shot.blendOut)); }
      else want = 'action';
    }
    if (!this.grounded && !this.swimming) this.airTime += dt; else {
      if (this.airTime > 0.35 && this.base !== 'action') this.landT = 0;
      this.airTime = 0;
    }
    this.base = want;
    // Crossfade base weights (rate depends on what asked for the change).
    const rate = want === 'air' ? 7 : this.fadeRate;
    let sum = 0;
    for (const k of Object.keys(this.weights) as Base[]) {
      const w = this.weights[k];
      this.weights[k] = k === want ? Math.min(1, w + dt * rate) : Math.max(0, w - dt * rate);
      sum += this.weights[k];
    }
    if (sum > 0) for (const k of Object.keys(this.weights) as Base[]) this.weights[k] /= sum;
    if (this.weights.action <= 0.001 && this.shot?.done) { this.shot.action.setEffectiveWeight(0); this.shot = null; this.fadeRate = 8; }

    // Locomotion: foot-locked cycles blended by ground speed, phase-synced (left foot down at 0), advancing at the speed
    // over the blended stride so planted feet stay put; backwards for a backpedal.
    this.track(dt);
    this.locoSmooth = damp(this.locoSmooth, this.speed, 10, dt);
    const v = this.locoSmooth;
    const walkSet: WalkSet = this.carrying ? 'carry' : this.march ? 'march' : 'walk';
    const bl = gaitBlend(v, this.phase, this.gait.sets[walkSet], this.blend);
    this.phase = (((this.phase + (this.back ? -1 : 1) * bl.rate * dt) % 1) + 1) % 1;
    const L = this.weights.loco, Sw = this.weights.swim, A = this.weights.air;
    const set = (c: ClipName, w: number) => {
      const a = this.actions.get(c);
      if (!a) return;
      a.setEffectiveWeight(w);
      if (w > 0) { a.timeScale = 0; a.time = this.phase * a.getClip().duration; }
    };
    const idleA = this.actions.get('idle')!;
    idleA.timeScale = this.idleRate;
    idleA.setEffectiveWeight(L * bl.idle);
    for (const c of WALKS) set(c, c === walkSet ? L * bl.w[0] : 0);
    set('jog', L * bl.w[1]);
    set('sprint', L * bl.w[2]);
    for (let f = 0; f < 2; f++) { this.stance[f] = L * bl.stance[f]; this.swing[f] = L * bl.swing[f]; }
    this.standing = L > 0.9 && bl.idle > 0.9 && v < 0.25;
    // Swimming: idle tread vs stroke.
    const sw = smoothstep(0.2, 1.2, v);
    this.actions.get('swimIdle')!.setEffectiveWeight(Sw * (1 - sw));
    this.actions.get('swim')!.setEffectiveWeight(Sw * sw);
    // Air: take-off, then falling loop; a short landing dip blends over the ground state.
    const js = this.actions.get('jumpStart')!, fall = this.actions.get('fall')!;
    const rising = this.airTime < 0.45 && this.vy > 0;
    if (A > 0) {
      if (this.airTime < dt * 1.5) { js.reset(); js.time = 0.05; }
      js.setEffectiveWeight(A * (rising ? 1 : 0.0));
      fall.setEffectiveWeight(A * (rising ? 0 : 1));
    } else { js.setEffectiveWeight(0); fall.setEffectiveWeight(0); }
    const land = this.actions.get('land')!;
    if (this.landT >= 0) {
      if (this.landT === 0) { land.reset(); land.time = 0.15; land.timeScale = 1.3; }
      this.landT += dt;
      const lw = this.landT < 0.08 ? this.landT / 0.08 : Math.max(0, 1 - (this.landT - 0.08) / 0.3);
      land.setEffectiveWeight(lw * L * (1 - smoothstep(0.5, 3, v) * 0.6));
      if (this.landT > 0.4) { this.landT = -1; land.setEffectiveWeight(0); }
    } else land.setEffectiveWeight(0);
    // The one-shot, and the distance it carries the body.
    if (this.shot) {
      this.shot.action.setEffectiveWeight(this.weights.action);
      const p = this.travelPos();
      if (!this.shot.done) this.travelSum += p - this.travelAt;
      this.travelAt = p;
    }
    // Carrying holds the chest in both arms when standing too.
    if (this.carrying && this.hold.clip !== 'carry' && this.hold.target === 0) this.setUpper('carry', { fade: 0.25 });
    if (!this.carrying && this.hold.clip === 'carry' && this.hold.target > 0) this.setUpper(null, { fade: 0.25 });
  }

  /** Samples an upper-body clip and blends it onto the spine and arms. */
  private applyUpper(l: UpperLayer, dt: number) {
    const rate = 1 / Math.max(0.01, l.fade);
    l.weight = l.target > l.weight ? Math.min(l.target, l.weight + dt * rate) : Math.max(l.target, l.weight - dt * rate);
    if (!l.clip || l.weight <= 0.001) return;
    const clip = this.template.body.clips.get(l.clip);
    if (!clip) return;
    l.time += dt * l.speed;
    if (l.loop) l.time %= clip.duration;
    else if (l.time >= clip.duration) {
      l.time = clip.duration;
      if (l === this.react && l.target > 0) { l.target = 0; l.onDone?.(); }
    }
    const tracks = this.tracks(l.clip);
    const aim = l.clip === 'pistolAim' && l.pitch !== 0 ? this.tracks(l.pitch > 0 ? 'pistolAimUp' : 'pistolAimDown') : null;
    for (let i = 0; i < tracks.length; i++) {
      const t = tracks[i];
      const r = t.interp.evaluate(l.time) as unknown as Float32Array;
      _q.fromArray(r);
      if (aim) { _q2.fromArray(aim[i].interp.evaluate(0) as unknown as Float32Array); _q.slerp(_q2, Math.abs(l.pitch)); }
      t.bone.quaternion.slerp(_q, l.weight * t.w);
    }
  }

  private tracks(name: ClipName) {
    let list = this.upperTracks.get(name);
    if (!list) {
      list = [];
      const clip = this.template.body.clips.get(name);
      for (const t of clip?.tracks ?? []) {
        const [bone, prop] = t.name.split('.');
        if (prop !== 'quaternion' || !(bone in UPPER) || !this.bones[bone]) continue;
        list.push({ bone: this.bones[bone], w: UPPER[bone], interp: (t as unknown as { createInterpolant(): THREE.Interpolant }).createInterpolant() });
      }
      // Aim up/down poses must line up with the neutral pose's bones.
      this.upperTracks.set(name, list);
    }
    return list;
  }

  /**
   * Which way the root travels (from how it moved: the same for the captain, the people and network figures) and how
   * far the legs turn off the chest: towards the way of travel, backpedalling when that is behind a strafing figure.
   */
  private track(dt: number) {
    const p = this.root.position;
    const dx = p.x - this.lastRoot.x, dz = p.z - this.lastRoot.z, d = Math.hypot(dx, dz);
    this.lastRoot.copy(p);
    // First frame, or moved by a teleport: nothing planted stays planted.
    if (!(d < 2)) { this.feet.reset(); return; }
    if (dt > 0 && d > 0.2 * dt) this.travelYaw = dampAngle(this.travelYaw, Math.atan2(dx, dz), 14, dt);
    let hips = 0;
    if (this.locoSmooth > 0.35 && this.grounded && !this.swimming) {
      const rel = angleDiff(this.root.rotation.y, this.travelYaw);
      if (this.strafe) { const s = strafeHips(rel, this.back); this.back = s.back; hips = s.hips; }
      else { this.back = false; hips = clamp(rel, -0.5, 0.5); }
    } else if (this.locoSmooth < 0.15) this.back = false;
    this.hips = damp(this.hips, hips, 9, dt);
  }

  /** Legs turned `a` radians about the up axis, the chest kept where it faced (the spine takes the turn back). */
  private turnHips(a: number) {
    const b = this.bones;
    rotateWorld(b.pelvis, _q.setFromAxisAngle(_up, a));
    rotateWorld(b.spine_01, _q.setFromAxisAngle(_up, -a * 0.3));
    rotateWorld(b.spine_02, _q.setFromAxisAngle(_up, -a * 0.35));
    rotateWorld(b.spine_03, _q.setFromAxisAngle(_up, -a * 0.35));
  }

  /** Legs and feet (hip turn, planting, steps, slopes) and the head look-at, after all animation layers. */
  private post(dt: number) {
    const b = this.bones;
    const planted = this.grounded && !this.swimming && this.base !== 'air';
    this.ikWeight = damp(this.ikWeight, planted && this.ground ? 1 : 0, 8, dt);
    this.model.updateMatrixWorld(true);
    const hips = this.hips * this.weights.loco;
    if (Math.abs(hips) > 0.003) this.turnHips(hips);
    if (this.ikWeight > 0.01 && this.ground) this.feet.solve(dt, this.ground, this.ikWeight, this.stance, this.swing, this.standing && !this.shot);
    else this.feet.reset();
    // Head look-at, split between neck and head, limited to a comfortable cone.
    const head = b.Head, neck = b.neck_01;
    _q.identity();
    if (this.lookTarget && head) {
      head.getWorldPosition(_v);
      _v2.subVectors(this.lookTarget, _v).normalize();
      // Face direction of the body (yaw only) vs where to look.
      _v3.set(Math.sin(this.root.rotation.y), 0, Math.cos(this.root.rotation.y));
      const yaw = Math.atan2(_v2.x, _v2.z) - Math.atan2(_v3.x, _v3.z);
      const y = Math.atan2(Math.sin(yaw), Math.cos(yaw));
      const pitch = Math.asin(clamp(_v2.y, -1, 1));
      if (Math.abs(y) < 2.0) _q.setFromEuler(new THREE.Euler(-clamp(pitch, -0.5, 0.6) * 0.8, clamp(y, -1.1, 1.1), 0, 'YXZ'));
    }
    this.headTurn.slerp(_q, 1 - Math.exp(-6 * dt));
    if (this.headTurn.w < 0.99999 && head && neck) {
      // The turn is in the body's yaw frame; express it in world space.
      _q2.setFromAxisAngle(_up, this.root.rotation.y);
      const world = _q2.clone().multiply(this.headTurn).multiply(_q2.clone().invert());
      const part = new THREE.Quaternion().slerp(world, 0.4);
      rotateWorld(neck, part);
      rotateWorld(head, new THREE.Quaternion().slerp(world, 0.6));
    }
  }

  dispose() {
    this.mixer.stopAllAction();
    this.mixer.uncacheRoot(this.model);
    this.root.removeFromParent();
  }
}

/** Clones a template: new bones, same geometries and materials. */
function cloneTemplate(src: THREE.Object3D) {
  const bones = new Map<string, THREE.Object3D>();
  const copy = (o: THREE.Object3D): THREE.Object3D => {
    let c: THREE.Object3D;
    if ((o as THREE.SkinnedMesh).isSkinnedMesh) {
      const m = o as THREE.SkinnedMesh;
      const s = new THREE.SkinnedMesh(m.geometry, m.material);
      s.name = m.name;
      s.castShadow = m.castShadow;
      s.receiveShadow = m.receiveShadow;
      s.bindMatrix.copy(m.bindMatrix);
      s.bindMatrixInverse.copy(m.bindMatrixInverse);
      s.userData.srcSkeleton = m.skeleton;
      c = s;
    } else {
      c = (o as THREE.Bone).isBone ? new THREE.Bone() : new THREE.Object3D();
      c.name = o.name;
      if ((o as THREE.Bone).isBone) bones.set(o.name, c);
    }
    c.position.copy(o.position);
    c.quaternion.copy(o.quaternion);
    c.scale.copy(o.scale);
    for (const ch of o.children) c.add(copy(ch));
    return c;
  };
  const root = copy(src);
  root.traverse((o) => {
    const s = o as THREE.SkinnedMesh;
    if (!s.isSkinnedMesh) return;
    const srcSk = s.userData.srcSkeleton as THREE.Skeleton;
    delete s.userData.srcSkeleton;
    s.skeleton = new THREE.Skeleton(srcSk.bones.map((b) => bones.get(b.name) as THREE.Bone), srcSk.boneInverses);
  });
  return root;
}
