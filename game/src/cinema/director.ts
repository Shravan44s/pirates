/**
 * The camera director: plays shots and sequences of shots (cutscenes). It borrows the engine camera from whichever
 * system owns it (through the take / give callbacks), moves it along eased splines, aims it with damping, pulls focus
 * and field of view, adds handheld sway, runs timed captions and subtitles, and hands the camera back, gliding into
 * the gameplay camera. Esc / Space / gamepad A or the `skipCutscene` command skip a skippable sequence with a fade.
 *
 *   const director = engine.add(new Director({ engine, post, floor, take, give }));   // add AFTER naval and land
 *   await director.play({ shots: [shot1, shot2], skippable: true });
 *
 * Shot positions are keyframes in a frame of reference: world space, or a moving frame (a ship: origin + heading).
 * Local axes follow the game's yaw convention: +z ahead, +x to port (left), +y up.
 *
 * Smoothness: shots and camera moves advance by at most 1/30 s a frame, so a hitch holds a frame instead of jumping.
 * Between shots: a cut, a camera glide (`blend`), a cross-dissolve (`dissolve`: the outgoing frame is held and fades
 * out over the new shot) or a flash cut (`flash` at 0). A sequence that opens with `fadeIn` goes black at once and
 * stays black while its setup stages and warms up the scene.
 */
import * as THREE from 'three/webgpu';
import type { Engine } from '../core/engine';
import type { Action } from '../core/input';
import type { Tickable } from '../core/types';
import { damp } from '../core/math';
import { commands, hud, type HudState } from '../ui-bridge/store';
import { Path, ease, handheld, keyed, type Ease } from './path';

/** Something the camera can look at or travel with: a fixed point, an object (its world position) or a function. */
export type Anchor = THREE.Vector3 | THREE.Object3D | (() => THREE.Vector3);

/** A moving frame of reference for a shot's keys: an origin and a heading (yaw, the game's convention). */
export interface ShotFrame {
  origin: Anchor;
  yaw?: number | (() => number);
  /** Full rotation instead of a yaw: the keys ride the roll and pitch too (a camera on a ship's deck). */
  rotation?: () => THREE.Quaternion;
}

/** Keyframes, or a function that makes them when the shot starts (for actors staged after the sequence is built). */
export type Keys = THREE.Vector3[] | (() => THREE.Vector3[]);
const keysOf = (k: Keys | undefined) => (typeof k === 'function' ? k() : k);

export interface Line {
  /** Seconds into the shot. */
  at: number;
  speaker: string;
  line: string;
  /** Seconds on screen (default: until the next line, or 4). */
  dur?: number;
  /** When the line comes up (the speaker's jaw starts moving, a sound plays...). */
  onShow?: () => void;
}

/** A title card. Title and sub may be functions, read when the card comes up (a reward known only by then). */
export interface Caption {
  title: string | (() => string);
  sub?: string | (() => string | undefined);
  at?: number;
  until?: number;
}

