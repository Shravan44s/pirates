/** The animation clips in public/assets/characters/anims.glb (built by tools/build-characters.mjs). */
export const CLIPS = [
  'idle', 'walk', 'jog', 'sprint', 'march', 'carry', 'jumpStart', 'fall', 'land', 'roll', 'swim', 'swimIdle',
  'pistolIdle', 'pistolAim', 'pistolAimUp', 'pistolAimDown', 'pistolShoot', 'pistolReload',
  'swordIdle', 'slashA', 'slashARec', 'slashB', 'slashBRec', 'slashC', 'heavy', 'block', 'kick', 'kickRec', 'throw',
  'hitChest', 'hitHead', 'knockback', 'getUp', 'death',
  'dig', 'chop', 'plant', 'chestOpen', 'pickup', 'interact', 'cheer',
  'drive', 'rail', 'railCall', 'foldArms', 'lantern', 'torch', 'talk', 'sit', 'drink', 'dance', 'fix',
] as const;
export type ClipName = (typeof CLIPS)[number];

/** Clips that loop. Everything else plays once. */
export const LOOPS = new Set<ClipName>([
  'idle', 'walk', 'jog', 'sprint', 'march', 'carry', 'fall', 'swim', 'swimIdle', 'pistolIdle', 'swordIdle', 'dig', 'chop',
  'drive', 'rail', 'railCall', 'foldArms', 'lantern', 'torch', 'talk', 'sit', 'dance', 'fix',
]);

/** Ground speed (m/s) and stride (m per cycle) of the foot-locked cycles, as built. */
export const GAITS: Partial<Record<ClipName, { speed: number; stride: number }>> = {
  walk: { speed: 1.6, stride: 1.5 },
  jog: { speed: 4.0, stride: 3.0 },
  sprint: { speed: 6.6, stride: 4.2 },
  march: { speed: 1.5, stride: 1.5 },
  carry: { speed: 1.2, stride: 1.2 },
};

/** Upper-body bones and how strongly an upper-body layer overrides each (the spine blends in gradually). */
export const UPPER: Record<string, number> = {
  spine_01: 0.35, spine_02: 0.7, spine_03: 1, neck_01: 1, Head: 1,
  clavicle_l: 1, upperarm_l: 1, lowerarm_l: 1, hand_l: 1, clavicle_r: 1, upperarm_r: 1, lowerarm_r: 1, hand_r: 1,
};
for (const s of ['l', 'r']) for (const f of ['thumb', 'index', 'middle', 'ring', 'pinky']) for (const i of [1, 2, 3]) UPPER[`${f}_0${i}_${s}`] = 1;
