/**
 * The bridge between the game (plain TypeScript) and the React interface.
 *   Game -> UI: write with `hud.set({...})` (throttle high-frequency values to ~10 Hz). React reads with useHud(selector).
 *   UI -> Game: `commands.emit(cmd)`; the game subscribes with `commands.on(fn)`.
 * Only this file defines the shape. Add optional fields; never rename existing ones.
 */
import { createStore } from 'zustand/vanilla';
import type { Action, Input } from '../core/input';
import type { AmmoId, ShipClass, UpgradeTrack } from '../story/data';

export type Mode = 'loading' | 'title' | 'sea' | 'land' | 'boarding' | 'port' | 'cutscene' | 'dead';
export type Menu = null | 'pause' | 'map' | 'shipyard' | 'operations' | 'settings' | 'inventory' | 'captain' | 'treasure' | 'quests' | 'board';
export type Ammo = 'round' | 'chain' | 'grape' | 'fire';
export type Weapon = 'cutlass' | 'pistol' | 'bomb' | 'shovel' | 'musket' | 'blunderbuss';

export interface MapMarker {
  id: string;
  kind: 'player' | 'ship' | 'enemyShip' | 'merchant' | 'island' | 'objective' | 'dig' | 'enemy' | 'camp' | 'port';
  x: number;
  z: number;
  /** Heading in radians (yaw), for ships. */
  heading?: number;
  label?: string;
}

/** An operation (mission) on the board at the hideout. */
export interface Operation {
  id: string;
  title: string;
  blurb: string;
  /** Island id from ISLANDS. */
  island: string;
  danger: 1 | 2 | 3 | 4 | 5;
  /** Shown as written, e.g. '2,400 gold + 2 jewels'. */
  reward: string;
  status: 'available' | 'active' | 'done' | 'locked';
  /** Optional kind for the icon: 'hunt' | 'raid' | 'blockade' | 'siege' | 'boarding' | 'rescue' | 'bounty' | 'defend' | 'salvage'. */
  kind?: string;
}

/** What the player owns, for the shipyard. */
export interface Owned {
  ships: ShipClass[];
  /** The ship in use. */
  ship: ShipClass;
  /** Levels bought per track, 0..5. */
  upgrades: Record<UpgradeTrack, number>;
  ammo: AmmoId[];
}

