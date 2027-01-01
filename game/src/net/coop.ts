/**
 * Co-op: 2 to 4 captains in one Gilded Reach. One Tickable; add it to the engine AFTER naval and land (it steers the
 * partners' ships after the naval step, before physics).
 *
 *   const coop = engine.add(new Coop({ transport: () => makeTransport() , name: () => captainName }));
 *   coop.attach({ engine, islands, land, naval });
 *   coop.onStart = (spot, slot) => ...   // the crew set sail: start playing near spot (slot 0..3 spreads the ships)
 *
 * Rooms: a 6-character code (code.ts), one channel each. The UI sends commands (coopCreate / coopJoin / coopReady /
 * coopStart / coopLeave) and reads hud.coop. Who is in the room and who is host comes from presence (room.ts); the host
 * is the oldest member, and when it leaves the next oldest takes over the enemies from the last snapshot.
 *
 * Authority:
 *   - each client: its own captain and ship (position, health, hull), its own rewards (its own cloud runs);
 *   - the host: enemies on foot and AI ships (10 Hz snapshots), spawning them, the operation in progress.
 *   - hits: the one who strikes detects the hit and reports it; the host applies it (land-net.ts, sea-net.ts).
 *
 * Game flow integration (game.ts): see the notes at the end of this file.
 */
import * as THREE from 'three/webgpu';
import type { Engine } from '../core/engine';
import type { IslandsAPI, Tickable } from '../core/types';
import type { Land } from '../land/land';
import type { Naval } from '../sea/naval';
import type { Ship } from '../sea/ship';
import { commands, hud, type Command, type CoopHud, type CoopPlayer } from '../ui-bridge/store';
import { inviteLink, makeRoomCode, normaliseRoomCode } from './code';
import { ClockSync } from './interp';
import { LandNet, type NetLink } from './land-net';
import {
  packCaptain, packFoes, packHulls, unpackCaptain, unpackFoes, unpackHulls,
  type BodyNet, type CaptainNet, type EnemyKind, type NetEvent, type NetMode, type Packet, type ShipNet,
} from './pack';
import { Room, newPlayerId, type Member } from './room';
import { SeaNet } from './sea-net';
import { TAG_COLOURS } from './tags';
import type { Transport } from './transport';

export interface CoopWorld {
  engine: Engine;
  islands: IslandsAPI;
  land?: Land;
  naval?: Naval;
}

export interface CoopOptions {
  /** A fresh transport for each room: SupabaseTransport in the site, LocalTransport in benches (or without Supabase). */
  transport: () => Transport;
  /** The captain's name shown to the others. */
  name?: () => string;
}

interface Peer {
  name: string;
  clock: ClockSync;
  cap: CaptainNet | null;
  heard: number;
}

const OFF: CoopHud = { phase: 'off', code: null, link: null, transport: null, host: false, ready: false, error: null, ping: null, players: [] };
const SNAPSHOT_MS = 100;
const LOST_MS = 8000;
const _v = new THREE.Vector3();

export class Coop implements Tickable {
  /** The crew set sail (or we joined a crew already at sea): start playing near `spot`; `slot` 0..3 is our place. */
  onStart: ((spot: { x: number; z: number }, slot: number) => void) | null = null;
  /** A host enemy on foot died near us (guests). `byMe`: our hit finished it. */
  onEnemyKilled: ((kind: EnemyKind, byMe: boolean) => void) | null = null;
  /** We became host (true) or stopped being host (false): the game may now spawn (or must stop spawning) the world. */
  onHostChanged: ((host: boolean) => void) | null = null;
  /** The room closed (we left, or the connection failed). */
  onLeft: (() => void) | null = null;

  readonly id = newPlayerId();
  /** Events sent and received by kind (tests and the debug overlay). */
  readonly counters = { sent: {} as Record<string, number>, recv: {} as Record<string, number> };
  private w: CoopWorld | null = null;
  private room: Room | null = null;
  private landNet: LandNet | null = null;
  private seaNet: SeaNet | null = null;
  private peers = new Map<string, Peer>();
  private phase: CoopHud['phase'] = 'off';
  private error: string | null = null;
  private playing = false;
  private wasHost = false;
  private snapT = 0;
  private hudT = 0;
  private hostOp: string | null = null;
  private myOp: string | null = null;
  private lastAmmo = 1;
  private readonly prevBody = new THREE.Vector3();
  private readonly vel = new THREE.Vector3();
  private readonly offCommands: () => void;
  private readonly hostClock = new ClockSync();
  private readonly link: NetLink;

