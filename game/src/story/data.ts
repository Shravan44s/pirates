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

export type UpgradeTrack =
  | 'hull' | 'sails' | 'cannons' | 'crew' | 'blade' | 'pistol' | 'vitality'
  | 'musket' | 'blunderbuss' | 'grenades' | 'cargo' | 'figurehead' | 'gear';

/** Tracks that start at level 0 = not owned yet (level 1 buys the weapon). */
export const UNLOCK_TRACKS: UpgradeTrack[] = ['musket', 'blunderbuss', 'grenades'];

export interface UpgradeLevel { gold: number; jewels?: number; diamonds?: number; label: string }

/**
 * Five levels per track. Effects: hull +15% HP/level, sails +5% speed & +8% turn, cannons -10% reload & +10% damage,
 * crew +20% crew (faster reload/repair), blade +15% sword damage, pistol +1 shot & faster reload, vitality +20 HP.
 * musket / blunderbuss / grenades: level 1 buys the weapon, then see WEAPONS. cargo +25% hold, figurehead +8% crew morale
 * (faster repairs, enemies strike colours sooner), gear: captain's kit (see GEAR).
 */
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
  musket: { name: 'Musket', levels: [
    { gold: 1200, label: 'Sea-service musket' }, { gold: 2600, label: 'Steady stock' }, { gold: 5000, jewels: 2, label: 'Rifled barrel' },
    { gold: 9000, jewels: 4, label: "Marksman's long rifle" }, { gold: 15000, diamonds: 2, label: 'Hawkeye' }] },
  blunderbuss: { name: 'Blunderbuss', levels: [
    { gold: 1500, label: 'Brass blunderbuss' }, { gold: 3200, label: 'Flared muzzle' }, { gold: 6000, jewels: 2, label: 'Double barrel' },
    { gold: 10000, jewels: 4, label: "Dragon's mouth" }, { gold: 16000, diamonds: 2, label: 'Thunder-bore' }] },
  grenades: { name: 'Grenades', levels: [
    { gold: 800, label: 'Powder flasks' }, { gold: 2000, label: 'Iron grenades' }, { gold: 4200, jewels: 2, label: 'Fire pots' },
    { gold: 8000, jewels: 4, label: 'Thunder pots' }, { gold: 14000, diamonds: 2, label: "Hale's Bane" }] },
  cargo: { name: 'Cargo hold', levels: [
    { gold: 600, label: 'Lashed crates' }, { gold: 1500, label: 'Extra hold' }, { gold: 3500, jewels: 1, label: "Smuggler's compartments" },
    { gold: 7000, jewels: 3, label: 'Deep hold' }, { gold: 12000, diamonds: 2, label: 'Treasure vault' }] },
  figurehead: { name: 'Figurehead', levels: [
    { gold: 1000, label: 'Carved gull' }, { gold: 2500, label: 'Sea serpent' }, { gold: 5000, jewels: 2, label: 'Golden mermaid' },
    { gold: 9000, jewels: 4, label: 'Kraken' }, { gold: 16000, diamonds: 2, label: 'Crowned skull' }] },
  gear: { name: "Captain's gear", levels: [
    { gold: 700, label: 'Sea boots' }, { gold: 1800, label: 'Buff coat' }, { gold: 4000, jewels: 2, label: 'Tricorn of command' },
    { gold: 7500, jewels: 4, label: 'Powder bandolier' }, { gold: 13000, diamonds: 2, label: "Admiral's coat" }] },
};

/** Hand weapons on land. Values at level 1; each further level: +12% damage, -8% reload, +8% range. */
export type WeaponId = 'cutlass' | 'pistol' | 'musket' | 'blunderbuss' | 'grenade';
export const WEAPONS: Record<WeaponId, { name: string; track: UpgradeTrack; damage: number; reload: number; range: number; shots: number; blurb: string }> = {
  cutlass: { name: 'Cutlass', track: 'blade', damage: 22, reload: 0, range: 2.2, shots: 0, blurb: 'Fast combos. Parry to stagger.' },
  pistol: { name: 'Flintlock pistol', track: 'pistol', damage: 45, reload: 2.2, range: 25, shots: 1, blurb: 'One sure shot, quick to reload.' },
  musket: { name: 'Musket', track: 'musket', damage: 80, reload: 3.4, range: 60, shots: 1, blurb: 'Long range. Aim, fire, reload.' },
  blunderbuss: { name: 'Blunderbuss', track: 'blunderbuss', damage: 18, reload: 3, range: 12, shots: 8, blurb: 'A spray of shot. Clears a crowd.' },
  grenade: { name: 'Grenade', track: 'grenades', damage: 90, reload: 6, range: 20, shots: 1, blurb: 'Throw, and stand well back.' },
};
/** Weapon stats at an upgrade level (1..5). */
export function weaponAt(id: WeaponId, level: number) {
  const w = WEAPONS[id], l = Math.max(0, Math.min(5, level) - 1);
  return { ...w, damage: w.damage * (1 + 0.12 * l), reload: w.reload * (1 - 0.08 * l), range: w.range * (1 + 0.08 * l) };
}