export interface HudState {
  mode: Mode;
  menu: Menu;
  loading: { progress: number; label: string };
  /** Which device was used last, so prompts show the right keys. */
  device: 'keyboard' | 'gamepad' | 'touch';
  player: {
    hp: number; maxHp: number; stamina: number; weapon: Weapon; ammo: number; maxAmmo: number; reloading: boolean; carrying: boolean;
    /** Gun loading progress 0..1 (1 = loaded). */
    reload?: number;
    /** The loading step under way: 'Powder' | 'Ball' | 'Ramrod' | 'Prime', or null. */
    reloadStage?: string | null;
    /** The hand weapons the captain owns (cutlass, pistol, long guns). The weapon bar's slots are in land/loadout.ts. */
    weapons?: Weapon[];
    /** Grenades owned: 0..1 until the next one is ready (undefined: none owned). */
    grenade?: number;
    /** Seconds until the next powder bomb is ready, while one is on its way. */
    bombIn?: number;
    /** In deep water (hand items cannot be changed). */
    swimming?: boolean;
    /** The last hand item that could not be taken out, and a counter that bumps each time (the bar shakes its slot). */
    refused?: { weapon: Weapon; n: number };
  };
  ship: {
    name: string; hull: number; maxHull: number; sails: number; sailLevel: 0 | 1 | 2 | 3; speedKnots: number; heading: number;
    leftReady: number; rightReady: number; ammo: Ammo; crew: number; maxCrew: number; onFire: boolean; anchored: boolean;
    /** Bow chasers loaded 0..1 (F / middle mouse). */
    chaserReady?: number;
    /** Arcade throttle 0..1 (hold W / S); sailLevel follows it in thirds. */
    throttle?: number;
  };
  wind: { dir: number; speed: number };
  wallet: { gold: number; jewels: number; diamonds: number };
  /** Camera yaw for the compass. */
  compass: number;
  objective: { title: string; detail: string; x?: number; z?: number } | null;
  /** Context prompt, e.g. { text: 'Dig', action: 'interact', hold: true }. */
  prompt: { text: string; action?: Action; hold?: boolean; progress?: number } | null;
  toasts: { id: number; text: string; kind: 'info' | 'loot' | 'warn' | 'story' }[];
  subtitle: { speaker: string; line: string } | null;
  markers: MapMarker[];
  /** Real island coastlines for the charts, in world metres, filled in a few frames after boot (island id -> points). */
  coasts?: Record<string, [number, number][]>;
  boss: { name: string; hp: number; maxHp: number } | null;
  notoriety: number;
  timeOfDay: number;
  weather: string;
  /** Aim reticle for cannons / pistol: screen-space visibility only. */
  aiming: boolean;
  /** Fades the screen to black (0..1) for transitions. */
  fade: number;
  /** Letterbox bars for cutscenes. */
  cinematic: boolean;
  /** width/height: the canvas in pixels; scale: the fraction of it the 3D scene is drawn at (dynamic resolution). */
  stats: { fps: number; backend: string; tier: string; width?: number; height?: number; scale?: number };
  /** Shipyard: owned ships, upgrade levels and ammo. The UI hides purchase state until this is set. */
  owned?: Owned;
  /** Operations board at the hideout. */
  operations?: Operation[];
  /** Captain screen: name, rank and free-form stat lines ({ label: 'Ships sunk', value: '12' }). */
  captain?: { name: string; rank: string; stats: { label: string; value: string }[] };
  /** A save exists: the title shows Continue. */
  hasSave?: boolean;
  /** Dead screen text (cause of death) and seconds until respawn is allowed. */
  death?: { cause: string; wait: number };
  /**
   * The treasure map in hand (menu 'treasure' shows it; M/map can open it while ashore). World metres.
   * `x, z, radius`: the circle the map narrows the chest down to. `landmarks`: what the clue refers to.
   */
  treasureMap?: {
    island: string; title: string; clue: string;
    landmarks: { name: string; x: number; z: number }[];
    x: number; z: number; radius: number;
    /** The island outline, for drawing: closed polygon of world points. */
    outline?: { x: number; z: number }[];
    found: boolean;
  } | null;
  /** While searching a map's circle: 0 = cold .. 1 = standing on the chest. The HUD shows it as a hot/cold gauge. */
  hunt?: { heat: number; label: string } | null;
  /** One-line contextual tutorial hint with the keys to press, e.g. { text: 'Raise the sails', actions: ['sailUp'] }. */
  hint?: { text: string; actions?: Action[] } | null;
  /** A split-second combat cue shown big near the centre, e.g. { text: 'Dodge!', action: 'dodge' } when a heavy blow winds up. */
  cue?: { text: string; action: Action } | null;
  /** Ashore in a battle: how many are still standing on each side (for a small tally). */
  battle?: { navy: number; rival: number; crew: number } | null;
  /** Cutscene caption (big cinematic title card), e.g. { title: 'Fort Sovereign', sub: 'The Armada’s pride' }. */
  caption?: { title: string; sub?: string } | null;
  /** The quest log: the main chapter first, then accepted side tasks. Menu 'quests' shows it; the HUD shows the tracked one. */
  quests?: Quest[];
  /** Id of the quest whose next step and waypoint the HUD shows. */
  tracked?: string | null;
  /** The job board of the port the player is in (menu 'board'). Accept with { type: 'acceptQuest', id }. */
  board?: Quest[];
  /** Captain rank: 1..20, its title, XP now and at the next rank, and what the next rank gives. */
  rank?: { rank: number; title: string; xp: number; from: number; next: number | null; reward: string };
  /** The chapter (act) the story is in. */
  chapter?: { n: number; title: string; sub: string };
  /** A hazard warning banner: reefs, storm, fort guns, trap, timer. `timer` in seconds left, when it is a timed escape. */
  hazard?: { kind: 'reef' | 'storm' | 'fort' | 'trap' | 'rival' | 'escape'; text: string; timer?: number } | null;
  /** A rank-up or chapter card the HUD celebrates once (cleared by the game after a few seconds). */
  celebrate?: { kind: 'rank' | 'chapter' | 'quest'; title: string; sub?: string; reward?: { gold: number; jewels: number; diamonds: number; xp: number } } | null;
  /**
   * At sea: the enemy ship the player's guns are laid on (the naval system locks the nearest hostile in range).
   * `side` is where she lies ('ahead' = the bow chasers bear); `ready` = that broadside is loaded.
   */
  shipTarget?: { name: string; cls: ShipClass | 'fort'; faction: string; hull: number; maxHull: number; dist: number; side: 'left' | 'right' | 'ahead'; ready: boolean } | null;
  /** The player's shot just hit a ship (a new `id` each hit): flash a hit marker; `crit` = a big one; `kill` = she's done. */
  hitMarker?: { id: number; damage: number; crit: boolean; kill: boolean } | null;
  /** Co-op (game/src/net/coop.ts): the room, the party and the connection. Absent or phase 'off' when playing alone. */
  coop?: CoopHud;
}

/** One quest or task as the HUD shows it. */
export interface Quest {
  id: string;
  kind: 'story' | 'bounty' | 'rescue' | 'delivery' | 'fragments' | 'legend' | 'daily';
  title: string;
  /** One line about it (who asks, why). */
  blurb: string;
  /** The next thing to do, as a short imperative: "Sail to Ashfall", "Dig up the chest (2 left)". */
  next: string;
  /** Where to go, for the waypoint and the map. */
  target?: { x: number; z: number; label: string } | null;
  progress?: { done: number; of: number } | null;
  reward: { gold: number; jewels: number; diamonds: number; xp: number };
  /** 1 (easy) .. 5. */
  danger: number;
  state: 'offered' | 'active' | 'done';
}