export interface Shot {
  name?: string;
  duration: number;
  frame?: ShotFrame;
  /** Camera keys (in the frame), spread over the shot and joined by a smooth spline. A function is called when the shot starts. */
  cam: Keys;
  /** Camera position (in the frame) as a function of shot time, instead of keys: loops, procedural moves. */
  camAt?: (t: number, out: THREE.Vector3) => THREE.Vector3;
  /** Look-at keys (in the frame). Ignored when `target` is set. */
  look?: Keys;
  /** Look at this (world) instead, plus `targetOffset` (world metres). */
  target?: Anchor;
  targetOffset?: THREE.Vector3;
  /** Timing of the move along the keys (default inOut). */
  ease?: Ease;
  /** How quickly the aim catches up with the target (per second); 0 locks on. Default 6. */
  lookDamp?: number;
  /** Field of view keys (degrees). Default: the camera's. */
  fov?: number | number[];
  /** Depth of field: 'target' keeps the look-at point sharp; numbers pull focus (m); null or omitted = off. */
  focus?: 'target' | number | number[] | null;
  /** Handheld sway 0..1. */
  handheld?: number;
  /** Dutch angle (rad) keys. */
  roll?: number | number[];
  /** Big title card. */
  caption?: Caption;
  lines?: Line[];
  /** Fade up from black over the start of the shot. */
  fadeIn?: boolean;
  /** Cross-dissolve from the previous frame over this many seconds (needs the post pipeline). */
  dissolve?: number;
  /** Fade to black over this many seconds at the end. */
  fadeOut?: number;
  /** Full-screen flashes (lightning, a golden glint). */
  flash?: { at: number; color?: number; amount?: number }[];
  /** Glide from the previous camera over this many seconds instead of cutting. */
  blend?: number;
  /** Slow motion for this shot (engine.timeScale; the shot's duration is in slowed time). */
  timeScale?: number;
  enter?: () => void;
  exit?: () => void;
  /** Called every frame with the shot time (staging: fire a cannon at 2.5 s, strike lightning...). */
  tick?: (t: number, dt: number) => void;
}

export interface Sequence {
  shots: Shot[];
  /** Can the player skip it (default true)? */
  skippable?: boolean;
  /** Letterbox bars (hud.cinematic), default true. */
  letterbox?: boolean;
  /** Hide the HUD (hud.mode 'cutscene'), default true. */
  hideHud?: boolean;
  /** Before the first shot (staging actors); may be async. Runs while the screen is dark if the first shot fades in. */
  setup?: () => void | Promise<void>;
  /** After the last shot or a skip: remove staged actors, restore weather... */
  teardown?: (skipped: boolean) => void;
  /** Seconds to glide back into the gameplay camera after the last shot (default 1.2; 0 cuts). */
  blendOut?: number;
  /** Cross-dissolve into the gameplay camera instead of gliding (seconds): for scenes that changed the sky. */
  dissolveOut?: number;
  /** Keep the camera when done (benches, stills). */
  keepCamera?: boolean;
}

/** The post-processing calls the director uses (render/post.ts). */
export interface DirectorPost {
  setFocus(distance: number | null): void;
  fade(v: number, snap?: boolean): void;
  flash(color: THREE.Color | number, amount: number): void;
  /** Frames go through a target that can be held (for dissolves) while a cutscene plays. */
  setCinematic?(on: boolean): void;
  /** Holds the frame on screen and fades it out over `seconds`; false when it could not (then it is a cut). */
  dissolve?(seconds: number): boolean;
}

export interface DirectorOptions {
  engine: Engine;
  post?: DirectorPost;
  /** Lowest height the camera may go at (x, z): water or ground. The camera stays 0.6 m above it. */
  floor?: (x: number, z: number) => number;
  /** Take the camera from its owner (disable the ship / land camera and the player's controls). */
  take?: () => void;
  /** Give it back. */
  give?: () => void;
  /**
   * Called after the director moves the camera each frame. The sky dome follows the camera in the environment's own
   * update, which runs before the director: pass `() => env.sky.mesh.position.copy(engine.camera.position)` so fast
   * moves and cuts never look outside the dome.
   */
  afterCamera?: () => void;
}

/** Every action, drained while a cutscene plays so no press leaks into gameplay afterwards. */
const ACTIONS: Action[] = [
  'fire', 'aim', 'jump', 'sprint', 'dodge', 'crouch', 'interact', 'reload', 'throw', 'fireLeft', 'fireRight', 'sailUp',
  'sailDown', 'spyglass', 'anchor', 'board', 'map', 'pause', 'inventory', 'camera', 'weapon1', 'weapon2', 'weapon3', 'ammoNext', 'quests',
];
const UP = new THREE.Vector3(0, 1, 0);
const FADE_TIME = 0.8;
/** The longest step a shot advances in one frame: a hitch holds the picture rather than jumping the camera. */
const MAX_STEP = 1 / 30;
const _p = new THREE.Vector3(), _l = new THREE.Vector3(), _o = new THREE.Vector3(), _hp = new THREE.Vector3();
const _he = new THREE.Euler(0, 0, 0, 'YXZ'), _q = new THREE.Quaternion(), _m = new THREE.Matrix4();

