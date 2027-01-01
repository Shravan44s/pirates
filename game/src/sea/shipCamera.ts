/**
 * Third-person camera for sailing: orbits the ship with look input, zooms with the wheel, drifts back behind the
 * ship when left alone, swings over a broadside while aiming, is smoothed, ignores the hull's roll, and never dips
 * under the water. `enable()` / `disable()` so land mode can take the camera.
 *
 * Speed: drops low to the water and pulls in as the ship gets going, the field of view widens, and at full speed a
 * little rumble. Guns: each shot kicks the camera away from the side that fired.
 *
 * Cinematic shots (`cinematic = false` turns them all off; any look input or `skip()` ends one early; they ease in and
 * out, never cut, so nobody gets seasick):
 *   broadside(ship, side, target)  ~1.6 s: low along the firing side, then swinging round to watch the shots land
 *                                  (at most once every 10 s)
 *   glamour(ship)                  ~4 s: a slow low orbit round a ship going down
 *   boarding(a, b, seconds)        high over both ships as they are drawn together
 */
import * as THREE from 'three/webgpu';
import type { Engine } from '../core/engine';
import type { OceanAPI } from '../core/types';
import { angleDiff, clamp, damp, dampAngle, noise2 } from '../core/math';
import type { Ship, Side } from './ship';

/** While aiming, the camera looks this far off the bow (over the quarter, along the broadside). */
const AIM_YAW = Math.PI * 0.5 - 0.5;
const BASE_FOV = 60;

type ShotKind = 'broadside' | 'glamour' | 'boarding';
/** Something to frame: a ship or a fort. */
export interface Framed { readonly position: THREE.Vector3; readonly alive: boolean }
interface Shot { kind: ShotKind; t: number; dur: number; a: Ship; b: Framed | null; side: number; spin: number }

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();

export class ShipCamera {
  enabled = true;
  target: Ship | null = null;
  /** Look direction relative to the ship's heading (rad, + = towards port). 0 = looking ahead from astern. */
  yawOffset = 0;
  /** Downward look angle (rad). */
  pitch = 0.22;
  /** Distance as a multiple of the ship's length. */
  zoom = 1.9;
  /** Set by the naval system while aiming a side: the camera swings to look along it. */
  aimSide: 0 | 1 | -1 = 0;
  /** World yaw the camera looks along (for the compass). */
  yaw = 0;
  /** Cinematic shots on/off (broadside cam, sinking glamour shot, boarding). */
  cinematic = true;
  /** The ship's top speed (m/s), so the speed effects know what "fast" is. Set by the naval system. */
  topSpeed = 20;
  /** The enemy being fought: when the player leaves the mouse alone, the camera swings to keep her in the frame. */
  foe: Framed | null = null;
  /** Every ship at sea: a cinematic shot ends early rather than put the camera inside one of them. */
  others: readonly Ship[] = [];
  /** Called when a cinematic shot starts / ends (letterbox bars). */
  onCinematic?: (on: boolean) => void;

  private idle = 10;
  private readonly focus = new THREE.Vector3();
  private readonly pos = new THREE.Vector3();
  private shipYaw = 0;
  private snapped = false;
  private aimBlend = 0;
  private readonly want = new THREE.Vector3();
  private fov = BASE_FOV;
  private foeBlend = 0;
  private shotFov = BASE_FOV;
  private speedK = 0;
  private time = 0;
  /** Gun kick: an offset (m) that springs back. */
  private readonly kickPos = new THREE.Vector3();
  private readonly kickVel = new THREE.Vector3();
  private shot: Shot | null = null;
  /** 0 = free camera .. 1 = fully in the cinematic shot. */
  private shotBlend = 0;
  private lastBroadside = -100;
  private readonly shotPos = new THREE.Vector3();
  private readonly shotLook = new THREE.Vector3();
  private readonly lookNow = new THREE.Vector3();

  constructor(private engine: Engine, private ocean: OceanAPI) {}

  enable() { this.enabled = true; this.snapped = false; }
  disable() { this.enabled = false; this.endShot(); this.shotBlend = 0; }

  /** Cannon elevation chosen by where the camera looks: look up to shoot further. */
  get aimElevation() { return clamp(0.045 + (0.26 - this.pitch) * 0.6, 0, 0.24); }

