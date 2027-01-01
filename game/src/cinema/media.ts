/**
 * Staged scenes for the website's beauty stills and hero loop, rendered from the real game by tools/render-media.mjs
 * through the cinema bench (?still=<name>, ?hero=1). Composed like film frames: thirds, low angles on ships,
 * golden-hour backlight, smoke and shallow focus.
 */
import * as THREE from 'three/webgpu';
import type { Ship } from '../sea/ship';
import type { ClipName } from '../land/clips';
import type { GearSlotName } from '../land/gear';
import type { Variant } from '../land/variants';
import { createCrewFigure, type CrewFigure } from '../land/crew';
import { loadCharacterAssets } from '../land/assets';
import { Chest } from '../land/chest';
import type { Anchor, Shot } from './director';
import { onShip, setSky, shipFrame, stageShip, type CinemaWorld } from './world';

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const HOLD = 1e6;
const UPPER_ONLY = new Set<ClipName>(['pistolIdle', 'pistolAim', 'pistolAimUp', 'pistolAimDown']);

/** A still frame for the director: the camera holds (or barely drifts) on its subject. */
function still(cam: THREE.Vector3[], target: Anchor, fov: number, o: Partial<Shot> = {}): Shot {
  return { name: 'still', duration: HOLD, cam, target, fov, lookDamp: 0, ease: 'linear', ...o };
}

/** Plays a still: no letterbox, nothing on the HUD, and the camera stays when the page is captured. */
const hold = (w: CinemaWorld, shot: Shot) => void w.director.play({ shots: [shot], letterbox: false, hideHud: false, keepCamera: true, skippable: false });

/** A figure frozen at `at` seconds into a clip, holding the gear the clip needs. */
async function pose(w: CinemaWorld, variant: Variant, clip: ClipName, at: number, pos: THREE.Vector3, yaw: number, seed: string, gear: GearSlotName[] = [], parent?: THREE.Object3D) {
  const ground = parent ? undefined : (x: number, z: number) => w.islands.groundHeight(x, z);
  const f: CrewFigure = await createCrewFigure(variant, 'idle', { seed, camera: w.engine.camera, ground });
  const c = f.char;
  for (const g of gear) c.setGear(g, true);
  if (gear.includes('swordHand')) c.setGear('swordHip', false);
  if (gear.includes('pistolHand')) c.setGear('pistolHip', false);
  if (gear.includes('shovelHand')) c.setGear('shovelBack', false);
  // Pistol clips only animate the upper body: hold them over standing legs. Full-body clips play almost frozen.
  if (UPPER_ONLY.has(clip)) c.setUpper(clip, { at, speed: 0.02, fade: 0.05 });
  else if (clip !== 'idle') c.play(clip, { speed: 0.02, from: at, fade: 0.05 });
  f.root.position.copy(pos);
  if (!parent) f.root.position.y = w.islands.groundHeight(pos.x, pos.z);
  f.root.rotation.y = yaw;
  (parent ?? w.engine.scene).add(f.root);
  w.engine.add(f);
  for (let k = 0; k < 4; k++) c.update(0.05);
  return f;
}

/** Runs `fn` after `after` game seconds, then every `period` (0 = once). Game time, so frame-by-frame captures match. */
function timer(w: CinemaWorld, after: number, period: number, fn: () => void) {
  let t = -after;
  w.engine.add({ fixed: (dt) => { t += dt; if (t >= 0) { fn(); t = period ? -period : -Infinity; } } });
}

/** A broadside `after` seconds from now, and again every `every` seconds (smoke banks need a few volleys). */
function volleys(w: CinemaWorld, ship: Ship, side: 'left' | 'right', after: number, every = 0, elevation = 0.04) {
  timer(w, after, every, () => { ship.reload[side] = 0; w.naval.fire(ship, side, elevation); });
}

/** The bearing (yaw) from a to b. */
const bearing = (a: THREE.Vector3, b: THREE.Vector3) => Math.atan2(b.x - a.x, b.z - a.z);

/** Where the open-sea scenes are set: west of Gull's Rest, the low sun over Bonewater and Emerald Crest. */
const SEA = V(-700, 0, -250);

