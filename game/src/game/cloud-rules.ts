/**
 * The economy rules in plain TypeScript, the same as the database functions in supabase/migrations/*pirates*.sql.
 * Local mode (no backend, or a guest who has not signed in) runs them against a browser store, so the game plays the same
 * with or without Supabase. supabase/tests/parity.test.ts checks these against the SQL and against data.ts.
 * No browser or Node APIs here: the clock and the random seed are passed in.
 */
import { AMMO, ISLANDS, LOOT, SHIPS, START, TASK_REWARDS, UPGRADES } from '../story/data';
import type { AmmoId, LootKind, ShipClass, TaskKind, UpgradeTrack } from '../story/data';

export interface Wallet { gold: number; jewels: number; diamonds: number }
export type Price = Wallet;
export interface Owned {
  /** Ship classes owned, in the order they were bought. Always has 'sloop'. */
  ships: ShipClass[];
  /** The ship sailed now. */
  ship: ShipClass;
  /** Level 0..5 per track. */
  upgrades: Record<UpgradeTrack, number>;
  /** Ammunition types unlocked. Always has 'round'. */
  ammo: AmmoId[];
}
export interface Stats { plunder: number; shipsSunk: number; digs: number; runs: number; playSeconds: number }
export interface Economy { wallet: Wallet; owned: Owned }
export interface Profile { captainName: string; appearance: Record<string, unknown> }

/** One dig site of a run and what lies under it. */
export interface LootSite { site: string; kind: LootKind; qty: number; gold: number; jewels: number; diamonds: number }
export type RunState = 'active' | 'success' | 'failed' | 'abandoned' | 'expired';
export type RunOutcome = 'success' | 'failed' | 'abandoned';
export interface RunInfo {
  id: string;
  op: string;
  island: string;
  /** Use it to place the chests at the island's dig sites: the same seed always gives the same placement. */
  seed: number;
  danger: number;
  sites: LootSite[];
  /** Gold value of the whole table. */
  budget: number;
  state: RunState;
  /** ISO time. */
  startedAt: string;
  /** Site ids already dug up. */
  claimed: string[];
  sinks: number;
}

/** Why a call was refused. */
export type Reason =
  | 'op' | 'island' | 'runs' | 'rewards' | 'shop' | 'no-run' | 'not-active' | 'expired' | 'not-in-run' | 'claimed' | 'too-fast'
  | 'cap' | 'unknown' | 'outcome' | 'max-level' | 'level' | 'not-enough' | 'owned' | 'not-owned' | 'already' | 'shape';
export type Status = 'ok' | 'rejected' | 'busy';

/** The answer of every economy call, in the same shape the database gives it. */
export interface Answer extends Economy {
  status: Status;
  reason?: Reason | null;
  run?: RunInfo | null;
  loot?: LootSite;
  reward?: Price;
  level?: number;
  stats?: Stats;
}

/** Timings and limits, named as in pirates_private.rule(). Seconds unless the name says otherwise. */
export const RULES = {
  start_gold: START.gold,
  save_bytes: 32768,
  saves_per_minute: 30,
  shop_per_minute: 30,
  rewards_per_minute: 60,
  runs_per_hour: 12,
  run_seconds: 10800,
  claim_after_start: 20,
  claim_gap: 3,
  sink_after_start: 10,
  sink_gap: 3,
  sinks_per_run: 12,
  sinks_per_hour: 40,
  feedback_per_hour: 5,
  import_gold: 20000,
  import_jewels: 10,
  import_diamonds: 3,
  task_after_start: 45,
  tasks_per_hour: 20,
} as const;

/**
 * The reward for sinking an enemy ship: twice its hull in gold, plus jewels and diamonds for the big ones.
 * (Lives here because data.ts has no sink rewards yet; move it there and keep the SQL in step if the lead prefers.)
 */
