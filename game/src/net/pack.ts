/**
 * The wire format. Everything goes out as small integer arrays and one- or two-letter keys, so a packet is a few hundred
 * bytes of JSON: positions in centimetres (on foot) or decimetres (ships), angles in milliradians, speeds in cm/s or
 * dm/s. Pure functions, no three.js, so they are unit-tested (pack.test.ts).
 */
import { CLIPS, type ClipName } from '../land/clips';
import type { AmmoId, ShipClass } from '../story/data';

export const SHIP_CLASSES: readonly ShipClass[] = ['sloop', 'brigantine', 'frigate', 'galleon', 'manowar'];
export const FACTIONS = ['player', 'navy', 'pirate', 'merchant'] as const;
export type NetFaction = (typeof FACTIONS)[number];
export const ENEMY_KINDS = ['marine', 'officer', 'rival'] as const;
export type EnemyKind = (typeof ENEMY_KINDS)[number];
export const AMMOS: readonly AmmoId[] = ['round', 'chain', 'grape', 'fire'];
export const HIT_KINDS = ['light', 'heavy', 'shot', 'blast'] as const;
export type NetHitKind = (typeof HIT_KINDS)[number];
export const MODES = ['lobby', 'title', 'sea', 'land', 'port', 'dead'] as const;
export type NetMode = (typeof MODES)[number];

const TAU = Math.PI * 2;
/** Angle to milliradians in [-3142, 3142]. */
export const qa = (a: number) => Math.round(Math.atan2(Math.sin(a), Math.cos(a)) * 1000);
export const ua = (q: number) => q / 1000;
export const qn = (v: number, scale: number) => Math.round(v * scale);
const idx = <T>(list: readonly T[], v: T) => Math.max(0, list.indexOf(v));
const at = <T>(list: readonly T[], i: number, d: T) => list[i] ?? d;
const clipIndex = (c: ClipName | null) => (c ? CLIPS.indexOf(c) : -1);
const clipAt = (i: number): ClipName | null => (i >= 0 && i < CLIPS.length ? CLIPS[i] : null);
const bit = (on: boolean, n: number) => (on ? 1 << n : 0);
const has = (f: number, n: number) => (f & (1 << n)) !== 0;

// ---------------------------------------------------------------- a captain (each client, about itself)

export interface ShipNet {
  cls: ShipClass; x: number; z: number; heading: number; speed: number; sail: 0 | 1 | 2 | 3;
  hull: number; maxHull: number; anchored: boolean; sinking: boolean; onFire: boolean;
}
export interface BodyNet {
  x: number; y: number; z: number; yaw: number; vx: number; vz: number;
  clip: ClipName | null; progress: number;
  aiming: boolean; blocking: boolean; pistol: boolean; carrying: boolean; swimming: boolean; airborne: boolean; alive: boolean;
  hp: number; maxHp: number;
}
export interface CaptainNet { mode: NetMode; ship: ShipNet | null; body: BodyNet | null }

const CAPTAIN_LEN = 21;

export function packCaptain(c: CaptainNet): number[] {
  const s = c.ship, b = c.body;
  const flags = bit(!!s, 0) | bit(!!b, 1) | bit(!!s?.anchored, 2) | bit(!!s?.sinking, 3) | bit(!!s?.onFire, 4)
    | bit(!!b?.aiming, 5) | bit(!!b?.blocking, 6) | bit(!!b?.pistol, 7) | bit(!!b?.carrying, 8) | bit(!!b?.swimming, 9)
    | bit(!!b?.airborne, 10) | bit(!!b?.alive, 11);
  return [
    idx(MODES, c.mode), flags,
    s ? idx(SHIP_CLASSES, s.cls) : 0, s ? qn(s.x, 10) : 0, s ? qn(s.z, 10) : 0, s ? qa(s.heading) : 0, s ? qn(s.speed, 10) : 0,
    s?.sail ?? 0, s ? Math.round(s.hull) : 0, s ? Math.round(s.maxHull) : 0,
    b ? qn(b.x, 100) : 0, b ? qn(b.y, 100) : 0, b ? qn(b.z, 100) : 0, b ? qa(b.yaw) : 0, b ? qn(b.vx, 100) : 0, b ? qn(b.vz, 100) : 0,
    b ? clipIndex(b.clip) : -1, b ? qn(b.progress, 100) : 0, b ? Math.max(0, Math.round(b.hp)) : 0, b ? Math.round(b.maxHp) : 0,
    0,
  ];
}

