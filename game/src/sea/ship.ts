/**
 * One ship: a Rapier rigid body that floats on the ocean, sails with the wind, steers with its rudder, takes damage by
 * zone (hull / sails / crew), burns, surrenders and sinks. Visuals are a ShipModel interpolated between physics steps.
 *
 * Physics model (all forces per unit mass, so every class behaves alike at its own scale):
 *   - buoyancy springs at 8 points along the bottom (pitch and roll come from the waves) + heave damping
 *   - quadratic forward drag, strong lateral drag (the keel), applied low so turns heel the ship outward
 *   - wind thrust from the sail set and the point of sail (none in irons, best on a broad reach), heel to leeward
 *   - rudder: yaw-rate servo scaled by speed; anchor: heavy drag; aground: stop, push to deep water, scrape damage
 */
import * as THREE from 'three/webgpu';
import type RAPIER from '@dimforge/rapier3d-simd-compat';
import type { Engine } from '../core/engine';
import type { AudioAPI, EnvironmentAPI, Faction, IslandsAPI, OceanAPI, VfxAPI, VfxHandle } from '../core/types';
import { angleDiff, clamp, damp, Rng } from '../core/math';
import { AMMO, SHIPS, type AmmoId, type ShipClass, type ShipSpec, type UpgradeTrack } from '../story/data';
import { ShipModel } from './shipModel';
import type { Shooter } from './gunnery';

export interface NavalContext {
  engine: Engine;
  env: EnvironmentAPI;
  ocean: OceanAPI;
  vfx: VfxAPI;
  audio: AudioAPI;
  islands: IslandsAPI;
}

export type Upgrades = Partial<Record<UpgradeTrack, number>>;
export type Side = 'left' | 'right';

interface Fire { p: THREE.Vector3; strength: number; handle: VfxHandle; anchor: THREE.Object3D }

const POINT_OF_SAIL: [number, number][] = [[0, 0], [35, 0], [50, 0.42], [70, 0.8], [100, 1], [130, 0.97], [160, 0.86], [180, 0.8]];
/** Thrust efficiency for an angle off the wind (deg). */
export function sailEfficiency(deg: number) {
  for (let i = 1; i < POINT_OF_SAIL.length; i++) {
    const [a1, e1] = POINT_OF_SAIL[i], [a0, e0] = POINT_OF_SAIL[i - 1];
    if (deg <= a1) return e0 + ((deg - a0) / (a1 - a0)) * (e1 - e0);
  }
  return 0.8;
}

const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const _f = new THREE.Vector3();
const _r = new THREE.Vector3();
const _p = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _qi = new THREE.Quaternion();
let nextId = 1;

export class Ship {
  readonly id = nextId++;
  readonly spec: ShipSpec;
  readonly model: ShipModel;
  readonly body: RAPIER.RigidBody;
  readonly collider: RAPIER.Collider;
  readonly mass: number;
  name: string;

  // Condition.
  maxHull: number;
  hull: number;
  /** Sails and rigging health 0..1 (slows the ship). */
  sails = 1;
  maxCrew: number;
  crew: number;
  ammo: AmmoId = 'round';
  /** Seconds until each broadside (and the bow chasers) is loaded again. */
  reload = { left: 0, right: 0, bow: 0 };
  /** Seconds a full reload takes at full crew. */
  baseReload: number;
  damageMul = 1;
  /** Multiplies all damage this ship takes (the player's side takes less: the game should be easy to win). */
  damageTakenMul = 1;
  speedMul = 1;
  turnMul = 1;
  /** Arcade handling (the player's own ship): always some drive, much quicker to respond, heels hard in turns. */
  arcade = false;
  /** Never caught in irons (the player's allies: they must keep up whatever the wind). */
  allWeather = false;
  /** Arcade throttle 0..1 (hold W / S); the sails follow it. */
  throttle = 0;
  /** A rival pirate in someone else's fight leaves the player alone until the player's side hits it. */
  truce = false;
  /** Hull damage dealt to this ship by the player's side (prize money should only go to ships the player fought). */
  playerCredit = 0;
  /** The last ship (or fort) that hit this one. */
  lastAttacker: Shooter | null = null;
  /** Crew morale (the figurehead upgrade: +8% a level): faster repairs and fire-fighting; enemies strike sooner. */
  morale = 1;
  /** A named rival captain (bigger, faster, smarter; shown with a name tag and the boss bar). */
  boss = false;