  /** Gun training chosen by looking fore or aft of the default aiming view (rad, + = towards the bow). */
  get aimTrain() { return this.aimSide ? AIM_YAW - this.aimSide * this.yawOffset : 0; }

  /** A cinematic shot is running. */
  get inShot() { return this.shot !== null; }

  /** Kick the camera away from a gun that fired at `from` (world), strength 0..1. */
  kick(from: THREE.Vector3, strength: number) {
    if (!this.enabled) return;
    _a.subVectors(this.pos, from).setY(0);
    const d = _a.length() || 1;
    _a.multiplyScalar(1 / d);
    const k = strength * clamp(60 / (d + 20), 0.3, 1.5);
    this.kickVel.x += _a.x * k * 9;
    this.kickVel.z += _a.z * k * 9;
    this.kickVel.y += k * 4;
  }

  /** The broadside cam (skipped if one played in the last 10 s). */
  broadside(ship: Ship, side: Side, target: Framed | null) {
    if (!this.cinematic || !this.enabled || this.shot || this.time - this.lastBroadside < 10) return;
    // Not with a ship close aboard: there is no room for the camera.
    for (const o of this.others) if (o !== ship && !o.sunk && o !== target && o.position.distanceTo(ship.position) < 90) return;
    this.lastBroadside = this.time;
    this.startShot({ kind: 'broadside', t: 0, dur: 1.7, a: ship, b: target, side: side === 'left' ? 1 : -1, spin: 0 });
  }

  /** Slow orbit round a ship going down. */
  glamour(ship: Ship, from: Ship | null) {
    if (!this.cinematic || !this.enabled || this.shot?.kind === 'boarding') return;
    // Start the orbit on the side facing the player, swinging round the bow.
    const ref = from ?? this.target;
    const a0 = ref ? Math.atan2(ref.position.x - ship.position.x, ref.position.z - ship.position.z) : 0;
    this.startShot({ kind: 'glamour', t: 0, dur: 4.2, a: ship, b: null, side: 1, spin: a0 });
  }

  /** High shot over two ships being lashed together. */
  boarding(a: Ship, b: Ship, seconds: number) {
    if (!this.enabled) return;
    this.startShot({ kind: 'boarding', t: 0, dur: seconds, a, b, side: Math.sign(a.bearingTo(b.position)) || 1, spin: 0 });
  }

  /** End the current shot (eases back). */
  skip() { if (this.shot && this.shot.kind !== 'boarding') this.endShot(); }

  private startShot(s: Shot) {
    if (!this.shot) this.onCinematic?.(true);
    this.shot = s;
    if (this.shotBlend < 0.01) this.lookNow.copy(this.focus);
  }

  private endShot() {
    if (!this.shot) return;
    this.shot = null;
    this.onCinematic?.(false);
  }