export function unpackCaptain(a: readonly number[]): CaptainNet | null {
  if (!Array.isArray(a) || a.length < CAPTAIN_LEN - 1) return null;
  const f = a[1];
  const ship: ShipNet | null = has(f, 0) ? {
    cls: at(SHIP_CLASSES, a[2], 'sloop'), x: a[3] / 10, z: a[4] / 10, heading: ua(a[5]), speed: a[6] / 10, sail: (a[7] & 3) as 0 | 1 | 2 | 3,
    hull: a[8], maxHull: a[9], anchored: has(f, 2), sinking: has(f, 3), onFire: has(f, 4),
  } : null;
  const body: BodyNet | null = has(f, 1) ? {
    x: a[10] / 100, y: a[11] / 100, z: a[12] / 100, yaw: ua(a[13]), vx: a[14] / 100, vz: a[15] / 100,
    clip: clipAt(a[16]), progress: a[17] / 100,
    aiming: has(f, 5), blocking: has(f, 6), pistol: has(f, 7), carrying: has(f, 8), swimming: has(f, 9), airborne: has(f, 10), alive: has(f, 11),
    hp: a[18], maxHp: a[19],
  } : null;
  return { mode: at(MODES, a[0], 'sea'), ship, body };
}

// ---------------------------------------------------------------- the host's world: enemies on foot

export interface FoeNet {
  id: number; kind: EnemyKind; level: number;
  x: number; y: number; z: number; yaw: number; vx: number; vz: number;
  hp: number; maxHp: number; clip: ClipName | null; progress: number;
  /** 0 none, 1 block, 2 pistol aim. */
  upper: 0 | 1 | 2;
  dead: boolean; op: boolean; fighting: boolean;
}
export const FOE_STRIDE = 15;

export function packFoes(list: readonly FoeNet[]): number[] {
  const out: number[] = [];
  for (const e of list) {
    out.push(e.id, idx(ENEMY_KINDS, e.kind), e.level, qn(e.x, 100), qn(e.y, 100), qn(e.z, 100), qa(e.yaw), qn(e.vx, 100), qn(e.vz, 100),
      Math.max(0, Math.round(e.hp)), Math.round(e.maxHp), clipIndex(e.clip), qn(e.progress, 100), e.upper,
      bit(e.dead, 0) | bit(e.op, 1) | bit(e.fighting, 2));
  }
  return out;
}

export function unpackFoes(a: readonly number[]): FoeNet[] {
  const out: FoeNet[] = [];
  if (!Array.isArray(a)) return out;
  for (let i = 0; i + FOE_STRIDE <= a.length; i += FOE_STRIDE) {
    const f = a[i + 14];
    out.push({
      id: a[i], kind: at(ENEMY_KINDS, a[i + 1], 'marine'), level: a[i + 2],
      x: a[i + 3] / 100, y: a[i + 4] / 100, z: a[i + 5] / 100, yaw: ua(a[i + 6]), vx: a[i + 7] / 100, vz: a[i + 8] / 100,
      hp: a[i + 9], maxHp: a[i + 10], clip: clipAt(a[i + 11]), progress: a[i + 12] / 100, upper: (a[i + 13] & 3) as 0 | 1 | 2,
      dead: has(f, 0), op: has(f, 1), fighting: has(f, 2),
    });
  }
  return out;
}

// ---------------------------------------------------------------- the host's world: AI ships

export interface HullNet {
  id: number; cls: ShipClass; faction: Exclude<NetFaction, 'player'>; level: number;
  x: number; z: number; heading: number; speed: number; sail: 0 | 1 | 2 | 3;
  hull: number; maxHull: number; sails: number;
  surrendered: boolean; sinking: boolean; op: boolean; onFire: boolean;
  name?: string;
}
export const HULL_STRIDE = 13;

