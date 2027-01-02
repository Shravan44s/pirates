/**
 * Short shots the game flow triggers at big moments. Each returns a Sequence for the director; cinema.ts plays them.
 *   arrivalShot   first approach to an island: a rising sweep from the ship to the island, its name as a title card
 *   chestShot     the lid comes up (about 6 s): a low push-in as the lid opens in a golden flash, the gold and jewels
 *                 sparkling, the captain's grin, then the crew cheering round him under the reward card
 *   sinkShot      an enemy ship goes down: a low, slow-motion three-quarter view from the water
 *   bossIntro     a named flagship appears: water-level hero angle, then a crane along her hull with a title card
 *   victoryShot   an operation won: at sea the ship sails on at golden hour, flag flying and the crew cheering on deck
 *                 (about 10 s); ashore the captain and crew cheer and the camera cranes up over the island. A short
 *                 single-shot version marks a story operation done
 */
import * as THREE from 'three/webgpu';
import type { IslandInfo } from '../core/types';
import type { Ship } from '../sea/ship';
import { ISLANDS } from '../story/data';
import type { Character } from '../land/character';
import type { Anchor, Caption, Sequence, Shot } from './director';
import { anchorPos } from './director';
import { gulls, type Flock } from './gulls';
import { orbit } from './path';
import { deckAt, deckFrame, helmZ, onShip, peakOf, saveSky, setSky, shipFrame, yawOf, type Actor, type CinemaWorld } from './world';

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const GOLD = 0xffc46a;

/** Sweeping reveal of an island from the ship approaching it. `from`: the player's ship (or any point at sea). */
export function arrivalShot(w: CinemaWorld, island: IslandInfo, from: Ship | THREE.Vector3): Sequence {
  const P = from instanceof THREE.Vector3 ? from.clone() : from.position.clone();
  const C = island.center.clone();
  const d = C.clone().sub(P).setY(0);
  const D = Math.max(200, d.length());
  d.normalize();
  // Sweep out on the side the sun is, so the island is lit from behind the camera's shoulder.
  let n = V(-d.z, 0, d.x);
  if (n.dot(V(w.env.sunDir.x, 0, w.env.sunDir.z)) > 0) n = n.negate();
  const peak = peakOf(w.islands, island, V(0, 0, 0));
  const blurb = ISLANDS.find((i) => i.id === island.id)?.blurb;
  const at = (along: number, side: number, up: number) => P.clone().addScaledVector(d, along).addScaledVector(n, side).setY(up);
  const ship = from instanceof THREE.Vector3 ? null : from;
  return {
    skippable: true,
    blendOut: 1.8,
    shots: [{
      name: 'arrival',
      duration: 7.5,
      blend: 1.4,
      cam: [at(-30, 14, 10), at(D * 0.25, 90, 45), at(D * 0.55, 210, 85)],
      look: [ship ? ship.position.clone().setY(6) : at(30, 0, 6), C.clone().setY(peak.y * 0.45 + 8), C.clone().setY(peak.y * 0.35)],
      ease: 'gentle',
      fov: [52, 40],
      handheld: 0.12,
      caption: { title: island.name, sub: blurb, at: 1.8, until: 6.6 },
    }],
  };
}

/** A figure ashore the moments can direct: the captain, or a crewman following him. */
export interface Performer {
  char: Character;
  alive?: boolean;
  /** Carrying a chest to the boat (busy: no cheering). */
  porter?: unknown;
}

export interface ChestOptions {
  /** The captain (the land player): the close-up on his face, the grin. */
  hero?: Character;
  /** The crew ashore: they cheer in the wide shot. */
  crew?: () => readonly Performer[];
  /** Has the lid come up yet? The golden flash waits for it (default: at once). */
  opened?: () => boolean;
  /** The reward card, read when it comes up (the loot may still be on its way from the server). */
  title?: Caption['title'];
  sub?: Caption['sub'];
  /** Hold the captain still for the scene (true) and free him after (false). */
  lock?: (on: boolean) => void;
}

/**
 * The chest opening. `chest`: its position on the ground; `from`: where the captain stands. Made to start as the
 * captain takes hold of the lid: it comes up in the first shot, and by the last he has the chest and the crew cheer.
 */