export const SINK_REWARDS: Record<ShipClass, Price> = {
  sloop: { gold: SHIPS.sloop.hull * 2, jewels: 0, diamonds: 0 },
  brigantine: { gold: SHIPS.brigantine.hull * 2, jewels: 0, diamonds: 0 },
  frigate: { gold: SHIPS.frigate.hull * 2, jewels: 0, diamonds: 0 },
  galleon: { gold: SHIPS.galleon.hull * 2, jewels: 1, diamonds: 0 },
  manowar: { gold: SHIPS.manowar.hull * 2, jewels: 2, diamonds: 1 },
};

export const TRACKS = Object.keys(UPGRADES) as UpgradeTrack[];
export const LOOT_KINDS: LootKind[] = ['coins', 'goldbar', 'jewelry', 'gem', 'diamond', 'relic'];
/** Chance of each LOOT_KINDS entry in thousandths, per island danger 1..5. */
export const LOOT_WEIGHTS: Record<number, number[]> = {
  1: [600, 250, 100, 50, 0, 0],
  2: [450, 280, 150, 90, 30, 0],
  3: [320, 280, 180, 140, 60, 20],
  4: [220, 260, 200, 180, 100, 40],
  5: [150, 230, 200, 200, 140, 80],
};
export const OP_ID = /^[a-z0-9][a-z0-9-]{0,31}$/;
export const MAX_SEED = 2147483646;

const has = <K extends string>(o: Record<K, unknown>, k: string): k is K => Object.prototype.hasOwnProperty.call(o, k);
export const isShipClass = (v: unknown): v is ShipClass => typeof v === 'string' && has(SHIPS, v);
export const isAmmo = (v: unknown): v is AmmoId => typeof v === 'string' && has(AMMO, v);
export const isTrack = (v: unknown): v is UpgradeTrack => typeof v === 'string' && has(UPGRADES, v);
export const isTaskKind = (v: unknown): v is TaskKind => typeof v === 'string' && has(TASK_REWARDS, v);
/** Operation ids of side tasks start with their kind; every other id (except these) is a story chapter. */
export const SIDE_OP = /^(bounty|rescue|delivery|fragments|legend|daily|patrol|c)(-|$)/;
export const taskPrice = (k: TaskKind): Price => ({ gold: TASK_REWARDS[k].gold, jewels: TASK_REWARDS[k].jewels, diamonds: TASK_REWARDS[k].diamonds });
export const isLootKind = (v: unknown): v is LootKind => typeof v === 'string' && has(LOOT, v);

export const dangerOf = (island: string) => ISLANDS.find((i) => i.id === island)?.danger ?? null;
export const shipPrice = (c: ShipClass): Price => ({ gold: SHIPS[c].price, jewels: 0, diamonds: 0 });
export const ammoPrice = (a: AmmoId): Price => ({ gold: AMMO[a].price, jewels: 0, diamonds: 0 });
/** The cost of reaching `level` (1..5) on a track. */
export function upgradePrice(track: UpgradeTrack, level: number): Price {
  const l = UPGRADES[track].levels[level - 1];
  return { gold: l.gold, jewels: l.jewels ?? 0, diamonds: l.diamonds ?? 0 };
}

/** The treasure buried for a run. Exactly pirates_private.loot_table(seed, danger). */
export function lootTable(seed: number, danger: number): LootSite[] {
  let s = seed;
  const next = () => (s = (s * 48271) % 2147483647);
  const weights = LOOT_WEIGHTS[danger], sites: LootSite[] = [];
  for (let i = 1; i <= 2 + danger; i++) {
    const roll = next() % 1000;
    let acc = 0, kind: LootKind = 'coins';
    for (let j = 0; j < 6; j++) {
      acc += weights[j];
      if (roll < acc) { kind = LOOT_KINDS[j]; break; }
    }
    const most = kind === 'coins' || kind === 'goldbar' || kind === 'jewelry' ? danger + 1 : Math.max(1, Math.floor((danger + 1) / 2));
    const qty = 1 + (next() % most), v = LOOT[kind];
    sites.push({ site: `s${i}`, kind, qty, gold: v.gold * qty, jewels: v.jewels * qty, diamonds: v.diamonds * qty });
  }
  return sites;
}