const isFn = (a: Anchor): a is () => THREE.Vector3 => typeof a === 'function';

/** World position of an anchor. */
export function anchorPos(a: Anchor, out: THREE.Vector3) {
  if (isFn(a)) return out.copy(a());
  if ((a as THREE.Object3D).isObject3D) return (a as THREE.Object3D).getWorldPosition(out);
  return out.copy(a as THREE.Vector3);
}

interface Live {
  seq: Sequence;
  resolve: () => void;
  index: number;
  t: number;
  shot: Shot | null;
  path: Path;
  lookPath: Path | null;
  lookCur: THREE.Vector3;
  /** The aim relative to the frame origin (what is damped). */
  lookRel: THREE.Vector3;
  fired: Set<unknown>;
  fromPos: THREE.Vector3;
  fromQuat: THREE.Quaternion;
  fromFov: number;
  skipping: number;
  started: boolean;
  wait: number;
  /** Frames drawn since play(): the first shot waits for one, so a dissolve from gameplay has a frame to hold. */
  frames: number;
}

export class Director implements Tickable {
  /** Seconds the current sequence has run (all shots), for staging that spans shots. */
  clock = 0;
  private live: Live | null = null;
  private savedFov = 60;
  private savedMode: HudState['mode'] | null = null;
  private blendOut = 0;
  private blendT = 0;
  private readonly bPos = new THREE.Vector3();
  private readonly bQuat = new THREE.Quaternion();
  private bFov = 60;
  private readonly off: () => void;
  private caption: HudState['caption'] = null;
  private subtitle: HudState['subtitle'] = null;
  private seed = 1;

  constructor(private o: DirectorOptions) {
    this.off = commands.on((c) => { if (c.type === 'skipCutscene') this.skip(); });
  }

  /** A cutscene is running (the game should ignore its own input and menus). */
  get playing() { return this.live !== null; }

  /** The shot on screen (name) or null. */
  get current() { return this.live?.shot?.name ?? null; }

  /** Plays one shot or a sequence. Resolves when it ends or is skipped. A new call replaces a running one. */
  play(what: Shot | Sequence): Promise<void> {
    if (this.live) this.finish(true, false);
    const seq: Sequence = 'shots' in what ? what : { shots: [what], skippable: true };
    return new Promise<void>((resolve) => {
      const cam = this.o.engine.camera;
      this.savedFov = cam.fov;
      this.blendT = this.blendOut = 0;
      const first = seq.shots[0];
      const live: Live = {
        seq, resolve, index: -1, t: 0, shot: null, path: new Path([]), lookPath: null, lookCur: new THREE.Vector3(), lookRel: new THREE.Vector3(),
        fired: new Set(), fromPos: cam.position.clone(), fromQuat: cam.quaternion.clone(), fromFov: cam.fov,
        skipping: -1, started: false, wait: 0, frames: 0,
      };
      this.live = live;
      this.clock = 0;
      this.o.take?.();
      this.o.post?.setCinematic?.(true);
      // Opening from black: black at once, and kept black through the setup (staging, loading, warming up).
      if (first?.fadeIn) this.o.post?.fade(1, true);
      if (seq.letterbox !== false) hud.set({ cinematic: true });
      if (seq.hideHud !== false) {
        const m = hud.get().mode;
        if (m !== 'cutscene') this.savedMode = m;
        hud.set({ mode: 'cutscene', prompt: null });
      }
      const go = () => { if (this.live === live) live.started = true; };
      const r = seq.setup?.();
      if (r instanceof Promise) r.then(go, (e) => { console.error(e); go(); });
      else go();
    });
  }