  constructor(private opts: CoopOptions) {
    this.offCommands = commands.on((c) => void this.command(c));
    this.link = {
      engine: null as unknown as Engine,
      isHost: () => !!this.room?.isHost,
      myId: () => this.id,
      send: (e, urgent) => { this.count(this.counters.sent, e.t); this.room?.queue(e, urgent); },
      clock: (id) => this.peer(id === 'host' ? this.room?.hostId ?? '' : id).clock,
      focus: (out) => this.focus(out),
      onEnemyKilled: (kind, byMe) => this.onEnemyKilled?.(kind, byMe),
    };
    hud.set({ coop: OFF });
  }

  /** Connects to the game's systems (naval and land are optional: a bench may have only one). */
  attach(w: CoopWorld) {
    this.w = w;
    this.link.engine = w.engine;
  }

  // ---------------------------------------------------------------- questions the game asks

  /** In a room with at least one partner. */
  get active() { return !!this.room && this.room.others.length > 0; }
  get inRoom() { return !!this.room; }
  get isHost() { return !this.room || this.room.isHost; }
  /** In a room, and someone else runs the enemies. */
  get isGuest() { return !!this.room && !this.room.isHost; }
  get code() { return this.room?.code ?? null; }
  get members(): readonly Member[] { return this.room?.members ?? []; }
  /** The host's operation (guests may start the same one for their own rewards). */
  get hostOperation() { return this.hostOp; }
  get stats() { return this.room?.stats ?? null; }

  /** May this client spawn enemies, fleets, guards and world events? Alone or as host: yes. */
  canSpawnWorld() { return !this.room || this.room.isHost; }

  /** Is any captain of the party (us included) within `r` m of (x, z)? For the host to spawn where a guest is. */
  partyNear(x: number, z: number, r: number) {
    if (this.focus(_v) && Math.hypot(_v.x - x, _v.z - z) < r) return true;
    for (const p of this.peers.values()) {
      const c = p.cap;
      if (!c) continue;
      const b = c.body, s = c.ship;
      if (b && c.mode === 'land' && Math.hypot(b.x - x, b.z - z) < r) return true;
      if (s && Math.hypot(s.x - x, s.z - z) < r) return true;
    }
    return false;
  }

  /** Should a sinking ship pay this captain prize money? Alone: always. In a crew: only if it went down near us. */
  earnsCredit(ship: Ship) { return !this.seaNet || !this.active ? true : this.seaNet.earnsCredit(ship); }
  /** Host: tag an operation ship (guests learn it counts for the operation). */
  markOpShip(ship: Ship) { this.seaNet?.markOp(ship); }
  isOpShip(ship: Ship) { return this.seaNet?.isOpShip(ship) ?? false; }
  /** Partners' ships (never count these as enemies or prizes). */
  isPartnerShip(ship: Ship) { return this.seaNet?.isRemote(ship) ?? false; }
  /** The operation this client is running (the host shares its own with the crew). */
  setOperation(id: string | null) { this.myOp = id; }
  /** Tell the crew we dug up a chest (a toast for them; everyone digs for their own run). */
  dug(site: string) { this.room?.queue({ t: 'dug', site }); }

  // ---------------------------------------------------------------- rooms

  async create(name = this.opts.name?.() ?? 'Captain') {
    await this.open(makeRoomCode(), true, name);
  }

  async join(code: string, name = this.opts.name?.() ?? 'Captain') {
    const c = normaliseRoomCode(code);
    if (!c) { this.fail('Room codes are 6 letters and numbers, like K7QX2M.'); return; }
    await this.open(c, false, name);
  }

  private async open(code: string, create: boolean, name: string) {
    this.leave(false);
    let t: Transport;
    try { t = this.opts.transport(); } catch (e) { this.fail(String((e as Error).message ?? e)); return; }
    const room = new Room(t, this.id, code, name);
    this.room = room;
    this.phase = 'connecting';
    this.error = null;
    this.pushHud();
    room.onPacket = (p) => this.packet(p);
    room.onMembers = (list, prevHost) => this.membersChanged(list, prevHost);
    t.onStatus = (s, detail) => {
      if (s === 'error' && this.room === room) this.fail(detail ?? 'Lost the connection to the crew');
    };
    try {
      await room.open(create);
    } catch (e) {
      if (this.room === room) this.fail(String((e as Error).message ?? e));
      return;
    }
    if (this.room !== room) return;
    this.wasHost = room.isHost;
    const w = this.w;
    if (w?.land) this.landNet = new LandNet(this.link, w.land, w.islands);
    if (w?.naval) this.seaNet = new SeaNet(this.link, w.naval);
    this.phase = 'lobby';
    // Joining a crew that is already playing: straight in, next to the host.
    const host = room.members.find((m) => m.host);
    if (!create && host?.playing) this.joinInProgress();
    this.pushHud();
  }