export function packHulls(list: readonly HullNet[]): number[] {
  const out: number[] = [];
  for (const s of list) {
    out.push(s.id, idx(SHIP_CLASSES, s.cls), idx(FACTIONS, s.faction), s.level, qn(s.x, 10), qn(s.z, 10), qa(s.heading), qn(s.speed, 10),
      s.sail, Math.max(0, Math.round(s.hull)), Math.round(s.maxHull), qn(s.sails, 100),
      bit(s.surrendered, 0) | bit(s.sinking, 1) | bit(s.op, 2) | bit(s.onFire, 3));
  }
  return out;
}

export function unpackHulls(a: readonly number[]): HullNet[] {
  const out: HullNet[] = [];
  if (!Array.isArray(a)) return out;
  for (let i = 0; i + HULL_STRIDE <= a.length; i += HULL_STRIDE) {
    const f = a[i + 12];
    const fac = at(FACTIONS, a[i + 2], 'navy');
    out.push({
      id: a[i], cls: at(SHIP_CLASSES, a[i + 1], 'sloop'), faction: fac === 'player' ? 'navy' : fac, level: a[i + 3],
      x: a[i + 4] / 10, z: a[i + 5] / 10, heading: ua(a[i + 6]), speed: a[i + 7] / 10, sail: (a[i + 8] & 3) as 0 | 1 | 2 | 3,
      hull: a[i + 9], maxHull: a[i + 10], sails: a[i + 11] / 100,
      surrendered: has(f, 0), sinking: has(f, 1), op: has(f, 2), onFire: has(f, 3),
    });
  }
  return out;
}

// ---------------------------------------------------------------- events and packets

/** One-off happenings, batched into the next packet. `to` addresses one player (others ignore it). */
export type NetEvent =
  /** A hit on a host enemy on foot, by the sender (to the host): enemy id, damage x10, hit kind. */
  | { t: 'h'; e: number; d: number; k: number }
  /** The sender parried an enemy: stagger it (to the host). */
  | { t: 'st'; e: number }
  /** An enemy on foot hurt `to` (from the host): enemy id, damage x10, hit kind. */
  | { t: 'd'; to: string; e: number; d: number; k: number }
  /** A cannonball from the sender's ship hit a host ship (to the host): ship id, ship-space point (cm), ammo, power x10, rig? */
  | { t: 'sh'; s: number; p: [number, number, number]; a: number; w: number; r: 0 | 1 }
  /** A broadside: ship id (0 = the sender's own ship), side (0 left, 1 right), elevation and train (mrad), ammo. */
  | { t: 'f'; s: number; sd: 0 | 1; el: number; tr: number; a: number }
  /** The sender boarded a surrendered host ship (to the host). */
  | { t: 'bd'; s: number }
  /** An enemy on foot died (from the host); `by` = the player whose hit finished it ('' = the host's own side). */
  | { t: 'k'; e: number; by: string }
  /** A host ship started to sink; `by` as above. */
  | { t: 'ks'; s: number; by: string }
  /** The host set sail: everyone starts playing, near [x, z]. */
  | { t: 'go'; x: number; z: number }
  /** The sender fired a pistol (visual only). */
  | { t: 'pf' }
  /** The sender dug up a chest at a dig site (toast only; every captain digs for their own run). */
  | { t: 'dug'; site: string }
  /** Round-trip time: `n` is the sender's clock; the answer goes back to `to`. */
  | { t: 'pi'; n: number }
  | { t: 'po'; n: number; to: string };

/** The world as the host sees it: enemies on foot, AI ships, the host's operation. */
export interface WorldNet { l: number[]; s: number[]; op: string | null }

export interface Packet {
  /** Sender id. */
  f: string;
  /** Sender clock (ms, its own performance.now()). */
  ts: number;
  /** The sender's captain (packCaptain). */
  c?: number[];
  /** The host's world (host only). */
  w?: WorldNet;
  e?: NetEvent[];
}

const isNumArray = (v: unknown): v is number[] => Array.isArray(v) && v.every((n) => typeof n === 'number' && Number.isFinite(n));

