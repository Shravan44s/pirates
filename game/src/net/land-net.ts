/**
 * Co-op on foot.
 *   - RemoteCaptain: a partner's captain, drawn with the real character and animations from their state. It is a crew
 *     Fighter in our combat world, so the host's enemies see, chase and strike it; the host forwards those strikes to
 *     its owner, who resolves them against their real captain (their own block, parry and roll count).
 *   - PuppetFoe (guests only): a copy of one of the host's enemies. Our blade and pistol hit it like a real one; the hit
 *     shows at once (flash, flinch, predicted health) and goes to the host, which applies it and answers in snapshots.
 *   - Host: numbers its enemies, sends them 10 times a second, and applies the guests' hits.
 */
import * as THREE from 'three/webgpu';
import type { Engine } from '../core/engine';
import type { IslandsAPI } from '../core/types';
import { clamp, damp, dampAngle } from '../core/math';
import type { Land } from '../land/land';
import type { Character } from '../land/character';
import type { Fighter, Hit, HitResult } from '../land/combat';
import { Npc } from '../land/enemies';
import type { Variant } from '../land/variants';
import { ClockSync, InterpBuffer, type Kin } from './interp';
import { HIT_KINDS, type BodyNet, type EnemyKind, type FoeNet, type NetEvent } from './pack';
import { NameTag } from './tags';

/** What the land side needs from Coop. */
export interface NetLink {
  engine: Engine;
  isHost(): boolean;
  myId(): string;
  send(e: NetEvent, urgent?: boolean): void;
  clock(id: string): ClockSync;
  /** Our captain or ship position, for "is it near me". */
  focus(out: THREE.Vector3): boolean;
  onEnemyKilled(kind: EnemyKind, byMe: boolean): void;
}

const _v = new THREE.Vector3();
const _k: Kin = { x: 0, y: 0, z: 0, yaw: 0, vx: 0, vz: 0 };
/** Guests only build copies of enemies this close to them (m). */
const FOE_RANGE = 220;
/** Most enemies in one snapshot (the packet stays small). */
const MAX_FOES = 48;

// ---------------------------------------------------------------- a partner's captain

export class RemoteCaptain implements Fighter {
  readonly team = 'crew' as const;
  readonly radius = 0.35;
  readonly pos = new THREE.Vector3();
  yaw = 0;
  hp = 100;
  maxHp = 100;
  onLand = false;
  private living = true;
  private readonly buf = new InterpBuffer();
  private last: BodyNet | null = null;
  private clipShown: string | null = null;
  private progressShown = 0;
  private dead = false;
  private speed = 0;
  readonly tag: NameTag;

  constructor(readonly id: string, readonly char: Character, private link: NetLink, private land: Land, islands: IslandsAPI) {
    char.ground = (x, z) => islands.groundHeight(x, z);
    char.root.visible = false;
    link.engine.scene.add(char.root);
    this.tag = new NameTag(link.engine.scene);
    this.tag.place(0, 0, 0, false);
  }

  get alive() { return this.onLand && this.living; }

  /** A new state from the owner (null = not on foot). */
  apply(ts: number, b: BodyNet | null) {
    if (!b) {
      if (this.onLand) this.leave();
      return;
    }
    if (!this.onLand) {
      this.onLand = true;
      this.buf.clear();
      this.char.root.visible = true;
      this.land.addNetFighter(this);
    }
    // A jump of more than 12 m is a teleport (respawn, going ashore): no sliding across the map.
    const n = this.buf.newest;
    if (n && Math.hypot(n.x - b.x, n.z - b.z) > 12) this.buf.clear();
    this.buf.push(ts, { x: b.x, y: b.y, z: b.z, yaw: b.yaw, vx: b.vx, vz: b.vz });
    this.last = b;
    this.hp = b.hp;
    this.maxHp = Math.max(1, b.maxHp);
    this.living = b.alive;
  }

  leave() {
    this.onLand = false;
    this.char.root.visible = false;
    this.tag.place(0, 0, 0, false);
    this.land.removeNetFighter(this);
  }

