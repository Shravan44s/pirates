/**
 * What the cinematics need from the game world, and small staging helpers shared by the intro and the moment shots.
 */
import * as THREE from 'three/webgpu';
import type { Engine } from '../core/engine';
import type { AudioAPI, Faction, IslandInfo, IslandsAPI, OceanAPI, VfxAPI, Weather } from '../core/types';
import type { Environment } from '../render/environment';
import type { Naval } from '../sea/naval';
import { Ship } from '../sea/ship';
import type { ShipClass } from '../story/data';
import type { Land } from '../land/land';
import type { Islands } from '../world/islands';
import { createCrewFigure, type CrewFigure, type CrewPose } from '../land/crew';
import type { Variant } from '../land/variants';
import type { Director } from './director';

export interface CinemaWorld {
  engine: Engine;
  env: Environment;
  ocean: OceanAPI;
  islands: Islands;
  naval: Naval;
  vfx: VfxAPI;
  audio?: AudioAPI;
  land?: Land;
  director: Director;
}

/** The lowest the camera may go: the water surface or the ground, whichever is higher. */
export const floorOf = (ocean: OceanAPI, islands: IslandsAPI) => (x: number, z: number) =>
  Math.max(ocean.heightAt(x, z), islands.groundHeight(x, z));

/** For DirectorOptions.afterCamera: keeps the sky dome centred on the camera after the director moves it. */
export const syncSky = (env: Environment, camera: THREE.Camera) => () => { env.sky.mesh.position.copy(camera.position); };

const _fwd = new THREE.Vector3();
/**
 * Ship frame for shot keys: origin at the drawn (interpolated) hull, turning with its heading but ignoring roll and
 * pitch, so the camera travels with the ship without seasickness.
 */
export const shipFrame = (s: Ship) => ({
  origin: () => s.model.root.position,
  yaw: () => { _fwd.set(0, 0, 1).applyQuaternion(s.model.root.quaternion); return Math.atan2(_fwd.x, _fwd.z); },
});

/** Like shipFrame, but the keys also roll and pitch with the hull: for cameras on or just off the deck. */
export const deckFrame = (s: Ship) => ({ origin: () => s.model.root.position, rotation: () => s.model.root.quaternion });

/** A ship's drawn position plus a local offset (bow +z, port +x), for look-at targets on deck. */
export const onShip = (s: Ship, local: THREE.Vector3) => {
  const out = new THREE.Vector3();
  return () => out.copy(local).applyQuaternion(s.model.root.quaternion).add(s.model.root.position);
};

/** A fixed frame: keys relative to a point, turned to face `yaw`. */
export const fixedFrame = (origin: THREE.Vector3, yaw: number) => ({ origin: origin.clone(), yaw });

/**
 * A ship for a scene: no captain AI, so she holds the course and sail she is given (and does the same thing on every
 * take). Already under way at `speed` m/s. Remove with `naval.remove(ship)`.
 */
export function stageShip(w: CinemaWorld, cls: ShipClass, faction: Exclude<Faction, 'player'>, pos: THREE.Vector3, heading: number, sail: 0 | 1 | 2 | 3 = 2, speed = 0, level = 3) {
  const s = new Ship(cls, faction, pos, heading, w.naval.ctx, {}, level);
  s.sailLevel = sail;
  if (speed) s.body.setLinvel({ x: Math.sin(heading) * speed, y: 0, z: Math.cos(heading) * speed }, true);
  w.naval.ships.push(s);
  return s;
}

/** The weather and clock before a cutscene changed them, to put back afterwards. */
export function saveSky(env: Environment) {
  const t = env.timeOfDay, w: Weather = env.weather, scale = env.timeScale;
  return () => { env.setTimeOfDay(t); env.setWeather(w, 0); env.timeScale = scale; };
}

/** Sets the sky at once (a cut hides the jump). */
export function setSky(env: Environment, hour: number, weather: Weather) {
  env.timeScale = 0;
  env.setTimeOfDay(hour);
  if (env.weather !== weather) env.setWeather(weather, 0);
}

/** A staged figure standing on a ship's deck (parented to the hull, so it rides the waves). */
export interface Actor { fig: CrewFigure; dispose(): void }

export async function deckFigure(w: CinemaWorld, ship: Ship, variant: Variant, pose: CrewPose, local: THREE.Vector3, yaw: number, seed: string | number): Promise<Actor> {
  const fig = await createCrewFigure(variant, pose, { seed, camera: w.engine.camera });
  fig.root.position.copy(local);
  fig.root.rotation.y = yaw;
  ship.model.root.add(fig.root);
  const tick = { update: (dt: number) => fig.update(dt) };
  w.engine.add(tick);
  return { fig, dispose: () => { w.engine.remove(tick); fig.dispose(); } };
}

/** Deck height above the ship's waterline origin at `z` along the hull (sheer and raised decks included). */
export function deckAt(ship: Ship, z: number) {
  return ship.model.kit.shape.deckY(z);
}

/** Point on the island's shore facing `dir` (unit XZ from the centre), found by marching in from the sea. */
export function shorePoint(islands: IslandsAPI, isl: IslandInfo, dirX: number, dirZ: number, out: THREE.Vector3) {
  for (let r = isl.radius * 1.6; r > 0; r -= 4) {
    const x = isl.center.x + dirX * r, z = isl.center.z + dirZ * r;
    if (islands.groundHeight(x, z) > 0.3) return out.set(x, 0, z);
  }
  return out.set(isl.center.x, 0, isl.center.z);
}

/** Highest ground of an island (sampled), for framing peaks. */
export function peakOf(islands: IslandsAPI, isl: IslandInfo, out: THREE.Vector3) {
  let best = -Infinity;
  out.copy(isl.center);
  for (let i = 0; i < 24; i++) for (let j = 0; j < 24; j++) {
    const x = isl.center.x + ((i / 23) * 2 - 1) * isl.radius, z = isl.center.z + ((j / 23) * 2 - 1) * isl.radius;
    const h = islands.groundHeight(x, z);
    if (h > best) { best = h; out.set(x, h, z); }
  }
  return out;
}
