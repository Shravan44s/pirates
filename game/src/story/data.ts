/**
 * Game data shared by the game, the interface and the database rules. The database (supabase/migrations) repeats the prices
 * and rewards for validation: change both together.
 */
import type { Biome } from '../core/types';

export type ShipClass = 'sloop' | 'brigantine' | 'frigate' | 'galleon' | 'manowar';

export interface ShipSpec {
  id: ShipClass;
  name: string;
  blurb: string;
  /** Gold to buy. 0 = starting ship. */
  price: number;
  hull: number;
  /** Top speed in m/s with full sails and a good wind (shown as knots = m/s * 1.944). */
  speed: number;
  /** Turn rate multiplier (1 = nimble). */
  turn: number;
  /** Cannons PER SIDE. */
  gunsPerSide: number;
  crew: number;
  /** Treasure the hold carries before it slows the ship. */
  cargo: number;
  /** Hull length (m), drives the model and collider. */
  length: number;
  masts: 1 | 2 | 3;
}

export const SHIPS: Record<ShipClass, ShipSpec> = {
  sloop: { id: 'sloop', name: 'Sloop', blurb: 'Quick and nimble. Your first ship.', price: 0, hull: 100, speed: 15, turn: 1, gunsPerSide: 4, crew: 8, cargo: 20, length: 18, masts: 1 },
  brigantine: { id: 'brigantine', name: 'Brigantine', blurb: 'A fast two-master with real teeth.', price: 6000, hull: 180, speed: 14.5, turn: 0.8, gunsPerSide: 7, crew: 16, cargo: 40, length: 26, masts: 2 },
  frigate: { id: 'frigate', name: 'Frigate', blurb: 'A true warship. Heavy broadsides, still quick.', price: 18000, hull: 300, speed: 14, turn: 0.65, gunsPerSide: 12, crew: 30, cargo: 60, length: 36, masts: 3 },
  galleon: { id: 'galleon', name: 'Galleon', blurb: 'A floating fortress with a vast hold.', price: 40000, hull: 450, speed: 12, turn: 0.45, gunsPerSide: 16, crew: 45, cargo: 120, length: 42, masts: 3 },
  manowar: { id: 'manowar', name: "Man-o'-War", blurb: 'The terror of the Reach. Three decks of guns.', price: 90000, hull: 700, speed: 12.5, turn: 0.4, gunsPerSide: 24, crew: 70, cargo: 90, length: 50, masts: 3 },
};

export type UpgradeTrack = 'hull' | 'sails' | 'cannons' | 'crew' | 'blade' | 'pistol' | 'vitality';

export interface UpgradeLevel { gold: number; jewels?: number; diamonds?: number; label: string }

/** Five levels per track. Effects: hull +15% HP/level, sails +5% speed & +8% turn, cannons -10% reload & +10% damage,
 * crew +20% crew (faster reload/repair), blade +15% sword damage, pistol +1 shot & faster reload, vitality +20 HP. */
export const UPGRADES: Record<UpgradeTrack, { name: string; levels: UpgradeLevel[] }> = {
  hull: { name: 'Hull plating', levels: [
    { gold: 800, label: 'Oak planking' }, { gold: 2000, label: 'Double planking' }, { gold: 4500, jewels: 2, label: 'Copper sheathing' },
    { gold: 9000, jewels: 5, label: 'Iron bands' }, { gold: 16000, diamonds: 2, label: 'Ironwood hull' }] },
  sails: { name: 'Sails & rigging', levels: [
    { gold: 700, label: 'Patched canvas' }, { gold: 1800, label: 'Fresh canvas' }, { gold: 4000, jewels: 2, label: 'Sailcloth of Tortola' },
    { gold: 8000, jewels: 4, label: 'Racing rig' }, { gold: 15000, diamonds: 2, label: 'Silk sails' }] },
  cannons: { name: 'Cannons', levels: [
    { gold: 1000, label: 'Bored barrels' }, { gold: 2500, label: 'Bronze guns' }, { gold: 5500, jewels: 3, label: 'Long guns' },
    { gold: 11000, jewels: 6, label: 'Master gunners' }, { gold: 20000, diamonds: 3, label: 'Dragon guns' }] },
  crew: { name: 'Crew quarters', levels: [
    { gold: 600, label: 'Hammocks' }, { gold: 1500, label: 'Galley' }, { gold: 3500, jewels: 2, label: 'Surgeon' },
    { gold: 7000, jewels: 4, label: 'Veteran hands' }, { gold: 13000, diamonds: 2, label: 'Legendary crew' }] },
  blade: { name: 'Cutlass', levels: [
    { gold: 500, label: 'Honed edge' }, { gold: 1400, label: 'Steel cutlass' }, { gold: 3200, jewels: 2, label: 'Damascus blade' },
    { gold: 6500, jewels: 4, label: "Duelist's sabre" }, { gold: 12000, diamonds: 2, label: 'Crown-breaker' }] },
  pistol: { name: 'Flintlock', levels: [
    { gold: 600, label: 'Dry powder' }, { gold: 1600, label: 'Brace of pistols' }, { gold: 3600, jewels: 2, label: 'Rifled barrel' },
    { gold: 7000, jewels: 4, label: 'Triple brace' }, { gold: 13000, diamonds: 2, label: 'Gold-chased pistols' }] },
  vitality: { name: 'Captain', levels: [
    { gold: 500, label: 'Sea legs' }, { gold: 1300, label: 'Scarred' }, { gold: 3000, jewels: 2, label: 'Hardened' },
    { gold: 6000, jewels: 4, label: 'Unbreakable' }, { gold: 11000, diamonds: 2, label: 'Legend' }] },
};

