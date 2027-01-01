/**
 * Secondary motion laid over the animation after the mixer, IK and head look-at (the Shift-back "trinkets", for pirates):
 *  - loose parts swing on springs: hair ends, beards, coat skirts, sash tails, scabbard and holster lag behind when the
 *    body starts, stops, turns or lands, and settle with a small overshoot (look.sway, applied in the character shader
 *    to every vertex by its swing weight);
 *  - breathing: the chest rises and the shoulders lift, faster and deeper after running;
 *  - leaning: into turns (roll) and against acceleration (pitch);
 *  - recoil: an additive kick of the chest and the right arm when a gun fires (`kick()`, and automatically on the
 *    pistolShoot clip).
 * Foot IK on slopes and steps and the head look-at are in character.ts (post), and stay there.
 *
 * Level of detail: all of it within 15 m; only the springs (one uniform) to 40 m; nothing beyond.
 */
import * as THREE from 'three/webgpu';
import { clamp, damp, smoothstep } from '../core/math';
import type { ClipName } from './clips';
import type { Look } from './materials';

export interface SecondaryHost {
  readonly bones: Record<string, THREE.Bone>;
  readonly root: THREE.Object3D;
  readonly look: Look;
  readonly cameraDistance: number;
  readonly speed: number;
  readonly grounded: boolean;
  readonly swimming: boolean;
  readonly action: { clip: ClipName; progress: number; time: number } | null;
}

/** A critically-under-damped spring on one axis. */
class Spring {
  x = 0;
  private v = 0;
  constructor(private readonly k: number, private readonly damping: number) {}
  step(target: number, dt: number) {
    // Sub-steps keep it stable at low frame rates and at the lower update rates of distant characters.
    const n = Math.max(1, Math.ceil(dt / 0.02)), h = dt / n;
    for (let i = 0; i < n; i++) {
      this.v += ((target - this.x) * this.k - this.v * this.damping) * h;
      this.x += this.v * h;
    }
    return this.x;
  }
}

const _q = new THREE.Quaternion(), _qw = new THREE.Quaternion(), _qp = new THREE.Quaternion(), _lat = new THREE.Vector3(), _fwd = new THREE.Vector3(), _v = new THREE.Vector3();

/** Turns a bone by `angle` about a world axis, keeping its children's local transforms. */
function turn(bone: THREE.Object3D | undefined, axis: THREE.Vector3, angle: number) {
  if (!bone || Math.abs(angle) < 1e-5) return;
  bone.getWorldQuaternion(_qw);
  bone.parent!.getWorldQuaternion(_qp);
  _qw.premultiply(_q.setFromAxisAngle(axis, angle));
  bone.quaternion.copy(_qp.invert().multiply(_qw));
  bone.updateMatrixWorld(true);
}

/** Bones the layer turns. */
const TOUCHED = ['spine_01', 'spine_02', 'spine_03', 'clavicle_l', 'clavicle_r', 'upperarm_r', 'lowerarm_r', 'hand_r'] as const;

export class Secondary {
  private readonly host: SecondaryHost;
  /** Per touched bone: its pose before this layer and after it, last frame. Bones without a track in the playing clips
   * keep whatever they were given, so the layer takes its own turn back off before adding this frame's. */
  private readonly memo = TOUCHED.map(() => ({ before: new THREE.Quaternion(), after: new THREE.Quaternion(), set: false }));
  private readonly sx = new Spring(60, 7);
  private readonly sy = new Spring(80, 9);
  private readonly sz = new Spring(55, 6.5);
  private readonly lastPos = new THREE.Vector3();
  private readonly vel = new THREE.Vector3();
  private readonly acc = new THREE.Vector3();
  private lastYaw = 0;
  private yawRate = 0;
  private started = false;
  private breath = Math.random() * 6;
  private exertion = 0;
  private recoil = 0;
  private lastShot = -1;
  private time = Math.random() * 50;

  constructor(host: SecondaryHost) {
    this.host = host;
  }

  /** A gunshot: chest and right arm kick back, then recover. */
  kick(strength = 1) {
    this.recoil = Math.min(1.4, this.recoil + strength);
  }