export const STILLS: Record<string, (w: CinemaWorld) => Promise<void>> = {
  /** A black pirate galleon running before the wind into the sunset, an Armada frigate firing behind her. */
  async hero(w) {
    setSky(w.env, 17.55, 'clear');
    const h = Math.PI + 0.35; // heading south by west; the low sun stands beyond her, in the west
    const g = stageShip(w, 'galleon', 'pirate', SEA.clone(), h, 3, 8);
    const f = stageShip(w, 'frigate', 'navy', SEA.clone().add(V(-120, 0, 230)), h - 0.2, 2, 7);
    volleys(w, f, 'left', 5.5, 2.5, 0.02);
    volleys(w, g, 'right', 7.4, 0, 0.03);
    w.islands.warm(SEA.x, SEA.z);
    hold(w, still([V(-58, 2.4, 46)], onShip(g, V(6, 16, -10)), 38, { frame: shipFrame(g) }));
  },

  /** Broadside to broadside: the player's brigantine trades fire with a navy frigate in a bank of smoke. */
  async sea(w) {
    setSky(w.env, 16.4, 'clear');
    const h = 0.9;
    const me = stageShip(w, 'brigantine', 'pirate', SEA.clone(), h, 2, 6);
    const foe = stageShip(w, 'frigate', 'navy', SEA.clone().add(V(Math.cos(h) * 95, 0, -Math.sin(h) * 95)), h, 2, 6);
    volleys(w, me, 'left', 4.5, 1.6, 0.05);
    volleys(w, foe, 'right', 5.2, 1.9, 0.05);
    w.islands.warm(SEA.x, SEA.z);
    hold(w, still([V(-22, 11, -46)], onShip(me, V(36, 5, 8)), 42, { frame: shipFrame(me) }));
  },

  /** A fight on the beach of Gull's Rest: the captain and crew against Armada marines, the sloop in the bay. */
  async land(w) {
    setSky(w.env, 16.9, 'clear');
    const isl = w.islands.list.find((i) => i.id === 'gulls-rest')!;
    const l = isl.landings[0];
    const c = l.pos.clone().addScaledVector(l.inland, 11);
    const inl = l.inland.clone().setY(0).normalize();
    const side = V(-inl.z, 0, inl.x);
    const at = (f: number, s: number) => c.clone().addScaledVector(inl, f).addScaledVector(side, s);
    const face = (p: THREE.Vector3, q: THREE.Vector3) => bearing(p, q);
    const sloop = w.naval.player;
    if (sloop) { sloop.anchored = true; }
    const cap = at(-1, 0), mar = at(1.2, 0.5);
    await pose(w, 'captain', 'slashB', 0.32, cap, face(cap, mar), 'captain', ['swordHand']);
    await pose(w, 'marine', 'block', 0.25, mar, face(mar, cap), 'media-m1', ['swordHand']);
    const c2 = at(-2.2, 3), m2 = at(0.5, 3.6);
    await pose(w, 'crewF', 'pistolAim', 0.4, c2, face(c2, m2), 'mags', ['pistolHand']);
    await pose(w, 'marine', 'hitChest', 0.18, m2, face(m2, c2), 'media-m2');
    const c3 = at(-0.4, -3.2), m3 = at(1.9, -3.9);
    await pose(w, 'crew', 'slashA', 0.28, c3, face(c3, m3), 'rook', ['swordHand']);
    await pose(w, 'officer', 'swordIdle', 0.4, m3, face(m3, c3), 'media-o1', ['swordHand']);
    await pose(w, 'marine', 'pistolAim', 0.3, at(4.5, 1.5), face(at(4.5, 1.5), cap), 'media-m3', ['pistolHand']);
    // Low, from the sea side, looking inland across the fight with the sun raking across.
    hold(w, still([at(-7.5, -2.4).setY(c.y + 0.9)], at(0.4, 0.3).setY(c.y + 1.3), 38, { focus: 'target' }));
  },

  /** An open chest blazing with gold on the sand, the captain and crew gathered over it. */
  async treasure(w) {
    setSky(w.env, 17.2, 'clear');
    const isl = w.islands.list.find((i) => i.id === 'gulls-rest')!;
    const l = isl.landings[0];
    const c = l.pos.clone().addScaledVector(l.inland, 14);
    c.y = w.islands.groundHeight(c.x, c.z);
    const chest = new Chest((await loadCharacterAssets()).prop);
    chest.root.position.copy(c);
    chest.root.rotation.y = Math.atan2(-l.inland.x, -l.inland.z);
    chest.setOpen(1);
    w.engine.scene.add(chest.root);
    w.engine.add({ update: (dt) => chest.update(dt, w.engine.elapsed) });
    const front = V(Math.sin(chest.root.rotation.y), 0, Math.cos(chest.root.rotation.y));
    const sd = V(-front.z, 0, front.x);
    const p = (f: number, s: number) => c.clone().addScaledVector(front, f).addScaledVector(sd, s);
    await pose(w, 'captain', 'cheer', 0.9, p(0.9, 0.2), bearing(p(0.9, 0.2), c), 'captain');
    await pose(w, 'crew', 'dig', 0.5, p(0.5, -1.3), bearing(p(0.5, -1.3), c), 'rook', ['shovelHand']);
    await pose(w, 'crewF', 'foldArms', 0.2, p(1.4, 1.5), bearing(p(1.4, 1.5), c), 'mags');
    timer(w, 0, 0.9, () => w.vfx.emit('coins', c.clone().setY(c.y + 0.55), { scale: 0.8, count: 12 }));
    hold(w, still([p(-0.9, 1.6).setY(c.y + 0.55)], c.clone().addScaledVector(front, 0.45).setY(c.y + 0.75), 40, { focus: 'target' }));
  },

  /** Blackwater Cove at sunset: the harbour, the town and the ships at their moorings. */
  async port(w) {
    setSky(w.env, 17.7, 'clear');
    const isl = w.islands.list.find((i) => i.port)!;
    const m = isl.port!.mooring, yaw = isl.port!.mooringYaw;
    const out = m.clone().sub(isl.center).setY(0).normalize();
    const mine = stageShip(w, 'brigantine', 'pirate', m.clone(), yaw, 0, 0);
    mine.anchored = true;
    const s2 = stageShip(w, 'galleon', 'merchant', m.clone().addScaledVector(out, 90).add(V(out.z * 60, 0, -out.x * 60)), yaw + 0.5, 0, 0);
    s2.anchored = true;
    const s3 = stageShip(w, 'sloop', 'pirate', m.clone().addScaledVector(out, 70).add(V(-out.z * 70, 0, out.x * 70)), yaw - 0.7, 1, 2);
    void s3;
    w.islands.warm(m.x, m.z);
    const camAt = m.clone().addScaledVector(out, 190).add(V(out.z * 90, 0, -out.x * 90)).setY(26);
    hold(w, still([camAt], isl.center.clone().lerp(m, 0.55).setY(12), 44));
  },

  /** The cast on the sloop's deck at golden hour: captain, quartermaster, bosun, the admiral's officer and a marine. */
  async characters(w) {
    setSky(w.env, 17.4, 'clear');
    const isl = w.islands.list.find((i) => i.id === 'gulls-rest')!;
    const l = isl.landings[1] ?? isl.landings[0];
    const c = l.pos.clone().addScaledVector(l.inland, 9);
    const inl = l.inland.clone().setY(0).normalize();
    const sd = V(-inl.z, 0, inl.x);
    const at = (f: number, s: number) => c.clone().addScaledVector(inl, f).addScaledVector(sd, s);
    // A loose line facing the camera (which stands seaward), heroes in front, the Armada behind.
    const look = bearing(c, c.clone().addScaledVector(inl, -10));
    const cast: [Variant, ClipName, number, number, number, string, GearSlotName[]][] = [
      ['captain', 'swordIdle', 0.3, 0, 0, 'captain', ['swordHand']],
      ['crew', 'foldArms', 0.2, 0.6, 1.25, 'rook', []],
      ['crewF', 'pistolIdle', 0.5, 0.4, -1.3, 'mags', ['pistolHand']],
      ['rivalF', 'idle', 0, 1.7, -2.5, 'isolde', []],
      ['officer', 'foldArms', 0.4, 2.6, 2.6, 'admiral-hale', []],
      ['marine', 'idle', 0, 3.4, 3.6, 'media-m4', []],
    ];
    for (const [v, clip, t, f, s, seed, gear] of cast) await pose(w, v, clip, t, at(f, s), look + (s * -0.06), seed, gear);
    hold(w, still([at(-4.6, 0.3).setY(c.y + 1.25)], at(0.9, 0.1).setY(c.y + 1.3), 34, { focus: 'target' }));
  },
};