  // Controls.
  rudder = 0;
  sailLevel: 0 | 1 | 2 | 3 = 0;
  anchored = false;
  controlsEnabled = true;

  // State.
  sinking = false;
  sunk = false;
  sinkT = 0;
  surrendered = false;
  boarded = false;
  aground = false;
  readonly fires: Fire[] = [];
  /** Forward speed (m/s, + ahead). */
  speed = 0;
  heading = 0;
  /** Extra AI data (set by the AI, read by the manager). */
  level = 1;

  private rudderPos = 0;
  private sailSet = 0;
  private readonly buoy: THREE.Vector3[] = [];
  private readonly prevPos = new THREE.Vector3();
  private readonly curPos = new THREE.Vector3();
  private readonly prevQuat = new THREE.Quaternion();
  private readonly curQuat = new THREE.Quaternion();
  private readonly rollStiff: number;
  private readonly inertia: THREE.Vector3;
  private readonly rng: Rng;
  /** Smoothed roll (rad, + = heeled to starboard) for the camera and the HUD. */
  roll = 0;
  private fallen = [false, false, false];
  private fallT = [0, 0, 0];
  private scrapeT = 0;
  private bubbleT = 0;
  private listSide = 1;
  private readonly recoil: Float32Array;
  private readonly sideGuns: Record<Side, number[]>;