/** A name as the game may show it, or null. Same as pirates_private.clean_name(). */
export function cleanName(n: string | null | undefined): string | null {
  const s = (n ?? '').replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, 24).trim();
  return s || null;
}

export const freshWallet = (): Wallet => ({ gold: RULES.start_gold, jewels: 0, diamonds: 0 });
export const freshOwned = (): Owned => ({
  ships: [START.ship], ship: START.ship, ammo: ['round'],
  upgrades: freshUpgrades(),
});
/** Every track at level 0. */
export const freshUpgrades = (): Record<UpgradeTrack, number> => Object.fromEntries(Object.keys(UPGRADES).map((t) => [t, 0])) as Record<UpgradeTrack, number>;
export const freshStats = (): Stats => ({ plunder: 0, shipsSunk: 0, digs: 0, runs: 0, playSeconds: 0 });

/** Size of a save the way the database measures it (UTF-8 bytes of its JSON). */
export const saveBytes = (data: unknown) => new TextEncoder().encode(JSON.stringify(data)).length;

// ------------------------------------------------------------------ the local economy

interface LocalRun extends Omit<RunInfo, 'startedAt'> { startedAt: number; lastClaimAt: number | null; lastSinkAt: number | null; finishedAt: number | null }

/** Everything local mode keeps, as one JSON object (the browser stores it in localStorage). */
export interface LocalData extends Economy {
  version: 1;
  stats: Stats;
  profile: Profile;
  save: { data: Record<string, unknown>; revision: number } | null;
  runs: LocalRun[];
  /** Counted calls for the rate limits: [kind, time in ms]. */
  events: [string, number][];
  /** Accounts this guest progress was already brought into. */
  importedTo: string[];
  /** Operation ids whose task reward was paid (story and daily pay once per id). */
  paidTasks?: string[];
}

export const freshLocal = (): LocalData => ({
  version: 1, wallet: freshWallet(), owned: freshOwned(), stats: freshStats(), profile: { captainName: 'Captain', appearance: {} },
  save: null, runs: [], events: [], importedTo: [],
});

/**
 * The database functions, run against LocalData. Same checks in the same order, same answers. `now` is ms since 1970,
 * `seed` a whole number 1..MAX_SEED, `id` a fresh run id.
 */
export class LocalEconomy {
  constructor(public data: LocalData, private now: () => number = Date.now) {
    // Saves from before a track existed have no level for it.
    data.owned.upgrades = { ...freshUpgrades(), ...data.owned.upgrades };
  }

