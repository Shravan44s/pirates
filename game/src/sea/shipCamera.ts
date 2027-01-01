/**
 * Third-person camera for sailing: orbits the ship with look input, zooms with the wheel, drifts back behind the
 * ship when left alone, swings over a broadside while aiming, is smoothed, ignores the hull's roll, and never dips
 * under the water. `enable()` / `disable()` so land mode can take the camera.
 */
import * as THREE from 'three/webgpu';
import type { Engine } from '../core/engine';
import type { OceanAPI } from '../core/types';
import { angleDiff, clamp, damp, dampAngle } from '../core/math';
import type { Ship } from './ship';

/** While aiming, the camera looks this far off the bow (over the quarter, along the broadside). */
const AIM_YAW = Math.PI * 0.5 - 0.5;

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

  private idle = 10;
  private readonly focus = new THREE.Vector3();
  private readonly pos = new THREE.Vector3();
  private shipYaw = 0;
  private snapped = false;
  private aimBlend = 0;
  private readonly want = new THREE.Vector3();

  constructor(private engine: Engine, private ocean: OceanAPI) {}

  enable() { this.enabled = true; this.snapped = false; }
  disable() { this.enabled = false; }

  /** Cannon elevation chosen by where the camera looks: look up to shoot further. */
  get aimElevation() { return clamp(0.045 + (0.26 - this.pitch) * 0.6, 0, 0.24); }

  /** Gun training chosen by looking fore or aft of the default aiming view (rad, + = towards the bow). */
  get aimTrain() { return this.aimSide ? AIM_YAW - this.aimSide * this.yawOffset : 0; }

  update(dt: number) {
    const s = this.target;
    if (!this.enabled || !s) return;
    const input = this.engine.input;
    const L = s.design.L;
    const look = input.look;
    if (look.lengthSq() > 1e-8) {
      this.yawOffset -= look.x;
      this.pitch = clamp(this.pitch + look.y, -0.25, 1.1);
      this.idle = 0;
    } else this.idle += dt;
    if (input.wheel) this.zoom = clamp(this.zoom * Math.pow(1.12, input.wheel), 1.1, 4.5);
    this.yawOffset = angleDiff(0, this.yawOffset);
    // Over the quarter, angled along the broadside, so the arc crosses the screen instead of hiding behind the sails.
    if (this.aimSide && this.idle > 0.6) this.yawOffset = dampAngle(this.yawOffset, this.aimSide * AIM_YAW, 3, dt);
    else if (!this.aimSide && this.idle > 2.5) {
      this.yawOffset = dampAngle(this.yawOffset, 0, 0.9, dt);
      this.pitch = damp(this.pitch, 0.22, 0.6, dt);
    }
    const root = s.model.root;
    // Follow the heading smoothly; ignore the roll and pitch of the hull so the horizon stays calm.
    this.shipYaw = this.snapped ? dampAngle(this.shipYaw, s.heading, 4, dt) : s.heading;
    const fy = root.position.y * 0.35 + L * 0.2 + 3;
    // While aiming, look past the ship out over the broadside so the arc and the target fill the view.
    this.aimBlend = damp(this.aimBlend, this.aimSide ? 1 : 0, 3, dt);
    const sideYaw = this.shipYaw + this.aimSide * Math.PI * 0.5;
    const lead = this.aimBlend * (L * 1.5 + 30);
    const fx = root.position.x + Math.sin(sideYaw) * lead, fz = root.position.z + Math.cos(sideYaw) * lead;
    if (!this.snapped) this.focus.set(fx, fy, fz);
    this.focus.set(damp(this.focus.x, fx, 12, dt), damp(this.focus.y, fy, 4, dt), damp(this.focus.z, fz, 12, dt));
    this.yaw = this.shipYaw + this.yawOffset;
    const dist = L * this.zoom + 8;
    const cp = Math.cos(this.pitch);
    const want = this.want.set(
      this.focus.x - Math.sin(this.yaw) * cp * (dist + lead),
      this.focus.y + Math.sin(this.pitch) * dist + this.aimBlend * (L * 0.4 + 6),
      this.focus.z - Math.cos(this.yaw) * cp * (dist + lead),
    );
    if (!this.snapped) { this.pos.copy(want); this.snapped = true; }
    this.pos.set(damp(this.pos.x, want.x, 8, dt), damp(this.pos.y, want.y, 8, dt), damp(this.pos.z, want.z, 8, dt));
    const water = this.ocean.heightAt(this.pos.x, this.pos.z) + 1.6;
    if (this.pos.y < water) this.pos.y = water;
    const cam = this.engine.camera;
    cam.position.copy(this.pos);
    cam.lookAt(this.focus.x, this.focus.y, this.focus.z);
  }
}