/** What finishing a task pays (checked by pirates_complete_task). Kind 'story' pays once per chapter operation. */
export type TaskKind = 'story' | 'bounty' | 'rescue' | 'delivery' | 'fragments' | 'legend' | 'daily';
export const TASK_REWARDS: Record<TaskKind, { gold: number; jewels: number; diamonds: number; xp: number; name: string }> = {
  story: { gold: 600, jewels: 0, diamonds: 0, xp: 400, name: 'Story' },
  bounty: { gold: 450, jewels: 0, diamonds: 0, xp: 220, name: 'Bounty' },
  rescue: { gold: 400, jewels: 0, diamonds: 0, xp: 200, name: 'Rescue' },
  delivery: { gold: 350, jewels: 0, diamonds: 0, xp: 160, name: 'Delivery' },
  fragments: { gold: 500, jewels: 1, diamonds: 0, xp: 260, name: 'Map fragments' },
  legend: { gold: 2500, jewels: 3, diamonds: 1, xp: 900, name: 'Legendary hunt' },
  daily: { gold: 300, jewels: 1, diamonds: 0, xp: 150, name: 'Daily job' },
};

/**
 * The five chapters. Each opens islands, ends with a boss, and unlocks something. `ops` are the story operation ids of
 * game/src/game/operations.ts in order.
 */
export const ACTS = [
  { n: 1, title: 'Marooned', sub: 'A wreck, a shovel and a second chance.', islands: ['gulls-rest', 'blackwater'], ops: ['marooned', 'haven'], boss: 'Gentleman Crake', unlock: 'The shipyard at Blackwater Cove' },
  { n: 2, title: 'Blood in the Water', sub: 'Make a name among the cutthroats.', islands: ['smugglers-key'], ops: ['first-blood', 'smugglers-debt'], boss: 'Mother Silt', unlock: 'Musket and the Brigantine' },
  { n: 3, title: 'Fire and Silver', sub: "Strike at the Armada's purse.", islands: ['ashfall', 'bonewater'], ops: ['silver-convoy', 'ashfall-heart', 'bones-of-the-reef'], boss: 'Commodore Vane', unlock: 'Grenades and fire shot' },
  { n: 4, title: 'The Sovereign', sub: 'Storm the fortress no pirate has taken.', islands: ['fort-sovereign', 'emerald-crest'], ops: ['storm-the-sovereign', 'emerald-vault'], boss: 'Colonel Marsh', unlock: 'The Frigate and the Legendary hunts' },
  { n: 5, title: 'The Drowned Crown', sub: 'Into the storm, for the crown of the sea.', islands: ['storms-eye'], ops: ['drowned-crown'], boss: 'Admiral Hale', unlock: 'Pirate King' },
] as const;

/** Captain rank 1..20: XP needed to reach each rank, its title, and what it unlocks. */
export const RANKS: { xp: number; title: string; reward: string }[] = Array.from({ length: 20 }, (_, i) => {
  const titles = ['Castaway', 'Deckhand', 'Powder Monkey', 'Able Seaman', 'Gunner', 'Bosun', 'Quartermaster', 'First Mate', 'Sea Dog',
    'Corsair', 'Buccaneer', 'Privateer', 'Raider', 'Sea Wolf', 'Captain', 'Commodore', 'Dread Captain', 'Scourge of the Reach', 'Sea Lord', 'Pirate King'];
  const rewards = ['', '+1 crew follows you ashore', 'Treasure map shows a smaller circle', '+10% dig speed', '+1 crew ashore', 'Faster reloads (5%)',
    'Cheaper repairs', '+1 crew ashore', 'Treasure sense: hot/cold reaches further', '+10% sword damage', 'Black sails (look)', '+1 crew ashore',
    'Faster reloads (5%)', 'Wolf figurehead (look)', '+10% max health', 'Allied ship joins your fleet', 'Golden cutlass (look)', '+1 allied ship',
    'Crimson coat (look)', 'Crown of the Reach (look)'];
  return { xp: i === 0 ? 0 : Math.round(300 * i ** 1.6), title: titles[i], reward: rewards[i] };
});
/** XP for each activity. */
export const XP = { dig: 60, sink: 80, kill: 15, board: 120, search: 5, firstVisit: 100 } as const;
/** Rank (1..20) for an XP total. */
export const rankOf = (xp: number) => RANKS.reduce((r, x, i) => (xp >= x.xp ? i + 1 : r), 1);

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
