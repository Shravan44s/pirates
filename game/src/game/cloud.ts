/**
 * The game's client for saves and the economy. Offline-first, two modes:
 *   'cloud'  a player is signed in (Google or email; the accounts are shared with Shift-back). The database decides every
 *            reward and purchase (public.pirates_* functions); saves sync with a revision check.
 *   'local'  no Supabase settings, or a guest who has not signed in. The same rules (cloud-rules.ts) run against a store in
 *            localStorage, so the game plays identically.
 * When a guest signs in, `importAvailable` turns true: the interface can offer `importGuest()`, which brings the guest's
 * story save and (capped) wealth into the account once.
 *
 * Every economy call answers with the new wallet and owned state, also when it is refused. Runs in the browser bundle: no
 * Next.js server code here.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { env } from '../../../lib/env';
import { getBrowserClient } from '../../../lib/supabase/client';
import type { AmmoId, ShipClass, TaskKind, UpgradeTrack } from '../story/data';
import {
  LocalEconomy, MAX_SEED, RULES, cleanName, freshLocal, freshOwned, freshStats, freshWallet, isAmmo, isLootKind, isShipClass, isTrack,
  saveBytes,
} from './cloud-rules';
import type { Answer, Economy, LocalData, LootSite, Owned, Price, Profile, Reason, RunInfo, RunOutcome, RunState, Stats, Wallet } from './cloud-rules';

export type { Economy, LootSite, Owned, Price, Profile, Reason, RunInfo, RunOutcome, Stats, Wallet } from './cloud-rules';
export type CloudMode = 'cloud' | 'local';
/** The game's own save: story progress and settings (at most 32 KB of JSON). Money and ships are not read from it. */
export type SaveData = Record<string, unknown>;

/** 'offline': Supabase could not be reached, nothing changed. */
export type CallStatus = 'ok' | 'rejected' | 'busy' | 'offline';
export interface CallResult extends Economy {
  ok: boolean;
  status: CallStatus;
  reason: Reason | null;
}
export interface RunResult extends CallResult { run: RunInfo | null }
export interface ClaimResult extends CallResult { loot: LootSite | null; stats: Stats }
export interface SinkResult extends CallResult { reward: Price | null; stats: Stats }
export interface FinishResult extends CallResult { run: RunInfo | null; stats: Stats }
export interface BuyResult extends CallResult { /** The new level, for upgrades. */ level: number | null }
export interface ImportResult extends CallResult { credited: Price | null; saveImported: boolean }
export interface LoadResult extends Economy {
  mode: CloudMode;
  save: SaveData | null;
  revision: number;
  stats: Stats;
  profile: Profile;
  importAvailable: boolean;
}
/**
 * 'saved': stored (in local mode, or on the server). 'queued': kept in this browser, sent when possible.
 * 'conflict': another device saved newer progress; `data` is that copy, and it is now the current save.
 * 'rejected': not a valid save (too large, not an object).
 */
export interface SaveResult { status: 'saved' | 'queued' | 'conflict' | 'rejected'; revision: number; data: SaveData | null; reason: string | null }
export interface CloudSnapshot extends Economy {
  mode: CloudMode;
  ready: boolean;
  userId: string | null;
  stats: Stats;
  profile: Profile;
  importAvailable: boolean;
  /** Unsent save edits. */
  pending: boolean;
}

/** What cloud.ts needs from localStorage. */
export interface KeyValue { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void }
export interface CloudOptions {
  /** Supabase client; default the browser one (null in local-only mode). */
  client?: SupabaseClient | null;
  storage?: KeyValue;
  now?: () => number;
  /** Milliseconds a save waits for more changes before it is sent. */
  debounceMs?: number;
}

const GUEST_KEY = 'pirates.guest.v1';
const cacheKey = (uid: string) => `pirates.cloud.${uid}.v1`;

interface CloudCache {
  /** The server revision `data` is based on. */
  base: number;
  data: SaveData | null;
  pending: boolean;
  economy: Economy;
  stats: Stats;
  profile: Profile;
}