export type AmmoId = 'round' | 'chain' | 'grape' | 'fire';
export const AMMO: Record<AmmoId, { name: string; blurb: string; price: number; hull: number; sails: number; crew: number; fire: number }> = {
  round: { name: 'Round shot', blurb: 'Smashes hulls.', price: 0, hull: 1, sails: 0.2, crew: 0.3, fire: 0 },
  chain: { name: 'Chain shot', blurb: 'Shreds sails and masts.', price: 1500, hull: 0.25, sails: 1.5, crew: 0.2, fire: 0 },
  grape: { name: 'Grapeshot', blurb: 'Cuts down crews. Close range.', price: 2500, hull: 0.2, sails: 0.3, crew: 1.6, fire: 0 },
  fire: { name: 'Fire shot', blurb: 'Sets decks ablaze.', price: 5000, hull: 0.6, sails: 0.5, crew: 0.4, fire: 1 },
};

export type LootKind = 'coins' | 'goldbar' | 'jewelry' | 'gem' | 'diamond' | 'relic';
/** What each piece is worth. Jewels and diamonds are kept as their own currencies for rare upgrades. */
export const LOOT: Record<LootKind, { name: string; gold: number; jewels: number; diamonds: number }> = {
  coins: { name: 'Pieces of eight', gold: 120, jewels: 0, diamonds: 0 },
  goldbar: { name: 'Gold bar', gold: 400, jewels: 0, diamonds: 0 },
  jewelry: { name: 'Jewelry', gold: 150, jewels: 1, diamonds: 0 },
  gem: { name: 'Emeralds & rubies', gold: 200, jewels: 2, diamonds: 0 },
  diamond: { name: 'Diamond', gold: 300, jewels: 0, diamonds: 1 },
  relic: { name: 'Relic of the Crown', gold: 1000, jewels: 3, diamonds: 1 },
};

export interface IslandDef {
  id: string;
  name: string;
  biome: Biome;
  /** Centre (x, z) in metres. */
  x: number;
  z: number;
  radius: number;
  danger: 1 | 2 | 3 | 4 | 5;
  /** Has a harbour with a shipyard and tavern. */
  port?: boolean;
  blurb: string;
}

/** The Gilded Reach. The islands work builds terrain from these; the game flow and the map read them. */
export const ISLANDS: IslandDef[] = [
  { id: 'gulls-rest', name: "Gull's Rest", biome: 'tropical', x: 0, z: 0, radius: 260, danger: 1, blurb: 'White sand, palms and an old wreck. Where your story starts.' },
  { id: 'blackwater', name: 'Blackwater Cove', biome: 'tropical', x: -950, z: 750, radius: 320, danger: 1, port: true, blurb: 'A pirate haven with a shipyard, a tavern and your vault.' },
  { id: 'smugglers-key', name: "Smuggler's Key", biome: 'mangrove', x: 1150, z: 950, radius: 280, danger: 2, blurb: 'Fog, mangroves and a stilt village of cutthroats.' },
  { id: 'ashfall', name: 'Ashfall', biome: 'volcanic', x: 2000, z: -450, radius: 360, danger: 3, blurb: 'Black sand and a grumbling volcano.' },
  { id: 'fort-sovereign', name: 'Fort Sovereign', biome: 'fort', x: 300, z: -1600, radius: 300, danger: 4, blurb: "The Armada's stone fortress." },
  { id: 'bonewater', name: 'Bonewater Shoals', biome: 'reef', x: -1600, z: -950, radius: 250, danger: 3, blurb: 'A reef of shipwrecks and tidal caves.' },
  { id: 'emerald-crest', name: 'Emerald Crest', biome: 'jungle', x: -2300, z: 650, radius: 380, danger: 4, blurb: 'Waterfalls, jungle and ancient ruins.' },
  { id: 'storms-eye', name: "Storm's Eye", biome: 'storm', x: 2700, z: 1900, radius: 320, danger: 5, blurb: 'Cliffs inside an endless hurricane.' },
];

export const START = { island: 'gulls-rest', gold: 250, ship: 'sloop' as ShipClass };