  private joinInProgress() {
    this.phase = 'playing';
    this.playing = true;
    this.room?.update({ playing: true });
    // Wait for the host's first state to know where to appear.
    const tryStart = (n: number) => {
      if (!this.room) return;
      const hostCap = this.peers.get(this.room.hostId)?.cap;
      const spot = spotOf(hostCap);
      if (spot || n > 30) this.begin(spot ?? { x: 0, z: 0 });
      else setTimeout(() => tryStart(n + 1), 100);
    };
    tryStart(0);
  }

  /** Leaves the room (and tells the UI). */
  leave(notify = true) {
    const had = !!this.room;
    this.room?.close();
    this.room = null;
    this.landNet?.clear();
    this.seaNet?.dispose();
    this.landNet = null;
    this.seaNet = null;
    this.peers.clear();
    this.colours.clear();
    this.playing = false;
    this.phase = 'off';
    this.hostOp = null;
    if (notify) this.error = null;
    this.pushHud();
    if (had && notify) this.onLeft?.();
  }

  setReady(ready: boolean) { this.room?.update({ ready }); this.pushHud(); }

  /** Host: everyone sets sail now. */
  start() {
    const room = this.room;
    if (!room || !room.isHost) return;
    const spot = this.focus(_v) ? { x: _v.x, z: _v.z } : { x: 0, z: 0 };
    room.queue({ t: 'go', x: Math.round(spot.x), z: Math.round(spot.z) }, true);
    room.update({ playing: true });
    this.playing = true;
    this.phase = 'playing';
    this.begin(spot);
  }

  private begin(spot: { x: number; z: number }) {
    const slot = Math.max(0, this.room?.members.findIndex((m) => m.me) ?? 0);
    this.onStart?.(spot, slot);
    this.pushHud();
  }

  private fail(msg: string) {
    const room = this.room;
    this.room = null;
    room?.close();
    this.landNet?.clear();
    this.seaNet?.dispose();
    this.landNet = null;
    this.seaNet = null;
    this.peers.clear();
    this.playing = false;
    this.phase = 'error';
    this.error = msg;
    this.pushHud();
    this.onLeft?.();
  }

  private async command(c: Command) {
    const name = 'name' in c && c.name ? c.name : undefined;
    switch (c.type) {
      case 'coopCreate': await this.create(name); break;
      case 'coopJoin': await this.join(c.code, name); break;
      case 'coopLeave': this.leave(); break;
      case 'coopReady': this.setReady(c.ready ?? !this.room?.me.ready); break;
      case 'coopStart': this.start(); break;
      default: break;
    }
  }

  // ---------------------------------------------------------------- the network

  private peer(id: string): Peer {
    let p = this.peers.get(id);
    if (!p) { p = { name: 'A captain', clock: id === this.id ? this.hostClock : new ClockSync(), cap: null, heard: 0 }; this.peers.set(id, p); }
    return p;
  }

  private packet(p: Packet) {
    const room = this.room;
    if (!room || !room.members.some((m) => m.id === p.f)) return;
    const now = performance.now();
    const peer = this.peer(p.f);
    peer.clock.observe(p.ts, now);
    peer.heard = now;
    const name = room.members.find((m) => m.id === p.f)?.name ?? 'Captain';
    if (p.c) {
      const cap = unpackCaptain(p.c);
      if (cap) {
        peer.cap = cap;
        if (this.playing) {
          const onFoot = cap.mode === 'land' || (cap.mode === 'dead' && !!cap.body) ? cap.body : null;
          // The character is built the first time they come ashore.
          (onFoot ? this.landNet?.captain(p.f, name) : this.landNet?.captains.get(p.f))?.apply(p.ts, onFoot);
          if (this.seaNet) this.seaNet.remote(p.f).apply(p.ts, cap.ship);
        }
      }
    }
    if (p.w && p.f === room.hostId && !room.isHost) {
      this.hostOp = p.w.op;
      if (this.playing) {
        const foes = unpackFoes(p.w.l);
        this.landNet?.noteIds(foes);
        this.landNet?.applyFoes(p.ts, foes);
        this.seaNet?.applyHulls(p.ts, unpackHulls(p.w.s), this.focus(_v) ? _v : null);
      }
    }
    for (const e of p.e ?? []) this.event(p.f, name, e);
  }

