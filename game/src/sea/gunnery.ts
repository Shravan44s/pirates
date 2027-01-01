/**
 * Broadsides and cannonballs. Guns fire in a quick ripple down the side; balls fly under gravity + air drag, drawn as
 * instanced spheres, and are tested every step against each ship's hull (a half-breadth table) and rig volume.
 * Also draws the dotted arc preview (with a ring where the shot lands) while the player aims.
 *
 * Aim assist: a broadside fired at a target carries it on every ball, and each ball steers gently towards its own
 * spot along the target's hull (horizontal pursuit + a vertical correction so it arrives at hull height). With
 * `assist` 1 nearly every ball lands; a few guns per broadside fly wild so it still reads as gunnery. Ships never
 * hit their own side (no friendly fire: the game is meant to be easy).
 */
import * as THREE from 'three/webgpu';
import { clamp, Rng } from '../core/math';
import type { AmmoId } from '../story/data';
import type { Faction } from '../core/types';
import { Ship, type NavalContext, type Side } from './ship';
import { keepGBuffer } from '../render/shared';
import type { ShipKit } from './shipModel';

export const MUZZLE_SPEED = 85;
const G = 9.81;
const DRAG: Record<AmmoId, number> = { round: 0.00045, chain: 0.0009, grape: 0.0022, fire: 0.0006 };
const MAX_BALLS = 320;
const ARC_DOTS = 44;

interface Ball {
  alive: boolean;
  pos: THREE.Vector3;
  prev: THREE.Vector3;
  vel: THREE.Vector3;
  owner: Shooter;
  ammo: AmmoId;
  power: number;
  life: number;
  size: number;
  target: Aimable | null;
  assist: number;
  /** Where along the target's hull this ball aims (fraction of its length, + = towards the bow). */
  aimOff: number;
  whistled: boolean;
}

interface Pending { ship: Ship; gun: number; t: number; elevation: number; train: number; ammo: AmmoId; target: Aimable | null; assist: number; aimOff: number }

/** Anything that fires shots: a ship or a fort battery. */
export interface Shooter {
  readonly faction: Faction;
  readonly arcade: boolean;
  readonly damageMul: number;
  velocity(out: THREE.Vector3): THREE.Vector3;
}

/** Anything assisted shots can home on: a ship or a fort. */
export interface Aimable {
  readonly position: THREE.Vector3;
  readonly alive: boolean;
  readonly sinking: boolean;
  readonly heading: number;
  /** Length the hits are spread along (m), and the height above `position.y` to aim at. */
  readonly aimLength: number;
  readonly aimHeight: number;
}

/** Something other than a ship that shots can strike (a fort). */
export interface ShotTarget extends Aimable {
  readonly faction: Faction;
  /** Does a world point lie inside it? */
  contains(p: THREE.Vector3): boolean;
  /** Take a hit; returns the damage done. */
  hit(world: THREE.Vector3, power: number, by: Shooter, crit: boolean): number;
}

/** Guns can be trained (turned in their ports) this far fore or aft (rad). */
export const MAX_TRAIN = 0.26;
/** Assisted broadsides (the player's) may train further: the crew slews the guns round to the target. */
export const MAX_TRAIN_ASSIST = 0.6;
/** Bow chasers train this far either side of the bow. */
const CHASER_TRAIN = 0.55;
export const CHASER_RELOAD = 2.2;

/** Half-breadth lookup for fast hull hit tests. */
interface HullTable { z0: number; dz: number; y0: number; dy: number; nz: number; ny: number; hw: Float32Array; top: Float32Array }

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();
const _d = new THREE.Vector3();
const _qi = new THREE.Quaternion();
const _m = new THREE.Matrix4();
const _s = new THREE.Vector3();
const _q0 = new THREE.Quaternion();
const _up = new THREE.Vector3(0, 1, 0);

export interface HitInfo {
  target: Ship; shooter: Shooter; damage: number; zone: 'hull' | 'rig'; point: THREE.Vector3; crit: boolean;
  /** Co-op: the ball's ammo and power, where it struck in the target's own space, and whether it was for show only. */
  ammo?: AmmoId; power?: number; local?: THREE.Vector3; cosmetic?: boolean;
}

/** A ball struck a fort (or another non-ship target). */
export type TargetHitInfo = Omit<HitInfo, 'target'> & { target: ShotTarget };

/** Called for each gun as it goes off (camera kick, HUD). */
export interface ShotInfo { ship: Ship; pos: THREE.Vector3; dir: THREE.Vector3; chaser: boolean }