  private economy(): Economy {
    const { wallet, owned } = this.data;
    return { wallet: { ...wallet }, owned: { ...owned, ships: [...owned.ships], ammo: [...owned.ammo], upgrades: { ...owned.upgrades } } };
  }
  private refuse(status: Status, reason: Reason): Answer {
    return { status, reason, ...this.economy() };
  }
  private recent(kind: string, seconds: number) {
    const from = this.now() - seconds * 1000;
    return this.data.events.filter(([k, t]) => k === kind && t > from).length;
  }
  private allow(kind: string, max: number, seconds: number) {
    const n = this.recent(kind, seconds), old = this.now() - 2 * 3600 * 1000;
    this.data.events = this.data.events.filter(([, t]) => t >= old);
    this.data.events.push([kind, this.now()]);
    return n < max;
  }
  private since(t: number) {
    return (this.now() - t) / 1000;
  }
  private runInfo(r: LocalRun): RunInfo {
    return { ...r, sites: r.sites.map((s) => ({ ...s })), claimed: [...r.claimed], startedAt: new Date(r.startedAt).toISOString() };
  }
  private stats(): Stats {
    return { ...this.data.stats };
  }
  private credit(p: Price) {
    const w = this.data.wallet;
    w.gold += p.gold;
    w.jewels += p.jewels;
    w.diamonds += p.diamonds;
    this.data.stats.plunder += p.gold;
  }
  private pay(p: Price) {
    const w = this.data.wallet;
    if (w.gold < p.gold || w.jewels < p.jewels || w.diamonds < p.diamonds) return false;
    w.gold -= p.gold;
    w.jewels -= p.jewels;
    w.diamonds -= p.diamonds;
    return true;
  }
  /** Finds the run and says why it cannot pay out, or null. Closes a run past its time. */
  private liveRun(id: string): [LocalRun | undefined, Reason | null] {
    const r = this.data.runs.find((x) => x.id === id);
    if (!r) return [r, 'no-run'];
    if (r.state !== 'active') return [r, 'not-active'];
    if (this.since(r.startedAt) > RULES.run_seconds) {
      r.state = 'expired';
      r.finishedAt = this.now();
      return [r, 'expired'];
    }
    return [r, null];
  }

  activeRun(): RunInfo | null {
    const r = this.data.runs.find((x) => x.state === 'active' && this.since(x.startedAt) <= RULES.run_seconds);
    return r ? this.runInfo(r) : null;
  }

  startRun(op: string, island: string, seed: number, id: string): Answer {
    if (!OP_ID.test(op)) return this.refuse('rejected', 'op');
    const danger = dangerOf(island);
    if (danger === null) return this.refuse('rejected', 'island');
    if (!this.allow('run', RULES.runs_per_hour, 3600)) return this.refuse('busy', 'runs');
    for (const r of this.data.runs) if (r.state === 'active') { r.state = 'abandoned'; r.finishedAt = this.now(); }
    const sites = lootTable(seed, danger);
    const run: LocalRun = {
      id, op, island, seed, danger, sites, budget: sites.reduce((a, s) => a + s.gold, 0), state: 'active', startedAt: this.now(),
      claimed: [], sinks: 0, lastClaimAt: null, lastSinkAt: null, finishedAt: null,
    };
    // Finished runs are only history; keep the store small.
    this.data.runs = [...this.data.runs.filter((r) => r.state === 'active').slice(-5), run];
    return { status: 'ok', run: this.runInfo(run), ...this.economy() };
  }

  claimLoot(runId: string, site: string): Answer {
    if (!this.allow('reward', RULES.rewards_per_minute, 60)) return this.refuse('busy', 'rewards');
    const [r, why] = this.liveRun(runId);
    if (why || !r) return this.refuse('rejected', why ?? 'no-run');
    const loot = r.sites.find((s) => s.site === site);
    if (!loot) return this.refuse('rejected', 'not-in-run');
    if (r.claimed.includes(site)) return this.refuse('rejected', 'claimed');
    if (this.since(r.startedAt) < RULES.claim_after_start || (r.lastClaimAt !== null && this.since(r.lastClaimAt) < RULES.claim_gap))
      return this.refuse('rejected', 'too-fast');
    r.claimed.push(site);
    r.lastClaimAt = this.now();
    this.credit(loot);
    this.data.stats.digs += 1;
    return { status: 'ok', loot: { ...loot }, stats: this.stats(), ...this.economy() };
  }

  sinkReward(runId: string, cls: string): Answer {
    if (!this.allow('reward', RULES.rewards_per_minute, 60)) return this.refuse('busy', 'rewards');
    if (!isShipClass(cls)) return this.refuse('rejected', 'unknown');
    const [r, why] = this.liveRun(runId);
    if (why || !r) return this.refuse('rejected', why ?? 'no-run');
    if (this.since(r.startedAt) < RULES.sink_after_start || (r.lastSinkAt !== null && this.since(r.lastSinkAt) < RULES.sink_gap))
      return this.refuse('rejected', 'too-fast');
    if (r.sinks >= RULES.sinks_per_run || this.recent('sunk', 3600) >= RULES.sinks_per_hour) return this.refuse('rejected', 'cap');
    r.sinks += 1;
    r.lastSinkAt = this.now();
    this.data.events.push(['sunk', this.now()]);
    const reward = { ...SINK_REWARDS[cls] };
    this.credit(reward);
    this.data.stats.shipsSunk += 1;
    return { status: 'ok', reward, stats: this.stats(), ...this.economy() };
  }