/** A captain in the co-op party. `hp`/`maxHp` are on foot, or the ship's hull at sea. */
export interface CoopPlayer {
  id: string;
  name: string;
  host: boolean;
  me: boolean;
  ready: boolean;
  /** Where they are: 'lobby' until the crew sets sail. */
  where: 'lobby' | 'title' | 'sea' | 'land' | 'port' | 'dead';
  hp: number;
  maxHp: number;
  /** Round trip to them in ms (null for yourself or until measured). */
  ping: number | null;
  /** Name tag colour (CSS). */
  colour: string;
}

export interface CoopHud {
  phase: 'off' | 'connecting' | 'lobby' | 'playing' | 'error';
  /** The 6-character room code, e.g. 'K7QX2M'. */
  code: string | null;
  /** Invite link: /play?room=CODE on this site. */
  link: string | null;
  /** 'supabase' (online) or 'local' (tabs of this browser only). */
  transport: 'supabase' | 'local' | null;
  host: boolean;
  ready: boolean;
  /** Something went wrong (shown in the lobby), e.g. 'No crew is sailing under that code'. */
  error: string | null;
  /** Round trip to the host in ms (to the fastest partner when we are host), null until measured. */
  ping: number | null;
  players: CoopPlayer[];
}

export const initialHud: HudState = {
  mode: 'loading',
  menu: null,
  loading: { progress: 0, label: 'Charting the seas' },
  device: 'keyboard',
  player: { hp: 100, maxHp: 100, stamina: 1, weapon: 'cutlass', ammo: 1, maxAmmo: 1, reloading: false, carrying: false },
  ship: { name: 'Sea Wren', hull: 100, maxHull: 100, sails: 1, sailLevel: 0, speedKnots: 0, heading: 0, leftReady: 1, rightReady: 1, ammo: 'round', crew: 8, maxCrew: 8, onFire: false, anchored: true },
  wind: { dir: 0, speed: 8 },
  wallet: { gold: 0, jewels: 0, diamonds: 0 },
  compass: 0,
  objective: null,
  prompt: null,
  toasts: [],
  subtitle: null,
  markers: [],
  boss: null,
  notoriety: 0,
  timeOfDay: 10,
  weather: 'clear',
  aiming: false,
  fade: 0,
  cinematic: false,
  stats: { fps: 0, backend: '', tier: '' },
};

export const hudStore = createStore<HudState>(() => initialHud);

let toastId = 1;
export const hud = {
  get: () => hudStore.getState(),
  set: (p: Partial<HudState>) => hudStore.setState(p),
  /** Merge into a nested object without replacing it. */
  patch: <K extends 'player' | 'ship' | 'wind' | 'wallet' | 'loading'>(k: K, p: Partial<HudState[K]>) =>
    hudStore.setState({ [k]: { ...hudStore.getState()[k], ...p } } as Partial<HudState>),
  toast(text: string, kind: HudState['toasts'][number]['kind'] = 'info', ms = 3500) {
    const id = toastId++;
    hudStore.setState({ toasts: [...hudStore.getState().toasts, { id, text, kind }].slice(-5) });
    setTimeout(() => hudStore.setState({ toasts: hudStore.getState().toasts.filter((t) => t.id !== id) }), ms);
  },
};

/** Commands from the interface to the game. Add new kinds here as needed (optional payloads only). */
export type Command =
  | { type: 'start'; slot?: number }
  | { type: 'resume' }
  | { type: 'menu'; menu: Menu }
  | { type: 'quality'; tier: 'auto' | 'low' | 'medium' | 'high' | 'ultra' }
  | { type: 'buyUpgrade'; id: string }
  | { type: 'buyShip'; id: string }
  | { type: 'startOperation'; id: string }
  | { type: 'setCourse'; x: number; z: number }
  | { type: 'selectAmmo'; ammo: Ammo }
  | { type: 'selectWeapon'; weapon: Weapon }
  | { type: 'fastTravel'; islandId: string }
  | { type: 'setting'; key: string; value: number | boolean | string }
  | { type: 'quitToTitle' }
  | { type: 'newGame' }
  | { type: 'respawn' }
  | { type: 'buyAmmo'; ammo: Ammo }
  | { type: 'selectShip'; id: string }
  | { type: 'skipCutscene' }
  | { type: 'acceptQuest'; id: string }
  | { type: 'trackQuest'; id: string }
  | { type: 'abandonQuest'; id: string }
  /** Co-op: make a room (you become host), join one by code, leave, toggle ready, and (host) set sail together. */
  | { type: 'coopCreate'; name?: string }
  | { type: 'coopJoin'; code: string; name?: string }
  | { type: 'coopLeave' }
  | { type: 'coopReady'; ready?: boolean }
  | { type: 'coopStart' };

type Listener = (c: Command) => void;
const listeners = new Set<Listener>();
export const commands = {
  emit: (c: Command) => listeners.forEach((f) => f(c)),
  on: (f: Listener) => { listeners.add(f); return () => listeners.delete(f); },
};

/**
 * Direct access to the engine's input for the on-screen touch controls (setVirtualMove / setVirtual / pressVirtual / addLook).
 * The game sets `bridge.input = engine.input` at boot and back to null on dispose.
 */
export const bridge: { input: Input | null } = { input: null };
