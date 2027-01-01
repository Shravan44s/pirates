/**
 * Operations: the missions of the story and the repeatable contracts. Pure data + progress rules; game.ts runs them.
 * The story chain unlocks in order; contracts are generated per island for grinding gold.
 */
import { ISLANDS, type ShipClass } from '../story/data';
import { Rng } from '../core/math';

export type OpKind = 'treasure' | 'sink' | 'convoy' | 'assault' | 'reach' | 'boss';

export interface OpDef {
  id: string;
  title: string;
  blurb: string;
  island: string;
  kind: OpKind;
  /** Story order; contracts have none. */
  act?: 1 | 2 | 3 | 4 | 5;
  requires?: string[];
  /** treasure: chests to dig. sink/convoy: ships to defeat. assault: enemies to defeat on land. */
  count?: number;
  /** Enemy ships to spawn for sink/convoy/boss. */
  fleet?: { cls: ShipClass; faction: 'navy' | 'pirate' | 'merchant'; level: number; name?: string }[];
  /** Land enemies at the island camps. */
  guards?: { kind: 'marine' | 'pirate' | 'officer'; count: number; level: number };
  reward: string;
  /** Story lines spoken when it starts and ends (speaker: line). */
  intro?: [string, string][];
  outro?: [string, string][];
}

export const STORY: OpDef[] = [
  {
    id: 'marooned', act: 1, title: 'Marooned', island: 'gulls-rest', kind: 'treasure', count: 1,
    blurb: 'Your torn map marks a cache on Gull\'s Rest. Row ashore, dig it up, and buy your crew a second chance.',
    reward: 'Gold for repairs', guards: { kind: 'pirate', count: 2, level: 1 },
    intro: [['Quartermaster Rook', 'Sand, palms and a map with a hole in it. Best start I\'ve had in years.'], ['Bosun Mags', 'Ship\'s leaking, Captain. Whatever\'s buried there, we need it.']],
    outro: [['Bosun Mags', 'Gold! Real gold. The Sea Wren lives another day.'], ['Quartermaster Rook', 'And the map points further. Set a course for Blackwater Cove.']],
  },
  {
    id: 'haven', act: 1, requires: ['marooned'], title: 'A Port in the Storm', island: 'blackwater', kind: 'reach',
    blurb: 'Blackwater Cove: a haven for the Reach\'s outlaws. Dock, meet the shipwright, spend your first gold.',
    reward: 'Shipyard and tavern unlocked',
    intro: [['Bosun Mags', 'Blackwater. Rum, rope and no questions. Mind your purse.']],
    outro: [['Shipwright Tamsin', 'That sloop\'s held together with prayer. Bring me gold and I\'ll make her fly.']],
  },
  {
    id: 'first-blood', act: 2, requires: ['haven'], title: 'First Blood at Sea', island: 'gulls-rest', kind: 'sink', count: 1,
    blurb: 'An Armada patrol sloop has been hunting smugglers off Gull\'s Rest. Sink it before it reports you.',
    reward: 'Gold, notoriety', fleet: [{ cls: 'sloop', faction: 'navy', level: 1, name: 'HMS Diligent' }],
    intro: [['Quartermaster Rook', 'Armada colours on the horizon. Run out the guns. Broadside when she\'s abeam.']],
    outro: [['Bosun Mags', 'She\'s going down! The Armada will know our name now.']],
  },
  {
    id: 'smugglers-debt', act: 2, requires: ['haven'], title: 'Smuggler\'s Debt', island: 'smugglers-key', kind: 'treasure', count: 2,
    blurb: 'The cutthroats of Smuggler\'s Key sit on a stolen stash. Fight through their camp and dig it up.',
    reward: 'Gold and jewels', guards: { kind: 'pirate', count: 4, level: 2 },
    intro: [['Quartermaster Rook', 'Fog\'s thick as soup. Keep your blade close.']],
  },
  {
    id: 'silver-convoy', act: 3, requires: ['first-blood', 'smugglers-debt'], title: 'The Silver Convoy', island: 'ashfall', kind: 'convoy', count: 2,
    blurb: 'Two Armada merchantmen carry silver past Ashfall under a brigantine escort. Take the silver.',
    reward: 'A fortune in silver',
    fleet: [{ cls: 'galleon', faction: 'merchant', level: 2 }, { cls: 'brigantine', faction: 'merchant', level: 2 }, { cls: 'brigantine', faction: 'navy', level: 2 }],
    intro: [['Isolde Ravenscar', 'You\'re the one sinking Hale\'s sloops? Then you\'ll want his silver. Don\'t be late.']],
  },
  {
    id: 'ashfall-heart', act: 3, requires: ['silver-convoy'], title: 'Ashfall\'s Heart', island: 'ashfall', kind: 'treasure', count: 2,
    blurb: 'A relic of the old kings lies on the slopes of the volcano. The Armada has a camp on the black sand.',
    reward: 'A relic of the Crown', guards: { kind: 'marine', count: 5, level: 3 },
  },
  {
    id: 'bones-of-the-reef', act: 3, requires: ['silver-convoy'], title: 'Bones of the Reef', island: 'bonewater', kind: 'treasure', count: 3,
    blurb: 'A hundred wrecks and their cargo. Ravenscar\'s rivals guard the best of it.',
    reward: 'Gems and gold', guards: { kind: 'pirate', count: 5, level: 3 },
    fleet: [{ cls: 'brigantine', faction: 'pirate', level: 3 }],
  },
  {
    id: 'storm-the-sovereign', act: 4, requires: ['ashfall-heart', 'bones-of-the-reef'], title: 'Storm the Sovereign', island: 'fort-sovereign', kind: 'assault', count: 6,
    blurb: 'Sink the fort\'s guard frigate, land under its guns and take the Commodore\'s piece of the map.',
    reward: 'A piece of the Crown map', fleet: [{ cls: 'frigate', faction: 'navy', level: 4, name: 'HMS Resolute' }],
    guards: { kind: 'marine', count: 6, level: 4 },
    intro: [['Isolde Ravenscar', 'Fort Sovereign. Hale\'s pride. Break it and the whole Reach rises with you.']],
  },
  {
    id: 'emerald-vault', act: 4, requires: ['storm-the-sovereign'], title: 'The Emerald Vault', island: 'emerald-crest', kind: 'treasure', count: 3,
    blurb: 'Under the jungle temple lies the vault of the last pirate king. Diamonds, they say.',
    reward: 'Diamonds', guards: { kind: 'marine', count: 6, level: 4 },
  },
  {
    id: 'drowned-crown', act: 5, requires: ['emerald-vault'], title: 'The Drowned Crown', island: 'storms-eye', kind: 'boss', count: 1,
    blurb: 'Admiral Hale waits in the eye of the storm with his man-o\'-war. Beat him, land, and dig up the Crown.',
    reward: 'The Drowned Crown', fleet: [{ cls: 'manowar', faction: 'navy', level: 5, name: 'Iron Sovereign' }, { cls: 'frigate', faction: 'navy', level: 5 }],
    guards: { kind: 'officer', count: 4, level: 5 },
    intro: [['Admiral Hale', 'You have been a nuisance, pirate. The storm will be your grave.']],
    outro: [['Isolde Ravenscar', 'The Crown of the old kings. The Reach is yours, Captain.']],
  },
];