/** Loop length and the extra tail rendered for the crossfade that closes it (seconds). */
export const HERO_LOOP = { seconds: 10, tail: 1.5 };

/**
 * The hero loop: a pirate galleon under full sail at sunset, the camera riding alongside low over the water with a
 * slow sway that repeats exactly every loop (the sea does not, so the render crossfades its tail into its head).
 */
export async function heroLoop(w: CinemaWorld) {
  setSky(w.env, 17.6, 'clear');
  const h = -2.0;
  const g = stageShip(w, 'galleon', 'pirate', SEA.clone(), h, 3, 8);
  const f = stageShip(w, 'frigate', 'navy', SEA.clone().add(V(-230, 0, 60)), h + 0.15, 3, 8);
  volleys(w, f, 'left', 2, 3.3, 0.02);
  w.islands.warm(SEA.x, SEA.z);
  const T = HERO_LOOP.seconds;
  const base = V(30, 3.2, 40), sway = V(5, 1.1, 7);
  // A closed path in the ship's frame, one turn per loop: drifts aft and out, rises, and comes back.
  const camAt = (t: number, out: THREE.Vector3) => {
    const a = (t / T) * Math.PI * 2;
    return out.set(base.x + Math.sin(a) * sway.x, base.y + (1 - Math.cos(a)) * sway.y * 0.5 + Math.sin(a * 2) * 0.25, base.z + (Math.cos(a) - 1) * sway.z);
  };
  hold(w, still([base], onShip(g, V(0, 12, -4)), 36, { frame: shipFrame(g), focus: 'target', camAt }));
  return { ship: g };
}
