/**
 * Third-person over-the-shoulder camera: orbit with look input, smoothed follow, aim zoom onto the right shoulder,
 * pushed in front of walls and never under the ground, plus a cinematic override (the chest reveal) that it blends to.
 */
import * as THREE from 'three/webgpu';
import { clamp, damp, dampAngle } from '../core/math';
import type { Engine } from '../core/engine';
import type { GroundFn } from './character';

const _pivot = new THREE.Vector3(), _want = new THREE.Vector3(), _dir = new THREE.Vector3(), _look = new THREE.Vector3();

export class ThirdPersonCamera {
  yaw = 0;
  pitch = 0.15;
  aiming = false;
  active = true;
  /** When set, the camera glides to this shot (position + look target). */
  cinematic: { pos: THREE.Vector3; look: THREE.Vector3 } | null = null;
  /** Collider handle to ignore in the collision ray (the player's own capsule). */
  ignore: number | null = null;
  /** Field of view and distance while aiming (the musket zooms in further than the pistol). */
  aimFov = 40;
  aimDist = 1.5;

  private dist = 3.6;
  private lastDist = 3.6;
  private shoulder = 0.35;
  private height = 1.55;
  private follow = new THREE.Vector3();
  private cine = 0;
  private fov = 55;
  private smoothYaw = 0;
  private hit = 0;

  constructor(private engine: Engine, private ground: GroundFn) {}

  /** Snap behind a yaw (spawning, after a cut). */
  reset(target: THREE.Vector3, yaw: number) {
    this.yaw = yaw + Math.PI;
    this.smoothYaw = this.yaw;
    this.pitch = 0.15;
    this.follow.copy(target);
  }

  /** Direction the camera looks, flattened (for moving relative to the camera). */
  forward(out: THREE.Vector3) { return out.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw)); }

  update(dt: number, target: THREE.Vector3) {
    if (!this.active) return;
    const input = this.engine.input;
    this.yaw -= input.look.x * 1.0;
    this.pitch = clamp(this.pitch + input.look.y * 0.9, -0.9, 1.1);
    if (input.wheel) this.dist = clamp(this.dist + input.wheel * 0.35, 2.2, 6);
    this.smoothYaw = dampAngle(this.smoothYaw, this.yaw, 30, dt);
    // The pivot trails the body a touch so starts and stops feel weighty.
    this.follow.x = damp(this.follow.x, target.x, 14, dt);
    this.follow.z = damp(this.follow.z, target.z, 14, dt);
    this.follow.y = damp(this.follow.y, target.y, 8, dt);
    this.shoulder = damp(this.shoulder, this.aiming ? 0.55 : 0.35, 10, dt);
    const d = (this.lastDist = damp(this.lastDist, this.aiming ? this.aimDist : this.dist, 8, dt));
    this.fov = damp(this.fov, this.aiming ? this.aimFov : 55, 10, dt);
    // Recoil kicks the view up, then it settles back.
    this.pitch = clamp(this.pitch - this.kickV * dt, -0.9, 1.1);
    this.kickV = damp(this.kickV, 0, 14, dt);
    this.height = damp(this.height, this.aiming ? 1.6 : 1.55, 8, dt);
    const cam = this.engine.camera;
    const sy = Math.sin(this.smoothYaw), cy = Math.cos(this.smoothYaw), cp = Math.cos(this.pitch), sp = Math.sin(this.pitch);
    _pivot.set(this.follow.x, this.follow.y + this.height, this.follow.z);
    // Right of the view direction: the shoulder offset.
    _pivot.x += cy * this.shoulder;
    _pivot.z -= sy * this.shoulder;
    _dir.set(sy * cp, sp, cy * cp);
    let reach = d;
    const phys = this.engine.physics;
    const r = phys.ray(_pivot.x, _pivot.y, _pivot.z, _dir.x, _dir.y, _dir.z, d + 0.3, (c) => c.handle !== this.ignore && !c.isSensor() && c.parent()?.userData !== 'fighter');
    if (r) reach = Math.max(0.5, r.toi - 0.3);
    // Close in fast, ease back out slowly.
    this.hit = reach < this.hit ? reach : damp(this.hit, reach, 3, dt);
    _want.copy(_pivot).addScaledVector(_dir, this.hit);
    const floor = this.ground(_want.x, _want.z) + 0.35;
    if (_want.y < floor) _want.y = floor;
    _look.copy(_pivot).addScaledVector(_dir, -10);
    this.cine = damp(this.cine, this.cinematic ? 1 : 0, 2.2, dt);
    if (this.cinematic) {
      _want.lerp(this.cinematic.pos, this.cine);
      _look.lerp(this.cinematic.look, this.cine);
    }
    cam.position.copy(_want);
    cam.lookAt(_look);
    if (Math.abs(cam.fov - this.fov) > 0.05) { cam.fov = this.fov; cam.updateProjectionMatrix(); }
  }

  private kickV = 0;

  /** A gun's recoil: the view jumps up a little. */
  kick(amount: number) { this.kickV += amount * 14; }

  /**
   * Aim assist: turns the view a little towards `point` (world), `strength` 0..1. The mouse still wins: this only adds
   * a gentle pull while the reticle is already close.
   */
  assist(point: THREE.Vector3, strength: number, dt: number) {
    const cam = this.engine.camera;
    _dir.subVectors(point, cam.position).normalize();
    // The camera looks along -(sin yaw, ., cos yaw), pitched down by `pitch`.
    const wantYaw = Math.atan2(-_dir.x, -_dir.z);
    const wantPitch = -Math.asin(clamp(_dir.y, -1, 1));
    const rate = 7 * strength;
    this.yaw = dampAngle(this.yaw, wantYaw, rate, dt);
    this.smoothYaw = dampAngle(this.smoothYaw, wantYaw, rate, dt);
    this.pitch = clamp(damp(this.pitch, wantPitch, rate * 0.7, dt), -0.9, 1.1);
  }

  /** Where the centre of the screen points (for pistol aim). */
  aimRay(origin: THREE.Vector3, dir: THREE.Vector3) {
    const cam = this.engine.camera;
    origin.copy(cam.position);
    cam.getWorldDirection(dir);
    return { origin, dir };
  }
}
