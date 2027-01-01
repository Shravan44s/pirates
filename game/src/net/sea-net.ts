/**
 * Co-op at sea.
 *   - Each captain owns their own ship and its hull: partners' ships are real Ship models driven by their state (no AI,
 *     faction 'player'), with a name tag. Enemy captains hunt them too (naval.allies).
 *   - The host owns the AI ships: it sends them 10 times a second. Guests keep AI-less copies (naval.spawn ai:false).
 *   - Broadsides are replayed everywhere so everyone sees every shot. Which ball may really hurt (gunnery.canDamage):
 *       our own ship: hurt by enemy fire only (we own our hull);
 *       a host ship: hurt only on the host, by the host's own balls or by guests' hit reports;
 *       everything else only shows splinters.
 *     A guest's ball that strikes a copy reports the hit (ship, point, ammo, power); the host applies it with the same
 *     damage model (Ship.hit), so a guest's shot counts exactly as if fired on the host.
 *   - When a host ship starts to sink, the copies sink too, and each captain's own game pays its own prize money.
 */
import * as THREE from 'three/webgpu';
import { angleDiff, clamp } from '../core/math';
import type { Naval } from '../sea/naval';
import { Ship, type Side } from '../sea/ship';
import type { HitInfo } from '../sea/gunnery';
import type { ShipClass } from '../story/data';
import { InterpBuffer, type Kin } from './interp';
import type { NetLink } from './land-net';
import { AMMOS, type HullNet, type NetEvent, type ShipNet } from './pack';
import { NameTag } from './tags';

const _k: Kin = { x: 0, y: 0, z: 0, yaw: 0, vx: 0, vz: 0 };
const _q = new THREE.Quaternion();
const _up = new THREE.Vector3(0, 1, 0);
const _v = new THREE.Vector3();
/** Guests copy host ships this close to them (m). */
const SHIP_RANGE = 1600;
/** A sinking ship pays prize money to captains this close (m). */
export const CREDIT_RANGE = 900;

/** Moves a ship's body towards where the network says it is, leaving buoyancy (heave, roll, pitch) to the physics. */
function drive(ship: Ship, k: Kin) {
  const b = ship.body;
  const t = b.translation(), lv = b.linvel(), av = b.angvel();
  const ex = k.x - t.x, ez = k.z - t.z;
  if (ex * ex + ez * ez > 60 * 60) {
    // Far off (a respawn, a fast travel): jump there.
    _q.setFromAxisAngle(_up, k.yaw);
    b.setTranslation({ x: k.x, y: t.y, z: k.z }, true);
    b.setRotation({ x: _q.x, y: _q.y, z: _q.z, w: _q.w }, true);
    b.setLinvel({ x: k.vx, y: lv.y, z: k.vz }, true);
    return;
  }
  b.setLinvel({ x: k.vx + ex * 2.2, y: lv.y, z: k.vz + ez * 2.2 }, true);
  b.setAngvel({ x: av.x, y: clamp(angleDiff(ship.heading, k.yaw) * 2.5, -1.2, 1.2), z: av.z }, true);
}

// ---------------------------------------------------------------- a partner's ship

export class RemoteShip {
  ship: Ship | null = null;
  state: ShipNet | null = null;
  readonly tag: NameTag;
  private readonly buf = new InterpBuffer();
  private have = false;

  constructor(readonly id: string, private naval: Naval, private link: NetLink) {
    this.tag = new NameTag(link.engine.scene);
    this.tag.place(0, 0, 0, false);
  }

  apply(ts: number, s: ShipNet | null) {
    this.state = s;
    if (!s) { this.remove(); return; }
    const n = this.buf.newest;
    if (n && Math.hypot(n.x - s.x, n.z - s.z) > 60) this.buf.clear();
    this.buf.push(ts, { x: s.x, y: 0, z: s.z, yaw: s.heading, vx: Math.sin(s.heading) * s.speed, vz: Math.cos(s.heading) * s.speed });
    const sh = this.ship;
    if (sh && (!this.naval.ships.includes(sh) || sh.cls !== s.cls)) { if (this.naval.ships.includes(sh)) this.naval.remove(sh); this.dropShip(); }
    if (!this.ship && !s.sinking) {
      this.ship = new Ship(s.cls as ShipClass, 'player', new THREE.Vector3(s.x, 0, s.z), s.heading, this.naval.ctx);
      this.naval.ships.push(this.ship);
      this.naval.allies.push(this.ship);
      this.have = true;
    }
  }