  /** One of the host's enemies struck this captain: the owner decides what it did (block, parry, roll). */
  receive(hit: Hit): HitResult {
    if (!this.alive || !this.link.isHost() || !(hit.from instanceof Npc)) return 'ignored';
    const e = foeId(hit.from);
    if (e === undefined) return 'ignored';
    this.link.send({ t: 'd', to: this.id, e, d: Math.round(hit.damage * 10), k: Math.max(0, HIT_KINDS.indexOf(hit.kind)) }, true);
    this.char.look.flash = 1;
    return 'hit';
  }

  stagger() { /* the owner's captain staggers on their own screen */ }

  /** The owner fired their pistol. */
  shot() {
    if (!this.onLand) return;
    this.char.flinch('pistolShoot', { speed: 1.3 });
  }

  update(dt: number, now: number, name: string, colour: string) {
    if (!this.onLand || !this.last) return;
    const kind = this.buf.sample(this.link.clock(this.id).renderTime(now), _k);
    if (kind === 'empty') return;
    const c = this.char, b = this.last;
    this.pos.set(_k.x, _k.y, _k.z);
    this.yaw = _k.yaw;
    c.root.position.copy(this.pos);
    c.root.rotation.y = dampAngle(c.root.rotation.y, this.yaw, 16, dt);
    this.speed = damp(this.speed, Math.hypot(_k.vx, _k.vz), 10, dt);
    c.speed = this.speed;
    c.grounded = !b.airborne;
    c.swimming = b.swimming;
    c.carrying = b.carrying;
    c.cameraDistance = this.link.engine.camera.position.distanceTo(c.root.position);
    // Weapons in hand.
    c.setGear('swordHand', !b.carrying && !b.pistol);
    c.setGear('swordHip', b.carrying || b.pistol);
    c.setGear('pistolHand', !b.carrying && b.pistol);
    c.setGear('pistolHip', b.carrying || !b.pistol);
    if (!b.alive) {
      if (!this.dead) { this.dead = true; c.setUpper(null); c.play('death', { hold: true, fade: 0.1 }); }
    } else {
      if (this.dead) { this.dead = false; c.stop(0.3); this.clipShown = null; }
      // A new action (or the same one started again) plays from the start: it is drawn 100 ms late, like the body.
      if (b.clip && (b.clip !== this.clipShown || b.progress + 0.15 < this.progressShown) && b.clip !== 'death') {
        c.play(b.clip, { fade: 0.08 });
      }
      this.clipShown = b.clip;
      this.progressShown = b.progress;
      c.setUpper(b.aiming ? 'pistolAim' : b.blocking ? 'block' : null, b.blocking ? { at: 0.32, fade: 0.06 } : { fade: 0.15 });
    }
    c.look.flash = damp(c.look.flash, 0, 10, dt);
    c.update(dt);
    this.tag.set(name, clamp(this.hp / this.maxHp, 0, 1), colour, b.alive ? '' : 'down');
    this.tag.place(this.pos.x, this.pos.y + 2.05, this.pos.z, true);
  }

  dispose() {
    if (this.onLand) this.land.removeNetFighter(this);
    this.char.root.removeFromParent();
    this.char.dispose();
    this.tag.dispose();
  }
}

// ---------------------------------------------------------------- a guest's copy of a host enemy

export class PuppetFoe implements Fighter {
  /** The host's enemy is Armada (marines, officers) or a rival pirate: the same sides as in combat.ts. */
  get team(): 'navy' | 'rival' { return this.kind === 'rival' ? 'rival' : 'navy'; }
  readonly radius = 0.36;
  readonly pos = new THREE.Vector3();
  yaw = 0;
  hp: number;
  maxHp: number;
  /** The host says it died (or our own hit killed it, which the host will confirm). */
  dead = false;
  /** Our last hit on it (ms), for kill credit. */
  lastHitByMe = -1e9;
  seen = 0;
  private readonly buf = new InterpBuffer();
  private last: FoeNet;
  private clipShown: string | null = null;
  private progressShown = 0;
  private speed = 0;
  private deadT = 0;