  update(dt: number) {
    const s = this.target;
    if (!this.enabled || !s) return;
    this.time += dt;
    const input = this.engine.input;
    const L = s.design.L;
    const look = input.look;
    if (look.lengthSq() > 1e-8) {
      this.yawOffset -= look.x;
      this.pitch = clamp(this.pitch + look.y, -0.25, 1.1);
      this.idle = 0;
      if (look.lengthSq() > 1e-4) this.skip();
    } else this.idle += dt;
    if (input.wheel) this.zoom = clamp(this.zoom * Math.pow(1.12, input.wheel), 1.1, 4.5);
    this.yawOffset = angleDiff(0, this.yawOffset);
    // Over the quarter, angled along the broadside, so the arc crosses the screen instead of hiding behind the sails.
    if (this.aimSide && this.idle > 0.6) this.yawOffset = dampAngle(this.yawOffset, this.aimSide * AIM_YAW, 3, dt);
    else if (!this.aimSide && this.idle > 2.5) {
      this.yawOffset = dampAngle(this.yawOffset, this.foeYaw(s), 0.9, dt);
    }
    // Speed: 0 at rest .. 1 at top speed.
    this.speedK = damp(this.speedK, clamp(s.speed / this.topSpeed, 0, 1), 2, dt);
    const fast = clamp((this.speedK - 0.45) / 0.5, 0, 1);
    // Low chase near the water when sailing fast (unless the player has chosen a pitch by hand recently).
    if (!this.aimSide && this.idle > 2.5) this.pitch = damp(this.pitch, 0.22 - fast * 0.1, 0.8, dt);
    const root = s.model.root;
    // Follow the heading smoothly; ignore the roll and pitch of the hull so the horizon stays calm.
    this.shipYaw = this.snapped ? dampAngle(this.shipYaw, s.heading, 4, dt) : s.heading;
    const fy = root.position.y * 0.35 + L * 0.2 + 3 - fast * L * 0.06;
    // While aiming, look past the ship out over the broadside so the arc and the target fill the view.
    this.aimBlend = damp(this.aimBlend, this.aimSide ? 1 : 0, 3, dt);
    const sideYaw = this.shipYaw + this.aimSide * Math.PI * 0.5;
    const lead = this.aimBlend * (L * 1.5 + 30);
    // Look a little ahead of the bow at speed.
    const ahead = fast * L * 0.6;
    let fx = root.position.x + Math.sin(sideYaw) * lead + Math.sin(this.shipYaw) * ahead;
    let fz = root.position.z + Math.cos(sideYaw) * lead + Math.cos(this.shipYaw) * ahead;
    // In a fight, centre the frame between the two ships (so both are in view).
    const foe = this.foe;
    this.foeBlend = damp(this.foeBlend, foe && foe.alive && !this.aimSide && this.idle > 2.5 && foe.position.distanceTo(s.position) < 380 ? 1 : 0, 1.5, dt);
    let foeDist = 0;
    if (foe && this.foeBlend > 0.001) {
      const k = this.foeBlend * 0.3;
      fx += (foe.position.x - root.position.x) * k;
      fz += (foe.position.z - root.position.z) * k;
      foeDist = foe.position.distanceTo(s.position) * k;
    }
    if (!this.snapped) this.focus.set(fx, fy, fz);
    this.focus.set(damp(this.focus.x, fx, 12, dt), damp(this.focus.y, fy, 4, dt), damp(this.focus.z, fz, 12, dt));
    this.yaw = this.shipYaw + this.yawOffset;
    // Pulled back by as much as the focus moved towards the foe, so our own ship stays in the foreground.
    const dist = L * this.zoom * (1 - fast * 0.18) + 8 + foeDist;
    const cp = Math.cos(this.pitch);
    const want = this.want.set(
      this.focus.x - Math.sin(this.yaw) * cp * (dist + lead),
      this.focus.y + Math.sin(this.pitch) * dist + this.aimBlend * (L * 0.4 + 6),
      this.focus.z - Math.cos(this.yaw) * cp * (dist + lead),
    );
    if (!this.snapped) { this.pos.copy(want); this.snapped = true; }
    this.pos.set(damp(this.pos.x, want.x, 8, dt), damp(this.pos.y, want.y, 8, dt), damp(this.pos.z, want.z, 8, dt));

    // Gun kick: a damped spring back to rest.
    this.kickVel.addScaledVector(this.kickPos, -60 * dt);
    this.kickVel.multiplyScalar(Math.exp(-9 * dt));
    this.kickPos.addScaledVector(this.kickVel, dt);

    // Cinematic shot, blended over the follow camera.
    const shot = this.shot;
    if (shot) {
      shot.t += dt;
      if (shot.t >= shot.dur || !shot.a.model.root.parent) this.endShot();
      else {
        this.framing(shot, dt);
        if (shot.kind !== 'boarding' && this.blocked(this.shotPos, shot.a)) this.endShot();
      }
    }
    this.shotBlend = damp(this.shotBlend, this.shot ? 1 : 0, this.shot ? 7 : 3, dt);
    const cam = this.engine.camera;
    const k = this.shotBlend;
    cam.position.set(
      this.pos.x + (this.shotPos.x - this.pos.x) * k,
      this.pos.y + (this.shotPos.y - this.pos.y) * k,
      this.pos.z + (this.shotPos.z - this.pos.z) * k,
    ).add(this.kickPos);
    // A low, slow rumble at full speed (smooth noise, a few centimetres).
    const rumble = fast * fast * (1 - k) * 0.12;
    if (rumble > 0.001) cam.position.add(_c.set(noise2(this.time * 7, 3.1), noise2(this.time * 7, 8.7), 0).multiplyScalar(rumble));
    const water = this.ocean.heightAt(cam.position.x, cam.position.z) + 1.4;
    if (cam.position.y < water) cam.position.y = water;
    this.lookNow.lerpVectors(this.focus, this.shotLook, k);
    cam.lookAt(this.lookNow);
    // Field of view widens with speed (and a touch on gun kick).
    const freeFov = BASE_FOV + fast * 12 + Math.min(4, this.kickVel.length() * 0.6);
    const wantFov = freeFov + (this.shotFov - freeFov) * k;
    this.fov = damp(this.fov, wantFov, 5, dt);
    if (Math.abs(cam.fov - this.fov) > 0.05) { cam.fov = this.fov; cam.updateProjectionMatrix(); }
  }

