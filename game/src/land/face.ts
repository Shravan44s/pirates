/**
 * A face that is alive: blinking (sometimes twice), eyes that dart and settle on what the character looks at (or on the
 * camera in close-ups), lids that follow the gaze, brows and mouth corners that make expressions (anger when attacking,
 * pain when hit, a grin when cheering, a shout on heavy blows), a jaw that moves while a line is spoken, and eyes that
 * close on death. Drives the nine face bones added by tools/characters/face.mjs; every bone rests with the model's own
 * axes, so turns are about plain X (pitch), Y (yaw) and Z (roll).
 *
 * Level of detail: full within 15 m; blinking and expressions only to 40 m; nothing beyond (bones left as they were).
 */
import * as THREE from 'three/webgpu';
import { clamp, damp, lerp, noise2, smoothstep } from '../core/math';
import type { ClipName } from './clips';

export type Expression = 'neutral' | 'angry' | 'pain' | 'grin' | 'shout' | 'dead' | 'blink';

/** What the face reads from its character (Character implements it). */
export interface FaceHost {
  readonly bones: Record<string, THREE.Bone>;
  readonly root: THREE.Object3D;
  readonly meshes: THREE.SkinnedMesh[];
  readonly lookTarget: THREE.Vector3 | null;
  readonly cameraDistance: number;
  readonly speed: number;
  readonly action: { clip: ClipName; progress: number; time: number } | null;
  readonly upperBusy: boolean;
}

/** Target shape of the face: each value 0..1 (or -1..1 for brows). */
interface Shape { browDown: number; browInner: number; browUp: number; squint: number; jaw: number; smile: number; frown: number; shut: number }
const NEUTRAL: Shape = { browDown: 0, browInner: 0, browUp: 0, squint: 0, jaw: 0, smile: 0, frown: 0, shut: 0 };
const SHAPES: Record<Expression, Shape> = {
  neutral: NEUTRAL,
  angry: { browDown: 1, browInner: 1, browUp: 0, squint: 0.35, jaw: 0.05, smile: 0, frown: 0.7, shut: 0 },
  shout: { browDown: 1, browInner: 0.8, browUp: 0, squint: 0.3, jaw: 0.85, smile: 0.1, frown: 0.5, shut: 0 },
  pain: { browDown: 0, browInner: -1, browUp: 0.6, squint: 0.7, jaw: 0.35, smile: 0.3, frown: 0.2, shut: 0 },
  grin: { browDown: 0, browInner: 0, browUp: 0.45, squint: 0.25, jaw: 0.25, smile: 1, frown: 0, shut: 0 },
  dead: { browDown: 0, browInner: 0, browUp: 0, squint: 0, jaw: 0.3, smile: 0, frown: 0, shut: 1 },
  /** A blink held half-way (for stills). */
  blink: { ...NEUTRAL, shut: 0.6 },
};
const ATTACKS = new Set<ClipName>(['slashA', 'slashB', 'slashC', 'slashARec', 'slashBRec', 'kick', 'kickRec', 'throw', 'pistolShoot', 'chop']);
const HURT = new Set<ClipName>(['hitChest', 'hitHead', 'knockback', 'getUp']);
const HAPPY = new Set<ClipName>(['cheer', 'dance', 'drink', 'chestOpen']);
const NAMES = ['eye_l', 'eye_r', 'lid_l', 'lid_r', 'brow_l', 'brow_r', 'jaw', 'lip_l', 'lip_r'] as const;

/** The last perspective camera that drew a character: where "looking at the camera" looks. */
let viewCamera: THREE.Camera | null = null;

const _q = new THREE.Quaternion(), _qw = new THREE.Quaternion(), _e = new THREE.Euler(0, 0, 0, 'YXZ'), _v = new THREE.Vector3(), _p = new THREE.Vector3();
const _cam = new THREE.Vector3(), _mid = new THREE.Vector3(), _r = new THREE.Vector3();