// ------------------------------------------------------------------ reading answers (the network is not trusted to be well formed)

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const int = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.trunc(v) : typeof v === 'string' && /^-?\d+$/.test(v) ? Number(v) : null);

function readWallet(v: unknown): Wallet | null {
  if (!isObj(v)) return null;
  const gold = int(v.gold), jewels = int(v.jewels), diamonds = int(v.diamonds);
  return gold === null || jewels === null || diamonds === null ? null : { gold, jewels, diamonds };
}
function readPrice(v: unknown): Price | null {
  return readWallet(v);
}
function readOwned(v: unknown): Owned | null {
  if (!isObj(v) || !Array.isArray(v.ships) || !Array.isArray(v.ammo) || !isObj(v.upgrades) || !isShipClass(v.ship)) return null;
  const upgrades = freshOwned().upgrades;
  for (const [k, l] of Object.entries(v.upgrades)) if (isTrack(k)) upgrades[k] = Math.max(0, Math.min(5, int(l) ?? 0));
  return { ships: v.ships.filter(isShipClass), ship: v.ship, upgrades, ammo: v.ammo.filter(isAmmo) };
}
function readStats(v: unknown): Stats | null {
  if (!isObj(v)) return null;
  return { plunder: int(v.plunder) ?? 0, shipsSunk: int(v.shipsSunk) ?? 0, digs: int(v.digs) ?? 0, runs: int(v.runs) ?? 0, playSeconds: int(v.playSeconds) ?? 0 };
}
function readProfile(v: unknown): Profile | null {
  if (!isObj(v) || typeof v.captainName !== 'string') return null;
  return { captainName: v.captainName, appearance: isObj(v.appearance) ? v.appearance : {} };
}
function readSite(v: unknown): LootSite | null {
  if (!isObj(v) || typeof v.site !== 'string' || !isLootKind(v.kind)) return null;
  const p = readPrice(v), qty = int(v.qty);
  return p && qty !== null ? { site: v.site, kind: v.kind, qty, ...p } : null;
}
const RUN_STATES: RunState[] = ['active', 'success', 'failed', 'abandoned', 'expired'];
function readRun(v: unknown): RunInfo | null {
  if (!isObj(v) || typeof v.id !== 'string' || typeof v.op !== 'string' || typeof v.island !== 'string' || !Array.isArray(v.sites)) return null;
  const seed = int(v.seed), state = RUN_STATES.find((s) => s === v.state);
  if (seed === null || !state) return null;
  return {
    id: v.id, op: v.op, island: v.island, seed, danger: int(v.danger) ?? 1, budget: int(v.budget) ?? 0, state,
    sites: v.sites.map(readSite).filter((s): s is LootSite => s !== null),
    startedAt: typeof v.startedAt === 'string' ? v.startedAt : new Date().toISOString(),
    claimed: Array.isArray(v.claimed) ? v.claimed.filter((s): s is string => typeof s === 'string') : [],
    sinks: int(v.sinks) ?? 0,
  };
}
/** An economy answer from the database or LocalEconomy. Null when it is not one. */
function readAnswer(v: unknown): Answer | null {
  if (!isObj(v)) return null;
  const wallet = readWallet(v.wallet), owned = readOwned(v.owned);
  const status = v.status === 'ok' || v.status === 'rejected' || v.status === 'busy' ? v.status : null;
  if (!wallet || !owned || !status) return null;
  const a: Answer = { status, wallet, owned, reason: typeof v.reason === 'string' ? (v.reason as Reason) : null };
  if ('run' in v) a.run = readRun(v.run);
  const loot = readSite(v.loot), reward = readPrice(v.reward), level = int(v.level), stats = readStats(v.stats);
  if (loot) a.loot = loot;
  if (reward) a.reward = reward;
  if (level !== null) a.level = level;
  if (stats) a.stats = stats;
  return a;
}