export function chestShot(w: CinemaWorld, chest: THREE.Vector3, from?: THREE.Vector3, o: ChestOptions = {}): Sequence {
  const c = chest.clone();
  const front = from ? from.clone().sub(c).setY(0).normalize() : V(0, 0, 1);
  if (front.lengthSq() < 0.5) front.set(0, 0, 1);
  let side = V(-front.z, 0, front.x);
  // Film from whichever side has a clear view: palms and rocks between the lens and the chest ruin the shot.
  if (blockedViews(w, c, front, side) > blockedViews(w, c, front, side.clone().negate())) side = side.negate();
  /** A point by the chest: `f` metres towards the captain, `s` to his left, `up` above the chest's base. */
  const p = (f: number, s: number, up: number) => c.clone().addScaledVector(front, f).addScaledVector(side, s).setY(c.y + up);
  const gold = c.clone().setY(c.y + 0.34);
  const head = () => (o.hero?.bones.Head ? o.hero.bones.Head.getWorldPosition(_head).add(_eyes) : _head.copy(p(0.75, 0, 1.15)));
  let lidAt = -1, sparkT = 0, cheerT = 0;
  const sparkle = (n: number, scale = 1) => w.vfx.emit('sparkle', gold, { scale, count: n });
  const cheer = () => {
    for (const n of o.crew?.() ?? []) {
      if (n.alive === false || n.porter || n.char.isPlaying('cheer') || n.char.root.position.distanceTo(c) > 30) continue;
      n.char.play('cheer', { fade: 0.25, speed: 0.85 + Math.random() * 0.3 });
    }
  };
  /** Every shot: keep the captain still, and when the lid comes up, the flash, the jewels and the sparkle. */
  const watch = (t: number, dt: number) => {
    o.lock?.(true);
    if (lidAt < 0 && (o.opened?.() ?? true)) {
      lidAt = w.director.clock;
      w.post?.flash(GOLD, 0.5);
      sparkle(26, 1.3);
      w.audio?.play('gem_sparkle', { pos: gold, volume: 0.8 });
    }
    // The jewels twinkle while the lid is up.
    if (lidAt >= 0 && (o.opened?.() ?? t < 3) && (sparkT -= dt) <= 0) { sparkT = 0.28; sparkle(5); }
  };
  return {
    skippable: true,
    blendOut: 1,
    teardown: () => o.lock?.(false),
    shots: [
      {
        name: 'chest-lid',
        duration: 1.6,
        blend: 0.45,
        // Low off the chest's flank, pushing in as the captain heaves the lid up into a burst of gold.
        cam: [p(0.25, 1.7, 0.42), p(0.22, 1.36, 0.5)],
        target: gold,
        lookDamp: 0,
        fov: [36, 31],
        focus: 'target',
        handheld: 0.15,
        tick: watch,
      },
      {
        name: 'chest-gold',
        duration: 1.1,
        // Over the rim, looking down into the hoard: coins and jewels winking in the light.
        cam: [p(0.2, 0.78, 1.02), p(0.15, 0.62, 0.92)],
        target: gold,
        lookDamp: 0,
        fov: [30, 26],
        focus: 'target',
        handheld: 0.1,
        flash: [{ at: 0.45, color: GOLD, amount: 0.22 }],
        tick: watch,
      },
      {
        name: 'chest-hero',
        duration: 1.2,
        // The captain's face over the open lid, lit from below by the gold.
        cam: [p(-0.3, 1.05, 0.72), p(-0.22, 0.95, 0.78)],
        target: head,
        lookDamp: 6,
        fov: [32, 28],
        focus: 'target',
        handheld: 0.12,
        enter: () => o.hero?.face.express('grin', 3),
        tick: watch,
      },
      {
        name: 'chest-crew',
        duration: 2,
        // From beyond the chest: the captain with his prize, the crew cheering round him, and the reward card.
        cam: [p(-2.8, 2.3, 1.45), p(-3.2, 1.7, 1.75)],
        target: p(0.8, 0, 0.95),
        lookDamp: 3,
        fov: [42, 46],
        handheld: 0.2,
        enter: () => { cheer(); w.audio?.play('crowd_cheer', { volume: 0.55 }); },
        caption: o.title ? { title: o.title, sub: o.sub, at: 0.7 } : undefined,
        tick: (t, dt) => {
          watch(t, dt);
          if ((cheerT -= dt) <= 0) { cheerT = 0.5; cheer(); }
        },
      },
    ],
  };
}

