/**
 * Enemy captains. Navy patrols and rival pirates hunt the player; merchants run. A captain:
 *   - patrols waypoints round its home, spots the player by range (navy range grows with notoriety)
 *   - engages by sailing to lay a broadside on the target at its preferred range (80..250 m by class) and fires when
 *     the guns bear, leading the target; keeps clear of the wind's eye, of shoals and of other ships
 *   - flees when badly hurt (merchants always), surrenders when beaten
 * Difficulty `level` (1..5) sharpens aim, spotting and nerve.
 */
import * as THREE from 'three/webgpu';
import { angleDiff, clamp, Rng } from '../core/math';
import { MAX_TRAIN, type Gunnery } from './gunnery';
import type { NavalContext, Ship, Side } from './ship';

export type AIState = 'patrol' | 'engage' | 'flee' | 'surrender';

const RANGE: Record<string, number> = { sloop: 95, brigantine: 115, frigate: 150, galleon: 175, manowar: 200 };
const _p = new THREE.Vector3();
const _v = new THREE.Vector3();

export class ShipAI {
  state: AIState = 'patrol';
  private waypoints: THREE.Vector3[] = [];
  private wp = 0;
  private think = 0;
  private desired = 0;
  private readonly rng: Rng;
  private fireCheck = 0;
  private tack = 0;

  constructor(readonly ship: Ship, home: THREE.Vector3, private ctx: NavalContext, private gunnery: Gunnery) {
    this.rng = new Rng(ship.id * 131);
    const r = 180 + this.rng.next() * 160;
    const a0 = this.rng.next() * Math.PI * 2;
    for (let i = 0; i < 4; i++) {
      const a = a0 + (i / 4) * Math.PI * 2;
      this.waypoints.push(new THREE.Vector3(home.x + Math.sin(a) * r, 0, home.z + Math.cos(a) * r));
    }
    this.desired = ship.heading;
    ship.sailLevel = 2;
  }

  /** `target` = the player's ship (or null), `notoriety` 0..100, `others` every ship for avoidance. */
  fixed(dt: number, target: Ship | null, notoriety: number, others: readonly Ship[]) {
    const s = this.ship;
    if (!s.alive) return;
    if (s.surrendered) { this.state = 'surrender'; s.rudder = 0; return; }
    const lvl = s.level;
    const merchant = s.faction === 'merchant';
    const dist = target && target.alive ? target.position.distanceTo(s.position) : Infinity;

    // Surrender when beaten (merchants sooner), but never while far from the enemy.
    const beaten = s.hull < s.maxHull * (merchant ? 0.45 : 0.18 - lvl * 0.015) || s.crew < s.maxCrew * 0.15 || s.sails < 0.05;
    if (beaten && dist < 320) {
      s.surrendered = true;
      s.sailLevel = 0;
      s.model.pose.white = 1;
      this.state = 'surrender';
      return;
    }

    this.think -= dt;
    if (this.think <= 0) {
      this.think = 0.25;
      const detect = merchant ? 260 : s.faction === 'navy' ? 260 + notoriety * 3 + lvl * 30 : 320 + lvl * 30;
      const hurt = s.hull < s.maxHull * (0.32 - lvl * 0.03);
      if (target && target.alive && !target.surrendered) {
        if (merchant && dist < detect) this.state = 'flee';
        else if (!merchant && hurt && dist < detect * 1.5) this.state = 'flee';
        else if (!merchant && dist < detect) this.state = 'engage';
        else if (dist > detect * 1.8) this.state = 'patrol';
      } else this.state = 'patrol';
      this.desired = this.plan(target, dist);
      this.desired = this.avoid(this.desired, others);
    }

    // Steer: rudder from the heading error (+rudder turns to starboard, i.e. yaw decreases).
    const err = angleDiff(s.heading, this.desired);
    s.rudder = clamp(-err * 2.2, -1, 1);

    // Guns.
    this.fireCheck -= dt;
    if (this.state === 'engage' && target && this.fireCheck <= 0) {
      this.fireCheck = 0.2;
      this.tryFire(target, dist);
    }
  }

