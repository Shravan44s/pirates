/**
 * The captain's hand items on land, in the order of the HUD weapon bar, the key that picks each one, and why one cannot
 * be picked right now. Pure rules, no three.js: the player (land/player.ts) switches with them and the weapon bar
 * (components/game/hud/WeaponBar.tsx) draws the same slots, so the two never disagree.
 *
 *   1 cutlass   2 flintlock   3 powder bomb   4 shovel   5 long gun (musket or blunderbuss; 5 again swaps them)
 *   Q (pad Y, d-pad right) the next item that can be used now, d-pad left the one before.
 *   The key of the item already in hand puts it away (back to the cutlass).
 */
import type { Weapon } from '../ui-bridge/store';

export type SlotId = 'cutlass' | 'pistol' | 'bomb' | 'shovel' | 'longgun';
export type SlotAction = 'weapon1' | 'weapon2' | 'weapon3' | 'weapon4' | 'weapon5';

export interface SlotDef { id: SlotId; key: string; action: SlotAction }

export const SLOTS: readonly SlotDef[] = [
  { id: 'cutlass', key: '1', action: 'weapon1' },
  { id: 'pistol', key: '2', action: 'weapon2' },
  { id: 'bomb', key: '3', action: 'weapon3' },
  { id: 'shovel', key: '4', action: 'weapon4' },
  { id: 'longgun', key: '5', action: 'weapon5' },
];

export const ITEM_NAME: Record<Weapon, string> = {
  cutlass: 'Cutlass', pistol: 'Flintlock', bomb: 'Powder bomb', shovel: 'Shovel', musket: 'Musket', blunderbuss: 'Blunderbuss',
};

/** What the rules need to know about the captain. */
export interface LoadoutState {
  /** The item in hand. */
  weapon: Weapon;
  /** Hand weapons owned (cutlass, pistol, and musket / blunderbuss once bought). */
  owned: readonly Weapon[];
  /** Powder bombs: undefined = none bought yet, else 0..1 until the next one is ready. */
  bomb?: number;
  /** Seconds until the next bomb is ready (for the message). */
  bombIn?: number;
  carrying?: boolean;
  swimming?: boolean;
}

export type SlotStatus = 'ready' | 'locked' | 'charging' | 'blocked';

/** One slot as the weapon bar shows it. */
export interface SlotView {
  id: SlotId;
  /** The item this slot gives now (the long-gun slot shows the musket or the blunderbuss). */
  weapon: Weapon;
  key: string;
  action: SlotAction;
  name: string;
  status: SlotStatus;
  /** 0..1 recharge (bombs), 1 otherwise. */
  charge: number;
  /** Why it cannot be used, for the tooltip and the toast; null when it can. */
  reason: string | null;
  active: boolean;
}

export const LONG_GUNS: readonly Weapon[] = ['musket', 'blunderbuss'];
export const isLong = (w: Weapon) => w === 'musket' || w === 'blunderbuss';

const NO_BOMBS = 'No powder bombs yet: buy grenades at the shipyard';
const NO_LONG = 'No musket yet: buy one at the shipyard';
const HANDS_FULL = 'Your hands are full with the chest';
const SWIMMING = 'Not while swimming';

function blocked(s: LoadoutState) { return s.carrying ? HANDS_FULL : s.swimming ? SWIMMING : null; }

function waitText(s: LoadoutState) {
  const sec = Math.max(1, Math.ceil(s.bombIn ?? 1));
  return `Next powder bomb in ${sec} s`;
}

/** The long guns owned, musket first. */
function longsOwned(s: LoadoutState) { return LONG_GUNS.filter((w) => s.owned.includes(w)); }

/** Every slot in bar order, with its state. */
export function slotViews(s: LoadoutState): SlotView[] {
  const stop = blocked(s);
  return SLOTS.map((d) => {
    let weapon: Weapon = d.id === 'longgun' ? 'musket' : d.id;
    let status: SlotStatus = 'ready', charge = 1, reason: string | null = null;
    if (d.id === 'bomb') {
      if (s.bomb === undefined) { status = 'locked'; reason = NO_BOMBS; charge = 0; }
      else if (s.bomb < 1) { status = 'charging'; charge = Math.max(0, s.bomb); reason = waitText(s); }
    } else if (d.id === 'longgun') {
      const longs = longsOwned(s);
      weapon = isLong(s.weapon) ? s.weapon : longs[0] ?? 'musket';
      if (!longs.length) { status = 'locked'; reason = NO_LONG; charge = 0; }
    }
    if (stop && status !== 'locked') { status = 'blocked'; reason = stop; }
    return { id: d.id, weapon, key: d.key, action: d.action, name: ITEM_NAME[weapon], status, charge, reason, active: s.weapon === weapon };
  });
}

export type PickResult = { weapon: Weapon } | { refuse: string };

/** Pressing a slot's key (or tapping it): the item to hold, or why not. The item in hand again puts it away. */
export function pick(s: LoadoutState, slot: SlotId): PickResult {
  const stop = blocked(s);
  if (stop) return { refuse: stop };
  switch (slot) {
    case 'cutlass': return { weapon: 'cutlass' };
    case 'pistol': return { weapon: s.weapon === 'pistol' ? 'cutlass' : 'pistol' };
    case 'shovel': return { weapon: s.weapon === 'shovel' ? 'cutlass' : 'shovel' };
    case 'bomb':
      if (s.weapon === 'bomb') return { weapon: 'cutlass' };
      if (s.bomb === undefined) return { refuse: NO_BOMBS };
      if (s.bomb < 1) return { refuse: waitText(s) };
      return { weapon: 'bomb' };
    case 'longgun': {
      const longs = longsOwned(s);
      if (!longs.length) return { refuse: NO_LONG };
      const i = longs.indexOf(s.weapon);
      return { weapon: i < 0 ? longs[0] : longs[i + 1] ?? 'cutlass' };
    }
  }
}

/** Picking an item by name (the HUD sends the item, not the slot). */
export function pickWeapon(s: LoadoutState, w: Weapon): PickResult {
  if (isLong(w)) {
    if (!s.owned.includes(w)) return blocked(s) ? { refuse: blocked(s)! } : { refuse: `No ${ITEM_NAME[w].toLowerCase()} yet: buy one at the shipyard` };
    const stop = blocked(s);
    if (stop) return { refuse: stop };
    return { weapon: s.weapon === w ? 'cutlass' : w };
  }
  return pick(s, w as Exclude<SlotId, 'longgun'>);
}

/** The bar order of items, one per owned long gun. */
function wheel(s: LoadoutState): Weapon[] {
  return ['cutlass', 'pistol', 'bomb', 'shovel', ...longsOwned(s)];
}

/** Q and the pad: the next (dir 1) or previous (-1) item that can be used now, or null if none. */
export function cycle(s: LoadoutState, dir: 1 | -1): Weapon | null {
  if (blocked(s)) return null;
  const order = wheel(s);
  const usable = (w: Weapon) => w !== 'bomb' || (s.bomb !== undefined && s.bomb >= 1);
  let i = order.indexOf(s.weapon);
  if (i < 0) i = 0;
  for (let k = 1; k < order.length; k++) {
    const w = order[(i + dir * k + order.length * 2) % order.length];
    if (usable(w)) return w;
  }
  return null;
}

/** The slot an action picks, or null. */
export function slotOf(action: string): SlotId | null {
  return SLOTS.find((d) => d.action === action)?.id ?? null;
}
