/**
 * Short shots the game flow triggers at big moments. Each returns a Sequence for the director; cinema.ts plays them.
 *   arrivalShot   first approach to an island: a rising sweep from the ship to the island, its name as a title card
 *   chestShot     the lid comes up: a slow, low push-in with shallow focus and a golden flash
 *   sinkShot      an enemy ship goes down: a low, slow-motion three-quarter view from the water
 *   bossIntro     a named flagship appears: water-level hero angle, then a crane along her hull with a title card
 *   victoryShot   an operation won: a slow orbit round the ship (or the captain on foot) with a title card
 */
import * as THREE from 'three/webgpu';
import type { IslandInfo } from '../core/types';
import type { Ship } from '../sea/ship';
import { ISLANDS } from '../story/data';
import type { Anchor, Sequence } from './director';
import { anchorPos } from './director';
import { orbit } from './path';
import { onShip, peakOf, shipFrame, type CinemaWorld } from './world';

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

/** The chest opening. `chest`: its position on the ground; `from`: where the captain stands (the camera keeps to one side). */
export function chestShot(w: CinemaWorld, chest: THREE.Vector3, from?: THREE.Vector3): Sequence {
  const c = chest.clone();
  const front = from ? from.clone().sub(c).setY(0).normalize() : V(0, 0, 1);
  if (front.lengthSq() < 0.5) front.set(0, 0, 1);
  // Low and three-quarters off the captain's side, so both the lid and his face are in view.
  const side = V(-front.z, 0, front.x);
  const p = (dist: number, s: number, up: number) => c.clone().addScaledVector(front, dist).addScaledVector(side, s).setY(c.y + up);
  return {
    skippable: true,
    blendOut: 1,
    shots: [{
      name: 'chest',
      duration: 5,
      blend: 0.6,
      // From the chest's flank: push in on the gold, then drift up towards the captain standing over it.
      cam: [p(-0.2, 2.8, 0.55), p(-0.05, 2.15, 0.7)],
      look: [c.clone().setY(c.y + 0.3), c.clone().setY(c.y + 0.34), c.clone().addScaledVector(front, 0.35).setY(c.y + 0.7)],
      lookDamp: 0,
      fov: [38, 32],
      focus: 'target',
      handheld: 0.18,
      flash: [{ at: 0.9, color: GOLD, amount: 0.45 }],
      tick: (t) => { if (t > 0.9 && t < 0.92) w.vfx.emit('coins', c.clone().setY(c.y + 0.5), { scale: 1.2, count: 60 }); },
    }],
  };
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
  /** Orbit the ship (at sea) ... */
  ship?: Ship;
  /** ... or a point / object on land (the captain). */
  hero?: Anchor;
  title?: string;
  sub?: string;
}

/** A slow, rising orbit round the winner with a title card. */
export function victoryShot(w: CinemaWorld, o: VictoryOptions = {}): Sequence {
  const title = o.title ?? 'Victory';
  if (o.ship) {
    const s = o.ship, L = s.design.L;
    return {
      skippable: true,
      blendOut: 2,
      shots: [{
        name: 'victory',
        duration: 6.5,
        blend: 1,
        frame: shipFrame(s),
        cam: orbit(V(0, 0, 0), -2.4, -0.9, L * 1.6, L * 2.1, 3, L * 0.55, 8),
        target: onShip(s, V(0, L * 0.35, 0)),
        lookDamp: 3,
        fov: [40, 46],
        handheld: 0.15,
        caption: { title, sub: o.sub, at: 1, until: 5.8 },
      }],
    };
  }
  const hero = o.hero ?? w.engine.camera.position.clone();
  const c = anchorPos(hero, V(0, 0, 0));
  const look = typeof hero === 'function' || (hero as THREE.Object3D).isObject3D ? hero : c.clone();
  return {
    skippable: true,
    blendOut: 1.5,
    shots: [{
      name: 'victory',
      duration: 5.5,
      blend: 0.8,
      // Keys around the hero where the shot starts (a figure celebrating in place).
      cam: orbit(c, 0.4, 1.9, 3.2, 4.6, 0.6, 2.4, 6),
      target: look,
      targetOffset: V(0, 1.3, 0),
      lookDamp: 4,
      fov: [40, 46],
      focus: 'target',
      handheld: 0.2,
      caption: { title, sub: o.sub, at: 0.8, until: 4.9 },
    }],
  };
}