/** Repeatable contracts, a few per island, re-rolled each in-game day. */
export function contracts(day: number, unlocked: Set<string>): OpDef[] {
  const out: OpDef[] = [];
  for (const isl of ISLANDS) {
    if (isl.port) continue;
    const rng = new Rng(`${isl.id}:${day}`);
    const lvl = isl.danger;
    out.push({
      id: `c-${isl.id}-${day}-dig`, title: `Buried on ${isl.name}`, island: isl.id, kind: 'treasure', count: rng.int(1, 2),
      blurb: 'A drunk sailor\'s map. Probably real.', reward: 'Treasure', guards: { kind: rng.chance(0.5) ? 'marine' : 'pirate', count: 1 + lvl, level: lvl },
    });
    if (unlocked.has('first-blood')) {
      const navyCls: ShipClass = lvl >= 4 ? 'frigate' : lvl >= 2 ? 'brigantine' : 'sloop';
      out.push({
        id: `c-${isl.id}-${day}-hunt`, title: `Bounty off ${isl.name}`, island: isl.id, kind: 'sink', count: 1,
        blurb: 'The Armada posted a patrol here. Their captain carries pay for the garrison.', reward: 'Bounty',
        fleet: [{ cls: navyCls, faction: 'navy', level: lvl }],
      });
    }
  }
  return out;
}

export function available(done: Set<string>): OpDef[] {
  return STORY.filter((o) => !done.has(o.id) && (o.requires ?? []).every((r) => done.has(r)));
}

export const byId = (id: string, day = 0, done = new Set<string>()) =>
  STORY.find((o) => o.id === id) ?? contracts(day, done).find((o) => o.id === id) ?? null;