/** The chest shots' camera keys for one side: how many have a tree, rock or wall between them and the chest. */
function blockedViews(w: CinemaWorld, c: THREE.Vector3, front: THREE.Vector3, side: THREE.Vector3) {
  const keys: [number, number, number][] = [[0.25, 1.7, 0.42], [0.2, 0.78, 1.02], [-0.3, 1.05, 0.72], [-2.8, 2.3, 1.45], [-3.2, 1.7, 1.75]];
  const from = c.clone().setY(c.y + 0.6), d = new THREE.Vector3();
  // Only fixed bodies count (scenery); the captain and his crew are kinematic and expected in shot.
  const scenery = (col: { parent(): { isFixed(): boolean } | null; isSensor(): boolean }) => !col.isSensor() && !!col.parent()?.isFixed();
  let n = 0;
  for (const [f, s, up] of keys) {
    const to = c.clone().addScaledVector(front, f).addScaledVector(side, s).setY(c.y + up);
    d.subVectors(to, from);
    const len = d.length();
    if (len < 0.01) continue;
    d.divideScalar(len);
    // The wide shot matters most (it holds longest and sees the most).
    if (w.engine.physics.ray(from.x, from.y, from.z, d.x, d.y, d.z, len, scenery as never)) n += f < -1 ? 3 : 1;
  }
  return n;
}

/** An enemy ship going down: slow motion, low on the water, drifting round her stern quarter. */
export function sinkShot(w: CinemaWorld, ship: Ship): Sequence {
  const L = ship.design.L;
  return {
    skippable: true,
    blendOut: 1.5,
    shots: [{
      name: 'sink',
      duration: 4,
      timeScale: 0.55,
      frame: shipFrame(ship),
      cam: orbit(V(0, 0, 0), 2.2, 2.9, L * 1.5, L * 1.35, 2.2, 4.5, 4),
      target: onShip(ship, V(0, L * 0.25, 0)),
      lookDamp: 3,
      fov: [38, 34],
      handheld: 0.35,
      enter: () => { w.vfx.emit('explosion', onShip(ship, V(0, ship.design.deckY, -L * 0.1))(), { scale: 1.6 }); },
    }],
  };
}

/** A named flagship appears. `sub`: the line under the name (default: her class and faction). */
export function bossIntro(w: CinemaWorld, ship: Ship, name: string, sub?: string): Sequence {
  const L = ship.design.L, deck = ship.design.deckY;
  const frame = shipFrame(ship);
  void w;
  return {
    skippable: true,
    blendOut: 1.6,
    shots: [
      {
        name: 'boss-bow',
        duration: 3.2,
        blend: 0.8,
        frame,
        // Down on the water ahead of her bow: she bears down on the lens.
        cam: [V(L * 0.55, 1.8, L * 2.5), V(L * 0.42, 2.3, L * 1.95)],
        target: onShip(ship, V(0, deck + L * 0.14, L * 0.15)),
        lookDamp: 4,
        fov: [30, 34],
        handheld: 0.3,
        roll: [0.04, 0],
      },
      {
        name: 'boss-hull',
        duration: 3.8,
        frame,
        // Crane up her side from the waterline to the quarterdeck while the name comes up.
        cam: [V(L * 0.55, 2, L * 0.35), V(L * 0.62, deck + 3, -L * 0.05), V(L * 0.7, deck + 9, -L * 0.45)],
        target: onShip(ship, V(0, deck + 4, -L * 0.1)),
        lookDamp: 3,
        fov: [40, 44],
        handheld: 0.2,
        caption: { title: name, sub: sub ?? (ship.faction === 'navy' ? 'Flagship of the Iron Armada' : 'A captain with a price on your head'), at: 0.5 },
      },
    ],
  };
}

export interface VictoryOptions {
  /** At sea: the ship sails on at golden hour ... */
  ship?: Ship;
  /** ... or ashore: a point / object where the captain stands. */
  hero?: Anchor;
  /** The captain on foot: he cheers in the close-up. */
  captain?: Character;
  /** The crew ashore: they cheer too. */
  crew?: () => readonly Performer[];
  title?: Caption['title'];
  sub?: Caption['sub'];
  /** Hold the captain still for the scene (true) and free him after (false). */
  lock?: (on: boolean) => void;
  /** People on deck at sea (staged by Cinema.victory before the scene, hidden until it starts). */
  deck?: { captain?: Actor; crew?: Actor[] };
  /** One shot (a story operation done) rather than the full scene (a chapter won). */
  short?: boolean;
  /** The captain's look seed, for the figure at the wheel. */
  captainSeed?: string | number;
}

/** The golden hour the sea victory is set in (the clock and weather go back afterwards, behind a dissolve). */
const GOLDEN = 17.55;

