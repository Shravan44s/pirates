/**
 * How packets travel between the captains in a room. Two interchangeable kinds:
 *   - SupabaseTransport: Supabase Realtime broadcast + presence on channel `pirates-room-<CODE>` (the real game);
 *   - LocalTransport: the browser's BroadcastChannel, between tabs of one browser (benches and tests, no network).
 * Both give the same three things: packets from the others (never our own), the list of who is in the room (presence,
 * with name, ready state and join order), and connection status.
 */
import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js';
import { roomChannel } from './code';

/** What each captain says about themselves in the room's presence list. */
export interface PresenceMeta {
  id: string;
  name: string;
  ready: boolean;
  /** Join order: the smallest is the host. Joiners pick one above everyone present, so clock skew cannot reorder. */
  since: number;
  /** In the game (not in the lobby). */
  playing: boolean;
}

export type TransportStatus = 'connected' | 'error' | 'closed';

export interface Transport {
  readonly kind: 'supabase' | 'local';
  /** Joins the room's channel; resolves once packets can flow. Rejects with a readable message. */
  connect(code: string, myId: string): Promise<void>;
  /** Puts (or updates) our entry in the presence list. */
  track(meta: PresenceMeta): Promise<void>;
  /** Sends a packet to everyone else in the room. False when the transport refused it (closed, rate limited). */
  send(payload: unknown): boolean;
  close(): void;
  onPacket: (payload: unknown) => void;
  onPresence: (list: PresenceMeta[]) => void;
  onStatus: (s: TransportStatus, detail?: string) => void;
}

const noop = () => {};

export function readMeta(v: unknown): PresenceMeta | null {
  if (!v || typeof v !== 'object') return null;
  const m = v as Record<string, unknown>;
  if (typeof m.id !== 'string' || typeof m.name !== 'string' || typeof m.since !== 'number') return null;
  return { id: m.id.slice(0, 40), name: cleanName(m.name), ready: m.ready === true, since: m.since, playing: m.playing === true };
}

/** Names come from other people's browsers: no control characters or markup, 20 characters at most. */
export function cleanName(s: string) {
  // eslint-disable-next-line no-control-regex
  const t = s.replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, 20);
  return t || 'Captain';
}

// ---------------------------------------------------------------- Supabase Realtime

export class SupabaseTransport implements Transport {
  readonly kind = 'supabase' as const;
  onPacket: (payload: unknown) => void = noop;
  onPresence: (list: PresenceMeta[]) => void = noop;
  onStatus: (s: TransportStatus, detail?: string) => void = noop;
  private ch: RealtimeChannel | null = null;
  private myId = '';

  /**
   * `private: true` uses a private channel: needs a signed-in player and RLS policies on realtime.messages (see the
   * co-op notes). The default public channel needs neither, as long as the project allows public Realtime access.
   */
  constructor(private client: SupabaseClient, private opts: { private?: boolean } = {}) {}

  connect(code: string, myId: string) {
    this.myId = myId;
    // self: false = our own broadcasts are not echoed back to us.
    const ch = this.client.channel(roomChannel(code), { config: { broadcast: { self: false, ack: false }, presence: { key: myId }, private: !!this.opts.private } });
    this.ch = ch;
    ch.on('broadcast', { event: 'p' }, (m: { payload?: unknown }) => this.onPacket(m.payload));
    ch.on('presence', { event: 'sync' }, () => {
      const state = ch.presenceState();
      const list: PresenceMeta[] = [];
      for (const metas of Object.values(state)) {
        // One entry per key; the newest track() wins.
        const m = readMeta(metas[metas.length - 1]);
        if (m) list.push(m);
      }
      this.onPresence(list);
    });
    return new Promise<void>((resolve, reject) => {
      let done = false;
      ch.subscribe((status, err) => {
        if (status === 'SUBSCRIBED') {
          if (!done) { done = true; resolve(); }
          this.onStatus('connected');
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          const raw = err?.message ?? '';
          // A project that only allows private channels refuses public ones with an authorisation error.
          const msg = /unauthori|permission|private/i.test(raw) ? 'Online crews are switched off on this server (Realtime public access). Try again later.'
            : status === 'TIMED_OUT' ? 'The harbour did not answer (timed out). Check your connection.' : raw || 'Could not open the room';
          if (!done) { done = true; reject(new Error(msg)); }
          this.onStatus('error', msg);
        } else if (status === 'CLOSED') this.onStatus('closed');
      });
    });
  }