  constructor(readonly id: number, readonly kind: EnemyKind, readonly char: Character, f: FoeNet, private link: NetLink, islands: IslandsAPI) {
    this.hp = f.hp;
    this.maxHp = Math.max(1, f.maxHp);
    this.last = f;
    this.pos.set(f.x, f.y, f.z);
    this.yaw = f.yaw;
    char.ground = (x, z) => islands.groundHeight(x, z);
    char.march = kind === 'marine';
    char.root.position.copy(this.pos);
    char.root.rotation.y = f.yaw;
    char.setGear('swordHand', true);
    char.setGear('swordHip', false);
    char.setGear('pistolHand', false);
    link.engine.scene.add(char.root);
  }

  get alive() { return !this.dead && this.hp > 0; }

  apply(ts: number, f: FoeNet) {
    this.buf.push(ts, { x: f.x, y: f.y, z: f.z, yaw: f.yaw, vx: f.vx, vz: f.vz });
    this.last = f;
    this.maxHp = Math.max(1, f.maxHp);
    // The host's health wins, but never undo our own hit before the host has heard of it (~one round trip).
    if (performance.now() - this.lastHitByMe > 600 || f.hp < this.hp) this.hp = f.hp;
    if (f.dead && !this.dead) this.die();
  }

  resetClock() { this.buf.clear(); }

  /** The host reports it dead. */
  die() {
    if (this.dead) return;
    this.dead = true;
    this.hp = 0;
    this.char.setUpper(null, { fade: 0.1 });
    this.char.play('death', { hold: true, fade: 0.1 });
  }

  /** Our captain (or our crew) hit it: show it now, tell the host. Forgiving: no block or parry on a copy. */
  receive(hit: Hit): HitResult {
    if (!this.alive) return 'ignored';
    const mine = hit.from !== null && hit.from.team === 'crew';
    if (!mine) return 'ignored';
    this.link.send({ t: 'h', e: this.id, d: Math.round(hit.damage * 10), k: Math.max(0, HIT_KINDS.indexOf(hit.kind)) }, true);
    this.lastHitByMe = performance.now();
    this.hp = Math.max(0, this.hp - hit.damage);
    const c = this.char;
    c.look.flash = 1;
    if (this.hp <= 0) this.die();
    else if (hit.kind === 'heavy' || hit.kind === 'blast') c.play('knockback', { speed: 1.25, fade: 0.08, blendOut: 0.3 });
    else c.flinch(Math.random() < 0.5 ? 'hitChest' : 'hitHead', { speed: 1.3 });
    return 'hit';
  }

  /** Our captain parried its swing: stagger it here and on the host. */
  stagger() {
    if (!this.alive) return;
    this.char.play('knockback', { speed: 1.25, fade: 0.08, blendOut: 0.3 });
    this.link.send({ t: 'st', e: this.id }, true);
  }

  update(dt: number, now: number) {
    const c = this.char;
    if (this.dead) {
      this.deadT += dt;
      if (this.deadT > 12) c.root.position.y -= dt * 0.25;
      c.update(dt);
      return;
    }
    const kind = this.buf.sample(this.link.clock('host').renderTime(now), _k);
    if (kind !== 'empty') {
      this.pos.set(_k.x, _k.y, _k.z);
      this.yaw = _k.yaw;
      this.speed = damp(this.speed, Math.hypot(_k.vx, _k.vz), 10, dt);
    }
    c.root.position.copy(this.pos);
    c.root.rotation.y = dampAngle(c.root.rotation.y, this.yaw, 14, dt);
    const f = this.last;
    const act = f.clip;
    if (act && act !== 'death' && (act !== this.clipShown || f.progress + 0.15 < this.progressShown)) c.play(act, { fade: 0.1, speed: 0.95 });
    this.clipShown = act;
    this.progressShown = f.progress;
    c.speed = act === 'slashA' || act === 'slashB' || act === 'heavy' ? 0 : this.speed;
    c.setUpper(f.upper === 1 ? 'block' : f.upper === 2 ? 'pistolAim' : null, f.upper === 1 ? { at: 0.32, fade: 0.06 } : { fade: 0.2 });
    c.setGear('swordHand', f.upper !== 2);
    c.setGear('swordHip', f.upper === 2);
    c.setGear('pistolHand', f.upper === 2);
    c.cameraDistance = this.link.engine.camera.position.distanceTo(c.root.position);
    c.look.flash = damp(c.look.flash, 0, 10, dt);
    c.update(dt);
  }