/** The winners: at sea the ship sailing into a golden sunset with the crew cheering on deck; ashore the crew cheering. */
export function victoryShot(w: CinemaWorld, o: VictoryOptions = {}): Sequence {
  const title = o.title ?? 'Victory';
  const caption = (at: number, until?: number): Caption => ({ title, sub: o.sub, at, until });
  if (o.ship) return seaVictory(w, o.ship, o, caption);
  return landVictory(w, o, caption);
}

/** Where the sun stands (horizontal) at an hour, by the environment's rule: known before the sky has caught up. */
const sunToward = (hour: number) => { const a = ((hour - 6) / 12) * Math.PI; return V(Math.cos(a), 0, -0.34).normalize(); };

function seaVictory(w: CinemaWorld, s: Ship, o: VictoryOptions, caption: (at: number, until?: number) => Caption): Sequence {
  const { env } = w;
  const L = s.design.L, d = deckAt(s, 0), hz = helmZ(s);
  const restore = saveSky(env);
  let flock: Flock | null = null;
  const people = [o.deck?.captain, ...(o.deck?.crew ?? [])].filter((a): a is Actor => !!a);
  const sun = sunToward(GOLDEN);
  // Which way the low sun lies from the ship (whichever way she sails): the camera keeps it behind the sails, or
  // behind the lens for faces.
  const sunPort = () => { const y = yawOf(s); return sun.x * Math.cos(y) - sun.z * Math.sin(y) >= 0; };
  const sunAhead = () => { const y = yawOf(s); return sun.x * Math.sin(y) + sun.z * Math.cos(y) > 0; };
  // A frame turned towards the sun: keys at -z put the ship between the camera and the sunset.
  const sunFrame = { origin: () => s.model.root.position, yaw: Math.atan2(sun.x, sun.z) };
  let deckAhead = true;
  const atHelm = onShip(s, V(0, d + 1.55, hz - 0.5)), amidships = onShip(s, V(0, d + 1.5, -1.1));
  const begin = () => {
    setSky(env, GOLDEN, 'clear');
    for (const a of people) a.fig.root.visible = true;
    // The hands cheer towards the lens of the deck shot (forward, or aft towards the captain).
    deckAhead = sunAhead();
    for (const a of o.deck?.crew ?? []) { if (!deckAhead) a.fig.root.rotation.y += Math.PI; a.cheer(); }
    flock ??= gulls(w.engine, { center: () => _gc.copy(s.model.root.position), count: 7, radius: [12, 30], height: [10, 22], seed: 11 });
    w.audio?.play('crowd_cheer', { volume: 0.5 });
  };
  const teardown = () => {
    for (const a of people) a.dispose();
    flock?.dispose();
    flock = null;
    restore();
  };
  if (o.short) {
    return {
      skippable: true, dissolveOut: 1.1, teardown,
      shots: [{
        name: 'victory', duration: 4.6, dissolve: 0.8, enter: begin, frame: sunFrame,
        cam: [V(-L * 0.9, 2.4, -L * 1.6), V(-L * 1.2, 5, -L * 2)],
        target: onShip(s, V(0, L * 0.45, 0)), lookDamp: 3, fov: [38, 42], handheld: 0.15, caption: caption(0.6, 4.2),
      }],
    };
  }
  const shots: Shot[] = [
    {
      name: 'victory-flag',
      duration: 3,
      // A dissolve into the golden hour: low on the water under her quarter, the sun behind her sails and colours.
      dissolve: 0.9,
      enter: begin,
      frame: shipFrame(s),
      cam: () => { const k = sunPort() ? -1 : 1; return [V(k * L * 0.6, 1.9, -L * 1.05), V(k * L * 0.52, 2.7, -L * 0.85)]; },
      target: onShip(s, V(0, d + L * 0.32, -L * 0.22)),
      lookDamp: 3,
      fov: [42, 38],
      handheld: 0.2,
      roll: [0.03, 0],
    },
    {
      name: 'victory-deck',
      duration: 3.2,
      frame: deckFrame(s),
      // On deck with the sun behind the lens: before the mast looking aft at the crew and the captain at the wheel,
      // or from beside the wheel looking forward at the crew turned to cheer their captain.
      cam: () => (deckAhead ? [V(1.5, d + 1.55, L * 0.2), V(1.15, d + 1.7, L * 0.12)] : [V(-1.55, d + 1.95, hz + 1.5), V(-1.3, d + 1.85, hz + 2.0)]),
      target: () => (deckAhead ? atHelm() : amidships()),
      lookDamp: 4,
      fov: [42, 38],
      focus: 'target',
      handheld: 0.25,
    },
    {
      name: 'victory-sail',
      duration: 3.8,
      frame: sunFrame,
      // She sails on into the sun as the camera drifts up and away; the reward card.
      cam: [V(L * 0.8, 3, -L * 1.5), V(L * 1.3, 8, -L * 2.3), V(L * 1.6, 14, -L * 3.1)],
      target: onShip(s, V(0, L * 0.4, 0)),
      lookDamp: 2.5,
      ease: 'gentle',
      fov: [40, 44],
      handheld: 0.12,
      caption: caption(0.3, 3.5),
    },
  ];
  return { skippable: true, dissolveOut: 1.2, teardown, shots };
}

