/**
 * Captains. Navy patrols and rival pirates hunt their enemies (the player, each other); merchants run; the player's
 * allies sail in formation and join the player's fight. A fighting captain:
 *   - picks the nearest hostile ship (navy prefer the player; allies take the player's target), and keeps it a while
 *   - flies a manoeuvre for 7..13 s, then another: lay alongside at close range, cross the enemy's stern to rake her,
 *     or circle her; fires each side (and the bow chasers) as the guns bear, leading the target
 *   - keeps clear of the wind's eye, of shoals and of other ships
 *   - flees when badly hurt (merchants always), surrenders when beaten (unless she means to go down fighting)
 * Difficulty `level` (1..5) sharpens aim, spotting and nerve.
 */
import * as THREE from 'three/webgpu';
import { angleDiff, clamp, Rng } from '../core/math';
import { MAX_TRAIN, type Gunnery } from './gunnery';
import type { NavalContext, Ship, Side } from './ship';

export type AIState = 'patrol' | 'engage' | 'flee' | 'surrender' | 'escort';
type Manoeuvre = 'alongside' | 'rake' | 'circle';

/** Close range: they lay alongside, so the broadsides are short and brutal. */
const RANGE: Record<string, number> = { sloop: 70, brigantine: 85, frigate: 105, galleon: 125, manowar: 140 };
const _p = new THREE.Vector3();
const _v = new THREE.Vector3();

/** Who fights whom. Merchants only run from the player's side; a rival pirate under truce leaves the player alone. */
export function hostile(a: Ship, b: Ship) {
  if (a === b || a.faction === b.faction) return false;
  if (a.faction === 'merchant' || b.faction === 'merchant') return a.faction === 'player' || b.faction === 'player';
  if (a.faction === 'pirate' && b.faction === 'player') return !a.truce;
  if (b.faction === 'pirate' && a.faction === 'player') return !b.truce;
  return true;
}

