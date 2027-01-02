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
import type { Expression } from '../land/face';
import type { Variant } from '../land/variants';
import type { Director, DirectorPost } from './director';

export interface CinemaWorld {
  engine: Engine;
  /** Flashes and focus for staging that reacts to the game (a chest lid coming up). */
  post?: DirectorPost;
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
/** The heading of a ship as drawn (interpolated), ignoring roll and pitch. */
export const yawOf = (s: Ship) => { _fwd.set(0, 0, 1).applyQuaternion(s.model.root.quaternion); return Math.atan2(_fwd.x, _fwd.z); };

/**
 * Ship frame for shot keys: origin at the drawn (interpolated) hull, turning with its heading but ignoring roll and
 * pitch, so the camera travels with the ship without seasickness. Pass a function for a ship staged later (in setup).
 */
export const shipFrame = (s: Ship | (() => Ship)) => {
  const get = typeof s === 'function' ? s : () => s;
  return { origin: () => get().model.root.position, yaw: () => yawOf(get()) };
};

/** Like shipFrame, but the origin stays on the sea surface: for a ship going down (the camera does not sink with her). */
export const flatFrame = (s: Ship | (() => Ship)) => {
  const get = typeof s === 'function' ? s : () => s;
  const o = new THREE.Vector3();
  return { origin: () => o.copy(get().model.root.position).setY(0), yaw: () => yawOf(get()) };
};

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

/** A staged figure that acts: changes pose, speaks its lines (the jaw moves, the face shows it) and looks at things. */
export interface Actor {
  fig: CrewFigure;
  /** Crossfades into another pose (a loop, or a one-shot such as 'cheer' that settles back to standing). */
  pose(p: CrewPose): void;
  /** Speaks a line: the jaw moves for as long as it takes to say, with an expression held over it. */
  say(line: string, e?: Expression): void;
  /** Turns the head (and eyes) towards a point, a moving one, or nowhere in particular (null). */
  look(at: THREE.Vector3 | (() => THREE.Vector3) | null): void;
  /** Cheers over and over (one-shot cheers restarted at a random beat) until another pose is set. */
  cheer(): void;
  dispose(): void;
}

/** Wraps a figure already in the scene into an Actor that ticks with the engine. */
export function actorOf(w: CinemaWorld, fig: CrewFigure): Actor {
  let look: (() => THREE.Vector3) | null = null;
  let cheering = false, next = 0;
  const tick = {
    update: (dt: number) => {
      if (look) fig.char.lookTarget = look();
      if (cheering && (next -= dt) <= 0 && !fig.char.isPlaying('cheer')) {
        fig.char.play('cheer', { fade: 0.25, speed: 0.9 + Math.random() * 0.25 });
        next = 0.2 + Math.random() * 0.6;
      }
      fig.update(dt);
    },
  };
  w.engine.add(tick);
  return {
    fig,
    pose: (p) => { cheering = false; fig.setPose(p); },
    say: (line, e) => {
      fig.char.face.say(line);
      if (e) fig.char.face.express(e, Math.max(1.2, line.length / 14));
    },
    look: (at) => {
      look = at === null ? null : typeof at === 'function' ? at : () => at;
      if (!look) fig.char.lookTarget = null;
    },
    cheer: () => { cheering = true; next = Math.random() * 0.4; },
    dispose: () => { w.engine.remove(tick); fig.dispose(); },
  };
}

/** A staged figure standing on a ship's deck (parented to the hull, so it rides the waves). */
export async function deckFigure(w: CinemaWorld, ship: Ship, variant: Variant, pose: CrewPose, local: THREE.Vector3, yaw: number, seed: string | number): Promise<Actor> {
  const fig = await createCrewFigure(variant, pose, { seed, camera: w.engine.camera });
  fig.root.position.copy(local);
  fig.root.rotation.y = yaw;
  ship.model.root.add(fig.root);
  return actorOf(w, fig);
}

/**
 * Emits a speck of every effect far below the sea, where nothing shows: their materials compile now rather than on
 * the frame a broadside or a chest first needs them.
 */
export function warmVfx(w: CinemaWorld, near: THREE.Vector3) {
  const p = _warm.set(near.x + 1500, -300, near.z + 1500);
  const kinds = ['muzzle', 'cannonSmoke', 'splash', 'spray', 'explosion', 'splinters', 'sparks', 'dirt', 'dust', 'coins', 'hit', 'ember', 'sparkle'] as const;
  for (const k of kinds) w.vfx.emit(k, p, { scale: 0.2, count: 1 });
}
const _warm = new THREE.Vector3();

/** Resolves once `n` frames have gone by (so the engine has drawn at least n - 1 of them). */
export function frames(n = 2): Promise<void> {
  return new Promise((done) => {
    let k = 0;
    const step = () => { if (++k >= n) done(); else requestAnimationFrame(step); };
    requestAnimationFrame(step);
  });
}

/**
 * Warm-up behind a black screen: looks from `cam` at `look` for a few frames, so the islands around stream in, their
 * level of detail is built for this view, and every shader in it compiles before the shot is ever on screen.
 */
export async function warmView(w: CinemaWorld, cam: THREE.Vector3, look: THREE.Vector3, fov = 45, n = 3) {
  const c = w.engine.camera;
  c.position.copy(cam);
  c.lookAt(look);
  c.fov = fov;
  c.updateProjectionMatrix();
  c.updateMatrixWorld();
  w.islands.update(cam);
  await frames(n);
}

/** A point given in a ship's frame (bow +z, port +x; heading only) in world space. */
export function shipPoint(s: Ship, local: THREE.Vector3, out = new THREE.Vector3()) {
  return out.copy(local).applyAxisAngle(_upAxis, yawOf(s)).add(s.model.root.position);
}
const _upAxis = new THREE.Vector3(0, 1, 0);

/** Where the wheel stands along the hull (z, ship space): the same rule the ship's deck fittings use. */
export function helmZ(ship: Ship) {
  const d = ship.design, m = d.masts;
  return m.length === 3 ? m[2].z + 2.2 : d.quarter ? d.quarter.z0 - 1.6 : -0.36 * d.L;
}

/**
 * Forces a lightning strike and turns the bolt round the camera so it comes down behind `toward` (a point in the
 * shot), a little to one side by `offset` radians. The flash lights the whole scene wherever the bolt is.
 */
export function strikeToward(w: CinemaWorld, toward: THREE.Vector3 | null, offset = 0) {
  const { env, engine } = w, cam = engine.camera.position, m = env.lightning.mesh;
  m.position.set(0, 0, 0);
  m.rotation.set(0, 0, 0);
  env.lightning.strike(engine.camera, env.onLightning);
  if (!toward) return;
  const pos = m.geometry.attributes.position as THREE.BufferAttribute;
  const from = Math.atan2(pos.getX(0) - cam.x, pos.getZ(0) - cam.z);
  const to = Math.atan2(toward.x - cam.x, toward.z - cam.z) + offset;
  // A turn about the vertical through the camera: the bolt keeps its distance and still faces the lens.
  const d = to - from;
  m.rotation.set(0, d, 0);
  m.position.set(cam.x, 0, cam.z).sub(_rot.set(cam.x, 0, cam.z).applyAxisAngle(_upAxis, d));
}
/** Puts the lightning bolt back where the weather's own strikes expect it. */
export function resetLightning(env: Environment) {
  env.lightning.mesh.position.set(0, 0, 0);
  env.lightning.mesh.rotation.set(0, 0, 0);
}
const _rot = new THREE.Vector3();

/**
 * Keeps a staged ship on station beside another (an offset in the leader's frame: +x port, +z ahead), easing her
 * velocity so the pair holds a composition however the wind treats the two hulls. Stop it with the returned function.
 */
export function keepStation(w: CinemaWorld, ship: Ship, leader: Ship, offset: THREE.Vector3, gain = 0.35) {
  const want = new THREE.Vector3();
  const tick = {
    fixed: (dt: number) => {
      if (!ship.alive || !leader.alive) return;
      want.copy(offset).applyAxisAngle(_upAxis, leader.heading).add(leader.position);
      const lv = leader.body.linvel(), v = ship.body.linvel();
      const tx = lv.x + (want.x - ship.position.x) * gain, tz = lv.z + (want.z - ship.position.z) * gain;
      const k = Math.min(1, dt * 1.5);
      ship.body.setLinvel({ x: v.x + (tx - v.x) * k, y: v.y, z: v.z + (tz - v.z) * k }, true);
    },
  };
  w.engine.add(tick);
  return () => w.engine.remove(tick);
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