  finishRun(runId: string, outcome: string): Answer {
    if (outcome !== 'success' && outcome !== 'failed' && outcome !== 'abandoned') return this.refuse('rejected', 'outcome');
    const [r, why] = this.liveRun(runId);
    if (!r || (why && why !== 'expired')) return this.refuse('rejected', why ?? 'no-run');
    const secs = Math.min(Math.max(this.since(r.startedAt), 0), RULES.run_seconds);
    if (!why) { r.state = outcome; r.finishedAt = this.now(); }
    this.data.stats.playSeconds += Math.round(secs);
    if (outcome === 'success' && !why) this.data.stats.runs += 1;
    return { status: why ? 'rejected' : 'ok', reason: why, run: this.runInfo(r), stats: this.stats(), ...this.economy() };
  }

  buyUpgrade(track: string, level?: number | null): Answer {
    if (!this.allow('shop', RULES.shop_per_minute, 60)) return this.refuse('busy', 'shop');
    if (!isTrack(track)) return this.refuse('rejected', 'unknown');
    const cur = this.data.owned.upgrades[track] ?? 0;
    if (cur >= 5) return this.refuse('rejected', 'max-level');
    if (level !== undefined && level !== null && level !== cur + 1) return this.refuse('rejected', 'level');
    if (!this.pay(upgradePrice(track, cur + 1))) return this.refuse('rejected', 'not-enough');
    this.data.owned.upgrades[track] = cur + 1;
    return { status: 'ok', level: cur + 1, ...this.economy() };
  }

  /** Same as pirates_complete_task: pays a finished task once, and closes its run as a success. */
  completeTask(runId: string, kind: string): Answer {
    if (!this.allow('reward', RULES.rewards_per_minute, 60)) return this.refuse('busy', 'rewards');
    if (!isTaskKind(kind)) return this.refuse('rejected', 'unknown');
    const [r, why] = this.liveRun(runId);
    if (why || !r) return this.refuse('rejected', why ?? 'no-run');
    const paid = this.data.paidTasks ?? (this.data.paidTasks = []);
    if (kind === 'story' ? SIDE_OP.test(r.op) : !new RegExp(`^${kind}(-|$)`).test(r.op)) return this.refuse('rejected', 'not-in-run');
    if ((kind === 'story' || kind === 'daily' || kind === 'legend') && paid.includes(r.op)) return this.refuse('rejected', 'claimed');
    if (this.since(r.startedAt) < RULES.task_after_start) return this.refuse('rejected', 'too-fast');
    if (this.recent('task', 3600) >= RULES.tasks_per_hour) return this.refuse('rejected', 'cap');
    const secs = Math.min(Math.max(this.since(r.startedAt), 0), RULES.run_seconds);
    r.state = 'success';
    r.finishedAt = this.now();
    paid.push(r.op);
    if (paid.length > 400) paid.splice(0, paid.length - 400);
    this.data.events.push(['task', this.now()]);
    const reward = taskPrice(kind);
    this.credit(reward);
    this.data.stats.playSeconds += Math.round(secs);
    this.data.stats.runs += 1;
    return { status: 'ok', reward, run: this.runInfo(r), stats: this.stats(), ...this.economy() };
  }