export class Face {
  private readonly host: FaceHost;
  private bones: Record<(typeof NAMES)[number], THREE.Bone> | null = null;
  private rest: Record<string, { q: THREE.Quaternion; p: THREE.Vector3 }> = {};
  private ready = false;
  private readonly shape: Shape = { ...NEUTRAL };
  private blink = 0;
  private nextBlink = 1 + Math.random() * 3;
  private dart = new THREE.Vector2();
  private nextDart = Math.random();
  private gaze = new THREE.Vector2();
  private speech = 0;
  private speechT = 0;
  private forced: Expression | null = null;
  private forcedFor = 0;
  private dead = 0;
  private time = Math.random() * 100;
  private readonly seed = Math.random() * 100;

  constructor(host: FaceHost) {
    this.host = host;
  }

  /** Moves the jaw as if speaking for `seconds` (or for the length of a subtitle line, about 14 letters a second). */
  say(line: string | number) {
    const s = typeof line === 'number' ? line : Math.max(0.6, line.length / 14);
    this.speech = Math.max(this.speech, s);
  }

  /** Holds an expression for a while, over whatever the actions would show. */
  express(e: Expression, seconds = 1.5) {
    this.forced = e;
    this.forcedFor = seconds;
  }

  private init() {
    const b = this.host.bones;
    this.ready = true;
    if (!NAMES.every((n) => b[n])) return;
    this.bones = Object.fromEntries(NAMES.map((n) => [n, b[n]])) as Record<(typeof NAMES)[number], THREE.Bone>;
    for (const n of NAMES) this.rest[n] = { q: b[n].quaternion.clone(), p: b[n].position.clone() };
    // The camera of the main pass (shadow cameras are orthographic).
    const mesh = this.host.meshes[0];
    if (mesh) mesh.onBeforeRender = (_r, _s, camera) => { if ((camera as THREE.PerspectiveCamera).isPerspectiveCamera) viewCamera = camera; };
  }