  update(dt: number) {
    const h = this.host, d = h.cameraDistance;
    if (dt <= 0 || d > 40) return;
    this.time += dt;
    const root = h.root, yaw = root.rotation.y;
    if (!this.started) { this.started = true; this.lastPos.copy(root.position); this.lastYaw = yaw; }
    // Motion of the body in its own frame (x towards its left, z forward).
    _v.subVectors(root.position, this.lastPos).divideScalar(dt);
    this.lastPos.copy(root.position);
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const fwd = _v.x * s + _v.z * c, side = _v.x * c - _v.z * s, up = _v.y;
    const prevF = this.vel.z, prevS = this.vel.x, prevU = this.vel.y;
    this.vel.set(damp(this.vel.x, side, 12, dt), damp(this.vel.y, up, 12, dt), damp(this.vel.z, fwd, 12, dt));
    this.acc.set(
      damp(this.acc.x, clamp((this.vel.x - prevS) / dt, -30, 30), 10, dt),
      damp(this.acc.y, clamp((this.vel.y - prevU) / dt, -40, 40), 10, dt),
      damp(this.acc.z, clamp((this.vel.z - prevF) / dt, -30, 30), 10, dt),
    );
    let dy = yaw - this.lastYaw;
    dy = Math.atan2(Math.sin(dy), Math.cos(dy));
    this.lastYaw = yaw;
    this.yawRate = damp(this.yawRate, clamp(dy / dt, -8, 8), 10, dt);

    // Springs: loose parts trail behind acceleration, swing out of turns, drag back at speed and bob on landings.
    const speed = Math.max(0, h.speed);
    const sway = h.look.sway;
    sway.set(
      this.sx.step(clamp(-this.acc.x * 0.004 - this.yawRate * speed * 0.006 + Math.sin(this.time * 1.1) * 0.002, -0.07, 0.07), dt),
      this.sy.step(clamp(-this.acc.y * 0.0015, -0.03, 0.04), dt),
      this.sz.step(clamp(-this.acc.z * 0.005 - speed * 0.009 + Math.sin(this.time * 0.8) * 0.002, -0.09, 0.05), dt),
    );
    if (d > 15 || h.swimming) return;

    const B = h.bones;
    TOUCHED.forEach((n, i) => {
      const b = B[n], m = this.memo[i];
      if (!b) return;
      if (m.set && b.quaternion.equals(m.after)) b.quaternion.copy(m.before);
      m.before.copy(b.quaternion);
    });
    B.spine_01?.updateMatrixWorld(true);
    this.apply(B, c, s, speed, dt);
    TOUCHED.forEach((n, i) => { const b = B[n]; if (b) { this.memo[i].after.copy(b.quaternion); this.memo[i].set = true; } });
  }

  private apply(B: Record<string, THREE.Bone>, c: number, s: number, speed: number, dt: number) {
    const h = this.host;
    // The body's lateral axis (+X of the character, its left) and its forward axis, in world space. Turning about the
    // lateral axis by a positive angle leans forward; about the forward axis, leans to the character's right.
    const lat = _lat.set(c, 0, -s), fwdAxis = _fwd.set(s, 0, c);
    // Breathing: a slow rise of the chest; faster and deeper for a while after running.
    this.exertion = damp(this.exertion, smoothstep(2.5, 6.5, speed), speed > 2.5 ? 0.6 : 0.12, dt);
    this.breath += dt * (1.6 + this.exertion * 2.6);
    const inhale = Math.sin(this.breath) * (0.012 + this.exertion * 0.025);
    turn(B.spine_02, lat, -inhale * 0.6);
    turn(B.spine_03, lat, -inhale);
    const lift = Math.max(0, Math.sin(this.breath)) * (0.01 + this.exertion * 0.03);
    turn(B.clavicle_l, fwdAxis, lift);
    turn(B.clavicle_r, fwdAxis, -lift);

    // Lean into turns (roll towards the inside) and against acceleration (pitch), only on the ground.
    if (h.grounded) {
      const roll = clamp(this.yawRate * speed * 0.025, -0.2, 0.2);
      const pitch = clamp(this.acc.z * 0.012, -0.12, 0.12);
      // A positive yaw rate turns towards the character's left: lean left (negative about forward).
      turn(B.spine_01, fwdAxis, -roll * 0.6);
      turn(B.spine_02, fwdAxis, -roll * 0.4);
      turn(B.spine_01, lat, pitch);
    }

    // Recoil: automatic on the pistol shot clip, or when the combat code calls kick().
    const act = h.action;
    if (act?.clip === 'pistolShoot') {
      if (this.lastShot < 0 || act.time < this.lastShot) this.kick(1);
      this.lastShot = act.time;
    } else this.lastShot = -1;
    if (this.recoil > 0.001) {
      const k = this.recoil * this.recoil;
      // Chest back, gun arm and wrist up.
      turn(B.spine_03, lat, -k * 0.09);
      turn(B.upperarm_r, lat, -k * 0.22);
      turn(B.lowerarm_r, lat, -k * 0.18);
      turn(B.hand_r, lat, -k * 0.25);
      this.recoil *= Math.exp(-dt * 9);
    }
  }
}