  async track(meta: PresenceMeta) {
    if (!this.ch) return;
    await this.ch.track({ ...meta, id: this.myId });
  }

  send(payload: unknown) {
    if (!this.ch) return false;
    void this.ch.send({ type: 'broadcast', event: 'p', payload });
    return true;
  }

  close() {
    const ch = this.ch;
    this.ch = null;
    if (!ch) return;
    void ch.untrack().catch(noop);
    void this.client.removeChannel(ch);
  }
}

// ---------------------------------------------------------------- BroadcastChannel (one browser, no network)

type LocalMsg =
  | { k: 'p'; payload: unknown }
  | { k: 'meta'; meta: PresenceMeta }
  | { k: 'who' }
  | { k: 'bye'; id: string };

/** Presence over BroadcastChannel: everyone repeats their entry every second; silent for 3 s = gone. */
export class LocalTransport implements Transport {
  readonly kind = 'local' as const;
  onPacket: (payload: unknown) => void = noop;
  onPresence: (list: PresenceMeta[]) => void = noop;
  onStatus: (s: TransportStatus, detail?: string) => void = noop;
  private bc: BroadcastChannel | null = null;
  private me: PresenceMeta | null = null;
  private others = new Map<string, { meta: PresenceMeta; seen: number }>();
  private beat: ReturnType<typeof setInterval> | null = null;
  private myId = '';

  async connect(code: string, myId: string) {
    if (typeof BroadcastChannel === 'undefined') throw new Error('This browser has no BroadcastChannel');
    this.myId = myId;
    const bc = new BroadcastChannel(roomChannel(code));
    this.bc = bc;
    bc.onmessage = (ev: MessageEvent<LocalMsg>) => this.receive(ev.data);
    bc.postMessage({ k: 'who' } satisfies LocalMsg);
    this.beat = setInterval(() => this.heartbeat(), 1000);
    this.onStatus('connected');
    // Give the others a moment to answer 'who' so the first presence list is complete (like a Supabase sync).
    await new Promise((r) => setTimeout(r, 250));
    this.emit();
  }

  private receive(m: LocalMsg) {
    if (!m || typeof m !== 'object') return;
    if (m.k === 'p') this.onPacket(m.payload);
    else if (m.k === 'who') { if (this.me) this.bc?.postMessage({ k: 'meta', meta: this.me } satisfies LocalMsg); }
    else if (m.k === 'meta') {
      const meta = readMeta(m.meta);
      if (!meta || meta.id === this.myId) return;
      const had = this.others.get(meta.id);
      this.others.set(meta.id, { meta, seen: performance.now() });
      if (!had || JSON.stringify(had.meta) !== JSON.stringify(meta)) this.emit();
    } else if (m.k === 'bye') { if (this.others.delete(m.id)) this.emit(); }
  }

  private heartbeat() {
    if (this.me) this.bc?.postMessage({ k: 'meta', meta: this.me } satisfies LocalMsg);
    const now = performance.now();
    let gone = false;
    for (const [id, o] of this.others) if (now - o.seen > 3000) { this.others.delete(id); gone = true; }
    if (gone) this.emit();
  }

  private emit() {
    const list = [...this.others.values()].map((o) => o.meta);
    if (this.me) list.push(this.me);
    this.onPresence(list);
  }

  async track(meta: PresenceMeta) {
    this.me = { ...meta, id: this.myId };
    this.bc?.postMessage({ k: 'meta', meta: this.me } satisfies LocalMsg);
    this.emit();
  }

  send(payload: unknown) {
    if (!this.bc) return false;
    this.bc.postMessage({ k: 'p', payload } satisfies LocalMsg);
    return true;
  }

  close() {
    if (this.beat) clearInterval(this.beat);
    this.beat = null;
    this.bc?.postMessage({ k: 'bye', id: this.myId } satisfies LocalMsg);
    this.bc?.close();
    this.bc = null;
    this.others.clear();
    this.me = null;
  }
}