  /** Is a camera point inside (or just beside) a ship other than `own`? */
  private blocked(p: THREE.Vector3, own: Ship) {
    for (const o of this.others) {
      if (o === own || o.sunk) continue;
      const r = o.design.L * 0.6 + 8;
      if (o.position.distanceToSquared(p) < r * r) return true;
    }
    return false;
  }

  /** Yaw offset that keeps the foe in frame: look part-way round towards her (0 with no foe). */
  private foeYaw(s: Ship) {
    const f = this.foe;
    if (!f || !f.alive || f.position.distanceTo(s.position) > 380) return 0;
    return clamp(s.bearingTo(f.position) * 0.8, -1.9, 1.9);
  }

  /** Where the cinematic camera wants to be this frame (shotPos / shotLook), smoothed. */
  private framing(s: Shot, dt: number) {
    const a = s.a;
    const L = a.design.L;
    const h = a.heading;
    const fx = Math.sin(h), fz = Math.cos(h);
    const px = Math.cos(h) * s.side, pz = -Math.sin(h) * s.side; // towards the firing side
    const e = s.t / s.dur;
    const ease = e * e * (3 - 2 * e);
    const first = this.shotBlend < 0.02;
    if (s.kind === 'broadside') {
      // Low off the bow on the firing side, looking back down the line of guns as they ripple; then rising along
      // that side, over the smoke, to watch the shots land through a long lens.
      const tp = s.b && s.b.alive ? s.b.position : _c.set(a.position.x + px * 150, 0, a.position.z + pz * 150);
      const w = clamp((e - 0.22) / 0.5, 0, 1);
      const sw = w * w * (3 - 2 * w);
      const out = a.design.B * 0.5;
      _a.set(
        a.position.x - fx * L * (0.85 + sw * 0.3) + px * (out + 12 + sw * 4),
        4 + sw * (L * 0.35 + 4),
        a.position.z - fz * L * (0.85 + sw * 0.3) + pz * (out + 12 + sw * 4),
      );
      _b.set(a.position.x + px * (out + 4) + fx * L * 0.3, 3, a.position.z + pz * (out + 4) + fz * L * 0.3).lerp(_c.set(tp.x, tp.y + 3, tp.z), sw);
      this.shotFov = BASE_FOV - sw * 26;
    } else if (s.kind === 'glamour') {
      const ang = s.spin + 0.35 + ease * 0.9;
      const r = L * 1.6 + 22;
      _a.set(a.position.x + Math.sin(ang) * r, 3 + L * 0.12, a.position.z + Math.cos(ang) * r);
      _b.set(a.position.x, a.position.y + L * 0.15, a.position.z);
      this.shotFov = BASE_FOV - 10;
    } else {
      const b = s.b ?? a;
      _c.addVectors(a.position, b.position).multiplyScalar(0.5);
      const r = L * 1.8 + 25;
      const ang = h + s.side * (Math.PI * 0.5) + Math.PI * 0.25 - ease * 0.5;
      _a.set(_c.x + Math.sin(ang) * r, L * 0.9 + 10 - ease * L * 0.3, _c.z + Math.cos(ang) * r);
      _b.set(_c.x, 3, _c.z);
      this.shotFov = BASE_FOV - 5;
    }
    if (first) { this.shotPos.copy(_a); this.shotLook.copy(_b); return; }
    this.shotPos.set(damp(this.shotPos.x, _a.x, 6, dt), damp(this.shotPos.y, _a.y, 6, dt), damp(this.shotPos.z, _a.z, 6, dt));
    this.shotLook.set(damp(this.shotLook.x, _b.x, 5, dt), damp(this.shotLook.y, _b.y, 5, dt), damp(this.shotLook.z, _b.z, 5, dt));
  }
}
