/**
 * Shapes of the authored island data (world/layouts.ts). Positions are island-local metres: x east, z south
 * (three.js +Z), so "north" on the map is -Z. Compass degrees: 0 north, 90 east, 180 south, 270 west.
 */

/** Where something goes: a fixed local point, or "walk out from the centre along a compass bearing until the ground
 * drops below `h`, then go `off` metres further (negative: back inland) and `side` metres to the right". */
export type Where = readonly [number, number] | { deg: number; h: number; off?: number; side?: number; from?: number };

export type Feature =
  /** Adds a smooth bump (or a cone for volcanoes). */
  | { k: 'hill'; at: Where; r: number; h: number; cone?: boolean }
  /** Levels the ground to height `h` inside `r`, blending out over `edge` (town terraces, fort yard). */
  | { k: 'flat'; at: Where; r: number; h: number; edge: number }
  /** Carves water down to `depth` (a bay or harbour basin). Only ever lowers the ground. */
  | { k: 'basin'; at: Where; r: number; depth: number; edge: number }
  /** A volcanic crater: a rim bump and a bowl with a lava floor. */
  | { k: 'crater'; at: Where; r: number; depth: number }
  /** No cliffs and a wide beach around this bearing (landing coves on cliff islands). */
  | { k: 'cove'; deg: number; width: number }
  /** An extra blob of low land (reef sandbars, spits). */
  | { k: 'islet'; at: Where; r: number; h: number };

export interface TerrainParams {
  /** Coastline irregularity (fraction of the radius) and its feature size (fraction of the radius). */
  coastNoise: number;
  coastScale: number;
  /** Domain warp (m) that bends the coastline into bays and spits. */
  warp: number;
  beachW: number;
  beachH: number;
  /** How far inland (m) the hills take to rise, their height, and their shape. */
  rise: number;
  hillH: number;
  hillPow: number;
  hillScale: number;
  ridge: number;
  /** 0..1: how strongly the interior steps into flat terraces with cliffy risers. */
  terrace: number;
  /** Sea cliffs: height, distance inland where they stand, steepness (m), fraction of the coast they cover. */
  cliffH: number;
  cliffAt: number;
  cliffW: number;
  cliffCover: number;
  /** Small dune / hummock noise amplitude (m). */
  dunes: number;
  /** Mangrove: depth (m) of the winding water channels cut through the flats. */
  channels: number;
  /** Distance (m) from the coast to the -40 m shelf edge, and the sandy shallows just off the beach. */
  shelfW: number;
  shallowD: number;
  shallowW: number;
  /** Stretch of the island along `rot` (compass deg). */
  aspect: number;
  rot: number;
}

export type PropKind =
  | 'hut' | 'stiltHut' | 'dock' | 'campfire' | 'crates' | 'barrels' | 'palisade' | 'wreck' | 'wreckSmall'
  | 'skullRock' | 'statue' | 'tower' | 'lighthouse' | 'warehouse' | 'tavern' | 'house' | 'stiltHouse'
  | 'shipyard' | 'fortress' | 'battery' | 'temple' | 'steamVent' | 'lavaPool' | 'stoneRing' | 'tents'
  | 'lanternPost' | 'boat' | 'gallows' | 'market' | 'ruinWall' | 'rockArch';

export interface PropSpec {
  kind: PropKind;
  at: Where;
  /** Compass bearing the front faces. */
  face?: number;
  /** Size knob: dock/palisade length, scale for the rest. */
  size?: number;
  /** Absolute height instead of the ground (docks, stilts). */
  y?: number;
  /** A name for clues and the map ('skull rock', 'old wreck', ...). */
  landmark?: string;
  /** Variant seed. */
  v?: number;
}

/** Special trees that are landmarks on their own. */
export interface TreeSpec {
  kind: 'leaningPalm' | 'twinPalms' | 'bigTree';
  at: Where;
  face?: number;
  landmark?: string;
}

export interface DigSpec {
  /** Landmark name (must match a prop or tree `landmark`). */
  landmark: string;
  /** Compass bearing from the landmark and distance in paces (1 pace = 0.75 m). 0 paces = right at it. */
  deg: number;
  paces: number;
  clue: string;
}

/** Ground texture zones painted on top of the biome rules. */
export interface ZoneSpec {
  at: Where;
  r: number;
  kind: 'dirt' | 'clear' | 'path' | 'lava';
  /** For paths: the far end. */
  to?: Where;
  /** For paths: width (m). */
  w?: number;
}

export interface IslandLayout {
  id: string;
  seed: number;
  terrain: Partial<TerrainParams>;
  features: Feature[];
  /** Landing beaches as compass bearings (the point is found on the sand along the bearing). */
  landings: number[];
  camps: Where[];
  props: PropSpec[];
  trees: TreeSpec[];
  digs: DigSpec[];
  zones: ZoneSpec[];
  /** Vegetation density multipliers for this island. */
  veg: { palms: number; jungle: number; ferns: number; bushes: number; grass: number; rocks: number; mangroves?: number };
  /** Fort Sovereign: cannon batteries; Blackwater: mooring point and shipyard. */
  batteries?: Where[];
  port?: { mooring: Where; mooringFace: number; shipyard: Where };
}

export const DEFAULT_TERRAIN: TerrainParams = {
  coastNoise: 0.2, coastScale: 0.55, warp: 40,
  beachW: 34, beachH: 1.8,
  rise: 140, hillH: 30, hillPow: 1.3, hillScale: 160, ridge: 0.2, terrace: 0,
  cliffH: 0, cliffAt: 12, cliffW: 10, cliffCover: 0,
  dunes: 0.6, channels: 0,
  shelfW: 230, shallowD: 3, shallowW: 30,
  aspect: 1, rot: 0,
};

/** Compass bearing + distance to local (x, z). */
export const pol = (deg: number, dist: number): [number, number] => {
  const a = (deg * Math.PI) / 180;
  return [Math.sin(a) * dist, -Math.cos(a) * dist];
};