  private dropShip() {
    const i = this.ship ? this.naval.allies.indexOf(this.ship) : -1;
    if (i >= 0) this.naval.allies.splice(i, 1);
    this.ship = null;
    this.have = false;
  }

  /** After naval.fixed: steer the copy and keep its condition the owner's. */
  fixed(now: number) {
    const sh = this.ship, s = this.state;
    if (!sh || !s) return;
    if (!this.naval.ships.includes(sh)) { this.dropShip(); return; }
    if (this.buf.sample(this.link.clock(this.id).renderTime(now), _k) !== 'empty' && sh.alive) drive(sh, _k);
    sh.maxHull = Math.max(1, s.maxHull);
    sh.hull = s.sinking ? 0 : Math.max(1, s.hull);
    sh.sailLevel = s.sail;
    sh.anchored = s.anchored;
    sh.rudder = 0;
  }

  update(name: string, colour: string) {
    const sh = this.ship;
    if (!sh || !this.have) { this.tag.place(0, 0, 0, false); return; }
    const p = sh.model.root.position;
    this.tag.set(name, clamp(sh.hull / sh.maxHull, 0, 1), colour);
    this.tag.place(p.x, p.y + sh.model.kit.top + 3, p.z, sh.alive);
  }

  remove() {
    const sh = this.ship;
    if (sh && this.naval.ships.includes(sh)) this.naval.remove(sh);
    this.dropShip();
    this.tag.place(0, 0, 0, false);
  }

  dispose() {
    this.remove();
    this.tag.dispose();
  }
}

// ---------------------------------------------------------------- a guest's copy of a host ship

class PuppetHull {
  readonly buf = new InterpBuffer();
  state: HullNet;
  seen = 0;
  lastHitByMe = -1e9;
  constructor(readonly id: number, readonly ship: Ship, s: HullNet) { this.state = s; }
}

// ---------------------------------------------------------------- the sea side of a room

export class SeaNet {
  readonly remotes = new Map<string, RemoteShip>();
  private readonly puppets = new Map<number, PuppetHull>();
  private readonly puppetOf = new Map<Ship, PuppetHull>();
  /** Host: its AI ships by number. */
  private readonly hostIds = new WeakMap<Ship, number>();
  private readonly byId = new Map<number, Ship>();
  private readonly lastHit = new Map<Ship, { by: string; t: number }>();
  private readonly sinkingBefore = new Set<Ship>();
  private readonly opShips = new WeakSet<Ship>();
  private nextId = 1;
  private replaying = false;
  private readonly offs: (() => void)[] = [];

  constructor(private link: NetLink, private naval: Naval) {
    const g = naval.gunnery;
    const prevHit = g.onHit;
    g.onHit = (h) => { prevHit?.(h); this.onHit(h); };
    g.onFire = (ship, side, el, tr) => this.onFire(ship, side, el, tr);
    g.canDamage = (shooter, target) => this.canDamage(shooter, target);
    this.offs.push(() => { g.onHit = prevHit; g.onFire = undefined; g.canDamage = undefined; });
  }

  remote(id: string) {
    let r = this.remotes.get(id);
    if (!r) { r = new RemoteShip(id, this.naval, this.link); this.remotes.set(id, r); }
    return r;
  }

  dropRemote(id: string) {
    this.remotes.get(id)?.dispose();
    this.remotes.delete(id);
  }

  isRemote(s: Ship) { for (const r of this.remotes.values()) if (r.ship === s) return true; return false; }
  isPuppet(s: Ship) { return this.puppetOf.has(s); }
  /** The game can tag its operation ships, so guests know which ones count for the operation. */
  markOp(s: Ship) { this.opShips.add(s); }
  isOpShip(s: Ship) { return this.opShips.has(s) || !!this.puppetOf.get(s)?.state.op; }

  // ----- gunnery hooks

  private canDamage(shooter: Ship, target: Ship) {
    const me = this.naval.player;
    if (target === me) return !this.isRemote(shooter);
    if (this.isRemote(target) || this.isRemote(shooter)) return false;
    if (this.isPuppet(target)) return false;
    return true;
  }

