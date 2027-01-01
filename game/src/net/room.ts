/**
 * A co-op room on top of a Transport: who is in it, who is host, and a send budget.
 *
 *   - Host: the member with the smallest `since` (the creator; after they leave, the oldest remaining). Every client
 *     computes the same answer from the presence list, so host migration needs no messages.
 *   - Batching: the client's own state, the host's world and queued events go out together in one packet, 10 times a
 *     second while something changes and 3 times a second while idle. Urgent events (hits) may go out at once while
 *     the budget allows. Hard cap: 15 packets a second (the Supabase quota is shared).
 *   - Ping: a ping rides in the packets; whoever hears it answers in their next packet, saying how long they held it,
 *     so the round trip excludes the batching delay.
 */
import { cleanName, type PresenceMeta, type Transport } from './transport';
import { readPacket, type NetEvent, type Packet, type WorldNet } from './pack';

export interface Member extends PresenceMeta {
  host: boolean;
  me: boolean;
  /** Round trip to this member (ms), or null until measured. */
  ping: number | null;
}

const TICK_MS = 100;
const IDLE_MS = 333;
const MAX_PER_SEC = 15;
const PING_EVERY = 2500;

export interface RoomStats { sentPerSec: number; recvPerSec: number; bytesPerSec: number; sent: number; recv: number }

export class Room {
  members: Member[] = [];
  hostId = '';
  onPacket: (p: Packet) => void = () => {};
  onMembers: (list: Member[], prevHost: string) => void = () => {};
  readonly stats: RoomStats = { sentPerSec: 0, recvPerSec: 0, bytesPerSec: 0, sent: 0, recv: 0 };

  private meta: PresenceMeta;
  private state: number[] | null = null;
  private lastSentState = '';
  private world: WorldNet | null = null;
  private events: NetEvent[] = [];
  private urgent = false;
  private lastFlush = 0;
  private tokens = MAX_PER_SEC;
  private tokenT = 0;
  private pingT = 0;
  private pings = new Map<string, number>();
  /** Pongs to send: who asked, their stamp, when we heard it. */
  private pongs: { to: string; n: number; heard: number }[] = [];
  private window = { t: 0, sent: 0, recv: 0, bytes: 0 };
  private closed = false;

  constructor(readonly transport: Transport, readonly id: string, readonly code: string, name: string) {
    this.meta = { id, name: cleanName(name), ready: false, since: 0, playing: false };
    transport.onPacket = (v) => this.receive(v);
    transport.onPresence = (list) => this.presence(list);
  }

  get isHost() { return this.hostId === this.id; }
  get me() { return this.meta; }
  get others() { return this.members.filter((m) => !m.me); }

  /**
   * Opens the channel. `create`: a new room (we are its first member). Otherwise joins and waits for the presence
   * list; an empty room fails with a friendly message.
   */
  async open(create: boolean) {
    await this.transport.connect(this.code, this.id);
    if (create) {
      this.meta.since = Date.now();
    } else {
      const others = await this.waitForOthers(4000);
      if (!others.length) throw new Error('No crew is sailing under that code. Check it and try again.');
      if (others.length >= 4) throw new Error('That crew is full (4 captains).');
      this.meta.since = Math.max(Date.now(), ...others.map((o) => o.since + 1));
    }
    await this.transport.track(this.meta);
  }

  private seen: PresenceMeta[] = [];
  private waitForOthers(ms: number) {
    return new Promise<PresenceMeta[]>((resolve) => {
      const t0 = performance.now();
      const check = () => {
        const o = this.seen.filter((m) => m.id !== this.id);
        // Wait a little after the first sighting so a full list arrives.
        if (o.length && performance.now() - t0 > 400) resolve(o);
        else if (performance.now() - t0 > ms) resolve(o);
        else setTimeout(check, 100);
      };
      check();
    });
  }

  /** Changes our presence entry (ready, in game, name). */
  update(p: Partial<Pick<PresenceMeta, 'ready' | 'playing' | 'name'>>) {
    if (p.name !== undefined) p.name = cleanName(p.name);
    this.meta = { ...this.meta, ...p };
    if (!this.closed) void this.transport.track(this.meta);
  }

