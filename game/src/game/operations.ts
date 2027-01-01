/**
 * Operations: the missions of the story and the repeatable contracts. Pure data + progress rules; game.ts runs them.
 * The story chain unlocks in order; contracts are generated per island for grinding gold.
 */
import { ACTS, ISLANDS, TASK_REWARDS, type ShipClass, type TaskKind } from '../story/data';
import { Rng } from '../core/math';

export type OpKind = 'treasure' | 'sink' | 'convoy' | 'assault' | 'reach' | 'boss';

export interface OpDef {
  id: string;
  title: string;
  blurb: string;
  island: string;
  kind: OpKind;
  /** What finishing it pays (pirates_complete_task); story operations are 'story'. */
  task?: TaskKind;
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

const CAPTAINS = ['Red Nell', 'One-Eyed Bastian', 'Silas Crowe', 'Mad Maddox', 'Lady Vesper', 'Tobias Gall', 'Ketch the Cutter', 'Old Barnacle'];
const SHIPNAMES = ['Vixen', 'Black Gull', 'Sea Hag', 'Reckoning', 'Salt Widow', 'Cutthroat', 'Dagger', 'Night Heron'];
const CREW = ['Pip the cabin boy', 'Old Finn', 'Marisol the navigator', 'Gunner Haskett', 'Bo the cook', 'Twin-Blade Jory'];
const LEGENDS = [
  { name: "The Kraken's Widow", cls: 'manowar' as ShipClass },
  { name: 'The Pale Galleon', cls: 'galleon' as ShipClass },
  { name: 'The Bloody Tide', cls: 'frigate' as ShipClass },
];

/** The chapter the story is in: the first act with an operation left, or 5 when the story is over. */
export function chapterOf(done: Set<string>): number {
  for (const a of ACTS) if (a.ops.some((o) => !done.has(o))) return a.n;
  return 5;
}
/** Islands the chapters so far have opened. */
export function openIslands(done: Set<string>): string[] {
  const n = chapterOf(done);
  return ACTS.filter((a) => a.n <= n).flatMap((a) => [...a.islands]);
}

/**
 * Side tasks on the job board, re-rolled each in-game day: two per open island (bounty, rescue, delivery or map
 * fragments), one daily job, and a legendary hunt every third day from chapter 4. Ids start with the task kind, which
 * is how the database knows what a finished one pays (pirates_complete_task).
 */
export function contracts(day: number, done: Set<string>): OpDef[] {
  const out: OpDef[] = [];
  if (!done.has('marooned')) return out;
  const open = openIslands(done), chapter = chapterOf(done);
  const kinds: TaskKind[] = ['bounty', 'rescue', 'delivery', 'fragments'];
  for (const isl of ISLANDS) {
    if (isl.port || !open.includes(isl.id)) continue;
    const rng = new Rng(`${isl.id}:${day}`), lvl = isl.danger;
    const pick = kinds.slice();
    for (let i = pick.length - 1; i > 0; i--) { const j = rng.int(0, i); [pick[i], pick[j]] = [pick[j], pick[i]]; }
    // No deliveries to the island where the story starts: there is nobody there to deliver to.
    const two = pick.filter((k) => !(k === 'delivery' && isl.id === 'gulls-rest')).slice(0, 2);
    for (const kind of two) {
      const id = `${kind}-${isl.id}-${day}`, reward = rewardText(kind);
      if (kind === 'bounty') {
        const cap = rng.pick(CAPTAINS), ship = rng.pick(SHIPNAMES), cls: ShipClass = lvl >= 4 ? 'frigate' : lvl >= 2 ? 'brigantine' : 'sloop';
        out.push({ id, task: kind, title: `Bounty: ${cap}`, island: isl.id, kind: 'sink', count: 1, reward,
          blurb: `${cap} and the ${ship} prey on honest pirates off ${isl.name}. Sink them.`,
          fleet: [{ cls, faction: 'pirate', level: lvl, name: ship }] });
      } else if (kind === 'rescue') {
        const who = rng.pick(CREW), n = 2 + lvl;
        out.push({ id, task: kind, title: `Rescue ${who}`, island: isl.id, kind: 'assault', count: n, reward,
          blurb: `The Armada holds ${who} on ${isl.name}. Go ashore and beat the ${n} guards.`,
          guards: { kind: lvl >= 4 ? 'officer' : 'marine', count: n, level: lvl } });
      } else if (kind === 'delivery') {
        out.push({ id, task: kind, title: `Deliver to ${isl.name}`, island: isl.id, kind: 'reach', reward,
          blurb: `Powder and rum for the free folk of ${isl.name}. Sail there and go ashore.` });
      } else {
        out.push({ id, task: kind, title: `Map fragments of ${isl.name}`, island: isl.id, kind: 'treasure', count: 3, reward,
          blurb: 'Three pieces of an old map lie buried here. Search, dig, and piece them together.',
          guards: { kind: rng.chance(0.5) ? 'marine' : 'pirate', count: 1 + lvl, level: lvl } });
      }
    }
  }
  const rng = new Rng(`daily:${day}`), isl = ISLANDS.find((i) => i.id === rng.pick(open.filter((i) => !ISLANDS.find((x) => x.id === i)?.port)))!;
  if (isl) out.unshift({ id: `daily-${day}`, task: 'daily', title: `Daily dig: ${isl.name}`, island: isl.id, kind: 'treasure', count: 2,
    reward: rewardText('daily'), blurb: 'Today\'s rumour from the tavern. Easy gold, and a jewel for your trouble.',
    guards: { kind: 'pirate', count: 2, level: isl.danger } });
  if (chapter >= 4 && day % 3 === 0) {
    const leg = LEGENDS[Math.floor(day / 3) % LEGENDS.length], where = ISLANDS.find((i) => i.id === rng.pick(open))!;
    out.push({ id: `legend-${day}`, task: 'legend', title: `Legendary hunt: ${leg.name}`, island: where.id, kind: 'sink', count: 1,
      reward: rewardText('legend'), blurb: `${leg.name} was sighted near ${where.name}. Few have seen her and lived.`,
      fleet: [{ cls: leg.cls, faction: 'pirate', level: 5, name: leg.name }, { cls: 'brigantine', faction: 'pirate', level: 4 }] });
  }
  return out;
}

function rewardText(k: TaskKind) {
  const r = TASK_REWARDS[k];
  return [`${r.gold} gold`, r.jewels && `${r.jewels} jewel${r.jewels > 1 ? 's' : ''}`, r.diamonds && `${r.diamonds} diamond`, `${r.xp} XP`].filter(Boolean).join(' · ');
}

export function available(done: Set<string>): OpDef[] {
  return STORY.filter((o) => !done.has(o.id) && (o.requires ?? []).every((r) => done.has(r)));
}

export const byId = (id: string, day = 0, done = new Set<string>()) =>
  STORY.find((o) => o.id === id) ?? contracts(day, done).find((o) => o.id === id) ?? null;