  private onHit(h: HitInfo) {
    if (!h.cosmetic || h.shooter !== this.naval.player || this.link.isHost()) return;
    const p = this.puppetOf.get(h.target);
    if (!p || !h.local || !h.ammo || h.power === undefined) return;
    p.lastHitByMe = performance.now();
    this.link.send({
      t: 'sh', s: p.id, p: [Math.round(h.local.x * 100), Math.round(h.local.y * 100), Math.round(h.local.z * 100)],
      a: Math.max(0, AMMOS.indexOf(h.ammo)), w: Math.round(h.power * 10), r: h.zone === 'rig' ? 1 : 0,
    }, true);
  }

  private onFire(ship: Ship, side: Side, el: number, tr: number) {
    if (this.replaying) return;
    const sd = side === 'left' ? 0 : 1;
    const a = Math.max(0, AMMOS.indexOf(ship.ammo));
    if (ship === this.naval.player) this.link.send({ t: 'f', s: 0, sd, el: Math.round(el * 1000), tr: Math.round(tr * 1000), a });
    else if (this.link.isHost()) {
      const id = this.hostIds.get(ship);
      if (id !== undefined) this.link.send({ t: 'f', s: id, sd, el: Math.round(el * 1000), tr: Math.round(tr * 1000), a });
    }
  }

  /** Someone's broadside: fire the same guns here (reloaded first: we trust the sender's timing). */
  fired(from: string, e: Extract<NetEvent, { t: 'f' }>) {
    const ship = e.s === 0 ? this.remotes.get(from)?.ship : this.puppets.get(e.s)?.ship;
    if (!ship || !ship.alive) return;
    const side: Side = e.sd === 0 ? 'left' : 'right';
    ship.reload[side] = 0;
    ship.ammo = AMMOS[e.a] ?? 'round';
    this.replaying = true;
    try { this.naval.gunnery.fireBroadside(ship, side, e.el / 1000, e.tr / 1000); } finally { this.replaying = false; }
  }

  // ----- host

  hostSnapshot(): HullNet[] {
    const out: HullNet[] = [];
    for (const s of this.naval.ships) {
      if (s.faction === 'player' || s.sunk) continue;
      let id = this.hostIds.get(s);
      if (id === undefined) { id = this.nextId++; this.hostIds.set(s, id); }
      this.byId.set(id, s);
      if (s.sinking && !this.sinkingBefore.has(s)) {
        this.sinkingBefore.add(s);
        const h = this.lastHit.get(s);
        this.link.send({ t: 'ks', s: id, by: h && performance.now() - h.t < 20000 ? h.by : this.link.myId() }, true);
      }
      if (out.length >= 24) continue;
      out.push({
        id, cls: s.cls, faction: s.faction, level: s.level,
        x: s.position.x, z: s.position.z, heading: s.heading, speed: s.speed, sail: s.sailLevel,
        hull: s.hull, maxHull: s.maxHull, sails: s.sails,
        surrendered: s.surrendered, sinking: s.sinking, op: this.opShips.has(s), onFire: s.fires.length > 0,
      });
    }
    for (const [id, s] of this.byId) if (!this.naval.ships.includes(s)) { this.byId.delete(id); this.lastHit.delete(s); this.sinkingBefore.delete(s); }
    return out;
  }

  /** A guest's ball struck one of our ships: apply it with the real damage model. */
  hostShipHit(from: string, e: Extract<NetEvent, { t: 'sh' }>) {
    const s = this.byId.get(e.s);
    if (!s || !s.alive) return;
    const local = new THREE.Vector3(e.p[0] / 100, e.p[1] / 100, e.p[2] / 100);
    if (local.length() > s.design.L) return;
    const world = s.worldPoint(local, new THREE.Vector3());
    s.hit(local, world, AMMOS[e.a] ?? 'round', clamp(e.w / 10, 0, 40), e.r ? 'rig' : 'hull');
    this.lastHit.set(s, { by: from, t: performance.now() });
  }

  /** A guest boarded one of our surrendered ships: it strikes its colours and leaves the sea. */
  hostBoarded(e: Extract<NetEvent, { t: 'bd' }>) {
    const s = this.byId.get(e.s);
    if (!s || !s.surrendered || s.boarded) return;
    s.boarded = true;
    setTimeout(() => { if (this.naval.ships.includes(s) && s.alive) this.naval.remove(s); }, 3000);
  }

  // ----- guests

