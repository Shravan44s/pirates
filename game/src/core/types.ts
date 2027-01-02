/**
 * The contracts between the parts of the game. Every part builds exactly what these say.
 * If one is wrong or missing something, ADD an optional member; never change or remove an existing one.
 *
 * Conventions: metres, seconds, radians. Y is up. Sea level is y = 0.
 * Heading/yaw 0 faces +Z and grows towards +X: forward = (sin(yaw), 0, cos(yaw)).
 */
import type * as THREE from 'three/webgpu';

export type QualityTier = 'low' | 'medium' | 'high' | 'ultra';

export interface Quality {
  tier: QualityTier;
  /** Upper limit for the device pixel ratio. The adaptive scaler may go lower. */
  maxPixelRatio: number;
  shadowMapSize: number;
  shadowCascades: number;
  /** Shadows are drawn this far from the camera (m). */
  shadowDistance: number;
  /** Multiply instance counts (plants, rocks, particles, crowds) by this, 0.3 .. 1. */
  density: number;
  /** Far plane and fog-out distance (m). */
  viewDistance: number;
  /** Ocean grid resolution multiplier, 0.5 .. 1.5. */
  oceanDetail: number;
  post: { bloom: boolean; ao: boolean; ssr: boolean; aa: 'fxaa' | 'traa' | 'none'; dof: boolean; godrays: boolean };
  maxParticles: number;
}

/** Anything the engine ticks. `fixed` runs 60 times a second (rules, movement, physics). `update` once per drawn frame (visuals only). */
export interface Tickable {
  fixed?(dt: number): void;
  /** `alpha` is how far (0..1) the frame is between the last two fixed steps: use it to interpolate moving visuals. */
  update?(dt: number, alpha: number): void;
  dispose?(): void;
}

export type Weather = 'clear' | 'cloudy' | 'fog' | 'rain' | 'storm';

/** TSL uniforms the Environment keeps up to date, for any material that wants to match the sky (read only). */
export interface EnvUniforms {
  /** Towards the sun by day, the moon by night. */
  sunDir: THREE.UniformNode<'vec3'>;
  /** Linear colour times intensity of that light. */
  sunColor: THREE.UniformNode<'color'>;
  fogColor: THREE.UniformNode<'color'>;
  /** 0 dry .. 1 soaked. */
  wetness: THREE.UniformNode<'float'>;
  /** Unit vector the wind blows towards (x, z). */
  windDir: THREE.UniformNode<'vec2'>;
  windSpeed: THREE.UniformNode<'float'>;
  /** Game seconds. */
  time: THREE.UniformNode<'float'>;
}

/** Sky, sun, time of day, weather and wind. Owned by render/environment.ts. */
export interface EnvironmentAPI {
  /** 0..24 hours. 6 is sunrise, 18 sunset. */
  readonly timeOfDay: number;
  setTimeOfDay(hours: number): void;
  /** Game hours per real second. 0 freezes the clock. */
  timeScale: number;
  readonly weather: Weather;
  setWeather(w: Weather, transitionSeconds?: number): void;
  /** Unit vector the wind blows TOWARDS, in the XZ plane (x, z). */
  readonly windDir: THREE.Vector2;
  /** Wind speed in m/s (about 4 calm .. 18 storm). */
  readonly windSpeed: number;
  /** Direction towards the sun (or moon at night), normalised. */
  readonly sunDir: THREE.Vector3;
  /** 0 at night .. 1 at noon; use to fade lamps, windows, fireflies. */
  readonly daylight: number;
  /** 0 calm .. 1 full storm; drives wave height, rain, lightning. */
  readonly storminess: number;
  readonly sun: THREE.DirectionalLight;
  /** Shared TSL uniforms (sun, fog, wetness, wind, time) for custom materials. */
  readonly uniforms?: EnvUniforms;
  /** Called when lightning strikes; `distance` (m) lets the caller delay the thunder. */
  onLightning?: (distance: number) => void;
}

export interface OceanSample {
  height: number;
  normal: THREE.Vector3;
}

/** The sea. Owned by render/ocean.ts. The CPU functions match the GPU surface exactly (same waves), so ships float on what is drawn. */
export interface OceanAPI {
  readonly mesh: THREE.Object3D;
  /** Water surface height at world (x, z) now. */
  heightAt(x: number, z: number): number;
  /** Height and normal at (x, z). Pass `out` to avoid allocation. */
  sample(x: number, z: number, out?: OceanSample): OceanSample;
  /** Leave foam behind a moving hull. Call every frame while moving; cheap. */
  addWake(x: number, z: number, dirX: number, dirZ: number, speed: number, width: number): void;
  /** A ring of foam and a splash disturbance (cannonball, fall into water). */
  addImpact?(x: number, z: number, strength: number): void;
  /**
   * Shallow water and shore foam from a seabed height map covering the square [minX, minX + size] x [minZ, minZ + size].
   * `texture.r` is the ground height in metres (negative under water); pass `heightScale`/`heightOffset` for 8-bit maps
   * (height = r * heightScale + heightOffset).
   */
  setSeabed?(texture: THREE.Texture, minX: number, minZ: number, size: number, heightScale?: number, heightOffset?: number): void;
}