  dispose() {
    this.char.root.removeFromParent();
    this.char.dispose();
  }
}

// ---------------------------------------------------------------- the host's numbering of its enemies

const ids = new WeakMap<Npc, number>();
const foeId = (n: Npc) => ids.get(n);

// ---------------------------------------------------------------- the land side of a room

export class LandNet {
  readonly captains = new Map<string, RemoteCaptain>();
  readonly puppets = new Map<number, PuppetFoe>();
  private readonly byId = new Map<number, Npc>();
  private readonly lastHit = new Map<Npc, { by: string; t: number }>();
  private readonly aliveBefore = new Set<Npc>();
  private nextId = 1;

  constructor(private link: NetLink, private land: Land, private islands: IslandsAPI) {}

  // ----- captains

  captain(id: string, name: string) {
    let c = this.captains.get(id);
    if (!c && this.land.loaded) {
      c = new RemoteCaptain(id, this.land.makeFigure('captain', name), this.link, this.land, this.islands);
      this.captains.set(id, c);
    }
    return c ?? null;
  }

  dropCaptain(id: string) {
    this.captains.get(id)?.dispose();
    this.captains.delete(id);
  }

  // ----- host

  /** The host's enemies, numbered, for the snapshot. Also notices deaths. */
  hostSnapshot(): FoeNet[] {
    const out: FoeNet[] = [];
    for (const n of this.land.enemies) {
      let id = ids.get(n);
      if (id === undefined) { id = this.nextId++; ids.set(n, id); }
      this.byId.set(id, n);
      if (out.length >= MAX_FOES) continue;
      const alive = n.alive;
      if (this.aliveBefore.has(n) && !alive) {
        const h = this.lastHit.get(n);
        this.link.send({ t: 'k', e: id, by: h && performance.now() - h.t < 1500 ? h.by : this.link.myId() }, true);
      }
      if (alive) this.aliveBefore.add(n); else this.aliveBefore.delete(n);
      const a = n.char.action;
      out.push({
        id, kind: n.kind === 'crew' ? 'rival' : n.kind, level: n.level,
        x: n.pos.x, y: n.pos.y, z: n.pos.z, yaw: n.yaw, vx: (n.pos.x - n.prev.x) * 60, vz: (n.pos.z - n.prev.z) * 60,
        hp: n.hp, maxHp: n.maxHp, clip: a && !a.done ? a.clip : null, progress: a?.progress ?? 0,
        upper: n.act === 'block' ? 1 : n.act === 'aim' ? 2 : 0,
        dead: n.mode === 'dead', op: false, fighting: n.mode === 'fight' || n.mode === 'alert',
      });
    }
    for (const [id, n] of this.byId) if (!this.land.enemies.includes(n)) { this.byId.delete(id); this.lastHit.delete(n); this.aliveBefore.delete(n); }
    return out;
  }

  /** A guest hit one of our enemies. Applied as sent (the shooter is favoured), and the enemy turns on them. */
  hostHit(from: string, e: Extract<NetEvent, { t: 'h' }>) {
    const n = this.byId.get(e.e);
    if (!n || !n.alive) return;
    const proxy = this.captains.get(from);
    const dmg = clamp(e.d / 10, 0, 200);
    const kind = HIT_KINDS[e.k] ?? 'light';
    const dir = proxy ? _v.subVectors(n.pos, proxy.pos).setY(0).normalize().clone() : new THREE.Vector3(0, 0, 1);
    this.lastHit.set(n, { by: from, t: performance.now() });
    // No attacker passed: a guest's hit must not freeze the host's game (hit-stop) or be blocked after the fact.
    this.land.resolveHit(null, n, { from: null, damage: dmg, kind, point: n.pos.clone().setY(n.pos.y + 1.2), dir });
    if (n.alive && proxy?.alive && (n.mode === 'idle' || n.mode === 'alert' || n.mode === 'fight')) {
      n.target = proxy;
      n.mode = 'fight';
    }
  }

  hostStagger(e: Extract<NetEvent, { t: 'st' }>) {
    const n = this.byId.get(e.e);
    if (n?.alive) n.stagger();
  }

  // ----- guests