/** Checks a packet from the network. Anything malformed is dropped: other people's browsers are not trusted. */
export function readPacket(v: unknown): Packet | null {
  if (!v || typeof v !== 'object') return null;
  const p = v as Record<string, unknown>;
  if (typeof p.f !== 'string' || p.f.length > 40 || typeof p.ts !== 'number') return null;
  const out: Packet = { f: p.f, ts: p.ts };
  if (p.c !== undefined) { if (!isNumArray(p.c) || p.c.length > 64) return null; out.c = p.c; }
  if (p.w !== undefined) {
    const w = p.w as Record<string, unknown>;
    if (!w || !isNumArray(w.l) || !isNumArray(w.s) || w.l.length > FOE_STRIDE * 64 || w.s.length > HULL_STRIDE * 32) return null;
    out.w = { l: w.l, s: w.s, op: typeof w.op === 'string' ? w.op.slice(0, 40) : null };
  }
  if (p.e !== undefined) {
    if (!Array.isArray(p.e) || p.e.length > 64) return null;
    out.e = p.e.map(readEvent).filter((x): x is NetEvent => x !== null);
  }
  return out;
}

const int = (v: unknown, lo: number, hi: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi;
const str = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max;
const BIG = 1e9;

/** One event, with every field checked (a NaN or a string where a number goes could break the host's world). */
export function readEvent(v: unknown): NetEvent | null {
  if (!v || typeof v !== 'object') return null;
  const e = v as Record<string, unknown>;
  switch (e.t) {
    case 'h': return int(e.e, 0, BIG) && int(e.d, 0, 5000) && int(e.k, 0, 3) ? { t: 'h', e: e.e, d: e.d, k: e.k } : null;
    case 'st': return int(e.e, 0, BIG) ? { t: 'st', e: e.e } : null;
    case 'd': return str(e.to, 40) && int(e.e, 0, BIG) && int(e.d, 0, 5000) && int(e.k, 0, 3) ? { t: 'd', to: e.to, e: e.e, d: e.d, k: e.k } : null;
    case 'sh': {
      const p = e.p;
      if (!int(e.s, 0, BIG) || !Array.isArray(p) || p.length !== 3 || !p.every((n) => int(n, -10000, 10000)) || !int(e.a, 0, 3) || !int(e.w, 0, 1000) || (e.r !== 0 && e.r !== 1)) return null;
      return { t: 'sh', s: e.s, p: [p[0], p[1], p[2]], a: e.a, w: e.w, r: e.r };
    }
    case 'f': return int(e.s, 0, BIG) && (e.sd === 0 || e.sd === 1) && int(e.el, -1600, 1600) && int(e.tr, -1600, 1600) && int(e.a, 0, 3) ? { t: 'f', s: e.s, sd: e.sd, el: e.el, tr: e.tr, a: e.a } : null;
    case 'bd': return int(e.s, 0, BIG) ? { t: 'bd', s: e.s } : null;
    case 'k': return int(e.e, 0, BIG) && str(e.by, 40) ? { t: 'k', e: e.e, by: e.by } : null;
    case 'ks': return int(e.s, 0, BIG) && str(e.by, 40) ? { t: 'ks', s: e.s, by: e.by } : null;
    case 'go': return int(e.x, -1e6, 1e6) && int(e.z, -1e6, 1e6) ? { t: 'go', x: e.x, z: e.z } : null;
    case 'pf': return { t: 'pf' };
    case 'dug': return str(e.site, 60) ? { t: 'dug', site: e.site } : null;
    case 'pi': return typeof e.n === 'number' && Number.isFinite(e.n) ? { t: 'pi', n: e.n } : null;
    case 'po': return typeof e.n === 'number' && Number.isFinite(e.n) && str(e.to, 40) ? { t: 'po', n: e.n, to: e.to } : null;
    default: return null;
  }
}

/** JSON size of a packet in bytes (for the stats). */
export const packetBytes = (p: Packet) => JSON.stringify(p).length;

/** Wrap-safe angle lerp, exported for the interpolator. */
export function lerpAngle(a: number, b: number, t: number) {
  let d = (b - a) % TAU;
  if (d > Math.PI) d -= TAU;
  if (d < -Math.PI) d += TAU;
  return a + d * t;
}
