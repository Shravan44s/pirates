/**
 * Every named sound the game can play, and how it behaves. The names are the public contract (see the list at the top
 * of core/audio.ts); the numbers here are the mix.
 *
 * Files live in public/assets/audio/sfx/<name>_<i>.mp3 (i = 1..files), mono, peak-normalised. `synth` variants are
 * rendered in the browser by procedural.ts. Variants are picked at random, never the same one twice in a row.
 */
import type { Recipe } from './procedural';

export type Bus = 'master' | 'music' | 'sfx' | 'ambience' | 'ui';

/**
 * How far a sound carries. `ref` is the distance (m) at full volume, `max` the distance beyond which it is not played,
 * `roll` the inverse-distance rolloff. Far sounds also lose their highs with distance (air absorption).
 */
export interface Range { ref: number; max: number; roll: number }

export const RANGES = {
  /** Footsteps, cloth, coins, grunts: heard within a few dozen metres. */
  near: { ref: 2, max: 45, roll: 1.4 },
  /** Swords, pistols, chests, small splashes, a fire: a deck or a beach. */
  mid: { ref: 5, max: 160, roll: 1.1 },
  /** Cannons, big splashes, hull hits, the bell: across a battle, hundreds of metres. */
  far: { ref: 18, max: 1400, roll: 1 },
  /** Explosions, thunder, distant broadsides: the whole horizon. */
  huge: { ref: 40, max: 4000, roll: 0.9 },
} satisfies Record<string, Range>;

export interface SoundDef {
  /** Number of recorded variants in sfx/<name>_<i>.mp3. */
  files?: number;
  /** Procedural variants: [recipe, count]. */
  synth?: [Recipe, number];
  bus?: Exclude<Bus, 'master' | 'music'>;
  /** Base gain (linear) after normalisation: this is where loudness between sounds is balanced. */
  gain: number;
  /** Random pitch spread (+- fraction of playback rate). */
  pitch?: number;
  /** Random volume spread (+- fraction). */
  vol?: number;
  /** Most copies playing at once; the oldest is cut when a new one starts. */
  voices?: number;
  range?: keyof typeof RANGES;
  /** Send to the shared outdoor reverb, 0..1. */
  reverb?: number;
  /** Pull music and ambience down under this sound, 0..1 (only when close to the listener). */
  duck?: number;
  /** Ignore repeats of this sound closer together than this (s): stops double-triggered footsteps and stacked clicks. */
  cooldown?: number;
  /** Arrives later with distance (sound travels ~343 m/s): the flash first, then the boom. */
  travel?: boolean;
  /** Beyond `beyond` metres, play `name` instead (e.g. a muffled distant cannon). */
  distant?: { name: string; beyond: number };
  /** Loops by default (beds that follow an object, a fire, a fuse). */
  loop?: boolean;
}