  private count(map: Record<string, number>, k: string) { map[k] = (map[k] ?? 0) + 1; }

  private event(from: string, name: string, e: NetEvent) {
    const room = this.room!;
    this.count(this.counters.recv, e.t);
    const host = room.isHost;
    switch (e.t) {
      case 'h': if (host) this.landNet?.hostHit(from, e); break;
      case 'st': if (host) this.landNet?.hostStagger(e); break;
      case 'd': if (e.to === this.id) this.landNet?.hurtMe(e); break;
      case 'sh': if (host) this.seaNet?.hostShipHit(from, e); break;
      case 'bd': if (host) this.seaNet?.hostBoarded(e); break;
      case 'f': if (this.playing) this.seaNet?.fired(from, e); break;
      case 'k': if (!host) this.landNet?.killed(e); break;
      case 'ks': if (!host) this.seaNet?.sinking(e); break;
      case 'go':
        if (from === room.hostId && !this.playing) {
          this.playing = true;
          this.phase = 'playing';
          room.update({ playing: true });
          this.begin({ x: e.x, z: e.z });
        }
        break;
      case 'pf': this.landNet?.captains.get(from)?.shot(); break;
      case 'dug': hud.toast(`${name} dug up a chest!`, 'loot'); break;
      default: break;
    }
  }

  private membersChanged(list: Member[], prevHost: string) {
    const ids = new Set(list.map((m) => m.id));
    for (const id of [...this.peers.keys()]) {
      if (ids.has(id) || id === this.id) continue;
      const name = this.peers.get(id)?.name ?? 'A captain';
      this.peers.delete(id);
      this.colours.delete(id);
      this.landNet?.dropCaptain(id);
      this.seaNet?.dropRemote(id);
      if (this.phase === 'playing' || this.phase === 'lobby') hud.toast(`${name} left the crew`, 'info');
    }
    for (const m of list) {
      if (m.me) continue;
      const fresh = !this.peers.has(m.id);
      this.peer(m.id).name = m.name;
      if (fresh && this.phase !== 'connecting') hud.toast(`${m.name} joined the crew`, 'info');
    }
    const room = this.room;
    if (room && this.phase !== 'connecting' && prevHost && prevHost !== room.hostId) this.hostMoved(room.isHost);
    this.pushHud();
  }

  /** The host left: the oldest remaining captain takes over from the last snapshot. */
  private hostMoved(nowHost: boolean) {
    if (nowHost && !this.wasHost) {
      this.landNet?.promote();
      this.seaNet?.promote();
      hud.toast('The captain left: you lead the crew now', 'story', 4500);
    } else if (!nowHost && this.wasHost) {
      this.landNet?.demote();
      this.seaNet?.demote();
    } else {
      this.landNet?.resetClocks();
      this.seaNet?.resetClocks();
      const h = this.room?.members.find((m) => m.host);
      if (h) hud.toast(`${h.name} leads the crew now`, 'info');
    }
    if (nowHost !== this.wasHost) this.onHostChanged?.(nowHost);
    this.wasHost = nowHost;
  }

  // ---------------------------------------------------------------- our own captain

  private focus(out: THREE.Vector3) {
    const w = this.w;
    const lp = w?.land?.player;
    if (lp && hud.get().mode === 'land') { out.copy(lp.pos); return true; }
    const s = w?.naval?.player;
    if (s) { out.copy(s.position); return true; }
    if (lp) { out.copy(lp.pos); return true; }
    return false;
  }

  private mode(): NetMode {
    if (!this.playing) return 'lobby';
    const m = hud.get().mode;
    return m === 'sea' || m === 'land' || m === 'port' || m === 'dead' || m === 'title' ? m : m === 'boarding' ? 'sea' : 'title';
  }