  /** The host's snapshot of its enemies. */
  applyFoes(ts: number, list: FoeNet[]) {
    const here = this.link.focus(_v);
    const stamp = performance.now();
    for (const f of list) {
      let p = this.puppets.get(f.id);
      if (!p) {
        if (f.dead || !this.land.loaded || (here && Math.hypot(f.x - _v.x, f.z - _v.z) > FOE_RANGE)) continue;
        p = new PuppetFoe(f.id, f.kind, this.land.makeFigure(variantFor(f.kind, f.id), `${f.kind}-${f.id}`), f, this.link, this.islands);
        this.puppets.set(f.id, p);
        this.land.addNetFighter(p);
      }
      p.seen = stamp;
      p.apply(ts, f);
    }
    // Gone from the host's list (sank into the sand, or the host left the island): remove.
    for (const [id, p] of this.puppets) if (p.seen !== stamp) this.dropPuppet(id);
  }

  /** The host says an enemy died; credit goes to whoever finished it. */
  killed(e: Extract<NetEvent, { t: 'k' }>) {
    const p = this.puppets.get(e.e);
    if (p) p.die();
    if (this.link.isHost()) return;
    const kind = p?.kind ?? 'marine';
    this.link.onEnemyKilled(kind, e.by === this.link.myId());
  }

  /** An enemy struck our captain (from the host): resolve it against our own captain. */
  hurtMe(e: Extract<NetEvent, { t: 'd' }>) {
    const me = this.land.player;
    if (!me || !me.alive) return;
    const p = this.puppets.get(e.e);
    const from = p && p.alive ? p : null;
    const dmg = clamp(e.d / 10, 0, 200);
    const dir = from ? new THREE.Vector3().subVectors(me.pos, from.pos).setY(0).normalize() : new THREE.Vector3(0, 0, 1);
    this.land.resolveHit(from, me, { from, damage: dmg, kind: HIT_KINDS[e.k] ?? 'light', point: me.pos.clone().setY(me.pos.y + 1.2), dir });
  }

  dropPuppet(id: number) {
    const p = this.puppets.get(id);
    if (!p) return;
    this.land.removeNetFighter(p);
    p.dispose();
    this.puppets.delete(id);
  }

  /**
   * We just became host: every guest copy becomes a real enemy with the same number and health, so the fight goes on.
   */
  promote() {
    for (const [id, p] of [...this.puppets]) {
      const alive = p.alive;
      const pos = p.pos.clone();
      const hp = p.hp, yaw = p.yaw, kind = p.kind, level = Math.max(1, Math.round(p.maxHp / 80));
      this.dropPuppet(id);
      if (!alive || !this.land.loaded) continue;
      const [n] = this.land.spawnEnemies(pos, 1, kind, clamp(level, 1, 5));
      if (!n) continue;
      n.hp = Math.min(n.maxHp, hp);
      n.yaw = yaw;
      ids.set(n, id);
      this.byId.set(id, n);
      this.nextId = Math.max(this.nextId, id + 1);
    }
  }

  /** We stopped being host (should not happen, but two hosts must never both simulate): hand the enemies over. */
  demote() {
    this.land.clearEnemies();
    this.byId.clear();
  }

  /** A new host keeps another clock: start the copies' histories again. */
  resetClocks() { for (const p of this.puppets.values()) p.resetClock(); }

  /** Puppet ids must never clash with ours after a promotion. */
  noteIds(list: FoeNet[]) { for (const f of list) this.nextId = Math.max(this.nextId, f.id + 1); }

  update(dt: number, now: number, names: (id: string) => { name: string; colour: string }) {
    for (const [id, c] of this.captains) { const n = names(id); c.update(dt, now, n.name, n.colour); }
    for (const p of this.puppets.values()) p.update(dt, now);
  }

  clear() {
    for (const id of [...this.captains.keys()]) this.dropCaptain(id);
    for (const id of [...this.puppets.keys()]) this.dropPuppet(id);
    this.byId.clear();
  }
}

function variantFor(kind: EnemyKind, id: number): Variant {
  const female = ((id * 7919) >>> 3) % 3 === 0;
  return kind === 'marine' ? 'marine' : kind === 'officer' ? 'officer' : female ? 'rivalF' : 'rival';
}

