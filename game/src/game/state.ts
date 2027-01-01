/**
 * The player's progress that is not economy (wallet and owned items live in cloud.ts, which the database checks).
 * Serialised into the save's `data` blob. Keep it small and versioned.
 */
import { START, type ShipClass } from '../story/data';

export interface Progress {
  v: 1;
  captain: string;
  /** Story operations finished. */
  done: string[];
  /** Operation in progress, if any. */
  active: { id: string; run: string | null; found: string[]; sunk: number; killed: number } | null;
  /** Where the ship was left. */
  ship: { x: number; z: number; heading: number; cls: ShipClass };
  /** Island the player was last docked at or anchored near. */
  island: string;
  day: number;
  timeOfDay: number;
  /** Dig sites already emptied (per island) so the holes stay dug. */
  dug: string[];
  stats: { plunder: number; sunk: number; digs: number; kills: number; seconds: number };
  /** Captain XP (rank = rankOf(xp)). */
  xp: number;
  /** Islands visited at least once (first visits give XP and an arrival shot). */
  visited: string[];
  /** Side tasks finished (ids), so a finished one leaves the board. */
  tasksDone: string[];
  /** Quest id the HUD tracks. */
  tracked: string | null;
  settings: Record<string, number | boolean | string>;
}

export function newProgress(): Progress {
  return {
    v: 1,
    captain: 'Captain',
    done: [],
    active: null,
    ship: { x: 60, z: 180, heading: Math.PI, cls: START.ship },
    island: START.island,
    day: 1,
    timeOfDay: 16.5,
    dug: [],
    stats: { plunder: 0, sunk: 0, digs: 0, kills: 0, seconds: 0 },
    xp: 0,
    visited: [],
    tasksDone: [],
    tracked: null,
    settings: {},
  };
}

/** Accepts anything from storage and returns a valid Progress (unknown or broken fields fall back to defaults). */
export function parseProgress(raw: unknown): Progress {
  const d = newProgress();
  if (!raw || typeof raw !== 'object') return d;
  const r = raw as Partial<Progress>;
  const num = (v: unknown, f: number) => (typeof v === 'number' && Number.isFinite(v) ? v : f);
  const strs = (v: unknown) => (Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string').slice(0, 500) : []);
  return {
    v: 1,
    captain: typeof r.captain === 'string' ? r.captain.slice(0, 24) : d.captain,
    done: strs(r.done),
    active: r.active && typeof r.active.id === 'string'
      ? { id: r.active.id, run: typeof r.active.run === 'string' ? r.active.run : null, found: strs(r.active.found), sunk: num(r.active.sunk, 0), killed: num(r.active.killed, 0) }
      : null,
    ship: r.ship ? { x: num(r.ship.x, d.ship.x), z: num(r.ship.z, d.ship.z), heading: num(r.ship.heading, d.ship.heading), cls: (r.ship.cls ?? d.ship.cls) as ShipClass } : d.ship,
    island: typeof r.island === 'string' ? r.island : d.island,
    day: num(r.day, 1),
    timeOfDay: num(r.timeOfDay, d.timeOfDay),
    dug: strs(r.dug),
    stats: { ...d.stats, ...(r.stats ?? {}) },
    xp: Math.max(0, num(r.xp, 0)),
    visited: strs(r.visited),
    tasksDone: strs(r.tasksDone).slice(-200),
    tracked: typeof r.tracked === 'string' ? r.tracked : null,
    settings: r.settings && typeof r.settings === 'object' ? r.settings : {},
  };
}