export class ShipAI {
  state: AIState = 'patrol';
  /** The ship being fought. */
  target: Ship | null = null;
  /** Allies: the ship to escort (the player's) and the formation slot in its frame (x to port, z ahead). */
  leader: Ship | null = null;
  readonly slot = new THREE.Vector3();
  /** Allies: the ship the leader is fighting (set by the naval system). */
  focus: Ship | null = null;
  /** Extra spotting range (battles: the two sides already see each other). */
  alert = 0;
  private waypoints: THREE.Vector3[] = [];
  private wp = 0;
  private think = 0;
  private desired = 0;
  private readonly rng: Rng;
  private fireCheck = 0;
  private tack = 0;
  private man: Manoeuvre = 'alongside';
  private manT = 0;
  private pickT = 0;
  /** Hull fraction at which this captain strikes; 0 = goes down fighting. */
  nerve: number;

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
    this.nerve = ship.faction === 'merchant' ? 0.45 : this.rng.chance(0.3) ? 0 : this.rng.range(0.14, 0.26) - ship.level * 0.015;
  }

  /** `player` = the player's ship (or null), `notoriety` 0..100, `others` every ship (targets and avoidance). */
  fixed(dt: number, player: Ship | null, notoriety: number, others: readonly Ship[]) {
    const s = this.ship;
    if (!s.alive) return;
    if (s.surrendered) { this.state = 'surrender'; s.rudder = 0; return; }
    const lvl = s.level;
    const merchant = s.faction === 'merchant';
    const t = this.target;
    const dist = t && t.alive ? t.position.distanceTo(s.position) : Infinity;

    // Surrender when beaten, but never while far from the enemy.
    // The player's figurehead (crew morale) makes her enemies strike sooner.
    const awe = t && t.faction === 'player' && player ? player.morale : 1;
    const beaten = (this.nerve > 0 && s.hull < s.maxHull * this.nerve * awe) || s.crew < s.maxCrew * 0.12 || s.sails < 0.04;
    if (beaten && s.faction !== 'player' && dist < 350) {
      s.surrendered = true;
      s.sailLevel = 0;
      s.model.pose.white = 1;
      this.state = 'surrender';
      return;
    }

    this.think -= dt;
    this.pickT -= dt;
    this.manT -= dt;
    if (this.think <= 0) {
      this.think = 0.25;
      if (this.pickT <= 0 || !this.valid(this.target)) { this.pickT = 1.5; this.target = this.pick(player, notoriety, others); }
      const tg = this.target;
      const d = tg ? tg.position.distanceTo(s.position) : Infinity;
      const hurt = !merchant && s.faction !== 'player' && s.hull < s.maxHull * (0.3 - lvl * 0.03) && this.nerve > 0;
      if (tg && merchant) this.state = 'flee';
      else if (tg && hurt) this.state = 'flee';
      else if (tg) this.state = 'engage';
      else this.state = this.leader?.alive ? 'escort' : 'patrol';
      if (this.manT <= 0) {
        this.manT = this.rng.range(7, 13);
        const r = this.rng.next();
        this.man = r < 0.4 ? 'alongside' : r < 0.7 ? 'rake' : 'circle';
      }
      this.desired = this.avoid(this.plan(tg, d), others);
    }

    // Steer: rudder from the heading error (+rudder turns to starboard, i.e. yaw decreases).
    const err = angleDiff(s.heading, this.desired);
    s.rudder = clamp(-err * 2.2, -1, 1);

    // Guns.
    this.fireCheck -= dt;
    if (this.state === 'engage' && this.target && this.fireCheck <= 0) {
      this.fireCheck = 0.2;
      this.tryFire(this.target, dist);
    }
  }

  private valid(o: Ship | null): o is Ship {
    return !!o && o.alive && !o.surrendered && hostile(this.ship, o);
  }

  /** The hostile ship to fight (or null): nearest in range, preferring the current one, the player (navy) and the focus (allies). */
  private pick(player: Ship | null, notoriety: number, others: readonly Ship[]): Ship | null {
    const s = this.ship;
    const lvl = s.level;
    if (this.leader && this.valid(this.focus)) return this.focus;
    const from = this.leader?.alive ? this.leader.position : s.position;
    let best: Ship | null = null, bestScore = Infinity;
    for (const o of others) {
      if (!this.valid(o)) continue;
      // Merchants never start fights; allies only fight what threatens the leader.
      if (s.faction === 'merchant' && o.faction !== 'player') continue;
      const isPlayer = o === player;
      const detect = this.leader ? 380
        : s.faction === 'merchant' ? 260
        : isPlayer && s.faction === 'navy' ? 260 + notoriety * 3 + lvl * 30
        : 340 + lvl * 30;
      const d = o.position.distanceTo(from);
      if (d > detect + this.alert + (o === this.target ? 200 : 0)) continue;
      const score = d - (o === this.target ? 80 : 0) - (isPlayer ? 60 : 0) - (o.lastAttacker === s ? 40 : 0);
      if (score < bestScore) { bestScore = score; best = o; }
    }
    return best;
  }

  private plan(target: Ship | null, dist: number): number {
    const s = this.ship;
    const wd = this.ctx.env.windDir;
    const upwind = Math.atan2(-wd.x, -wd.y);
    // Stay out of the wind's eye, holding one tack until the wanted course is clear of it (no dithering).
    const clearOfIrons = (h: number) => {
      if (s.allWeather) return h;
      const off = angleDiff(upwind, h);
      if (Math.abs(off) >= 1.0) { this.tack = 0; return h; }
      if (!this.tack) this.tack = Math.sign(off || 1);
      return upwind + this.tack * 1.0;
    };
    if (this.state === 'escort' && this.leader) return this.escort(this.leader, clearOfIrons);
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
    const R = RANGE[s.cls] ?? 100;
    if (dist > R * 2.6) {
      // Close the range under full sail, angled a little so the guns come to bear early.
      s.sailLevel = 3;
      const rel = angleDiff(s.heading, bearing);
      return clearOfIrons(bearing - Math.sign(rel || 1) * 0.3);
    }
    if (this.man === 'rake') {
      // Cross her stern: steer for a point astern of her; the guns bear down her length as we pass.
      const th = target.heading;
      const back = target.design.L * 0.5 + 30;
      _p.set(target.position.x - Math.sin(th) * back, 0, target.position.z - Math.cos(th) * back);
      s.sailLevel = 3;
      if (_p.distanceTo(s.position) < 35) this.manT = Math.min(this.manT, 0.5);
      return clearOfIrons(Math.atan2(_p.x - s.position.x, _p.z - s.position.z));
    }
    const rel = angleDiff(s.heading, bearing); // + target to port
    const side = Math.sign(rel || 1);
    if (this.man === 'circle') {
      s.sailLevel = 3;
      const rangeErr = clamp((dist - R * 1.1) / 80, -1, 1);
      return clearOfIrons(bearing - side * (Math.PI / 2 - rangeErr * 0.6));
    }
    // Alongside: broadside-on, closing or opening the range as needed; match her speed when there.
    const rangeErr = clamp((dist - R) / 90, -1, 1);
    let h = bearing - side * (Math.PI / 2 - rangeErr * 0.85);
    s.sailLevel = dist > R * 1.6 ? 3 : dist > R * 1.1 ? 2 : Math.abs(target.speed) > 6 ? 2 : 1;
    const h2 = clearOfIrons(h);
    if (Math.abs(angleDiff(h, h2)) > 0.6) {
      // The broadside heading points into the wind: take the other side instead.
      h = clearOfIrons(bearing + side * (Math.PI / 2 - rangeErr * 0.85));
    } else h = h2;
    return h;
  }

  /** Keep station on the leader: steer for the slot, then match her heading; sail harder when dropping astern. */
  private escort(leader: Ship, clearOfIrons: (h: number) => number) {
    const s = this.ship;
    const lh = leader.heading;
    const c = Math.cos(lh), n = Math.sin(lh);
    // Slot in the leader's frame: x to port, z ahead.
    _p.set(leader.position.x + this.slot.x * c + this.slot.z * n, 0, leader.position.z - this.slot.x * n + this.slot.z * c);
    // Aim a little ahead of the slot so the ship doesn't chase its own tail.
    _p.x += n * Math.max(10, leader.speed * 2.5);
    _p.z += c * Math.max(10, leader.speed * 2.5);
    const dx = _p.x - s.position.x, dz = _p.z - s.position.z;
    const d = Math.hypot(dx, dz);
    const ahead = dx * Math.sin(s.heading) + dz * Math.cos(s.heading);
    s.sailLevel = ahead > 40 ? 3 : ahead > 5 ? 2 : leader.speed > 3 ? 1 : 0;
    if (leader.speed < 2 && d < 40) s.sailLevel = 0;
    return clearOfIrons(d < 15 ? lh : Math.atan2(dx, dz));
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
    if (dist < 20 || dist > 340) return;
    const lvl = s.level;
    // AI-on-AI shots are helped along so the battles around the player resolve in a minute or two; shots at the
    // player's side are honest (the player should win by pressing buttons).
    const assist = target.faction === 'player' ? (s.faction === 'player' ? 0 : 0.05 + lvl * 0.03) : 0.45;
    const t = this.gunnery.flightTime(dist);
    target.velocity(_v);
    _p.copy(target.position).addScaledVector(_v, t * (0.6 + lvl * 0.08));
    const bearing = s.bearingTo(_p);
    for (const side of ['left', 'right'] as Side[]) {
      if (s.reload[side] > 0) continue;
      // Lead the target by its velocity over the flight time.
      const want = side === 'left' ? Math.PI / 2 : -Math.PI / 2;
      const train = angleDiff(want, bearing) * (side === 'left' ? -1 : 1);
      if (Math.abs(train) > MAX_TRAIN + 0.05 + lvl * 0.02) continue;
      const d = Math.hypot(_p.x - s.position.x, _p.z - s.position.z);
      const elev = this.gunnery.elevationFor(d, 1.5);
      if (elev === null) continue;
      const err = (0.06 - lvl * 0.01) * this.rng.gauss() * 0.5;
      this.gunnery.fireBroadside(s, side, clamp(elev + err + 0.004, -0.02, 0.3), train + this.rng.gauss() * (0.03 - lvl * 0.004), target, assist);
    }
    // Chasers when she's ahead of us.
    if (s.reload.bow <= 0 && Math.abs(bearing) < 0.5 && dist < 260) this.gunnery.fireChaser(s, target, assist);
  }
}