  /** Skips the running sequence (if skippable): fade to black, tear down, hand back. */
  skip() {
    const l = this.live;
    if (!l || l.seq.skippable === false || l.skipping >= 0) return;
    l.skipping = 0;
    this.o.post?.fade(1);
  }

  /** Ends at once without a fade (the game is leaving the scene). */
  stop() {
    if (this.live) this.finish(true, false);
  }

  fixed() {
    if (!this.live) return;
    const input = this.o.engine.input;
    const skip = input.consume('pause') || input.consume('jump');
    for (const a of ACTIONS) input.consume(a);
    if (skip) this.skip();
  }

  update(rawDt: number) {
    const l = this.live;
    if (!l) { this.updateBlendOut(rawDt); return; }
    if (l.skipping >= 0) {
      l.skipping += rawDt;
      if (l.skipping >= FADE_TIME) this.finish(true, true);
      return;
    }
    l.frames++;
    if (!l.started || l.frames < 2) return;
    const dt = Math.min(rawDt, MAX_STEP);
    if (l.wait > 0) { l.wait -= dt; if (l.wait > 0) return; }
    // Something else (a dig, a menu) may have lowered the letterbox while the scene plays: keep it up.
    if (l.seq.letterbox !== false && !hud.get().cinematic) hud.set({ cinematic: true });
    this.clock += dt;
    if (!l.shot) this.next(l);
    const s = l.shot;
    if (!s) return;
    l.t += dt;
    if (l.t >= s.duration) {
      this.next(l);
      if (!this.live || !l.shot) return;
    }
    this.frame(l, dt);
  }

  // ---------------------------------------------------------------- shots

  private next(l: Live) {
    const prev = l.shot;
    if (prev) prev.exit?.();
    this.setTimeScale(null);
    l.index++;
    const s = l.seq.shots[l.index];
    if (!s) { l.shot = null; this.finish(false, false); return; }
    const cam = this.o.engine.camera;
    l.fromPos.copy(cam.position);
    l.fromQuat.copy(cam.quaternion);
    l.fromFov = cam.fov;
    l.shot = s;
    l.t = 0;
    l.fired.clear();
    l.path = new Path(keysOf(s.cam) ?? []);
    const look = keysOf(s.look);
    l.lookPath = look && look.length ? new Path(look) : null;
    this.seed = (this.seed * 7 + l.index * 13) % 997;
    // Hold the outgoing frame before anything of the new shot (its sky, its actors) reaches the screen.
    if (s.dissolve) this.o.post?.dissolve?.(s.dissolve);
    if (s.fadeIn) this.o.post?.fade(0);
    if (s.timeScale !== undefined) this.setTimeScale(s.timeScale);
    s.enter?.();
    // Aim straight at the first target: damping only smooths motion within the shot.
    this.aim(l, s, 0, l.lookCur);
    if (s.frame) l.lookRel.copy(l.lookCur).sub(anchorPos(s.frame.origin, _o)); else l.lookRel.copy(l.lookCur);
  }

  /** The frame transform of a shot now: origin and yaw. */
  private frameOf(s: Shot, out: THREE.Vector3) {
    if (!s.frame) { out.set(0, 0, 0); return 0; }
    anchorPos(s.frame.origin, out);
    const y = s.frame.yaw;
    return y === undefined ? 0 : typeof y === 'number' ? y : y();
  }

  private toWorld(s: Shot, local: THREE.Vector3) {
    if (s.frame?.rotation) return local.applyQuaternion(s.frame.rotation()).add(anchorPos(s.frame.origin, _o));
    const yaw = this.frameOf(s, _o);
    return local.applyAxisAngle(UP, yaw).add(_o);
  }