  constructor(readonly cls: ShipClass, readonly faction: Faction, pos: THREE.Vector3, heading: number, private ctx: NavalContext, upgrades: Upgrades = {}, level = 1) {
    this.spec = SHIPS[cls];
    this.level = level;
    this.rng = new Rng(this.id * 7919);
    this.model = new ShipModel(cls, faction);
    ctx.engine.scene.add(this.model.root);
    const d = this.model.kit.design;
    const shape = this.model.kit.shape;
    this.name = this.spec.name;
    const u = (k: UpgradeTrack) => upgrades[k] ?? 0;
    const lvlMul = faction === 'player' ? 1 : 0.85 + level * 0.1;
    this.maxHull = this.hull = Math.round(this.spec.hull * (1 + 0.15 * u('hull')) * lvlMul);
    this.maxCrew = this.crew = Math.round(this.spec.crew * (1 + 0.2 * u('crew')));
    this.speedMul = 1 + 0.05 * u('sails');
    this.morale = 1 + 0.08 * u('figurehead');
    this.turnMul = 1 + 0.08 * u('sails');
    this.damageMul = (1 + 0.1 * u('cannons')) * (faction === 'player' ? 1 : 0.55 + level * 0.12);
    this.baseReload = (4.8 + this.spec.gunsPerSide * 0.12) * Math.pow(0.9, u('cannons')) * (faction === 'player' ? 1 : 1.25 - level * 0.06);

    // Mass properties: a low centre of mass and box-like inertia make a stable, weighty hull.
    const H = d.D + shape.sheerMid;
    this.mass = 0.45 * d.L * d.B * d.D;
    const m = this.mass;
    this.inertia = new THREE.Vector3(m * (d.L * d.L + H * H) / 14, m * (d.L * d.L + d.B * d.B) / 14, m * (d.B * d.B + H * H) / 12);
    const R = ctx.engine.physics.R;
    const yawQ = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), heading);
    this.body = ctx.engine.physics.world.createRigidBody(
      R.RigidBodyDesc.dynamic().setTranslation(pos.x, 0, pos.z).setRotation({ x: yawQ.x, y: yawQ.y, z: yawQ.z, w: yawQ.w })
        .setLinearDamping(0.02).setAngularDamping(0.35).setCanSleep(false),
    );
    const desc = R.ColliderDesc.convexHull(shape.colliderPoints())!
      .setMassProperties(m, { x: 0, y: -0.25 * d.D, z: 0 }, { x: this.inertia.x, y: this.inertia.y, z: this.inertia.z }, { x: 0, y: 0, z: 0, w: 1 })
      .setFriction(0.3).setRestitution(0.1);
    this.collider = ctx.engine.physics.world.createCollider(desc, this.body);
    for (const z of [-0.38, -0.13, 0.13, 0.36]) for (const s of [1, -1]) {
      const zz = z * d.L;
      // Sample points sit at the centre-of-mass height so their lift adds no capsizing moment; the spring measures
      // the depth of the keel below them.
      this.buoy.push(new THREE.Vector3(s * shape.halfWidthAt(zz, 0) * 0.8, -0.25 * d.D, zz));
    }
    // Roll stiffness of the buoyancy springs (per unit mass), used to size the wind heel.
    const k = 9.81 / (this.buoy.length * d.D);
    this.rollStiff = this.buoy.reduce((a, b) => a + k * b.x * b.x, 0);
    this.heading = heading;
    this.curPos.set(pos.x, 0, pos.z);
    this.prevPos.copy(this.curPos);
    this.curQuat.copy(yawQ);
    this.prevQuat.copy(yawQ);
    this.model.root.position.copy(this.curPos);
    this.model.root.quaternion.copy(yawQ);
    this.recoil = new Float32Array(this.model.kit.guns.length);
    this.sideGuns = { left: [], right: [] };
    this.model.kit.guns.forEach((g, i) => this.sideGuns[g.side > 0 ? 'left' : 'right'].push(i));
  }

  get design() { return this.model.kit.design; }
  get alive() { return !this.sinking && !this.sunk; }
  get position() { return this.curPos; }
  get quaternion() { return this.curQuat; }
  get crewFrac() { return this.crew / this.maxCrew; }
  /** For aim assist: hits spread along the hull, aimed at the wale. */
  get aimLength() { return this.design.L; }
  get aimHeight() { return this.model.kit.shape.deckY(0) * 0.55; }
  get reloadTime() { return this.baseReload * (1 + (1 - this.crewFrac) * 1.6); }
  /** Gun indices for a side (left = port, right = starboard). */
  guns(side: Side) { return this.sideGuns[side]; }
  /** World velocity (m/s). */
  velocity(out: THREE.Vector3) { const v = this.body.linvel(); return out.set(v.x, v.y, v.z); }

  /** Forces for one fixed step. */
  fixed(dt: number) {
    const { ocean, env, islands } = this.ctx;
    const d = this.design;
    const b = this.body;
    const t = b.translation(), r = b.rotation(), lv = b.linvel(), av = b.angvel();
    // The engine steps physics after every fixed(): the body now holds the result of the last step. Keep the last two
    // states so update() can interpolate between them.
    this.prevPos.copy(this.curPos);
    this.prevQuat.copy(this.curQuat);
    this.curPos.set(t.x, t.y, t.z);
    this.curQuat.set(r.x, r.y, r.z, r.w);
    _q.set(r.x, r.y, r.z, r.w);
    _qi.copy(_q).invert();
    b.resetForces(true);
    b.resetTorques(true);
    const m = this.mass;

    // Buoyancy springs with heave damping. Sinking ships lose buoyancy.
    const buoyMul = this.sinking ? Math.max(0, 1 - this.sinkT / 22) * 0.98 : 1;
    const per = (m * 9.81) / this.buoy.length;
    let wet = 0;
    for (let i = 0; i < this.buoy.length; i++) {
      _p.copy(this.buoy[i]).applyQuaternion(_q).add(_v.set(t.x, t.y, t.z));
      const h = ocean.heightAt(_p.x, _p.z);
      const s = clamp((h - _p.y) / d.D + 0.75, 0, 2.2);
      if (s <= 0) continue;
      wet += Math.min(1, s) / this.buoy.length;
      // Velocity of this point = v + w x r.
      _r.subVectors(_p, _v.set(t.x, t.y, t.z));
      _w.set(av.x, av.y, av.z).cross(_r).add(_f.set(lv.x, lv.y, lv.z));
      const fy = per * s * buoyMul - _w.y * per * 0.55 * Math.min(1, s);
      b.addForceAtPoint({ x: 0, y: fy, z: 0 }, { x: _p.x, y: _p.y, z: _p.z }, true);
    }

    // Local velocity.
    _v.set(lv.x, lv.y, lv.z).applyQuaternion(_qi);
    const vf = _v.z, vl = _v.x;
    this.speed = vf;
    const fwd = _f.set(0, 0, 1).applyQuaternion(_q);
    this.heading = Math.atan2(fwd.x, fwd.z);

    // Sails: animate the set towards the ordered level (crew speed).
    const want = this.surrendered || this.sinking ? 0 : this.arcade ? this.throttle * 3 : this.sailLevel;
    this.sailSet = damp(this.sailSet, want, this.arcade ? 4 : 0.9 + this.crewFrac * 0.6, dt);

    // Wind thrust from the point of sail.
    const wd = env.windDir, ws = env.windSpeed;
    const fx = fwd.x, fz = fwd.z;
    const fl = Math.hypot(fx, fz) || 1;
    const cosOff = clamp(-(fx * wd.x + fz * wd.y) / fl, -1, 1);
    const offDeg = (Math.acos(cosOff) * 180) / Math.PI;
    // The player's ship sails arcade-style: always some drive (no stalling head to wind), faster and quicker to respond.
    const arcade = this.arcade;
    const eff = arcade ? 0.8 + 0.2 * sailEfficiency(offDeg) : this.allWeather ? 0.65 + 0.35 * sailEfficiency(offDeg) : sailEfficiency(offDeg);
    const intactShare = 1 - this.fallen.filter(Boolean).length / Math.max(1, d.masts.length) * 0.8;
    const power = (this.sailSet / 3) * (0.3 + 0.7 * this.sails) * intactShare;
    const windF = arcade ? 1.15 : Math.pow(clamp(ws / 9, 0.35, 1.6), 0.7);
    const vmax = this.spec.speed * this.speedMul * (arcade ? 1.5 : 1);
    const vT = vmax * windF * eff * Math.pow(power, arcade ? 0.8 : 0.6);
    const cf = 1.1 / (vmax * vmax);
    const drag = cf * vf * Math.abs(vf) + 0.04 * vf;
    // Arcade: hard acceleration, and dropping the sails brakes hard too (S stops her in a few seconds).
    let ax = 0, az = (cf * vT * vT + 0.04 * vT - drag) * (arcade ? (vf > vT ? 2 : 3.5) : 1);
    if (this.anchored) az -= vf * 1.6;
    // Arcade brakes: with the sails in she slows in a few seconds, not a minute.
    if (arcade && vf > vT + 1) az -= (vf - vT) * 0.45;
    // Lateral resistance of the keel (and leeway from the wind).
    const portX = _r.set(1, 0, 0).applyQuaternion(_q);
    const windSide = wd.x * portX.x + wd.y * portX.z; // + wind blows towards port
    ax = -(1.6 * vl + 0.9 * vl * Math.abs(vl)) + windSide * power * windF * 0.18 * eff;
    if (this.anchored) ax -= vl * 1.6;
    const sub = clamp(wet * 1.6, 0, 1);
    ax *= sub; az *= sub;
    _w.set(ax * m, 0, az * m).applyQuaternion(_q);
    // Apply a little below the centre of mass so turning heels the ship outward.
    _p.set(0, -d.D * 0.35, 0).applyQuaternion(_q).add(_v.set(t.x, t.y, t.z));
    b.addForceAtPoint({ x: _w.x, y: _w.y, z: _w.z }, { x: _p.x, y: _p.y, z: _p.z }, true);

    // Heel to leeward from the wind in the sails, steepest on a beam reach.
    const heel = 0.15 * power * windF * Math.sin((offDeg * Math.PI) / 180) * (eff > 0 ? 1 : 0.3);
    const listT = this.sinking ? this.listSide * Math.min(0.5, this.sinkT * 0.03) : this.hull < this.maxHull * 0.3 ? this.listSide * 0.06 : 0;
    const rollTorque = -(heel * Math.sign(windSide) * Math.min(1, Math.abs(windSide) * 1.5) - listT) * this.rollStiff * m;
    const pitchTorque = this.sinking ? this.sinkT * 0.02 * m * d.L : 0;
    _w.set(av.x, av.y, av.z).applyQuaternion(_qi);
    // Arcade heel: lean hard out of a turn, like a racer on the waves (about 10 degrees in a full-speed turn).
    const turnHeel = arcade ? clamp(_w.y * vf * 0.011, -0.2, 0.2) * this.rollStiff * m : 0;

    // Rudder: a yaw-rate servo, stronger with speed (and a little from the wind when stopped).
    this.rudderPos = damp(this.rudderPos, this.controlsEnabled || !arcade ? this.rudder : 0, arcade ? 7 : 3, dt);
    // Steerage comes with way on; when stopped the crew can still box her head round by backing sails (slowly).
    const speedF = vf < -0.5 ? -clamp(-vf / 3.5, 0.1, 1) : clamp(vf / 3.5, arcade ? 0.6 : 0.3, 1);
    const turnMax = (arcade ? 0.62 + 0.22 * this.spec.turn : 0.2 * this.spec.turn) * this.turnMul * (this.anchored ? 0.2 : 1) * (this.aground ? 0.3 : 1);
    const wYaw = -this.rudderPos * turnMax * speedF;
    const yawT = (wYaw - _w.y) * this.inertia.y * (arcade ? 3 : 1.4) * sub;
    // Roll/pitch damping from the water.
    const rollD = -_w.z * this.inertia.z * 0.5 * sub, pitchD = -_w.x * this.inertia.x * 0.4 * sub;
    _w.set(pitchTorque + pitchD, yawT, rollTorque + turnHeel + rollD).applyQuaternion(_q);
    b.addTorque({ x: _w.x, y: _w.y, z: _w.z }, true);

    // Running aground: stop, scrape, get pushed back to deeper water.
    this.aground = false;
    if (!this.sinking) {
      for (const zf of [0.45, 0, -0.4]) {
        _p.set(0, 0, zf * d.L).applyQuaternion(_q).add(_v.set(t.x, 0, t.z));
        const depth = islands.depthAt(_p.x, _p.z);
        if (depth < d.D * 0.9) {
          this.aground = true;
          const gx = islands.depthAt(_p.x + 4, _p.z) - islands.depthAt(_p.x - 4, _p.z);
          const gz = islands.depthAt(_p.x, _p.z + 4) - islands.depthAt(_p.x, _p.z - 4);
          const gl = Math.hypot(gx, gz) || 1;
          const push = (d.D * 0.9 - depth) * 2.5 * m;
          b.addForceAtPoint({ x: (gx / gl) * push - lv.x * m * 2, y: 0, z: (gz / gl) * push - lv.z * m * 2 }, { x: _p.x, y: t.y, z: _p.z }, true);
          const sp = Math.hypot(lv.x, lv.z);
          if (sp > 1.2) {
            this.hull = Math.max(0, this.hull - sp * dt * 1.5);
            this.scrapeT -= dt;
            if (this.scrapeT <= 0) {
              this.scrapeT = 0.6;
              this.ctx.vfx.emit('splinters', _p.setY(0.5), { scale: 0.6 });
              this.ctx.audio.play('wood_crack', { pos: _p, volume: clamp(sp / 6, 0.3, 1) });
            }
          }
          break;
        }
      }
    }

    // Reloading and burning.
    this.reload.left = Math.max(0, this.reload.left - dt);
    this.reload.right = Math.max(0, this.reload.right - dt);
    this.reload.bow = Math.max(0, this.reload.bow - dt);
    this.burn(dt);
    this.updateMasts(dt);
    if (this.hull <= 0 && !this.sinking) this.startSinking();
    if (this.sinking) this.sinkStep(dt, t);
  }

  /** Visuals for one frame. */
  update(dt: number, alpha: number) {
    const root = this.model.root;
    root.position.lerpVectors(this.prevPos, this.curPos, alpha);
    root.quaternion.slerpQuaternions(this.prevQuat, this.curQuat, alpha);
    const pose = this.model.pose;
    const { env, ocean } = this.ctx;
    _f.set(1, 0, 0).applyQuaternion(this.curQuat);
    this.roll = damp(this.roll, -Math.asin(clamp(_f.y, -1, 1)), 6, dt);
    pose.sailSet = this.sailSet;
    // Wind in ship space: yards brace round, booms swing to leeward, sails fill or luff.
    const h = this.heading;
    const wx = env.windDir.x, wz = env.windDir.y;
    const lx = wx * Math.cos(h) - wz * Math.sin(h); // wind direction, ship-space x (+ towards port)
    const lz = wx * Math.sin(h) + wz * Math.cos(h); // ship-space z (+ towards the bow)
    const windYaw = Math.atan2(lx, lz); // 0 = wind from dead astern, +-PI = head wind
    const offWind = Math.PI - Math.abs(windYaw);
    const eff = sailEfficiency((offWind * 180) / Math.PI);
    pose.brace = damp(pose.brace, this.surrendered ? 0 : clamp(windYaw * 0.8, -0.62, 0.62), 0.8, dt);
    const lee = Math.sign(lx || 1);
    pose.boom = damp(pose.boom, -lee * clamp((offWind - 0.5) * 0.45, 0.12, 1.2), 0.9, dt);
    const strength = clamp(env.windSpeed / 12, 0.3, 1.2) * (0.3 + 0.7 * this.sails);
    pose.fillSq = damp(pose.fillSq, (eff > 0.05 ? eff : -0.25) * strength * (lz > -0.3 ? 1 : 0.6), 2, dt);
    pose.fillFa = damp(pose.fillFa, lee * Math.max(0.15, eff) * strength, 2, dt);
    pose.luff = damp(pose.luff, eff < 0.2 ? 0.7 : 0.05 + (1 - this.sails) * 0.3, 2, dt);
    pose.flagYaw = windYaw;
    pose.wind = clamp(env.windSpeed / 14, 0.1, 1);
    // Gun recoil runs back out over the first part of the reload.
    for (const side of ['left', 'right'] as Side[]) {
      const f = this.reload[side] > 0 ? this.reload[side] / this.reloadTime : 0;
      for (const i of this.sideGuns[side]) {
        this.recoil[i] = Math.max(0, this.recoil[i] - dt * 2.2);
        this.model.setRecoil(i, Math.max(this.recoil[i], f > 0.7 ? (f - 0.7) / 0.3 : 0) * 0.6);
      }
    }
    // Wake behind a moving hull.
    if (Math.abs(this.speed) > 0.5 && !this.sunk) {
      const d = this.design;
      _f.set(Math.sin(h), 0, Math.cos(h));
      ocean.addWake(root.position.x - _f.x * d.L * 0.45, root.position.z - _f.z * d.L * 0.45, _f.x, _f.z, Math.abs(this.speed), d.B);
      // Bow spray; the player's ship throws sheets of it off both bows at speed (the sense of speed).
      const sp = Math.abs(this.speed);
      if (sp > 4 && this.rng.chance(dt * sp * (this.arcade ? 0.35 : 0.08))) {
        const side = this.arcade ? (this.rng.chance(0.5) ? 1 : -1) : 0;
        _p.set(side * d.B * 0.35, 0.4, d.L * (this.arcade ? 0.42 : 0.48)).applyQuaternion(root.quaternion).add(root.position);
        if (this.arcade) {
          // Thrown outward and carried along with the hull, so it streams down her side instead of hanging in the air.
          _w.set(side * 5, 3, sp * 0.85).applyQuaternion(root.quaternion);
          this.ctx.vfx.emit('spray', _p, { velocity: _w, scale: clamp(sp / 25, 0.3, 0.75) });
        } else this.ctx.vfx.emit('spray', _p, { dir: _f, scale: clamp(sp / 10, 0.4, 1.2) });
      }
    }
  }

  /** Mark a gun as just fired (recoil). */
  kick(i: number) { this.recoil[i] = 1; }

  /**
   * A cannonball hit at a ship-space point. `zone` is where it struck. Returns hull damage done.
   */
  hit(local: THREE.Vector3, world: THREE.Vector3, ammo: AmmoId, power: number, zone: 'hull' | 'rig', by: Shooter | null = null, crit = false) {
    if (this.sunk) return 0;
    const a = AMMO[ammo];
    // A struck ship is a prize: stray shots still hurt her, but far less (so she can be boarded).
    power *= this.damageTakenMul * (this.surrendered ? 0.3 : 1);
    if (by) {
      this.lastAttacker = by;
      if (by.faction === 'player') this.truce = false;
    }
    const hullDmg = power * a.hull * (zone === 'hull' ? 1 : 0.12);
    const sailDmg = (power * a.sails * (zone === 'rig' ? 1.5 : 0.25)) / (this.maxHull * 0.5);
    const crewDmg = power * a.crew * (zone === 'hull' ? 0.1 : 0.05) * (this.maxCrew / 30 + 0.5);
    this.hull = Math.max(0, this.hull - hullDmg);
    this.sails = Math.max(0, this.sails - sailDmg);
    this.crew = Math.max(0, this.crew - crewDmg);
    const { vfx, audio } = this.ctx;
    if (zone === 'hull') {
      this.model.addDamage(local, 0.9 + power * 0.02, 0.55);
      vfx.emit('splinters', world, { scale: 1 });
      audio.play('hull_hit', { pos: world, rate: 0.9 + this.rng.next() * 0.2 });
    } else {
      vfx.emit('splinters', world, { scale: 0.5 });
      audio.play('wood_crack', { pos: world, volume: 0.6 });
    }
    vfx.emit('cannonSmoke', world, { scale: 0.5 });
    if (by?.faction === 'player' && this.faction !== 'player') this.playerCredit += hullDmg;
    // Burning ships are the picture of a sea fight: any hit can start a fire (crits often do).
    if ((a.fire > 0 && this.rng.chance(a.fire * 0.55)) || (zone === 'hull' && this.rng.chance(crit ? 0.45 : 0.035))) this.ignite(zone === 'hull' ? local.clone().setY(Math.max(local.y, this.model.kit.shape.deckY(local.z) + 0.2)) : null);
    if (this.hull < this.maxHull * 0.3) this.listSide = local.x >= 0 ? 1 : -1;
    return hullDmg;
  }

  /** Start a fire at a ship-space point (or a random spot on deck). */
  ignite(at: THREE.Vector3 | null) {
    if (this.fires.length >= 5 || this.sunk) return;
    const pts = this.model.kit.firePoints;
    const p = at ?? pts[this.rng.int(0, pts.length - 1)].clone();
    const anchor = new THREE.Object3D();
    anchor.position.copy(p);
    this.model.root.add(anchor);
    const handle = this.ctx.vfx.attach('fire', anchor, undefined, 0.8 + this.design.L / 50);
    this.fires.push({ p, strength: 0.6, handle, anchor });
    this.ctx.audio.play('explosion', { pos: this.position, volume: 0.5 });
  }

  private burn(dt: number) {
    for (let i = this.fires.length - 1; i >= 0; i--) {
      const f = this.fires[i];
      this.hull = Math.max(0, this.hull - f.strength * (1.2 + this.maxHull * 0.004) * dt);
      this.sails = Math.max(0, this.sails - f.strength * 0.004 * dt);
      // Crews fight fires; a beaten, undermanned crew can't.
      f.strength += dt * (0.05 - (this.sinking ? 0 : (0.03 + this.crewFrac * 0.07) * this.morale + (this.surrendered ? 0.25 : 0)));
      if (f.strength > 0.8 && this.fires.length < 5 && this.rng.chance(dt * 0.08)) this.ignite(null);
      if (f.strength <= 0 || this.sunk) {
        f.handle.stop();
        f.anchor.removeFromParent();
        this.fires.splice(i, 1);
      } else f.strength = Math.min(1.2, f.strength);
    }
  }

  private updateMasts(dt: number) {
    const n = this.design.masts.length;
    // Masts go by the board as the rigging is shot away (the tallest last).
    const thresholds = n === 1 ? [0.12] : n === 2 ? [0.3, 0.1] : [0.35, 0.2, 0.08];
    const order = n === 3 ? [2, 0, 1] : n === 2 ? [1, 0] : [0];
    thresholds.forEach((th, k) => {
      const mi = order[k];
      if (!this.fallen[mi] && (this.sails < th || (this.sinking && this.sinkT > 6 + k * 3))) {
        this.fallen[mi] = true;
        this.ctx.audio.play('mast_break', { pos: this.position });
      }
    });
    const fall = this.model.pose.fall;
    for (let i = 0; i < n; i++) {
      if (!this.fallen[i]) continue;
      const before = this.fallT[i];
      this.fallT[i] = Math.min(1, this.fallT[i] + dt * 0.45);
      const e = this.fallT[i] * this.fallT[i];
      const ang = e * 1.45 * (i % 2 ? -1 : 1) * this.listSide;
      if (i === 0) fall.x = ang; else if (i === 1) fall.y = ang; else fall.z = ang;
      if (before < 1 && this.fallT[i] >= 1) {
        const m = this.model.kit.rig.masts[i];
        _p.set(this.listSide * (i % 2 ? -1 : 1) * (m.top - m.foot) * 0.8, 0, m.z).applyQuaternion(this.curQuat).add(this.curPos);
        _p.y = 0;
        this.ctx.vfx.emit('bigSplash', _p, { scale: 1.5 });
        this.ctx.ocean.addImpact?.(_p.x, _p.z, 1.5);
      }
    }
  }

  private startSinking() {
    this.sinking = true;
    this.sinkT = 0;
    this.anchored = false;
    this.ctx.audio.play('splash_big', { pos: this.position });
    this.ctx.vfx.emit('explosion', _p.copy(this.position).setY(2), { scale: 1 + this.design.L / 40 });
    while (this.fires.length < 3) this.ignite(null);
  }

  private sinkStep(dt: number, t: { x: number; y: number; z: number }) {
    this.sinkT += dt;
    this.bubbleT -= dt;
    if (this.bubbleT <= 0 && t.y > -this.design.D * 3) {
      this.bubbleT = 0.5 + this.rng.next() * 0.6;
      const d = this.design;
      _p.set(this.rng.range(-d.B / 2, d.B / 2), 0, this.rng.range(-d.L / 2, d.L / 2)).applyQuaternion(this.curQuat).add(_v.set(t.x, 0, t.z));
      _p.y = this.ctx.ocean.heightAt(_p.x, _p.z);
      this.ctx.vfx.emit(this.rng.chance(0.3) ? 'bigSplash' : 'splash', _p, { scale: 0.8 + d.L / 40 });
      this.ctx.ocean.addImpact?.(_p.x, _p.z, 0.6);
    }
    const H = this.design.D + this.model.kit.shape.sheerMid;
    if (t.y < -(H + this.model.kit.top * 0.35 + 6) || this.sinkT > 60) this.sunk = true;
  }

  /** Point on the hull (world) nearest the aim: used by AI and effects. */
  worldPoint(local: THREE.Vector3, out: THREE.Vector3) { return out.copy(local).applyQuaternion(this.curQuat).add(this.curPos); }

  /** Signed bearing (rad) from this ship's heading to a world point; + = to port. */
  bearingTo(p: THREE.Vector3) {
    return angleDiff(this.heading, Math.atan2(p.x - this.curPos.x, p.z - this.curPos.z));
  }

  dispose() {
    for (const f of this.fires) { f.handle.stop(); f.anchor.removeFromParent(); }
    this.fires.length = 0;
    this.ctx.engine.physics.world.removeRigidBody(this.body);
    this.model.dispose();
  }
}