export const SOUNDS = {
  // Naval combat
  cannon_fire: { files: 3, synth: ['cannon', 2], gain: 1, pitch: 0.08, vol: 0.1, voices: 10, range: 'far', reverb: 0.45, duck: 0.35, travel: true, cooldown: 0.03, distant: { name: 'cannon_distant', beyond: 380 } },
  cannon_distant: { synth: ['cannonFar', 3], gain: 0.9, pitch: 0.1, vol: 0.1, voices: 8, range: 'huge', reverb: 0.6, travel: true, cooldown: 0.05 },
  cannonball_whistle: { synth: ['whistle', 3], gain: 0.55, pitch: 0.12, vol: 0.1, voices: 6, range: 'mid', reverb: 0.15 },
  splash_small: { files: 5, gain: 0.55, pitch: 0.12, vol: 0.15, voices: 8, range: 'mid', reverb: 0.2, cooldown: 0.03 },
  splash_big: { files: 4, gain: 0.85, pitch: 0.1, vol: 0.1, voices: 6, range: 'far', reverb: 0.35 },
  hull_hit: { files: 3, gain: 0.95, pitch: 0.1, vol: 0.1, voices: 6, range: 'far', reverb: 0.35, duck: 0.15 },
  wood_crack: { files: 5, gain: 0.7, pitch: 0.12, vol: 0.15, voices: 6, range: 'mid', reverb: 0.25 },
  mast_break: { files: 2, gain: 1, pitch: 0.06, voices: 2, range: 'far', reverb: 0.4, duck: 0.3 },
  explosion: { files: 2, synth: ['explosion', 2], gain: 1, pitch: 0.08, vol: 0.05, voices: 4, range: 'huge', reverb: 0.5, duck: 0.6, travel: true },
  fire_loop: { files: 1, gain: 0.55, voices: 6, range: 'mid', reverb: 0.1, loop: true },
  sail_flap: { files: 3, synth: ['flap', 2], gain: 0.45, pitch: 0.12, vol: 0.2, voices: 3, range: 'mid', reverb: 0.1, cooldown: 0.2 },
  rope_creak: { files: 5, gain: 0.45, pitch: 0.15, vol: 0.2, voices: 4, range: 'mid', reverb: 0.15, cooldown: 0.15 },
  anchor_drop: { files: 1, gain: 0.85, pitch: 0.05, voices: 2, range: 'far', reverb: 0.3 },
  ship_bell: { synth: ['bell', 2], gain: 1, pitch: 0.02, voices: 2, range: 'far', reverb: 0.4 },

  // Fighting on foot
  sword_swing: { files: 6, gain: 0.5, pitch: 0.12, vol: 0.15, voices: 6, range: 'near', reverb: 0.05, cooldown: 0.04 },
  sword_clash: { files: 6, gain: 0.7, pitch: 0.1, vol: 0.15, voices: 6, range: 'mid', reverb: 0.2, cooldown: 0.04 },
  sword_hit: { files: 4, gain: 0.7, pitch: 0.12, vol: 0.15, voices: 6, range: 'near', reverb: 0.1, cooldown: 0.04 },
  parry: { files: 3, gain: 0.75, pitch: 0.06, vol: 0.1, voices: 4, range: 'mid', reverb: 0.25, cooldown: 0.05 },
  pistol_fire: { synth: ['pistol', 3], gain: 0.85, pitch: 0.06, vol: 0.1, voices: 6, range: 'far', reverb: 0.4, duck: 0.12, travel: true },
  pistol_reload: { files: 2, gain: 0.5, pitch: 0.05, voices: 3, range: 'near', reverb: 0.05 },
  musket_fire: { synth: ['musket', 3], gain: 0.95, pitch: 0.06, vol: 0.1, voices: 8, range: 'far', reverb: 0.45, duck: 0.15, travel: true },

  // Movement
  footstep_sand: { files: 6, gain: 0.4, pitch: 0.1, vol: 0.2, voices: 6, range: 'near', cooldown: 0.06 },
  footstep_wood: { files: 6, gain: 0.38, pitch: 0.1, vol: 0.2, voices: 6, range: 'near', reverb: 0.05, cooldown: 0.06 },
  footstep_grass: { files: 6, gain: 0.55, pitch: 0.1, vol: 0.2, voices: 6, range: 'near', cooldown: 0.06 },
  water_wade: { files: 4, gain: 0.4, pitch: 0.1, vol: 0.2, voices: 4, range: 'near', cooldown: 0.08 },
  swim: { files: 3, gain: 0.45, pitch: 0.1, vol: 0.15, voices: 3, range: 'near', cooldown: 0.2 },

  // Treasure
  dig_shovel: { files: 4, gain: 0.55, pitch: 0.1, vol: 0.15, voices: 3, range: 'near', cooldown: 0.1 },
  sand_toss: { synth: ['sandToss', 3], gain: 0.42, pitch: 0.08, vol: 0.15, voices: 3, range: 'near', cooldown: 0.1 },
  sand_thud: { synth: ['sandThud', 3], gain: 0.5, pitch: 0.08, vol: 0.15, voices: 3, range: 'near', cooldown: 0.1 },
  chest_open: { files: 2, gain: 0.7, pitch: 0.04, voices: 2, range: 'near', reverb: 0.1 },
  coins: { files: 4, gain: 0.55, pitch: 0.08, vol: 0.15, voices: 4, range: 'near', cooldown: 0.05 },
  gem_sparkle: { synth: ['sparkle', 3], gain: 0.4, pitch: 0.03, voices: 3, range: 'near', reverb: 0.3, cooldown: 0.05 },

  // Voices
  grunt_hurt: { files: 6, gain: 0.6, pitch: 0.1, vol: 0.1, voices: 4, range: 'near', reverb: 0.05, cooldown: 0.15 },
  death: { files: 3, gain: 0.7, pitch: 0.06, voices: 3, range: 'mid', reverb: 0.1 },
  crowd_cheer: { files: 3, gain: 0.7, pitch: 0.05, voices: 2, range: 'mid', reverb: 0.2 },

  // World
  thunder: { files: 3, synth: ['thunder', 2], gain: 0.9, pitch: 0.08, vol: 0.1, voices: 3, range: 'huge', reverb: 0.2, duck: 0.25 },
  gull: { files: 5, gain: 0.35, pitch: 0.1, vol: 0.25, voices: 3, range: 'far', reverb: 0.15, cooldown: 0.3 },
  drum_alert: { synth: ['drum', 2], gain: 0.8, voices: 1, range: 'far', reverb: 0.35 },
  bomb_fuse: { synth: ['fuse', 1], gain: 0.4, voices: 4, range: 'near', loop: true },

  // Interface (2D, ui bus)
  ui_click: { files: 3, bus: 'ui', gain: 0.45, pitch: 0.04, voices: 3, cooldown: 0.03 },
  ui_hover: { files: 2, bus: 'ui', gain: 0.22, pitch: 0.04, voices: 2, cooldown: 0.05 },
  ui_buy: { files: 2, bus: 'ui', gain: 0.55, voices: 2, cooldown: 0.1 },
  ui_toast: { files: 2, bus: 'ui', gain: 0.45, voices: 2, cooldown: 0.1 },
} satisfies Record<string, SoundDef>;