  private plan(target: Ship | null, dist: number): number {
    const s = this.ship;
    const wd = this.ctx.env.windDir;
    const upwind = Math.atan2(-wd.x, -wd.y);
    // Stay out of the wind's eye, holding one tack until the wanted course is clear of it (no dithering).
    const clearOfIrons = (h: number) => {
      const off = angleDiff(upwind, h);
      if (Math.abs(off) >= 1.0) { this.tack = 0; return h; }
      if (!this.tack) this.tack = Math.sign(off || 1);
      return upwind + this.tack * 1.0;
    };
    if (this.state === 'patrol' || !target) {
      s.sailLevel = 2;
      const w = this.waypoints[this.wp];
      if (w.distanceTo(s.position) < 50) this.wp = (this.wp + 1) % this.waypoints.length;
      return clearOfIrons(Math.atan2(w.x - s.position.x, w.z - s.position.z));
    }
    const bearing = Math.atan2(target.position.x - s.position.x, target.position.z - s.position.z);
    if (this.state === 'flee') {
      s.sailLevel = 3;
      return clearOfIrons(bearing + Math.PI);
    }
    // Engage: lie broadside-on, closing or opening the range as needed.
    const R = clamp(RANGE[s.cls] ?? 140, 80, 250);
    const rel = angleDiff(s.heading, bearing); // + target to port
    const side = Math.sign(rel || 1);
    const rangeErr = clamp((dist - R) / 120, -1, 1);
    // Heading = perpendicular to the line, turned in by up to ~50 degrees to close, or out to open.
    let h = bearing - side * (Math.PI / 2 - rangeErr * 0.85);
    if (dist > R * 2.2) h = bearing - side * 0.35;
    s.sailLevel = dist > R * 1.8 ? 3 : dist > R * 1.15 ? 2 : 1;
    const h2 = clearOfIrons(h);
    if (Math.abs(angleDiff(h, h2)) > 0.6) {
      // The broadside heading points into the wind: take the other side instead.
      h = clearOfIrons(bearing + side * (Math.PI / 2 - rangeErr * 0.85));
    } else h = h2;
    return h;
  }

  /** Look ahead along a heading for shoals and ships; swing away from whatever is there. */
  private avoid(h: number, others: readonly Ship[]): number {
    const s = this.ship;
    const L = s.design.L;
    const look = 50 + Math.abs(s.speed) * 7;
    const blocked = (hh: number) => {
      for (const f of [0.5, 1]) {
        _p.set(s.position.x + Math.sin(hh) * look * f, 0, s.position.z + Math.cos(hh) * look * f);
        if (this.ctx.islands.depthAt(_p.x, _p.z) < s.design.D * 2.2) return true;
      }
      for (const o of others) {
        if (o === s || o.sunk) continue;
        const rr = (L + o.design.L) * 0.6 + 8;
        _v.subVectors(o.position, s.position);
        const d = _v.length();
        if (d > look + rr) continue;
        const a = Math.abs(angleDiff(hh, Math.atan2(_v.x, _v.z)));
        if (a < Math.atan2(rr, Math.max(d, 1)) + 0.15 && d < look + rr) return true;
      }
      return false;
    };
    if (!blocked(h)) return h;
    for (const off of [0.4, -0.4, 0.8, -0.8, 1.3, -1.3, 2, -2]) if (!blocked(h + off)) return h + off;
    return h + Math.PI * 0.5;
  }

  private tryFire(target: Ship, dist: number) {
    const s = this.ship;
    if (dist < 25 || dist > 340) return;
    const lvl = s.level;
    for (const side of ['left', 'right'] as Side[]) {
      if (s.reload[side] > 0) continue;
      // Lead the target by its velocity over the flight time.
      const t = this.gunnery.flightTime(dist);
      target.velocity(_v);
      _p.copy(target.position).addScaledVector(_v, t * (0.6 + lvl * 0.08));
      const bearing = s.bearingTo(_p);
      const want = side === 'left' ? Math.PI / 2 : -Math.PI / 2;
      const train = angleDiff(want, bearing) * (side === 'left' ? -1 : 1);
      if (Math.abs(train) > MAX_TRAIN + 0.05 + lvl * 0.02) continue;
      const d = Math.hypot(_p.x - s.position.x, _p.z - s.position.z);
      const elev = this.gunnery.elevationFor(d, 1.5);
      if (elev === null) continue;
      const err = (0.06 - lvl * 0.01) * this.rng.gauss() * 0.5;
      this.gunnery.fireBroadside(s, side, clamp(elev + err + 0.004, -0.02, 0.3), train + this.rng.gauss() * (0.03 - lvl * 0.004));
    }
  }
}