export type VfxKind =
  | 'muzzle' // cannon / pistol flash + burst of smoke, along `dir`
  | 'cannonSmoke' // big lingering smoke bank, drifts with the wind
  | 'splash' // cannonball hits water
  | 'bigSplash' // something large falls in / ship bow slam
  | 'spray' // fine sea spray at the bow
  | 'explosion' // fireball + smoke + debris
  | 'splinters' // wood chunks from a hull hit
  | 'sparks' // sword clash, metal hit
  | 'dirt' // digging
  | 'sand' // a shovel load of sand: small clumps and a fine sheet, thrown along `velocity` (or `dir`), landing on `floor`
  | 'dust' // footstep puff, landing
  | 'coins' // golden glints bursting from a chest
  | 'sparkle' // jewels twinkling over an open chest (gem-coloured glints that rise and wink out)
  | 'hit' // a body is struck (no gore: a dark puff and a flash)
  | 'ember'; // a few floating embers

export interface VfxOptions {
  dir?: THREE.Vector3;
  velocity?: THREE.Vector3;
  scale?: number;
  color?: THREE.Color;
  count?: number;
  /** Ground height under the effect, where solid bits come to rest (default: just below `pos`). */
  floor?: number;
}

export interface VfxHandle {
  /** Stop emitting; existing particles live out their lives. */
  stop(): void;
  readonly alive: boolean;
}

/** Particles and one-shot effects. Owned by render/vfx.ts. */
export interface VfxAPI {
  emit(kind: VfxKind, pos: THREE.Vector3, opts?: VfxOptions): void;
  /** A continuous effect that follows `target` (fire on a deck, smoke trail from a mast). */
  attach(kind: 'fire' | 'smoke' | 'torch', target: THREE.Object3D, offset?: THREE.Vector3, scale?: number): VfxHandle;
  /** Kick the camera (0..1). */
  shake?(amount: number): void;
}

export type SoundName = string;

/** Sound. Owned by core/audio. Positions are world space; omitted = 2D. */
export interface AudioAPI {
  play(name: SoundName, opts?: { pos?: THREE.Vector3; volume?: number; rate?: number; loop?: boolean }): { stop(): void } | null;
  music(mood: 'title' | 'calm' | 'sail' | 'tension' | 'battle' | 'victory' | 'port' | 'none'): void;
  /** Continuous beds that the audio system mixes itself from the game state. */
  setAmbience(a: Partial<{ sea: number; wind: number; rain: number; jungle: number; ship: number; crowd: number }>): void;
  readonly unlocked: boolean;
}

export type Biome = 'tropical' | 'jungle' | 'volcanic' | 'fort' | 'reef' | 'mangrove' | 'storm';

export interface DigSite {
  id: string;
  pos: THREE.Vector3;
  /** What the map says about it, e.g. "Twenty paces east of the skull rock". */
  clue: string;
  /** Landmark the clue refers to (for the map view). */
  landmark?: THREE.Vector3;
}

export interface IslandInfo {
  id: string;
  name: string;
  biome: Biome;
  center: THREE.Vector3;
  /** Rough radius of dry land (m). */
  radius: number;
  /** Where a rowboat lands: shore point on the sand + the direction inland. */
  landings: { pos: THREE.Vector3; inland: THREE.Vector3 }[];
  digSites: DigSite[];
  /** Where enemies camp on land. */
  camps: THREE.Vector3[];
  /** Anchorage points in deep-enough water near the landings, for the ship. */
  anchorages: THREE.Vector3[];
  /** Level of danger 1..5 (enemy strength, loot value). */
  danger: number;
  /** Shore cannon batteries (Fort Sovereign): gun-line centre and the direction the guns face (unit, XZ). */
  batteries?: { pos: THREE.Vector3; dir: THREE.Vector3 }[];
  /** Harbour (Blackwater Cove): where the player ship moors alongside the pier, its heading, and the shipyard. */
  port?: { mooring: THREE.Vector3; mooringYaw: number; shipyard: THREE.Vector3 };
  /** Named landmarks the dig clues refer to ('skull rock', 'old wreck', ...), for the map view. */
  landmarks?: { name: string; pos: THREE.Vector3 }[];
}

/** The islands. Owned by world/islands.ts. */
export interface IslandsAPI {
  readonly list: readonly IslandInfo[];
  /** Ground height at (x, z), or a large negative number far out at sea (sea floor). */
  groundHeight(x: number, z: number): number;
  groundNormal(x: number, z: number, out: THREE.Vector3): THREE.Vector3;
  /** The island whose land or shallows contain (x, z), if any. */
  islandAt(x: number, z: number): IslandInfo | null;
  /** Dry land or shallows? Ships run aground where depth < draft. */
  depthAt(x: number, z: number): number;
  /** Stream an island's detail in/out (vegetation, props, colliders) by camera distance. Called every frame. */
  update(cameraPos: THREE.Vector3): void;
  /** Mark a dig site as dug so the hole stays. */
  setDug?(siteId: string): void;
  /** Sea-floor height (m, R channel, half float) over the whole Reach, for the ocean's shallow-water colour.
   * World (x, z) maps to uv = ((x - minX) / size, (z - minZ) / size). */
  seabed?: { texture: THREE.Texture; minX: number; minZ: number; size: number };
}

export type Faction = 'player' | 'navy' | 'pirate' | 'merchant';