  applyHulls(ts: number, list: HullNet[], focus: THREE.Vector3 | null) {
    const stamp = performance.now();
    for (const h of list) {
      this.nextId = Math.max(this.nextId, h.id + 1);
      let p = this.puppets.get(h.id);
      if (!p) {
        if (h.sinking || (focus && Math.hypot(h.x - focus.x, h.z - focus.z) > SHIP_RANGE)) continue;
        const ship = this.naval.spawn(h.cls, h.faction, new THREE.Vector3(h.x, 0, h.z), h.heading, h.level, { ai: false });
        p = new PuppetHull(h.id, ship, h);
        this.puppets.set(h.id, p);
        this.puppetOf.set(ship, p);
      }
      p.seen = stamp;
      p.state = h;
      p.buf.push(ts, { x: h.x, y: 0, z: h.z, yaw: h.heading, vx: Math.sin(h.heading) * h.speed, vz: Math.cos(h.heading) * h.speed });
    }
    for (const [id, p] of this.puppets) {
      if (p.seen === stamp) continue;
      // Sinking copies finish sinking on their own; boarded ones are removed by the game that boarded them.
      if (!p.ship.sinking && !p.ship.boarded && this.naval.ships.includes(p.ship)) this.naval.remove(p.ship);
      if (!p.ship.sinking) this.forget(id);
    }
  }

  /** The host says a ship is going down. */
  sinking(e: Extract<NetEvent, { t: 'ks' }>) {
    const p = this.puppets.get(e.s);
    if (p) { p.state = { ...p.state, sinking: true }; p.ship.hull = 0; }
  }

  private forget(id: number) {
    const p = this.puppets.get(id);
    if (!p) return;
    this.puppets.delete(id);
    this.puppetOf.delete(p.ship);
  }

  /** After naval.fixed. */
  fixed(now: number) {
    for (const r of this.remotes.values()) r.fixed(now);
    const t = this.link.clock('host').renderTime(now);
    for (const [id, p] of this.puppets) {
      const s = p.ship, h = p.state;
      if (!this.naval.ships.includes(s)) { this.forget(id); continue; }
      if (s.alive && p.buf.sample(t, _k) !== 'empty') drive(s, _k);
      s.maxHull = Math.max(1, h.maxHull);
      s.hull = h.sinking ? 0 : Math.max(1, h.hull);
      s.sails = h.sails;
      s.sailLevel = h.sail;
      s.rudder = 0;
      if (h.surrendered && !s.surrendered) { s.surrendered = true; s.model.pose.white = 1; }
      // We boarded it (the game set the flag): tell the host.
      if (s.boarded && !boardedSent.has(s)) { boardedSent.add(s); this.link.send({ t: 'bd', s: id }, true); }
    }
  }

  update(names: (id: string) => { name: string; colour: string }) {
    for (const [id, r] of this.remotes) { const n = names(id); r.update(n.name, n.colour); }
  }

  /** Would this sinking ship pay us? Only when it went down near us. */
  earnsCredit(s: Ship) {
    const me = this.naval.player;
    if (!me) return false;
    return s.position.distanceTo(me.position) < CREDIT_RANGE;
  }

  /** We just became host: every copy gets a captain again, with the same number, hull and heading. */
  promote() {
    for (const [id, p] of [...this.puppets]) {
      const s = p.ship;
      this.forget(id);
      if (!this.naval.ships.includes(s)) continue;
      if (!s.alive || s.boarded) { this.hostIds.set(s, id); this.byId.set(id, s); continue; }
      const h = p.state;
      const pos = _v.copy(s.position).setY(0).clone();
      this.naval.remove(s);
      const n = this.naval.spawn(h.cls, h.faction, pos, s.heading, h.level);
      n.hull = Math.min(n.maxHull, h.hull);
      n.sails = h.sails;
      if (h.surrendered) { n.surrendered = true; n.model.pose.white = 1; }
      if (h.op) this.opShips.add(n);
      this.hostIds.set(n, id);
      this.byId.set(id, n);
    }
  }

  /** We stopped being host: our AI ships go; the new host's copies arrive with its next snapshot. */
  demote() {
    for (const s of this.naval.ships.slice()) if (s.faction !== 'player' && !s.sinking) this.naval.remove(s);
    this.byId.clear();
  }

  resetClocks() { for (const p of this.puppets.values()) p.buf.clear(); }

  clear() {
    for (const id of [...this.remotes.keys()]) this.dropRemote(id);
    for (const [id, p] of [...this.puppets]) { if (this.naval.ships.includes(p.ship) && !p.ship.sinking) this.naval.remove(p.ship); this.forget(id); }
    this.byId.clear();
  }

  dispose() {
    this.clear();
    for (const off of this.offs) off();
  }
}

const boardedSent = new WeakSet<Ship>();