  private captureState(dt: number): CaptainNet {
    const w = this.w!;
    const mode = this.mode();
    if (mode === 'lobby' || mode === 'title') return { mode, ship: null, body: null };
    const s = w.naval?.player;
    const ship: ShipNet | null = s && !s.sunk ? {
      cls: s.cls, x: s.position.x, z: s.position.z, heading: s.heading, speed: s.speed, sail: s.sailLevel,
      hull: s.hull, maxHull: s.maxHull, anchored: s.anchored, sinking: s.sinking, onFire: s.fires.length > 0,
    } : null;
    const p = w.land?.player;
    let body: BodyNet | null = null;
    if (p && (mode === 'land' || mode === 'dead')) {
      if (dt > 0) {
        this.vel.set((p.pos.x - this.prevBody.x) / dt, 0, (p.pos.z - this.prevBody.z) / dt);
        if (this.vel.lengthSq() > 400) this.vel.set(0, 0, 0);
      }
      this.prevBody.copy(p.pos);
      const a = p.char.action;
      const input = w.engine.input;
      body = {
        x: p.pos.x, y: p.pos.y, z: p.pos.z, yaw: p.yaw, vx: this.vel.x, vz: this.vel.z,
        clip: a && !a.done ? a.clip : null, progress: a?.progress ?? 0,
        aiming: p.camera.aiming, blocking: p.alive && !p.locked && !p.carrying && p.weapon === 'cutlass' && input.down('aim'),
        pistol: p.weapon === 'pistol', carrying: p.carrying, swimming: p.isSwimming, airborne: !p.char.grounded, alive: p.alive,
        hp: p.hp, maxHp: p.maxHp,
      };
      // A pistol shot: the ball left the barrel.
      if (this.lastAmmo > 0 && p.ammo === 0) this.room?.queue({ t: 'pf' });
      this.lastAmmo = p.ammo;
    }
    return { mode, ship, body };
  }

  // ---------------------------------------------------------------- ticks

  fixed() {
    if (!this.room || !this.playing) return;
    this.seaNet?.fixed(performance.now());
  }

  update(dt: number) {
    const room = this.room;
    if (!room || !this.w) return;
    const now = performance.now();
    room.setState(packCaptain(this.captureState(dt)));
    if (room.isHost && this.playing) {
      this.snapT -= dt * 1000;
      if (this.snapT <= 0) {
        this.snapT = SNAPSHOT_MS;
        room.setWorld({ l: this.landNet ? packFoes(this.landNet.hostSnapshot()) : [], s: this.seaNet ? packHulls(this.seaNet.hostSnapshot()) : [], op: this.myOp });
      }
    } else room.setWorld(null);
    room.tick(now);
    // A partner silent for 8 s is hidden until they speak again (a sleeping tab, a lost connection).
    for (const [id, p] of this.peers) {
      if (id === this.id || !p.heard || now - p.heard < LOST_MS) continue;
      p.heard = 0;
      p.cap = null;
      this.landNet?.dropCaptain(id);
      this.seaNet?.dropRemote(id);
    }
    if (this.playing) {
      const names = (id: string) => this.nameOf(id);
      this.landNet?.update(dt, now, names);
      this.seaNet?.update(names);
    }
    this.hudT -= dt;
    if (this.hudT <= 0) { this.hudT = 0.25; this.pushHud(); }
  }

  private nameOf(id: string) {
    const m = this.room?.members.find((x) => x.id === id);
    return { name: m?.name ?? 'Captain', colour: this.colourOf(id) };
  }

  /** A captain keeps their colour for the whole voyage (the first free one when first seen). */
  private colours = new Map<string, string>();
  private colourOf(id: string) {
    let c = this.colours.get(id);
    if (!c) {
      const used = new Set(this.colours.values());
      c = TAG_COLOURS.find((x) => !used.has(x)) ?? TAG_COLOURS[this.colours.size % TAG_COLOURS.length];
      this.colours.set(id, c);
    }
    return c;
  }