  private aim(l: Live, s: Shot, e: number, out: THREE.Vector3) {
    if (s.target) {
      anchorPos(s.target, out);
      if (s.targetOffset) out.add(s.targetOffset);
    } else if (l.lookPath) this.toWorld(s, l.lookPath.at(e, out));
    else {
      // No target: look along the frame's heading.
      this.toWorld(s, l.path.at(e, out).add(_hp.set(0, 0, 50)));
    }
    return out;
  }

  private frame(l: Live, dt: number) {
    const s = l.shot!;
    const cam = this.o.engine.camera;
    const u = Math.min(1, l.t / s.duration);
    const e = ease(s.ease ?? 'inOut', u);

    // timed events
    for (const ln of s.lines ?? []) {
      if (l.t >= ln.at && !l.fired.has(ln)) {
        l.fired.add(ln);
        this.subtitle = { speaker: ln.speaker, line: ln.line };
        hud.set({ subtitle: this.subtitle });
        ln.onShow?.();
      }
    }
    const lines = s.lines ?? [];
    if (lines.length) {
      let showing: Line | null = null;
      for (const ln of lines) if (l.t >= ln.at) showing = ln;
      if (showing) {
        const nextAt = lines.find((x) => x.at > showing!.at)?.at;
        const end = showing.at + (showing.dur ?? (nextAt !== undefined ? nextAt - showing.at : 4));
        if (l.t >= end && hud.get().subtitle === this.subtitle && this.subtitle) { hud.set({ subtitle: null }); this.subtitle = null; }
      }
    }
    if (s.caption) {
      const c = s.caption, on = l.t >= (c.at ?? 0) && l.t < (c.until ?? s.duration);
      if (on && !this.caption && !l.fired.has(c)) {
        l.fired.add(c);
        const title = typeof c.title === 'function' ? c.title() : c.title;
        const sub = typeof c.sub === 'function' ? c.sub() : c.sub;
        this.caption = { title, sub };
        hud.set({ caption: this.caption });
      }
      if (!on && this.caption && hud.get().caption === this.caption) { hud.set({ caption: null }); this.caption = null; }
    }
    for (const f of s.flash ?? []) {
      if (l.t >= f.at && !l.fired.has(f)) { l.fired.add(f); this.o.post?.flash(f.color ?? 0xffffff, f.amount ?? 0.6); }
    }
    if (s.fadeOut && l.t >= s.duration - s.fadeOut && !l.fired.has('fadeOut')) { l.fired.add('fadeOut'); this.o.post?.fade(1); }
    s.tick?.(l.t, dt);

    // camera
    this.toWorld(s, s.camAt ? s.camAt(l.t, _p) : l.path.at(e, _p));
    if (this.o.floor) _p.y = Math.max(_p.y, this.o.floor(_p.x, _p.z) + 0.6);
    this.aim(l, s, e, _l);
    // Damp the aim relative to the frame's origin, so a target riding the same ship never lags behind it.
    const ld = s.lookDamp ?? 6;
    if (s.frame) anchorPos(s.frame.origin, _o); else _o.set(0, 0, 0);
    _l.sub(_o);
    if (ld > 0) l.lookRel.set(damp(l.lookRel.x, _l.x, ld, dt), damp(l.lookRel.y, _l.y, ld, dt), damp(l.lookRel.z, _l.z, ld, dt));
    else l.lookRel.copy(_l);
    l.lookCur.copy(l.lookRel).add(_o);
    handheld(this.clock, s.handheld ?? 0, this.seed, _hp, _he);
    cam.position.copy(_p).add(_hp);
    _m.lookAt(cam.position, l.lookCur, UP);
    cam.quaternion.setFromRotationMatrix(_m);
    const roll = s.roll !== undefined ? keyed(s.roll, e) : 0;
    _he.z += roll;
    cam.quaternion.multiply(_q.setFromEuler(_he));
    let fov = s.fov !== undefined ? keyed(s.fov, e) : this.savedFov;
    if (s.blend && l.t < s.blend) {
      const w = ease('inOut', l.t / s.blend);
      cam.position.lerpVectors(l.fromPos, cam.position, w);
      cam.quaternion.slerpQuaternions(l.fromQuat, cam.quaternion, w);
      fov = l.fromFov + (fov - l.fromFov) * w;
    }
    if (Math.abs(cam.fov - fov) > 0.01) { cam.fov = fov; cam.updateProjectionMatrix(); }
    cam.updateMatrixWorld();
    this.o.afterCamera?.();
    const f = s.focus;
    if (f === undefined || f === null) this.o.post?.setFocus(null);
    else this.o.post?.setFocus(f === 'target' ? cam.position.distanceTo(l.lookCur) : keyed(f, e));
  }