export class Gunnery {
  private balls: Ball[] = [];
  private pending: Pending[] = [];
  private readonly mesh: THREE.InstancedMesh;
  private readonly arc: THREE.InstancedMesh;
  private readonly ring: THREE.Mesh;
  private readonly tables = new Map<ShipKit, HullTable>();
  private readonly rng = new Rng('gunnery');
  onHit?: (h: HitInfo) => void;
  onTargetHit?: (h: TargetHitInfo) => void;
  onShot?: (s: ShotInfo) => void;
  /** The ship whose incoming shots whistle past the listener (the player's). */
  listener: Ship | null = null;
  /** Forts and other things shots can hit besides ships. */
  readonly targets: ShotTarget[] = [];
  private readonly bowPos = new THREE.Vector3();
  private readonly bowDir = new THREE.Vector3();
  // Co-op hook (game/src/net): every broadside fired, and which balls may really hurt (the rest only show splinters).
  onFire?: (ship: Ship, side: Side, elevation: number, train: number) => void;
  canDamage?: (shooter: Ship, target: Ship) => boolean;

  constructor(private ctx: NavalContext, private ships: () => readonly Ship[]) {
    const ballMat = new THREE.MeshStandardNodeMaterial({ color: 0x151515, roughness: 0.4, metalness: 0.6 });
    this.mesh = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 8, 6), ballMat, MAX_BALLS);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    const dotMat = new THREE.MeshBasicNodeMaterial({ color: 0xffc04a, transparent: true, opacity: 0.9, depthWrite: false, fog: false });
    dotMat.mrtNode = keepGBuffer();
    this.arc = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 6, 4), dotMat, ARC_DOTS);
    this.arc.count = 0;
    this.arc.frustumCulled = false;
    this.arc.renderOrder = 5;
    this.ring = new THREE.Mesh(new THREE.TorusGeometry(1, 0.06, 4, 32).rotateX(Math.PI / 2), dotMat);
    this.ring.visible = false;
    this.ring.frustumCulled = false;
    for (let i = 0; i < MAX_BALLS; i++) {
      this.balls.push({ alive: false, pos: new THREE.Vector3(), prev: new THREE.Vector3(), vel: new THREE.Vector3(), owner: null as unknown as Ship, ammo: 'round', power: 0, life: 0, size: 0.14, target: null, assist: 0, aimOff: 0, whistled: false });
    }
    ctx.engine.scene.add(this.mesh, this.arc, this.ring);
  }

  /**
   * Fire one side, guns trained by `train` rad (+ = towards the bow). False if that side isn't loaded.
   * `target` + `assist` (0..1) steer the balls onto that ship (see the top of the file).
   */
  fireBroadside(ship: Ship, side: Side, elevation: number, train = 0, target: Aimable | null = null, assist = 0) {
    if (ship.reload[side] > 0 || !ship.alive || ship.surrendered) return false;
    const guns = ship.guns(side);
    if (!guns.length) return false;
    ship.reload[side] = ship.reloadTime;
    const order = guns.slice();
    // Ripple from bow to stern with a little jitter, like gun captains firing as their gun bears. The first gun goes
    // off at once, so the press feels instant.
    order.sort((a, b) => ship.model.kit.guns[b].pos.z - ship.model.kit.guns[a].pos.z);
    const lim = assist > 0 ? MAX_TRAIN_ASSIST : MAX_TRAIN;
    const tr = Math.max(-lim, Math.min(lim, train));
    const n = order.length;
    order.forEach((g, i) => {
      // Spread the hits along the target's hull, bow to stern; about one ball in eight flies wild.
      const aimOff = n > 1 ? 0.38 - (0.76 * i) / (n - 1) : 0;
      const a = assist > 0 && this.rng.chance(0.12) ? 0 : assist;
      this.pending.push({ ship, gun: g, t: i ? i * 0.075 + this.rng.next() * 0.04 : 0, elevation, train: tr, ammo: ship.ammo, target, assist: a, aimOff });
    });
    this.onFire?.(ship, side, elevation, train);
    return true;
  }

  /** Bow chasers: two forward guns trained on `target` (or dead ahead). False while reloading. */
  fireChaser(ship: Ship, target: Aimable | null, assist = 0) {
    if (ship.reload.bow > 0 || !ship.alive || ship.surrendered) return false;
    ship.reload.bow = CHASER_RELOAD;
    const kit = ship.model.kit;
    const zb = kit.design.L * 0.44;
    const y = kit.shape.deckY(zb) + 0.9;
    let train = 0, elev = 0.03;
    if (target) {
      const bearing = ship.bearingTo(target.position);
      // (aimHeight is above the target's position: aim for it.)
      train = Math.max(-CHASER_TRAIN, Math.min(CHASER_TRAIN, bearing));
      elev = this.elevationFor(Math.hypot(target.position.x - ship.position.x, target.position.z - ship.position.z), 1.5) ?? 0.2;
    }
    for (const sx of [0.55, -0.55]) {
      ship.worldPoint(_a.set(sx * Math.min(1, kit.design.B * 0.2), y, zb), this.bowPos);
      this.bowDir.set(Math.sin(ship.heading + train) * Math.cos(elev), Math.sin(elev), Math.cos(ship.heading + train) * Math.cos(elev));
      this.launch(ship, this.bowPos, this.bowDir, ship.ammo, 1, target, assist, sx * 0.1);
      this.emitGun(ship, this.bowPos, this.bowDir, true);
    }
    return true;
  }

  /** Muzzle world position + direction for a gun at an elevation, trained `train` rad towards the bow. */
  gunRay(ship: Ship, gun: number, elevation: number, pos: THREE.Vector3, dir: THREE.Vector3, train = 0) {
    const g = ship.model.kit.guns[gun];
    ship.worldPoint(g.muzzle, pos);
    dir.copy(g.dir).setY(0).normalize();
    // Train towards the bow: rotate the (port or starboard) beam direction towards +Z.
    if (train) dir.applyAxisAngle(_up, g.side > 0 ? -train : train);
    dir.y = Math.tan(elevation);
    dir.normalize().applyQuaternion(ship.quaternion);
    // Keep the shot's elevation relative to the horizon, not the rolling deck (gunners time the roll).
    const horiz = Math.hypot(dir.x, dir.z);
    dir.set((dir.x / horiz) * Math.cos(elevation), Math.sin(elevation), (dir.z / horiz) * Math.cos(elevation));
  }

  private fireGun(p: Pending) {
    const { ship, gun, elevation, ammo } = p;
    if (!ship.alive) return;
    this.gunRay(ship, gun, elevation, _a, _b, p.train);
    this.launch(ship, _a, _b, ammo, 1, p.target, p.assist, p.aimOff);
    ship.kick(gun);
    this.emitGun(ship, _a, _b, false);
  }

  /** Put one shot (or a spread of grape) in the air from `pos` along `dir`. */
  /** One gun from a fort or any other shooter: launch, flash, smoke and boom. */
  fireFrom(shooter: Shooter, pos: THREE.Vector3, dir: THREE.Vector3, target: Aimable | null, assist: number, scale = 1.2) {
    this.launch(shooter, pos, dir, 'round', 1, target, assist, this.rng.range(-0.3, 0.3));
    const { vfx, audio } = this.ctx;
    vfx.emit('muzzle', pos, { dir, scale });
    vfx.emit('cannonSmoke', pos, { dir, scale: scale * 1.1 });
    audio.play('cannon_fire', { pos, rate: 0.75 + this.rng.next() * 0.15, volume: 1 });
  }

  private launch(ship: Shooter, pos: THREE.Vector3, dir: THREE.Vector3, ammo: AmmoId, powerMul: number, target: Aimable | null, assist: number, aimOff: number) {
    const shipVel = ship.velocity(_c);
    const pellets = ammo === 'grape' ? 5 : 1;
    for (let k = 0; k < pellets; k++) {
      const ball = this.balls.find((b) => !b.alive);
      if (!ball) break;
      const spread = ammo === 'grape' ? 0.045 : 0.008;
      _d.copy(dir).add(_s.set(this.rng.gauss() * spread, this.rng.gauss() * spread * 0.6, this.rng.gauss() * spread)).normalize();
      ball.alive = true;
      ball.pos.copy(pos);
      ball.prev.copy(pos);
      ball.vel.copy(_d).multiplyScalar(MUZZLE_SPEED * (ammo === 'grape' ? 0.9 : 1)).add(shipVel);
      ball.owner = ship;
      ball.ammo = ammo;
      ball.power = (ammo === 'grape' ? 0.32 : 1) * 10 * ship.damageMul * powerMul;
      ball.life = 9;
      ball.size = ammo === 'grape' ? 0.07 : 0.14;
      ball.target = target;
      ball.assist = ammo === 'grape' && k > 1 ? 0 : assist;
      ball.aimOff = aimOff + (k ? this.rng.range(-0.15, 0.15) : 0);
      ball.whistled = false;
    }
  }

  private emitGun(ship: Ship, pos: THREE.Vector3, dir: THREE.Vector3, chaser: boolean) {
    const shipVel = ship.velocity(_c);
    const { vfx, audio } = this.ctx;
    const big = ship.arcade ? 1.35 : 1;
    vfx.emit('muzzle', pos, { dir, scale: (0.8 + ship.design.gun * 0.2) * big });
    vfx.emit('cannonSmoke', pos, { dir, velocity: shipVel, scale: 0.9 + ship.design.gun * 0.15 });
    audio.play('cannon_fire', { pos, rate: 0.82 + this.rng.next() * 0.2, volume: ship.arcade ? 1 : 0.9 });
    this.onShot?.({ ship, pos, dir, chaser });
  }

  /** Steer an assisted ball towards its spot on the target (see the top of the file). */
  private guide(b: Ball, dt: number) {
    const t = b.target!;
    if ((!t.alive && !t.sinking) || (t as { surrendered?: boolean }).surrendered) { b.target = null; return; }
    const L = t.aimLength;
    const hx = Math.sin(t.heading), hz = Math.cos(t.heading);
    const ax = t.position.x + hx * L * b.aimOff - b.pos.x;
    const az = t.position.z + hz * L * b.aimOff - b.pos.z;
    const hd = Math.hypot(ax, az);
    if (hd < 5) { b.target = null; return; }
    const vh = Math.hypot(b.vel.x, b.vel.z) || 1;
    const cx = b.vel.x / vh, cz = b.vel.z / vh, dx = ax / hd, dz = az / hd;
    // Out of the arc (more than ~55 degrees off): the ball flies on unguided and misses.
    if (cx * dx + cz * dz < 0.57) { b.target = null; return; }
    const k = Math.min(1, b.assist * 3 * dt);
    let nx = cx + (dx - cx) * k, nz = cz + (dz - cz) * k;
    const nl = Math.hypot(nx, nz) || 1;
    nx /= nl; nz /= nl;
    b.vel.x = nx * vh; b.vel.z = nz * vh;
    // Vertical: arrive at the wale, a little above the waterline.
    const tt = hd / vh;
    const aimY = t.position.y + t.aimHeight;
    const pred = b.pos.y + b.vel.y * tt - 0.5 * G * tt * tt;
    b.vel.y += clamp(((aimY - pred) / Math.max(0.25, tt)) * k, -6, 6);
  }

  fixed(dt: number) {
    for (let i = this.pending.length - 1; i >= 0; i--) {
      const p = this.pending[i];
      p.t -= dt;
      if (p.t <= 0) { this.fireGun(p); this.pending.splice(i, 1); }
    }
    const ships = this.ships();
    const { ocean, islands, vfx, audio } = this.ctx;
    for (const b of this.balls) {
      if (!b.alive) continue;
      b.prev.copy(b.pos);
      if (b.target && b.assist > 0) this.guide(b, dt);
      const sp = b.vel.length();
      b.vel.y -= G * dt;
      b.vel.multiplyScalar(Math.max(0, 1 - DRAG[b.ammo] * sp * dt));
      b.pos.addScaledVector(b.vel, dt);
      b.life -= dt;
      let done = b.life <= 0;
      const lis = this.listener;
      if (!b.whistled && lis && lis.faction !== b.owner.faction && b.pos.distanceToSquared(lis.position) < 900 && b.vel.y < 5) {
        // A shot that only just misses screams overhead.
        b.whistled = true;
        audio.play('cannonball_whistle', { pos: b.pos, volume: 0.9 });
      }
      if (!done) {
        for (const s of ships) {
          if (s === b.owner || s.sunk || s.faction === b.owner.faction) continue;
          if (this.testShip(b, s)) { done = true; break; }
        }
      }
      if (!done) {
        for (const t of this.targets) {
          if (!t.alive || t.faction === b.owner.faction || !t.contains(b.pos)) continue;
          done = true;
          const crit = b.owner.arcade && this.rng.chance(0.15);
          const damage = t.hit(b.pos, b.power * (crit ? 2 : 1), b.owner, crit);
          this.onTargetHit?.({ target: t, shooter: b.owner, damage, zone: 'hull', point: b.pos.clone(), crit });
          break;
        }
      }
      if (!done) {
        const h = ocean.heightAt(b.pos.x, b.pos.z);
        if (b.pos.y < h) {
          done = true;
          _a.set(b.pos.x, h, b.pos.z);
          vfx.emit('splash', _a, { scale: b.ammo === 'grape' ? 0.35 : 1 });
          ocean.addImpact?.(_a.x, _a.z, b.ammo === 'grape' ? 0.2 : 0.6);
          if (b.ammo !== 'grape' || this.rng.chance(0.2)) audio.play('splash_small', { pos: _a, volume: 0.7, rate: 0.9 + this.rng.next() * 0.3 });
        } else if (b.pos.y < 40 && islands.groundHeight(b.pos.x, b.pos.z) > b.pos.y) {
          done = true;
          vfx.emit('dirt', b.pos, { scale: 1 });
        }
      }
      if (done) b.alive = false;
    }
  }

  private table(kit: ShipKit): HullTable {
    let t = this.tables.get(kit);
    if (t) return t;
    const { shape, design } = kit;
    const nz = 28, ny = 10;
    const z0 = shape.zOf(0, 1) - 0.5, z1 = shape.zOf(1, 1) + 0.5;
    const y0 = -design.D, y1 = shape.sheerMid + design.bowRise + 4;
    const hw = new Float32Array(nz * ny), top = new Float32Array(nz);
    for (let i = 0; i < nz; i++) {
      const z = z0 + ((z1 - z0) * i) / (nz - 1);
      top[i] = shape.sheerY(z) + 0.3;
      for (let j = 0; j < ny; j++) {
        const y = y0 + ((y1 - y0) * j) / (ny - 1);
        const [u] = shape.solve(z, Math.min(y, top[i]));
        hw[i * ny + j] = u <= 0.001 || u >= 0.999 ? 0.15 : shape.halfWidthAt(z, Math.min(y, top[i])) + 0.15;
      }
    }
    t = { z0, dz: (z1 - z0) / (nz - 1), y0, dy: (y1 - y0) / (ny - 1), nz, ny, hw, top };
    this.tables.set(kit, t);
    return t;
  }

  /** Is a ship-space point inside the hull volume? */
  private insideHull(t: HullTable, p: THREE.Vector3) {
    const fi = (p.z - t.z0) / t.dz;
    if (fi < 0 || fi > t.nz - 1) return false;
    const i = Math.min(t.nz - 2, Math.floor(fi)), fz = fi - i;
    const top = t.top[i] * (1 - fz) + t.top[i + 1] * fz;
    if (p.y < t.y0 || p.y > top) return false;
    const fj = Math.min(t.ny - 1.001, (p.y - t.y0) / t.dy);
    const j = Math.floor(fj), fy = fj - j;
    const h0 = t.hw[i * t.ny + j] * (1 - fy) + t.hw[i * t.ny + j + 1] * fy;
    const h1 = t.hw[(i + 1) * t.ny + j] * (1 - fy) + t.hw[(i + 1) * t.ny + j + 1] * fy;
    return Math.abs(p.x) <= h0 * (1 - fz) + h1 * fz;
  }

  private testShip(b: Ball, s: Ship) {
    const kit = s.model.kit;
    const L = kit.design.L;
    const c = s.position;
    const rr = L * 0.6 + kit.top;
    if (b.pos.distanceToSquared(c) > rr * rr) return false;
    _qi.copy(s.quaternion).invert();
    _a.copy(b.prev).sub(c).applyQuaternion(_qi);
    _b.copy(b.pos).sub(c).applyQuaternion(_qi);
    const t = this.table(kit);
    const deck = kit.shape.deckY(0);
    for (let k = 1; k <= 6; k++) {
      _c.lerpVectors(_a, _b, k / 6);
      let zone: 'hull' | 'rig' | null = null;
      if (this.insideHull(t, _c)) zone = 'hull';
      else if (_c.y > deck + 1.8 && _c.y < kit.top && Math.abs(_c.x) < kit.yardHalf && Math.abs(_c.z) < L * 0.5) {
        // Canvas and rigging: many shots pass clean through; chain shot is made to tangle.
        if (this.rng.chance(b.ammo === 'chain' ? 0.5 : 0.08)) zone = 'rig';
      }
      if (!zone) continue;
      _d.copy(_c).applyQuaternion(s.quaternion).add(c);
      // Co-op: balls that may not really hurt (another captain's copy) only show splinters.
      const real = !(b.owner instanceof Ship) || (this.canDamage?.(b.owner, s) ?? true);
      // The player's hits sometimes find the magazine or a gun deck: double damage and a fireball.
      const crit = real && b.owner.arcade && zone === 'hull' && this.rng.chance(0.15);
      const damage = s.hit(_c, _d, real ? b.ammo : 'round', real ? b.power * (crit ? 2 : 1) : 0, zone, b.owner, crit);
      if (crit) this.ctx.vfx.emit('explosion', _d, { scale: 0.7 });
      this.onHit?.({ target: s, shooter: b.owner, damage, zone, point: _d, crit, ammo: b.ammo, power: b.power, local: _c, cosmetic: !real });
      return true;
    }
    return false;
  }

  /** Elevation (rad) to hit a point at horizontal distance `dist` and height difference `dy` (simulated with drag). */
  elevationFor(dist: number, dy: number, ammo: AmmoId = 'round'): number | null {
    let lo = -0.05, hi = 0.35;
    if (this.rangeAt(hi, dy, ammo) < dist) return null;
    for (let i = 0; i < 18; i++) {
      const mid = (lo + hi) / 2;
      if (this.rangeAt(mid, dy, ammo) < dist) lo = mid; else hi = mid;
    }
    return (lo + hi) / 2;
  }

  /** Time of flight to a distance (approx, for leading a moving target). */
  flightTime(dist: number) { return dist / (MUZZLE_SPEED * 0.9); }

  private rangeAt(elev: number, dy: number, ammo: AmmoId) {
    let x = 0, y = 0, vx = Math.cos(elev) * MUZZLE_SPEED, vy = Math.sin(elev) * MUZZLE_SPEED;
    const dt = 1 / 30;
    for (let i = 0; i < 400; i++) {
      const sp = Math.hypot(vx, vy);
      vy -= G * dt;
      const k = Math.max(0, 1 - DRAG[ammo] * sp * dt);
      vx *= k; vy *= k;
      x += vx * dt; y += vy * dt;
      if (y < dy && vy < 0) return x;
    }
    return x;
  }

  /** Show the predicted arc for a side (from its middle gun). */
  showArc(ship: Ship, side: Side, elevation: number, train = 0) {
    const guns = ship.guns(side);
    if (!guns.length) { this.hideArc(); return; }
    const lim = ship.arcade ? MAX_TRAIN_ASSIST : MAX_TRAIN;
    this.gunRay(ship, guns[Math.floor(guns.length / 2)], elevation, _a, _b, Math.max(-lim, Math.min(lim, train)));
    const v = _b.multiplyScalar(MUZZLE_SPEED).add(ship.velocity(_c));
    const p = _a.clone();
    const cam = this.ctx.engine.camera.position;
    const dt = 0.055;
    let n = 0;
    const drag = DRAG[ship.ammo];
    const step = 2;
    for (let i = 0; i < 400 && n < ARC_DOTS; i++) {
      const sp = v.length();
      v.y -= G * dt;
      v.multiplyScalar(Math.max(0, 1 - drag * sp * dt));
      p.addScaledVector(v, dt);
      const h = this.ctx.ocean.heightAt(p.x, p.z);
      if (p.y < h) {
        this.ring.visible = true;
        this.ring.position.set(p.x, h + 0.15, p.z);
        this.ring.scale.setScalar(2.5 + p.distanceTo(_a) * 0.012);
        break;
      }
      if (i % step !== 0) continue;
      const s = Math.max(0.2, p.distanceTo(cam) * 0.0055);
      _m.compose(p, _q0, _s.set(s, s, s));
      this.arc.setMatrixAt(n++, _m);
    }
    this.arc.count = n;
    this.arc.instanceMatrix.needsUpdate = true;
  }

  hideArc() {
    this.arc.count = 0;
    this.ring.visible = false;
  }

  update(_dt: number, alpha: number) {
    let n = 0;
    for (const b of this.balls) {
      if (!b.alive) continue;
      _a.lerpVectors(b.prev, b.pos, alpha);
      const s = b.size * 1.6;
      _m.compose(_a, _q0, _s.set(s, s, s));
      this.mesh.setMatrixAt(n++, _m);
    }
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  /** Balls currently in flight (robot tests). */
  get inFlight() { return this.balls.reduce((a, b) => a + (b.alive ? 1 : 0), 0); }

  dispose() {
    this.mesh.removeFromParent();
    this.arc.removeFromParent();
    this.ring.removeFromParent();
    this.mesh.dispose();
    this.arc.dispose();
  }
}