function landVictory(w: CinemaWorld, o: VictoryOptions, caption: (at: number, until?: number) => Caption): Sequence {
  const hero = o.hero ?? w.engine.camera.position.clone();
  const c = anchorPos(hero, V(0, 0, 0));
  const look = typeof hero === 'function' || (hero as THREE.Object3D).isObject3D ? hero : c.clone();
  const head = () => (o.captain?.bones.Head ? o.captain.bones.Head.getWorldPosition(_head).add(_eyes) : anchorPos(look, _head).add(_up13));
  let cheerT = 0;
  const cheer = (dt: number) => {
    o.lock?.(true);
    if ((cheerT -= dt) > 0) return;
    cheerT = 0.4;
    if (o.captain && !o.captain.isPlaying('cheer')) o.captain.play('cheer', { fade: 0.25 });
    for (const n of o.crew?.() ?? []) {
      if (n.alive === false || n.porter || n.char.isPlaying('cheer') || n.char.root.position.distanceTo(c) > 30) continue;
      n.char.play('cheer', { fade: 0.25, speed: 0.85 + Math.random() * 0.3 });
    }
  };
  // The camera keeps to the side the captain faces when the scene starts (or the camera's side).
  const yaw = o.captain ? o.captain.root.rotation.y : Math.atan2(w.engine.camera.position.x - c.x, w.engine.camera.position.z - c.z);
  const frame = { origin: c, yaw };
  const begin = () => {
    o.captain?.face.express('grin', 4);
    w.audio?.play('crowd_cheer', { volume: 0.55 });
  };
  const teardown = () => o.lock?.(false);
  if (o.short) {
    return {
      skippable: true, blendOut: 1.4, teardown,
      shots: [{
        name: 'victory', duration: 4.2, blend: 0.8, enter: begin, frame,
        cam: [V(0.9, 1.1, 3.2), V(1.6, 1.5, 3.9)], target: head, lookDamp: 4, fov: [38, 42], focus: 'target', handheld: 0.18,
        caption: caption(0.6, 3.9), tick: (_t, dt) => cheer(dt),
      }],
    };
  }
  return {
    skippable: true,
    blendOut: 1.6,
    teardown,
    shots: [
      {
        name: 'victory-hero',
        duration: 3,
        blend: 0.8,
        enter: begin,
        frame,
        // Low in front of the captain as he throws up his arms: a slow push-in on his face.
        cam: [V(0.7, 0.95, 2.9), V(0.45, 1.05, 2.3)],
        target: head,
        lookDamp: 5,
        fov: [36, 32],
        focus: 'target',
        handheld: 0.18,
        tick: (_t, dt) => cheer(dt),
      },
      {
        name: 'victory-crew',
        duration: 3.2,
        frame,
        // Wider, circling: the crew round him, cheering.
        cam: orbit(V(0, 0, 0), 0.5, 1.4, 6.5, 6, 1.5, 2.2, 5),
        target: look,
        targetOffset: V(0, 1.1, 0),
        lookDamp: 3,
        fov: [44, 46],
        handheld: 0.2,
        tick: (_t, dt) => cheer(dt),
      },
      {
        name: 'victory-vista',
        duration: 3.6,
        frame,
        // Up and away over the island: the captain small on the sand, the Reach beyond, and the reward card.
        cam: [V(2, 3, 7), V(5, 12, 16), V(8, 24, 26)],
        target: look,
        targetOffset: V(0, 1, 0),
        lookDamp: 2,
        ease: 'gentle',
        fov: [46, 50],
        handheld: 0.1,
        caption: caption(0.3, 3.3),
        tick: (_t, dt) => cheer(dt),
      },
    ],
  };
}

const _head = new THREE.Vector3(), _eyes = new THREE.Vector3(0, 0.08, 0), _up13 = new THREE.Vector3(0, 1.3, 0), _gc = new THREE.Vector3();