  // ---------------------------------------------------------------- ending

  private finish(skipped: boolean, faded: boolean) {
    const l = this.live;
    if (!l) return;
    this.live = null;
    if (l.shot && (skipped || l.index < l.seq.shots.length)) l.shot.exit?.();
    this.setTimeScale(null);
    try { l.seq.teardown?.(skipped); } catch (e) { console.error(e); }
    const h = hud.get();
    const patch: Partial<HudState> = {};
    if (this.caption && h.caption === this.caption) patch.caption = null;
    if (this.subtitle && h.subtitle === this.subtitle) patch.subtitle = null;
    this.caption = this.subtitle = null;
    if (l.seq.letterbox !== false) patch.cinematic = false;
    if (l.seq.hideHud !== false && h.mode === 'cutscene') patch.mode = this.savedMode ?? 'sea';
    this.savedMode = null;
    hud.set(patch);
    this.o.post?.setFocus(null);
    const cam = this.o.engine.camera;
    // Dissolve out: hold the last frame of the scene and fade it over the gameplay view (no glide, no sky jump).
    const dissolved = !skipped && !faded && !l.seq.keepCamera && !!l.seq.dissolveOut && !!this.o.post?.dissolve?.(l.seq.dissolveOut);
    if (!l.seq.keepCamera) {
      // Glide from here into whatever the gameplay camera does next (unless we cut through black or dissolve).
      this.bPos.copy(cam.position);
      this.bQuat.copy(cam.quaternion);
      this.bFov = cam.fov;
      this.blendOut = skipped || faded || dissolved ? 0 : (l.seq.blendOut ?? 1.2);
      this.blendT = 0;
      if (Math.abs(cam.fov - this.savedFov) > 0.01) { cam.fov = this.savedFov; cam.updateProjectionMatrix(); }
      this.o.give?.();
    }
    this.o.post?.setCinematic?.(false);
    if (faded || skipped) this.o.post?.fade(0);
    l.resolve();
  }

  private savedTimeScale: number | null = null;
  /** Slow motion on (a number) or back to what it was (null). */
  private setTimeScale(v: number | null) {
    const e = this.o.engine;
    if (v === null) { if (this.savedTimeScale !== null) e.timeScale = this.savedTimeScale; this.savedTimeScale = null; return; }
    if (this.savedTimeScale === null) this.savedTimeScale = e.timeScale;
    e.timeScale = v;
  }

  /** Runs after the gameplay camera each frame (the director is added to the engine after it). */
  private updateBlendOut(dt: number) {
    if (this.blendT >= this.blendOut) return;
    this.blendT += dt;
    const w = ease('inOut', Math.min(1, this.blendT / this.blendOut));
    const cam = this.o.engine.camera;
    cam.position.lerpVectors(this.bPos, cam.position, w);
    cam.quaternion.slerpQuaternions(this.bQuat, cam.quaternion, w);
    const fov = this.bFov + (this.savedFov - this.bFov) * w;
    if (Math.abs(cam.fov - fov) > 0.01) { cam.fov = fov; cam.updateProjectionMatrix(); }
    this.o.afterCamera?.();
  }

  dispose() {
    this.stop();
    this.off();
  }
}