  private pushHud() {
    const room = this.room;
    if (!room) { hud.set({ coop: { ...OFF, phase: this.phase === 'error' ? 'error' : 'off', error: this.error } }); return; }
    const me = this.w?.land?.player;
    const myShip = this.w?.naval?.player;
    const players: CoopPlayer[] = room.members.map((m) => {
      const cap = m.me ? null : this.peers.get(m.id)?.cap ?? null;
      const where: CoopPlayer['where'] = m.me ? this.mode() : !m.playing ? 'lobby' : cap?.mode === 'lobby' ? 'lobby' : cap?.mode ?? 'sea';
      let hp = 0, maxHp = 0;
      if (where === 'lobby' || where === 'title') { /* no health before setting sail */ } else if (m.me) {
        if (me && (where === 'land' || where === 'dead')) { hp = me.hp; maxHp = me.maxHp; }
        else if (myShip) { hp = myShip.hull; maxHp = myShip.maxHull; }
      } else if (cap?.body && (where === 'land' || where === 'dead')) { hp = cap.body.hp; maxHp = cap.body.maxHp; }
      else if (cap?.ship) { hp = cap.ship.hull; maxHp = cap.ship.maxHull; }
      return {
        id: m.id, name: m.name, host: m.host, me: m.me, ready: m.ready, where, hp: Math.round(hp), maxHp: Math.round(maxHp),
        ping: m.me ? null : room.ping(m.id), colour: this.colourOf(m.id),
      };
    });
    const hostPing = room.isHost ? minPing(room) : room.ping(room.hostId);
    hud.set({
      coop: {
        phase: this.phase, code: room.code, link: inviteLink(room.code), transport: room.transport.kind, host: room.isHost,
        ready: room.me.ready, error: this.error, ping: hostPing, players,
      },
    });
  }

  dispose() {
    this.leave(false);
    this.offCommands();
    hud.set({ coop: OFF });
  }
}

function spotOf(c: CaptainNet | null | undefined) {
  if (!c) return null;
  if (c.ship) return { x: c.ship.x, z: c.ship.z };
  if (c.body) return { x: c.body.x, z: c.body.z };
  return null;
}

function minPing(room: Room) {
  let best: number | null = null;
  for (const m of room.others) { const p = room.ping(m.id); if (p !== null && (best === null || p < best)) best = p; }
  return best;
}

/*
 * ---------------------------------------------------------------- integrating with game.ts (for the lead)
 *
 * boot.ts: after naval and land are added:
 *     const coop = engine.add(new Coop({ transport: () => { const c = getBrowserClient(); return c ? new SupabaseTransport(c) : new LocalTransport(); },
 *                                        name: () => cloud.state.profile.captainName || 'Captain' }));
 *     coop.attach({ engine, islands, land, naval });   // and pass coop to Game (World.coop)
 *
 * game.ts:
 *   init():          coop.onStart = (spot, slot) => this.startCoop(spot, slot);
 *                    coop.onEnemyKilled = (kind, byMe) => { if (byMe) this.p.stats.kills++; if (this.p.active) this.p.active.killed++; this.checkOp(); };
 *                    coop.onHostChanged = (host) => { if (host) { this.fleetSpawned = false; this.guardsSpawned = false; } };
 *   startCoop(spot, slot):  if (mode === 'title') transition(() => { p.ship = { ...p.ship, x: spot.x + 60 * slot, z: spot.z + 40 * slot };
 *                    placeShip(...); startPlaying(); })  -- each captain keeps their own ship class, progress and wallet.
 *   tickOperation(): guard the two spawn blocks with `coop.canSpawnWorld()`; use
 *                    `coop.partyNear(isl.center.x, isl.center.z, isl.radius + 900)` instead of only the host's distance, and
 *                    spawn guards when `coop.partyNear(camp.x, camp.z, 120)` (a guest ashore), not only when the host is.
 *                    After naval.spawn(...) of an operation ship: `coop.markOpShip(s)`.
 *   update():        in the sinking loop: `if (sh.sinking && sh.faction !== 'player' && !doomed.has(sh) && coop.earnsCredit(sh))`
 *                    (guests' copies sink when the host's ship sinks; each captain then calls their own sinkReward).
 *                    For guests, count operation ships with `coop.isOpShip(sh)` as well as opShips.has(sh).
 *   startOperation/completeOp: `coop.setOperation(op.id | null)` so the crew sees the host's operation (coop.hostOperation).
 *   onChest():       `coop.dug(siteId)` (a toast for the others).
 *   naval.fleet:     keep `enabled` false on guests (`coop.canSpawnWorld()`).
 *   quitToTitle:     `coop.leave()`.
 * GameShell: mount <CoopButton /> in the title menu (it opens <CoopLobby /> itself, in a portal, and opens it by itself
 * for an invite link /play?room=CODE) and <CoopHud /> in the HUD while playing, both from components/lobby.
 */