export type SoundId = keyof typeof SOUNDS;

export const SOUND_NAMES = Object.keys(SOUNDS) as SoundId[];

/** Music: each mood is a playlist of streamed tracks in public/assets/audio/music/<track>.m4a. */
export type Mood = 'title' | 'calm' | 'sail' | 'tension' | 'battle' | 'victory' | 'port' | 'none';

export interface MoodDef {
  /** Played once when the mood starts (a fanfare), then the playlist. */
  intro?: string;
  tracks: string[];
  /** Seconds to fade in when this mood starts, and to fade out when it ends. */
  fadeIn: number;
  fadeOut: number;
  gain: number;
}

export const MOODS: Record<Exclude<Mood, 'none'>, MoodDef> = {
  title: { tracks: ['title_chest_of_adventure'], fadeIn: 1.5, fadeOut: 2.5, gain: 0.85 },
  calm: { tracks: ['calm_treasure_hunter', 'calm_through_sea'], fadeIn: 4, fadeOut: 4, gain: 0.8 },
  sail: { tracks: ['sail_pirate_adventure', 'sail_pirates_orchestra'], fadeIn: 3, fadeOut: 3.5, gain: 0.8 },
  tension: { tracks: ['tension_theme'], fadeIn: 2.5, fadeOut: 3, gain: 0.85 },
  // Battle hits fast and leaves slowly.
  battle: { tracks: ['battle_pirate_indenture', 'battle_theme_a', 'battle_determined_pursuit'], fadeIn: 0.6, fadeOut: 7, gain: 0.8 },
  victory: { intro: 'victory_fanfare', tracks: ['victory_theme'], fadeIn: 0.2, fadeOut: 4, gain: 0.85 },
  port: { tracks: ['port_merchants_and_sea_salt', 'port_sailors_chant'], fadeIn: 3, fadeOut: 3, gain: 0.75 },
};

/** Ambience recordings in public/assets/audio/amb/<name>.mp3 (mono loops; played twice, offset, for stereo width). */
export const AMBIENCE_FILES = ['sea_surf', 'rain', 'jungle', 'ship', 'crowd'] as const;
export type AmbienceFile = (typeof AMBIENCE_FILES)[number];