  private presence(list: PresenceMeta[]) {
    this.seen = list;
    const byId = new Map<string, PresenceMeta>();
    for (const m of list) byId.set(m.id, m);
    if (this.meta.since) byId.set(this.id, this.meta);
    const sorted = [...byId.values()].filter((m) => m.since > 0).sort((a, b) => a.since - b.since || (a.id < b.id ? -1 : 1));
    const prevHost = this.hostId;
    this.hostId = sorted[0]?.id ?? this.id;
    this.members = sorted.slice(0, 4).map((m) => ({ ...m, host: m.id === this.hostId, me: m.id === this.id, ping: this.pings.get(m.id) ?? null }));
    for (const id of [...this.pings.keys()]) if (!byId.has(id)) this.pings.delete(id);
    this.onMembers(this.members, prevHost);
  }

  /** The latest state of our captain (sent with the next packet). */
  setState(c: number[] | null) { this.state = c; }
  /** The host's world (sent with every packet while we are host). */
  setWorld(w: WorldNet | null) { this.world = w; }
  /** Queues an event for the next packet; `urgent` sends as soon as the budget allows. */
  queue(e: NetEvent, urgent = false) {
    this.events.push(e);
    if (urgent) this.urgent = true;
  }

  ping(id: string) { return this.pings.get(id) ?? null; }

  /** Call every frame with performance.now(). */
  tick(now: number) {
    if (this.closed) return;
    this.tokens = Math.min(MAX_PER_SEC, this.tokens + ((now - (this.tokenT || now)) / 1000) * MAX_PER_SEC);
    this.tokenT = now;
    if (now - this.pingT > PING_EVERY && this.others.length) {
      this.pingT = now;
      this.events.push({ t: 'pi', n: 0 });
    }
    const since = now - this.lastFlush;
    const stateKey = this.state ? this.state.join(',') : '';
    const busyWorld = !!this.world && this.isHost && (this.world.l.length > 0 || this.world.s.length > 0);
    const changed = stateKey !== this.lastSentState || busyWorld;
    const due = since >= (changed || this.events.length ? TICK_MS : IDLE_MS) || (this.urgent && since >= 30);
    if (due && this.tokens >= 1) this.flush(now, stateKey);
    if (now - this.window.t >= 1000) {
      const s = (now - this.window.t) / 1000;
      this.stats.sentPerSec = +(this.window.sent / s).toFixed(1);
      this.stats.recvPerSec = +(this.window.recv / s).toFixed(1);
      this.stats.bytesPerSec = Math.round(this.window.bytes / s);
      this.window = { t: now, sent: 0, recv: 0, bytes: 0 };
    }
  }

  private flush(now: number, stateKey: string) {
    if (!this.others.length) {
      // Alone in the room: nothing to say (the budget is for others), but keep events from piling up.
      this.events.length = 0;
      this.urgent = false;
      this.lastFlush = now;
      return;
    }
    for (const p of this.pongs) this.events.push({ t: 'po', n: p.n + (now - p.heard), to: p.to });
    this.pongs.length = 0;
    // Pings carry the moment they leave, so the batching delay is not counted.
    for (const e of this.events) if (e.t === 'pi') e.n = now;
    const p: Packet = { f: this.id, ts: Math.round(now) };
    if (this.state) p.c = this.state;
    if (this.world && this.isHost) p.w = this.world;
    if (this.events.length) p.e = this.events.splice(0, 64);
    if (this.transport.send(p)) {
      this.tokens -= 1;
      this.stats.sent++;
      this.window.sent++;
      this.window.bytes += JSON.stringify(p).length;
    }
    this.lastSentState = stateKey;
    this.lastFlush = now;
    this.urgent = this.events.length > 0 && this.urgent;
  }

  private receive(v: unknown) {
    const p = readPacket(v);
    if (!p || p.f === this.id) return;
    this.stats.recv++;
    this.window.recv++;
    const now = performance.now();
    if (p.e) {
      for (const e of p.e) {
        if (e.t === 'pi') this.pongs.push({ to: p.f, n: e.n, heard: now });
        else if (e.t === 'po' && e.to === this.id) {
          // e.n = our stamp plus how long they held it: now - e.n is the wire round trip.
          const rtt = Math.max(1, Math.round(now - e.n));
          const prev = this.pings.get(p.f);
          this.pings.set(p.f, prev === undefined ? rtt : Math.round(prev * 0.7 + rtt * 0.3));
          const m = this.members.find((x) => x.id === p.f);
          if (m) m.ping = this.pings.get(p.f)!;
        }
      }
    }
    this.onPacket(p);
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.transport.close();
  }
}

/** A random id for this browser tab's captain. */
export function newPlayerId() {
  const c = globalThis.crypto;
  if (c?.randomUUID) return c.randomUUID().slice(0, 12);
  return Math.random().toString(36).slice(2, 14);
}