  buyShip(cls: string): Answer {
    if (!this.allow('shop', RULES.shop_per_minute, 60)) return this.refuse('busy', 'shop');
    if (!isShipClass(cls)) return this.refuse('rejected', 'unknown');
    if (this.data.owned.ships.includes(cls)) return this.refuse('rejected', 'owned');
    if (!this.pay(shipPrice(cls))) return this.refuse('rejected', 'not-enough');
    this.data.owned.ships.push(cls);
    this.data.owned.ship = cls;
    return { status: 'ok', ...this.economy() };
  }

  buyAmmo(ammo: string): Answer {
    if (!this.allow('shop', RULES.shop_per_minute, 60)) return this.refuse('busy', 'shop');
    if (!isAmmo(ammo)) return this.refuse('rejected', 'unknown');
    if (this.data.owned.ammo.includes(ammo)) return this.refuse('rejected', 'owned');
    if (!this.pay(ammoPrice(ammo))) return this.refuse('rejected', 'not-enough');
    this.data.owned.ammo.push(ammo);
    return { status: 'ok', ...this.economy() };
  }

  selectShip(cls: string): Answer {
    if (!this.allow('shop', RULES.shop_per_minute, 60)) return this.refuse('busy', 'shop');
    if (!isShipClass(cls) || !this.data.owned.ships.includes(cls)) return this.refuse('rejected', 'not-owned');
    this.data.owned.ship = cls;
    return { status: 'ok', ...this.economy() };
  }

  /** Same as pirates_save_progress: revision is the one the game last saw, 0 for none. */
  saveProgress(data: unknown, revision: number): { status: 'ok' | 'conflict' | 'rejected' | 'busy'; revision?: number; reason?: string; data?: Record<string, unknown> | null } {
    if (data === null || typeof data !== 'object' || Array.isArray(data)) return { status: 'rejected', reason: 'shape' };
    if (saveBytes(data) > RULES.save_bytes) return { status: 'rejected', reason: 'too-large' };
    if (!Number.isInteger(revision) || revision < 0) return { status: 'rejected', reason: 'revision' };
    const s = this.data.save, copy = JSON.parse(JSON.stringify(data)) as Record<string, unknown>;
    if (!s) {
      if (revision !== 0) return { status: 'conflict', revision: 0, data: null };
      if (!this.allow('save', RULES.saves_per_minute, 60)) return { status: 'busy' };
      this.data.save = { data: copy, revision: 1 };
      return { status: 'ok', revision: 1 };
    }
    if (JSON.stringify(s.data) === JSON.stringify(copy)) return { status: 'ok', revision: s.revision };
    if (s.revision !== revision) return { status: 'conflict', revision: s.revision, data: s.data };
    if (!this.allow('save', RULES.saves_per_minute, 60)) return { status: 'busy' };
    this.data.save = { data: copy, revision: s.revision + 1 };
    return { status: 'ok', revision: s.revision + 1 };
  }
}

/** What a guest's local progress is worth, the way pirates_import_guest counts it before the caps. */
export function claimedWorth(p: { wallet: Wallet; owned: Owned }): Price {
  const w = { ...p.wallet };
  const add = (x: Price) => { w.gold += x.gold; w.jewels += x.jewels; w.diamonds += x.diamonds; };
  for (const c of new Set(p.owned.ships)) if (isShipClass(c)) add(shipPrice(c));
  for (const a of new Set(p.owned.ammo)) if (isAmmo(a)) add(ammoPrice(a));
  for (const t of TRACKS) for (let l = 1; l <= Math.min(5, p.owned.upgrades[t] ?? 0); l++) add(upgradePrice(t, l));
  return w;
}

/** What an import would credit: the claimed worth, capped. */
export const importCredit = (p: { wallet: Wallet; owned: Owned }): Price => {
  const w = claimedWorth(p);
  return { gold: Math.min(w.gold, RULES.import_gold), jewels: Math.min(w.jewels, RULES.import_jewels), diamonds: Math.min(w.diamonds, RULES.import_diamonds) };
};