const memoryStorage = (): KeyValue => {
  const m = new Map<string, string>();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) };
};
const defaultStorage = (): KeyValue => {
  try {
    if (typeof localStorage !== 'undefined') return localStorage;
  } catch {
    // Some browsers refuse storage in private windows.
  }
  return memoryStorage();
};
const randomSeed = () => {
  const u = new Uint32Array(1);
  globalThis.crypto.getRandomValues(u);
  return 1 + (u[0] % MAX_SEED);
};
const newId = () => globalThis.crypto.randomUUID();
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

// ------------------------------------------------------------------ the client

export function createCloud(opts: CloudOptions = {}) {
  const storage = opts.storage ?? defaultStorage();
  const now = opts.now ?? Date.now;
  const debounceMs = opts.debounceMs ?? 1500;
  let client: SupabaseClient | null = null;
  let mode: CloudMode = 'local';
  let ready = false;
  let userId: string | null = null;
  let imported = true;
  let guest = readGuest();
  let cache: CloudCache | null = null;
  let initOnce: Promise<CloudMode> | null = null;
  const listeners = new Set<(s: CloudSnapshot) => void>();
  const conflictListeners = new Set<(data: SaveData | null, revision: number) => void>();

  function readGuest(): LocalData {
    try {
      const raw = storage.getItem(GUEST_KEY);
      const v: unknown = raw ? JSON.parse(raw) : null;
      if (isObj(v) && v.version === 1 && readWallet(v.wallet) && readOwned(v.owned)) return { ...freshLocal(), ...(v as Partial<LocalData>) } as LocalData;
    } catch {
      // A broken store starts over rather than stopping the game.
    }
    return freshLocal();
  }
  const writeGuest = () => storage.setItem(GUEST_KEY, JSON.stringify(guest));
  const engine = () => new LocalEconomy(guest, now);

  function readCache(uid: string): CloudCache | null {
    try {
      const raw = storage.getItem(cacheKey(uid));
      const v: unknown = raw ? JSON.parse(raw) : null;
      if (isObj(v) && typeof v.base === 'number' && isObj(v.economy)) return v as unknown as CloudCache;
    } catch {
      // Start from the server copy.
    }
    return null;
  }
  const writeCache = () => {
    if (userId && cache) storage.setItem(cacheKey(userId), JSON.stringify(cache));
  };
  const emptyCache = (): CloudCache => ({
    base: 0, data: null, pending: false, economy: { wallet: freshWallet(), owned: freshOwned() }, stats: freshStats(),
    profile: { captainName: 'Captain', appearance: {} },
  });

  const guestHasProgress = () => {
    const f = freshLocal();
    return guest.save !== null || guest.stats.plunder > 0 || JSON.stringify(guest.wallet) !== JSON.stringify(f.wallet)
      || JSON.stringify(guest.owned) !== JSON.stringify(f.owned);
  };
  const importAvailable = () => mode === 'cloud' && !!userId && !imported && guestHasProgress() && !guest.importedTo.includes(userId);

  function snapshot(): CloudSnapshot {
    const c = mode === 'cloud' && cache ? cache : null;
    const economy = c ? c.economy : { wallet: guest.wallet, owned: guest.owned };
    return {
      mode, ready, userId: mode === 'cloud' ? userId : null, importAvailable: importAvailable(), pending: c?.pending ?? false,
      ...clone(economy), stats: clone(c ? c.stats : guest.stats), profile: clone(c ? c.profile : guest.profile),
    };
  }
  const notify = () => {
    const s = snapshot();
    for (const f of listeners) f(s);
  };

  // ---------------------------------------------------------------- talking to Supabase

  /** Calls a pirates_* function. Undefined when it could not be reached (or the session is gone). */
  async function rpc(fn: string, args: Record<string, unknown> = {}): Promise<unknown> {
    if (!client) return undefined;
    try {
      const { data, error } = await client.rpc(fn, args);
      return error ? undefined : (data as unknown);
    } catch {
      return undefined;
    }
  }

  /** Runs an economy call in the current mode and turns the answer into a result. */
  async function economyCall(local: (e: LocalEconomy) => Answer, fn: string, args: Record<string, unknown>): Promise<{ base: CallResult; answer: Answer | null }> {
    if (!ready) await cloud.init();
    let answer: Answer | null;
    if (mode === 'local') {
      answer = local(engine());
      writeGuest();
    } else {
      answer = readAnswer(await rpc(fn, args));
      if (answer && cache) {
        cache.economy = { wallet: answer.wallet, owned: answer.owned };
        if (answer.stats) cache.stats = answer.stats;
        writeCache();
      }
    }
    if (answer) notify();
    const economy = answer ? { wallet: answer.wallet, owned: answer.owned } : clone(mode === 'cloud' && cache ? cache.economy : { wallet: guest.wallet, owned: guest.owned });
    const base: CallResult = answer
      ? { ok: answer.status === 'ok', status: answer.status, reason: answer.reason ?? null, ...economy }
      : { ok: false, status: 'offline', reason: null, ...economy };
    return { base, answer };
  }
  const currentStats = () => clone(mode === 'cloud' && cache ? cache.stats : guest.stats);

  async function enterCloud(uid: string) {
    if (mode === 'cloud' && userId === uid) return;
    mode = 'cloud';
    userId = uid;
    cache = readCache(uid) ?? emptyCache();
    imported = true;
    await loadCloud();
  }
  function enterLocal() {
    if (saveTimer) clearTimeout(saveTimer);
    // Unsent edits stay in this account's browser copy and go out at its next sign-in.
    const w = waiting;
    waiting = [];
    for (const f of w) f({ status: 'queued', revision: cache?.base ?? 0, data: cache?.data ?? null, reason: null });
    mode = 'local';
    userId = null;
    cache = null;
    notify();
  }

  /** Fetches everything from the server and settles the save against this browser's copy. */
  async function loadCloud(): Promise<boolean> {
    const v = await rpc('pirates_load');
    if (!isObj(v) || !cache) return false;
    const wallet = readWallet(v.wallet), owned = readOwned(v.owned);
    if (!wallet || !owned) return false;
    cache.economy = { wallet, owned };
    cache.stats = readStats(v.stats) ?? cache.stats;
    cache.profile = readProfile(v.profile) ?? cache.profile;
    imported = v.imported === true;
    const server = isObj(v.save) && isObj(v.save.data) ? { data: v.save.data, revision: int(v.save.revision) ?? 0 } : null;
    const serverRevision = server?.revision ?? 0;
    if (cache.pending && cache.base === serverRevision) {
      // Edits made here (offline) on top of the newest server save: they win, send them.
      scheduleFlush(0);
    } else {
      if (cache.pending && cache.base !== serverRevision) for (const f of conflictListeners) f(server?.data ?? null, serverRevision);
      cache.base = serverRevision;
      cache.data = server?.data ?? null;
      cache.pending = false;
    }
    writeCache();
    notify();
    return true;
  }

  // ---------------------------------------------------------------- saving

  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  let flushing: Promise<SaveResult> | null = null;
  let waiting: ((r: SaveResult) => void)[] = [];

  function scheduleFlush(ms: number) {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      saveTimer = null;
      void flush();
    }, ms);
  }

  async function sendSave(): Promise<SaveResult> {
    if (!cache || mode !== 'cloud') return { status: 'queued', revision: 0, data: null, reason: null };
    if (!cache.pending) return { status: 'saved', revision: cache.base, data: cache.data, reason: null };
    const sent = cache.data, base = cache.base;
    const v = await rpc('pirates_save_progress', { p_data: sent, p_revision: base });
    if (!isObj(v) || !cache) {
      scheduleFlush(15000);
      return { status: 'queued', revision: base, data: sent, reason: null };
    }
    const revision = int(v.revision) ?? base;
    if (v.status === 'ok') {
      cache.base = revision;
      // More edits may have arrived while this one was on its way.
      cache.pending = cache.data !== sent;
      writeCache();
      if (cache.pending) scheduleFlush(debounceMs);
      notify();
      return { status: 'saved', revision, data: sent, reason: null };
    }
    if (v.status === 'conflict') {
      const data = isObj(v.data) ? v.data : null;
      cache.base = revision;
      cache.data = data;
      cache.pending = false;
      writeCache();
      for (const f of conflictListeners) f(data, revision);
      notify();
      return { status: 'conflict', revision, data, reason: null };
    }
    if (v.status === 'busy') {
      scheduleFlush(10000);
      return { status: 'queued', revision: base, data: sent, reason: 'busy' };
    }
    cache.pending = false;
    writeCache();
    return { status: 'rejected', revision: base, data: sent, reason: typeof v.reason === 'string' ? v.reason : null };
  }

  /** Sends unsent save edits now. Resolves with the outcome. */
  async function flush(): Promise<SaveResult> {
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
    while (flushing) await flushing;
    flushing = sendSave();
    const r = await flushing;
    flushing = null;
    const w = waiting;
    waiting = [];
    for (const f of w) f(r);
    return r;
  }

  // ---------------------------------------------------------------- the API

  const cloud = {
    /** 'cloud' when signed in to Supabase, otherwise 'local'. */
    get mode(): CloudMode {
      return mode;
    },
    /** The latest known state. */
    get state(): CloudSnapshot {
      return snapshot();
    },

    /**
     * Starts the client: cloud mode when a player is signed in, otherwise local mode (and, only if
     * NEXT_PUBLIC_SUPABASE_ANONYMOUS=true, an anonymous account). Follows sign-ins and sign-outs from then on. Safe to call twice.
     */
    init(): Promise<CloudMode> {
      initOnce ??= (async () => {
        client = opts.client !== undefined ? opts.client : getBrowserClient();
        if (client) {
          try {
            let user = (await client.auth.getSession()).data.session?.user ?? null;
            if (!user && env.anonymousGuests) user = (await client.auth.signInAnonymously()).data.user ?? null;
            if (user) await enterCloud(user.id);
          } catch {
            // Supabase unreachable: play locally.
          }
          client.auth.onAuthStateChange((event, session) => {
            const uid = session?.user?.id ?? null;
            // Supabase asks not to await its calls inside this callback.
            setTimeout(() => {
              if (uid && uid !== userId) void enterCloud(uid);
              else if (!uid && event === 'SIGNED_OUT') enterLocal();
            }, 0);
          });
          if (typeof window !== 'undefined') {
            window.addEventListener('online', () => void flush());
            window.addEventListener('pagehide', () => void flush());
          }
        }
        ready = true;
        notify();
        return mode;
      })();
      return initOnce;
    },

    /** Everything the game needs to start: the save, wallet, owned things, stats and profile. */
    async load(): Promise<LoadResult> {
      if (!ready) await cloud.init();
      if (mode === 'cloud') await loadCloud();
      const s = snapshot();
      const save = mode === 'cloud' ? cache?.data ?? null : guest.save?.data ?? null;
      const revision = mode === 'cloud' ? cache?.base ?? 0 : guest.save?.revision ?? 0;
      return { mode, save: save ? clone(save) : null, revision, wallet: s.wallet, owned: s.owned, stats: s.stats, profile: s.profile, importAvailable: s.importAvailable };
    },

    /**
     * Saves story progress. Kept in this browser at once; in cloud mode sent after a short pause (several calls in a row
     * make one request). When another device saved newer progress, that copy wins: the result says 'conflict' with it,
     * and onConflict listeners hear about it.
     */
    async save(data: SaveData): Promise<SaveResult> {
      if (!ready) await cloud.init();
      if (!isObj(data)) return { status: 'rejected', revision: 0, data: null, reason: 'shape' };
      if (saveBytes(data) > RULES.save_bytes) return { status: 'rejected', revision: 0, data: null, reason: 'too-large' };
      if (mode === 'local' || !cache) {
        // One browser, one copy: no revisions to compare and no server to spare, so no conflict check or rate limit.
        guest.save = { data: clone(data), revision: (guest.save?.revision ?? 0) + 1 };
        writeGuest();
        return { status: 'saved', revision: guest.save.revision, data: clone(data), reason: null };
      }
      cache.data = clone(data);
      cache.pending = true;
      writeCache();
      scheduleFlush(debounceMs);
      return new Promise<SaveResult>((resolve) => waiting.push(resolve));
    },
    /** Sends any unsent save now (e.g. before leaving the page). */
    flush,

    /** Starts an operation at an island. The answer holds the run: its id, seed and what each dig site holds. */
    async startRun(op: string, island: string): Promise<RunResult> {
      const { base, answer } = await economyCall((e) => e.startRun(op, island, randomSeed(), newId()), 'pirates_start_run', { p_op: op, p_island: island });
      return { ...base, run: answer?.run ?? null };
    },
    /** Digs up one site of the run. */
    async claimLoot(run: string, site: string): Promise<ClaimResult> {
      const { base, answer } = await economyCall((e) => e.claimLoot(run, site), 'pirates_claim_loot', { p_run: run, p_site: site });
      return { ...base, loot: answer?.loot ?? null, stats: answer?.stats ?? currentStats() };
    },
    /** The reward for sinking an enemy ship of this class during the run. */
    async sinkReward(run: string, shipClass: ShipClass): Promise<SinkResult> {
      const { base, answer } = await economyCall((e) => e.sinkReward(run, shipClass), 'pirates_sink_reward', { p_run: run, p_class: shipClass });
      return { ...base, reward: answer?.reward ?? null, stats: answer?.stats ?? currentStats() };
    },
    /** Pays a finished task (story chapter, bounty, rescue, ...) once and closes its run as a success. */
    async completeTask(run: string, kind: TaskKind): Promise<SinkResult> {
      const { base, answer } = await economyCall((e) => e.completeTask(run, kind), 'pirates_complete_task', { p_run: run, p_kind: kind });
      return { ...base, reward: answer?.reward ?? null, stats: answer?.stats ?? currentStats() };
    },
    /** Ends the run. */
    async finishRun(run: string, outcome: RunOutcome): Promise<FinishResult> {
      const { base, answer } = await economyCall((e) => e.finishRun(run, outcome), 'pirates_finish_run', { p_run: run, p_outcome: outcome });
      return { ...base, run: answer?.run ?? null, stats: answer?.stats ?? currentStats() };
    },
    /** The run still going (after a reload), or null. */
    async activeRun(): Promise<RunInfo | null> {
      if (!ready) await cloud.init();
      if (mode === 'local') return engine().activeRun();
      const v = await rpc('pirates_active_run');
      return isObj(v) ? readRun(v.run) : null;
    },
    /** Buys the next level of a track. Pass `level` (the level you expect to buy) so a double tap buys once. */
    async buyUpgrade(track: UpgradeTrack, level?: number): Promise<BuyResult> {
      const { base, answer } = await economyCall((e) => e.buyUpgrade(track, level), 'pirates_buy_upgrade', { p_track: track, p_level: level ?? null });
      return { ...base, level: answer?.level ?? null };
    },
    /** Buys a ship class and makes it the current ship. */
    async buyShip(cls: ShipClass): Promise<BuyResult> {
      const { base } = await economyCall((e) => e.buyShip(cls), 'pirates_buy_ship', { p_class: cls });
      return { ...base, level: null };
    },
    /** Unlocks an ammunition type. */
    async buyAmmo(ammo: AmmoId): Promise<BuyResult> {
      const { base } = await economyCall((e) => e.buyAmmo(ammo), 'pirates_buy_ammo', { p_ammo: ammo });
      return { ...base, level: null };
    },
    /** Sails another owned ship. */
    async selectShip(cls: ShipClass): Promise<BuyResult> {
      const { base } = await economyCall((e) => e.selectShip(cls), 'pirates_select_ship', { p_class: cls });
      return { ...base, level: null };
    },

    /** Changes the captain's name and/or look. */
    async setProfile(p: { captainName?: string; appearance?: Record<string, unknown> }): Promise<{ ok: boolean; profile: Profile }> {
      if (!ready) await cloud.init();
      const name = p.captainName === undefined ? null : cleanName(p.captainName);
      if (p.captainName !== undefined && !name) return { ok: false, profile: snapshot().profile };
      if (mode === 'local' || !cache) {
        guest.profile = { captainName: name ?? guest.profile.captainName, appearance: p.appearance ? clone(p.appearance) : guest.profile.appearance };
        writeGuest();
        notify();
        return { ok: true, profile: clone(guest.profile) };
      }
      const v = await rpc('pirates_set_profile', { p_name: name, p_appearance: p.appearance ?? null });
      const profile = isObj(v) && v.status === 'ok' ? readProfile(v.profile) : null;
      if (profile && cache) {
        cache.profile = profile;
        writeCache();
        notify();
      }
      return { ok: !!profile, profile: profile ?? snapshot().profile };
    },

    /** Sends feedback (cloud mode only; a few an hour). */
    async sendFeedback(message: string, rating?: number, context?: string): Promise<{ ok: boolean; reason: string | null }> {
      if (!ready) await cloud.init();
      if (mode === 'local') return { ok: false, reason: 'local-only' };
      const v = await rpc('pirates_send_feedback', { p_message: message, p_rating: rating ?? null, p_context: context ?? null });
      if (!isObj(v)) return { ok: false, reason: 'offline' };
      return { ok: v.status === 'ok', reason: typeof v.reason === 'string' ? v.reason : v.status === 'busy' ? 'busy' : null };
    },

    /**
     * Brings this browser's guest progress into the signed-in account, once per account. The story save is taken if the
     * account has none; wealth (wallet plus what was bought) is credited up to a fixed cap; stats are not.
     */
    async importGuest(): Promise<ImportResult> {
      const none = { ...snapshot(), ok: false, status: 'rejected' as const, credited: null, saveImported: false };
      if (!ready) await cloud.init();
      if (mode !== 'cloud' || !userId || !cache) return { ...none, reason: null };
      const uid = userId;
      const v = await rpc('pirates_import_guest', { p_progress: { wallet: guest.wallet, owned: guest.owned, save: guest.save?.data ?? null } });
      const answer = readAnswer(v);
      if (!answer || !isObj(v)) return { ...none, status: 'offline', reason: null };
      if (answer.status === 'ok' || answer.reason === 'already') {
        guest.importedTo = [...new Set([...guest.importedTo, uid])];
        writeGuest();
      }
      imported = true;
      const saveImported = v.saveImported === true;
      cache.economy = { wallet: answer.wallet, owned: answer.owned };
      if (saveImported && guest.save) cache = { ...cache, base: 1, data: clone(guest.save.data), pending: false };
      writeCache();
      notify();
      return { ok: answer.status === 'ok', status: answer.status, reason: answer.reason ?? null, wallet: answer.wallet, owned: answer.owned, credited: readPrice(v.credited), saveImported };
    },
    /** Stops offering the import for this account. */
    dismissImport() {
      if (userId) guest.importedTo = [...new Set([...guest.importedTo, userId])];
      writeGuest();
      notify();
    },

    /** Calls `fn` with the new state after every change. Returns a function that stops it. */
    subscribe(fn: (s: CloudSnapshot) => void): () => void {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    /** Calls `fn` when a newer save from another device replaced this one. Returns a function that stops it. */
    onConflict(fn: (data: SaveData | null, revision: number) => void): () => void {
      conflictListeners.add(fn);
      return () => conflictListeners.delete(fn);
    },
  };
  return cloud;
}

export type Cloud = ReturnType<typeof createCloud>;

/** The game's one client. Call `cloud.init()` once at start (the other calls do it too). */
export const cloud: Cloud = createCloud();