  update(dt: number) {
    if (!this.ready) this.init();
    const B = this.bones;
    const d = this.host.cameraDistance;
    if (!B || d > 40) return;
    this.time += dt;
    const full = d < 15;

    // Which expression the body asks for.
    const act = this.host.action;
    let want: Expression = 'neutral';
    if (act) {
      if (act.clip === 'death') want = 'dead';
      else if (HURT.has(act.clip)) want = 'pain';
      else if (act.clip === 'heavy') want = 'shout';
      else if (ATTACKS.has(act.clip)) want = 'angry';
      else if (HAPPY.has(act.clip)) want = act.clip === 'cheer' ? 'shout' : 'grin';
    } else if (this.host.upperBusy) want = 'pain';
    if (act?.clip === 'cheer') want = 'grin';
    if (this.forcedFor > 0) { this.forcedFor -= dt; want = this.forced ?? want; }
    const target = SHAPES[want];
    const weight = want === 'pain' && !act ? 0.45 : 1;
    const rate = want === 'neutral' ? 4 : 12;
    for (const k of Object.keys(NEUTRAL) as (keyof Shape)[]) this.shape[k] = damp(this.shape[k], target[k] * weight, rate, dt);
    this.dead = want === 'dead' ? Math.min(1, this.dead + dt / 0.6) : Math.max(0, this.dead - dt * 3);
    // Effort: squinting a little when running hard.
    const strain = smoothstep(3.5, 6.5, this.host.speed) * 0.35;

    // Blinks: a quick close and a slower open; now and then a second one straight after.
    if ((this.nextBlink -= dt) < 0) {
      this.blink = 1;
      this.nextBlink = Math.random() < 0.15 ? 0.28 : 2 + Math.random() * 3.5;
    }
    this.blink = Math.max(0, this.blink - dt / 0.19);
    const phase = 1 - this.blink;
    const blinkShut = phase < 0.35 ? phase / 0.35 : Math.max(0, 1 - (phase - 0.35) / 0.65);

    // Gaze: the look target, else the camera when it is close and in front, else ahead; with small darts.
    let yaw = 0, pitch = 0;
    if (full) {
      const tgt = this.host.lookTarget ?? (viewCamera && d < 8 ? viewCamera.getWorldPosition(_cam) : null);
      if (tgt) {
        const head = this.host.bones.Head;
        head.updateWorldMatrix(true, false);
        B.eye_l.getWorldPosition(_mid).add(B.eye_r.getWorldPosition(_r)).multiplyScalar(0.5);
        const dir = _p.copy(tgt).sub(_mid).normalize();
        // Into the eyes' rest frame: head world rotation times the bones' rest rotation.
        head.getWorldQuaternion(_qw).multiply(this.rest.eye_l.q).invert();
        dir.applyQuaternion(_qw);
        if (dir.z > 0.2) { yaw = clamp(Math.atan2(dir.x, dir.z), -0.55, 0.55); pitch = clamp(-Math.asin(clamp(dir.y, -1, 1)), -0.35, 0.35); }
      }
      if ((this.nextDart -= dt) < 0) {
        this.dart.set((Math.random() - 0.5) * 0.22, (Math.random() - 0.5) * 0.09);
        this.nextDart = 0.4 + Math.random() * 1.8;
      }
    }
    this.gaze.x = damp(this.gaze.x, yaw + this.dart.x, 28, dt);
    this.gaze.y = damp(this.gaze.y, pitch + this.dart.y, 28, dt);

    // Speech: syllables are a fast open-close with a slower loudness swell.
    let talk = 0;
    if (this.speech > 0) {
      this.speech -= dt;
      this.speechT += dt;
      const syll = Math.max(0, Math.sin(this.speechT * 17 + Math.sin(this.speechT * 5.3) * 2));
      talk = syll * (0.55 + 0.45 * noise2(this.speechT * 2.1, this.seed)) * smoothstep(0, 0.15, this.speech);
    }

    const s = this.shape;
    const shut = Math.max(blinkShut, s.shut, this.dead, s.squint * 0.45 + strain);
    const set = (n: (typeof NAMES)[number], x: number, y: number, z: number, dx = 0, dy = 0, dz = 0, scale = 1) => {
      const r = this.rest[n], bone = B[n];
      _e.set(x, y, z);
      bone.quaternion.copy(r.q).multiply(_q.setFromEuler(_e));
      // Offsets are in the model's axes; the rest rotation maps them into the head's frame.
      bone.position.copy(r.p).add(_v.set(dx, dy, dz).applyQuaternion(_qw.copy(r.q)));
      bone.scale.setScalar(scale);
    };
    set('eye_l', this.gaze.y, this.gaze.x, 0);
    set('eye_r', this.gaze.y, this.gaze.x, 0);
    // Lids: open sits a little above the rest line and follows the gaze up and down; shut swings over the eye.
    const lid = lerp(-0.08 + this.gaze.y * 0.55, 0.95, clamp(shut, 0, 1));
    const swell = 1 + 0.07 * clamp(shut, 0, 1);
    set('lid_l', lid, 0, 0, 0, 0, 0, swell);
    set('lid_r', lid, 0, 0, 0, 0, 0, swell);
    // Brows: down and pinched for anger, inner ends up for pain, lifted for surprise and joy.
    const inner = s.browInner * 0.16, down = -s.browDown * 0.0035 + s.browUp * 0.004 + (s.browInner < 0 ? 0.002 : 0);
    set('brow_l', 0, 0, inner, -s.browDown * 0.002, down, 0);
    set('brow_r', 0, 0, -inner, s.browDown * 0.002, down, 0);
    // Jaw: expression plus speech; a slack jaw in death.
    const jaw = Math.max(s.jaw * 0.32, talk * 0.16) + Math.sin(this.time * 0.7) * 0.004;
    set('jaw', jaw, 0, 0);
    // Mouth corners: up and back for a smile, out and down for a frown or a grimace.
    const up = s.smile * 0.0045 - s.frown * 0.0025, back = -s.smile * 0.003, out = s.smile * 0.0025 + s.frown * 0.001;
    set('lip_l', 0, 0, 0, out, up, back);
    set('lip_r', 0, 0, 0, -out, up, back);
  }
}
