/**
 * Broadsides and cannonballs. Guns fire in a quick ripple down the side; balls fly under gravity + air drag, drawn as
 * instanced spheres, and are tested every step against each ship's hull (a half-breadth table) and rig volume.
 * Also draws the dotted arc preview (with a ring where the shot lands) while the player aims.
 */
import * as THREE from 'three/webgpu';
import { Rng } from '../core/math';
import type { AmmoId } from '../story/data';
import type { NavalContext, Ship, Side } from './ship';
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
  owner: Ship;
  ammo: AmmoId;
  power: number;
  life: number;
  size: number;
}

interface Pending { ship: Ship; gun: number; t: number; elevation: number; train: number; ammo: AmmoId }

/** Guns can be trained (turned in their ports) this far fore or aft (rad). */
export const MAX_TRAIN = 0.26;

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
  target: Ship; shooter: Ship; damage: number; zone: 'hull' | 'rig'; point: THREE.Vector3;
  /** Co-op: the ball's ammo and power, where it struck in the target's own space, and whether it was for show only. */
  ammo?: AmmoId; power?: number; local?: THREE.Vector3; cosmetic?: boolean;
}

export class Gunnery {
  private balls: Ball[] = [];
  private pending: Pending[] = [];
  private readonly mesh: THREE.InstancedMesh;
  private readonly arc: THREE.InstancedMesh;
  private readonly ring: THREE.Mesh;
  private readonly tables = new Map<ShipKit, HullTable>();
  private readonly rng = new Rng('gunnery');
  onHit?: (h: HitInfo) => void;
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
      this.balls.push({ alive: false, pos: new THREE.Vector3(), prev: new THREE.Vector3(), vel: new THREE.Vector3(), owner: null as unknown as Ship, ammo: 'round', power: 0, life: 0, size: 0.14 });
    }
    ctx.engine.scene.add(this.mesh, this.arc, this.ring);
  }

  /** Fire one side, guns trained by `train` rad (+ = towards the bow). False if that side isn't loaded. */
  fireBroadside(ship: Ship, side: Side, elevation: number, train = 0) {
    if (ship.reload[side] > 0 || !ship.alive || ship.surrendered) return false;
    const guns = ship.guns(side);
    if (!guns.length) return false;
    ship.reload[side] = ship.reloadTime;
    const order = guns.slice();
    // Ripple from bow to stern with a little jitter, like gun captains firing as their gun bears.
    order.sort((a, b) => ship.model.kit.guns[b].pos.z - ship.model.kit.guns[a].pos.z);
    order.forEach((g, i) => this.pending.push({ ship, gun: g, t: i * 0.085 + this.rng.next() * 0.05, elevation, train: Math.max(-MAX_TRAIN, Math.min(MAX_TRAIN, train)), ammo: ship.ammo }));
    this.onFire?.(ship, side, elevation, train);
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
    const shipVel = ship.velocity(_c);
    const pellets = ammo === 'grape' ? 5 : 1;
    for (let k = 0; k < pellets; k++) {
      const ball = this.balls.find((b) => !b.alive);
      if (!ball) break;
      const spread = ammo === 'grape' ? 0.045 : 0.008;
      _d.copy(_b).add(_s.set(this.rng.gauss() * spread, this.rng.gauss() * spread * 0.6, this.rng.gauss() * spread)).normalize();
      ball.alive = true;
      ball.pos.copy(_a);
      ball.prev.copy(_a);
      ball.vel.copy(_d).multiplyScalar(MUZZLE_SPEED * (ammo === 'grape' ? 0.9 : 1)).add(shipVel);
      ball.owner = ship;
      ball.ammo = ammo;
      ball.power = (ammo === 'grape' ? 0.32 : 1) * 10 * ship.damageMul;
      ball.life = 9;
      ball.size = ammo === 'grape' ? 0.07 : 0.14;
    }
    ship.kick(gun);
    const { vfx, audio } = this.ctx;
    vfx.emit('muzzle', _a, { dir: _b, scale: 0.8 + ship.design.gun * 0.2 });
    vfx.emit('cannonSmoke', _a, { dir: _b, velocity: shipVel, scale: 0.9 + ship.design.gun * 0.15 });
    audio.play('cannon_fire', { pos: _a, rate: 0.88 + this.rng.next() * 0.2, volume: 0.9 });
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
      const sp = b.vel.length();
      b.vel.y -= G * dt;
      b.vel.multiplyScalar(Math.max(0, 1 - DRAG[b.ammo] * sp * dt));
      b.pos.addScaledVector(b.vel, dt);
      b.life -= dt;
      let done = b.life <= 0;
      if (!done) {
        for (const s of ships) {
          if (s === b.owner || s.sunk) continue;
          if (this.testShip(b, s)) { done = true; break; }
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
      const real = this.canDamage?.(b.owner, s) ?? true;
      const damage = s.hit(_c, _d, real ? b.ammo : 'round', real ? b.power : 0, zone);
      this.onHit?.({ target: s, shooter: b.owner, damage, zone, point: _d, ammo: b.ammo, power: b.power, local: _c, cosmetic: !real });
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
    this.gunRay(ship, guns[Math.floor(guns.length / 2)], elevation, _a, _b, Math.max(-MAX_TRAIN, Math.min(MAX_TRAIN, train)));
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
