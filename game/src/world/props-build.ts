/**
 * Builders for everyday props: huts, houses, the harbour town, docks, boats, wrecks, camps, crates and barrels.
 * Each runs inside a PropBatch frame placed at the prop's ground point and facing (local +Z is the front).
 */
import * as THREE from 'three/webgpu';
import { Rng } from '../core/math';
import { hull, type PropBatch } from './props-kit';

export interface BuildCtx {
  b: PropBatch;
  rng: Rng;
  /** Ground height under a point of the current frame (local x, z). */
  groundAt(lx: number, lz: number): number;
  /** The frame origin's ground height. */
  y0: number;
  size: number;
  v: number;
}

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const DARK: [number, number, number] = [0.45, 0.4, 0.36];

/** Plank wall panel with a dark door or window inset on the front. */
function opening(c: BuildCtx, x: number, y: number, z: number, w: number, h: number, glow = false) {
  c.b.tint(DARK, () => c.b.box('wood', x, y + h / 2, z, w + 0.2, h + 0.2, 0.12));
  if (glow) c.b.tint([1, 0.75, 0.45], () => c.b.box('glow', x, y + h / 2, z + 0.04, w, h, 0.08));
  else c.b.tint([0.12, 0.1, 0.09], () => c.b.box('wood', x, y + h / 2, z + 0.04, w, h, 0.08));
}

export function crates(c: BuildCtx) {
  const { b, rng } = c;
  const n = 3 + Math.floor(rng.next() * 4);
  for (let i = 0; i < n; i++) {
    const s = rng.range(0.7, 1.1), x = rng.range(-1.4, 1.4), z = rng.range(-1.2, 1.2);
    const stack = i > 2 && rng.chance(0.5) ? s : 0;
    b.tint([rng.range(0.8, 1.15), rng.range(0.78, 1.05), rng.range(0.7, 0.95)], () => b.box('wood', x, stack + s / 2, z, s, s, s, { rotY: rng.range(-0.4, 0.4), collide: true }));
  }
  b.clear(0, 0, 2.5);
}

export function barrel(c: BuildCtx, x: number, y: number, z: number, lying = false) {
  const { b } = c;
  if (lying) {
    b.at(x, y + 0.42, z, c.rng.next() * 6, () => {
      b.get('wood').tube([V(0, 0, -0.55), V(0, 0, 0), V(0, 0, 0.55)], [0.36, 0.43, 0.36], 10, 2, 1, () => 0, false);
      b.get('metal').tube([V(0, 0, -0.35), V(0, 0, -0.3)], [0.42, 0.42], 10, 1, 1, () => 0, false);
      b.get('metal').tube([V(0, 0, 0.3), V(0, 0, 0.35)], [0.42, 0.42], 10, 1, 1, () => 0, false);
    });
    return;
  }
  b.get('wood').tube([V(x, y, z), V(x, y + 0.55, z), V(x, y + 1.1, z)], [0.36, 0.43, 0.36], 10, 2, 1, () => 0, false);
  b.cyl('wood', x, y + 1.08, z, 0.03, 0.36, 0.36, 10);
  for (const h of [0.2, 0.9]) b.get('metal').tube([V(x, y + h, z), V(x, y + h + 0.05, z)], [0.42, 0.42], 10, 1, 1, () => 0, false);
}

export function barrels(c: BuildCtx) {
  const n = 3 + Math.floor(c.rng.next() * 3);
  for (let i = 0; i < n; i++) barrel(c, c.rng.range(-1.3, 1.3), 0, c.rng.range(-1.1, 1.1), i === n - 1);
  c.b.collider(0, 0.55, 0, 2.2, 1.1, 2);
  c.b.clear(0, 0, 2.4);
}

/** Stilted plank walls, thatched gable roof, porch. `stilts` raises the floor (stilt huts over mud and water). */
export function hut(c: BuildCtx, stilts = 0.6) {
  const { b, rng } = c;
  const w = rng.range(4, 5.2), d = rng.range(3.4, 4.2), h = 2.4;
  const floor = stilts;
  // Posts reach down to the ground at each corner and along the sides.
  for (const [px, pz] of [[-w / 2, -d / 2], [w / 2, -d / 2], [-w / 2, d / 2], [w / 2, d / 2], [0, -d / 2], [0, d / 2 + 1.2], [-w / 2, d / 2 + 1.2], [w / 2, d / 2 + 1.2]]) {
    const g = c.groundAt(px, pz) - c.y0;
    b.cyl('wood', px, g - 0.5, pz, floor + h + 0.6 - g, 0.11, 0.1, 6, { cap: false });
  }
  b.box('wood', 0, floor, 0.6, w + 0.3, 0.16, d + 1.6, { collide: true });
  b.tint([rng.range(0.85, 1.1), rng.range(0.82, 1), 0.85], () => {
    b.box('wood', 0, floor + h / 2, -d / 2, w, h, 0.12, { collide: true });
    b.box('wood', -w / 2, floor + h / 2, 0, 0.12, h, d, { collide: true, rotY: 0 });
    b.box('wood', w / 2, floor + h / 2, 0, 0.12, h, d, { collide: true });
    b.box('wood', -w * 0.3, floor + h / 2, d / 2, w * 0.4, h, 0.12, { collide: true });
    b.box('wood', w * 0.35, floor + h / 2, d / 2, w * 0.3, h, 0.12, { collide: true });
  });
  opening(c, w * 0.05, floor + 0.05, d / 2 + 0.02, 0.95, 1.9);
  opening(c, -w / 2 - 0.02, floor + 1.0, 0, 0.1, 0.7);
  b.at(0, floor + h, 0, 0, () => b.gable('thatch', 0, 0, 0.6, w, d + 1.6, 1.7, 0.6, 0.3));
  if (floor > 1.2) {
    // Ladder down from the porch.
    for (const s of [-0.3, 0.3]) b.beam('wood', V(s + 1, floor, d / 2 + 1.35), V(s + 1, c.groundAt(1, d / 2 + 2.4) - c.y0, d / 2 + 2.6), 0.05, 4);
    for (let k = 0.3; k < floor; k += 0.4) b.box('wood', 1, floor - k, d / 2 + 1.35 + (k / floor) * 1.2, 0.7, 0.05, 0.08);
  }
  barrel(c, -w / 2 - 0.6, c.groundAt(-w / 2 - 0.6, 1) - c.y0, 1, false);
  b.clear(0, 0.5, Math.max(w, d) * 0.9);
}

/** Town house: plaster walls in a colour, tiled roof, shutters, door, lit windows. Two storeys sometimes. */
export function house(c: BuildCtx) {
  const { b, rng } = c;
  const w = rng.range(6, 8.5), d = rng.range(5.5, 7), storeys = rng.chance(0.45) ? 2 : 1, h = 3.1 * storeys;
  const palette: [number, number, number][] = [[1.25, 1.15, 0.95], [1.2, 0.95, 0.75], [0.9, 1.05, 1.15], [1.25, 1.1, 0.7], [1.15, 0.85, 0.8], [1.1, 1.1, 1.05]];
  const col = palette[Math.floor(rng.next() * palette.length)];
  const base = Math.min(c.groundAt(-w / 2, -d / 2), c.groundAt(w / 2, d / 2), c.groundAt(-w / 2, d / 2), c.groundAt(w / 2, -d / 2)) - c.y0;
  b.tint([0.9, 0.88, 0.85], () => b.box('stone', 0, base - 0.5 + 0.55, 0, w + 0.3, 1.1, d + 0.3, { collide: true }));
  b.tint(col, () => b.box('plaster', 0, 0.6 + h / 2, 0, w, h, d, { collide: true, uv: 0.35 }));
  for (let s = 0; s < storeys; s++) {
    const y = 0.6 + s * 3.1;
    for (const x of [-w / 3, w / 3]) {
      opening(c, x, y + 1.1, d / 2 + 0.03, 0.9, 1.2, rng.chance(0.6));
      b.tint([0.35, 0.5, 0.4], () => { b.box('wood', x - 0.75, y + 1.7, d / 2 + 0.08, 0.5, 1.3, 0.06); b.box('wood', x + 0.75, y + 1.7, d / 2 + 0.08, 0.5, 1.3, 0.06); });
      opening(c, x, y + 1.1, -d / 2 - 0.03, 0.9, 1.2, rng.chance(0.4));
    }
    if (s === 1) b.box('wood', 0, y + 0.05, d / 2 + 0.7, w * 0.6, 0.12, 1.3);
  }
  opening(c, 0, 0.6, d / 2 + 0.03, 1.1, 2.1);
  b.at(0, 0.6 + h, 0, 0, () => b.gable('tile', 0, 0, 0, w, d, 2.2, 0.45, 0.22));
  b.tint([0.8, 0.78, 0.75], () => b.box('stone', w * 0.3, 0.6 + h + 1.5, -d * 0.2, 0.7, 2.4, 0.7));
  b.clear(0, 0, Math.max(w, d) * 0.85);
}

/** Warehouse on the quay: long stone ground floor, plank upper storey, big doors, a hoist beam. */
export function warehouse(c: BuildCtx) {
  const { b } = c;
  const w = 16, d = 9, h1 = 3.6, h2 = 3;
  const base = Math.min(c.groundAt(-w / 2, -d / 2), c.groundAt(w / 2, d / 2)) - c.y0;
  b.box('stone', 0, base + (h1 - base) / 2, 0, w, h1 - base, d, { collide: true, uv: 0.3 });
  b.tint([0.9, 0.82, 0.72], () => b.box('wood', 0, h1 + h2 / 2, 0, w - 0.2, h2, d - 0.2, { collide: true }));
  for (const x of [-4.5, 0, 4.5]) opening(c, x, 0, d / 2 + 0.03, 2.6, 3.0);
  opening(c, 0, h1 + 0.4, d / 2 + 0.03, 1.8, 2.2);
  b.beam('wood', V(0, h1 + h2 + 0.3, d / 2 - 0.5), V(0, h1 + h2 + 0.3, d / 2 + 1.6), 0.12);
  b.beam('metal', V(0, h1 + h2 + 0.3, d / 2 + 1.5), V(0, h1 + 0.8, d / 2 + 1.5), 0.02, 3);
  b.at(0, h1 + h2, 0, 0, () => b.gable('tile', 0, 0, 0, w, d, 2.6, 0.5, 0.25));
  c.size = 1;
  for (let i = 0; i < 3; i++) barrel(c, -w / 2 + 1.5 + i * 0.95, 0, d / 2 + 1.2, false);
  b.at(w / 2 - 2, 0, d / 2 + 2, 0.3, () => crates({ ...c }));
  b.clear(0, 0, w * 0.65);
}

/** The tavern: two storeys, balcony, hanging sign, lanterns and warm windows. */
export function tavern(c: BuildCtx) {
  const { b } = c;
  const w = 13, d = 10, h = 6.6;
  const base = Math.min(c.groundAt(-w / 2, -d / 2), c.groundAt(w / 2, d / 2)) - c.y0;
  b.box('stone', 0, base + (1.2 - base) / 2, 0, w + 0.4, 1.2 - base, d + 0.4, { collide: true });
  b.tint([1.2, 1.05, 0.85], () => b.box('plaster', 0, 1.2 + h / 2, 0, w, h, d, { collide: true }));
  // Timber framing.
  b.tint([0.55, 0.45, 0.38], () => {
    for (const x of [-w / 2, -w / 6, w / 6, w / 2]) b.box('wood', x, 1.2 + h / 2, d / 2 + 0.05, 0.25, h, 0.12);
    b.box('wood', 0, 1.2 + h / 2, d / 2 + 0.05, w, 0.25, 0.12);
  });
  for (const x of [-w / 3, w / 3]) { opening(c, x, 2.0, d / 2 + 0.1, 1.4, 1.3, true); opening(c, x, 5.2, d / 2 + 0.1, 1.1, 1.2, true); }
  opening(c, 0, 1.2, d / 2 + 0.1, 1.6, 2.3, true);
  b.box('wood', 0, 4.35, d / 2 + 1.1, w * 0.8, 0.15, 2.0);
  for (const x of [-w * 0.38, 0, w * 0.38]) b.cyl('wood', x, 1.2, d / 2 + 2, 3.2, 0.1, 0.1, 6);
  for (let x = -w * 0.38; x <= w * 0.38; x += 0.45) b.box('wood', x, 4.9, d / 2 + 2.05, 0.06, 0.9, 0.06);
  b.box('wood', 0, 5.35, d / 2 + 2.05, w * 0.78, 0.1, 0.1);
  // Sign on a bracket.
  b.beam('wood', V(w / 2 - 0.3, 4.0, d / 2 + 0.1), V(w / 2 - 0.3, 4.0, d / 2 + 1.5), 0.06);
  b.tint([0.55, 0.35, 0.25], () => b.box('wood', w / 2 - 0.3, 3.3, d / 2 + 1.2, 0.08, 1.0, 1.4));
  for (const x of [-w / 2 + 1, w / 2 - 1]) lanternAt(c, x, 3.4, d / 2 + 0.5);
  b.at(0, 1.2 + h, 0, 0, () => b.gable('tile', 0, 0, 0, w, d, 3.0, 0.6, 0.25));
  b.cyl('stone', -w / 2 + 1.2, 1.2 + h, -d / 4, 3.2, 0.55, 0.5, 6);
  for (let i = 0; i < 4; i++) barrel(c, w / 2 + 1 + (i % 2) * 0.9, 0, -d / 4 + Math.floor(i / 2) * 0.9, false);
  b.clear(0, 0, w * 0.7);
}

function lanternAt(c: BuildCtx, x: number, y: number, z: number) {
  c.b.box('metal', x, y + 0.35, z, 0.28, 0.06, 0.28);
  c.b.tint([1, 0.85, 0.55], () => c.b.box('glow', x, y, z, 0.2, 0.32, 0.2));
  c.b.box('metal', x, y - 0.2, z, 0.26, 0.05, 0.26);
}

export function lanternPost(c: BuildCtx) {
  c.b.cyl('wood', 0, -0.3, 0, 3.4, 0.09, 0.07, 6, { collide: true });
  c.b.beam('wood', V(0, 3.0, 0), V(0.6, 3.0, 0), 0.04, 4);
  lanternAt(c, 0.6, 2.6, 0);
}

/** Pier: piles down to the sea floor, deck planks, bollards, a ladder. Local +Z runs out to sea. */
export function dock(c: BuildCtx, deckY: number) {
  const { b, rng } = c;
  const len = c.size, w = c.v === 1 ? 4.5 : 3.2;
  const y = deckY - c.y0;
  for (let z = 0; z <= len; z += 3) {
    for (const x of [-w / 2, w / 2]) {
      const g = c.groundAt(x, z) - c.y0;
      b.cyl('wood', x, g - 1, z, y - g + 1.5, 0.16, 0.14, 6, { cap: true });
    }
    b.box('wood', 0, y - 0.25, z, w + 0.4, 0.2, 0.25);
  }
  for (let z = -1; z < len + 1; z += 0.5) {
    b.tint([rng.range(0.75, 1.1), rng.range(0.75, 1.05), rng.range(0.7, 0.95)], () => b.box('wood', rng.range(-0.05, 0.05), y, z, w, 0.1, 0.44));
  }
  // One long collider for the deck (walkable), split so gaps don't matter.
  b.collider(0, y - 0.12, len / 2, w, 0.02, len + 2);
  for (const z of [len * 0.5, len]) for (const x of [-w / 2 + 0.25, w / 2 - 0.25]) b.cyl('wood', x, y, z, 0.6, 0.17, 0.15, 7);
  for (const s of [-0.25, 0.25]) b.beam('wood', V(w / 2 + 0.1 + s, y, len), V(w / 2 + 0.1 + s, y - 3, len), 0.04, 4);
  if (c.v === 1) for (let z = 4; z < len; z += 9) lanternAt(c, -w / 2 + 0.2, y + 2.2, z);
  if (c.v === 1) for (let z = 4; z < len; z += 9) c.b.cyl('wood', -w / 2 + 0.2, y, z, 2.2, 0.08, 0.07, 6);
}

/** Rowboat upturned or beached. */
export function boat(c: BuildCtx) {
  c.b.at(0, 0.45, 0, 0, () => {
    hull(c.b, 4.2, 1.5, 0.6, { seed: 7 + c.v, sheer: 0.3 });
    c.b.box('wood', 0, -0.05, 0.3, 1.2, 0.08, 0.3);
    c.b.box('wood', 0, -0.05, -0.8, 1.1, 0.08, 0.3);
  });
  c.b.beam('wood', V(0.9, 0.4, -0.5), V(0.3, 0.1, 1.8), 0.04, 4);
  c.b.collider(0, 0.35, 0, 1.4, 0.7, 4);
}

/** A ship's hulk: tilted, half buried, planks missing, ribs showing, a broken mast. */
export function wreck(c: BuildCtx, small = false) {
  const { b, rng } = c;
  const len = small ? rng.range(9, 13) : 24, beam = small ? 3.5 : 7.5, depth = small ? 2 : 4.2;
  const sink = small ? 1.5 : 2.6;
  const tilt = small ? 0.5 : 0.35;
  b.at(0, depth - sink, 0, 0, () => {
    const g = b.get('wood');
    g.push(new THREE.Matrix4().makeRotationZ(tilt).multiply(new THREE.Matrix4().makeRotationX(0.06)));
    b.tint([0.85, 0.78, 0.68], () => hull(b, len, beam, depth, { holes: small ? 0.35 : 0.22, seed: 3 + c.v, ribs: true }));
    // Deck beams and a snapped mast.
    b.tint([0.8, 0.72, 0.62], () => {
      for (let z = -len * 0.35; z < len * 0.35; z += 1.6) if (rng.chance(0.7)) g.box(0, -0.2, z, beam * 0.9, 0.16, 0.3, 0.5);
      if (!small) {
        g.tube([V(0, -depth, 2), V(0.5, 3, 2.5), V(1.2, 7, 3.2)], [0.35, 0.3, 0.25], 8, 1, 0.5, () => 0, true);
        g.tube([V(0, -depth, -6), V(0, 1.6, -6.2)], [0.3, 0.26], 8, 1, 0.5, () => 0, true);
        // Stern castle remains.
        g.box(0, 0.6, -len * 0.4, beam * 0.6, 1.2, 2.2, 0.5);
      }
    });
    g.pop();
  });
  b.collider(0, 1.2, 0, beam * 0.8, 3, len * 0.9);
  if (!small) {
    for (let i = 0; i < 4; i++) barrel(c, rng.range(-5, 5), c.groundAt(0, 0) - c.y0, rng.range(-len / 2 - 3, -len / 2) , true);
  }
  b.clear(0, 0, len * 0.55);
}

export function campfire(c: BuildCtx) {
  const { b } = c;
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2;
    b.tint([0.6, 0.58, 0.55], () => b.box('rock', Math.cos(a) * 0.75, 0.08, Math.sin(a) * 0.75, 0.32, 0.22, 0.26, { rotY: a }));
  }
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + 0.3;
    b.tint([0.35, 0.28, 0.22], () => b.beam('wood', V(Math.cos(a) * 0.55, 0.05, Math.sin(a) * 0.55), V(Math.cos(a) * 0.05, 0.45, Math.sin(a) * 0.05), 0.07, 5));
  }
  b.box('ember', 0, 0.05, 0, 0.9, 0.1, 0.9);
  // Flames: three crossed additive cards.
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI;
    const g = b.get('fire');
    const dx = Math.cos(a) * 0.45, dz = Math.sin(a) * 0.45;
    g.quad4([V(-dx, 0.05, -dz), V(dx, 0.05, dz), V(dx, 1.3, dz), V(-dx, 1.3, -dz)], V(0, 1, 0), [0, 0, 1, 1]);
  }
  // Logs to sit on.
  for (const a of [0.4, 2.3, 4.2]) {
    const x = Math.cos(a) * 2.2, z = Math.sin(a) * 2.2;
    b.tint([0.7, 0.62, 0.55], () => b.beam('wood', V(x - Math.sin(a) * 0.9, 0.2, z + Math.cos(a) * 0.9), V(x + Math.sin(a) * 0.9, 0.2, z - Math.cos(a) * 0.9), 0.2, 6));
  }
  b.clear(0, 0, 3.2);
}

export function tents(c: BuildCtx) {
  const { b, rng } = c;
  const n = 2 + Math.floor(rng.next() * 2);
  const L = 2.6, W = 1.3, H = 1.55;
  for (let i = 0; i < n; i++) {
    const x = (i - (n - 1) / 2) * 3.6 + rng.range(-0.4, 0.4), z = rng.range(-0.8, 0.8);
    const col: [number, number, number] = rng.pick([[0.85, 0.8, 0.68], [0.7, 0.62, 0.5], [0.75, 0.45, 0.35]]);
    b.at(x, c.groundAt(x, z) - c.y0, z, rng.range(-0.3, 0.3), () => {
      const g = b.get('cloth');
      b.tint(col, () => {
        // Two canvas slopes over a ridge pole, and a back wall.
        g.quad4([V(W, 0, -L / 2), V(W, 0, L / 2), V(0, H, L / 2), V(0, H, -L / 2)], V(H, W, 0).normalize(), [0, 0, 1, 1]);
        g.quad4([V(0, H, -L / 2), V(0, H, L / 2), V(-W, 0, L / 2), V(-W, 0, -L / 2)], V(-H, W, 0).normalize(), [0, 0, 1, 1]);
        const base = g.count;
        g.vert(-W, 0, -L / 2, 0, 0, -1, 0, 0); g.vert(W, 0, -L / 2, 0, 0, -1, 1, 0); g.vert(0, H, -L / 2, 0, 0, -1, 0.5, 1);
        g.tri(base, base + 2, base + 1);
      });
      b.beam('wood', V(0, 0, L / 2 + 0.05), V(0, H + 0.15, L / 2 + 0.05), 0.04, 4);
      b.beam('wood', V(0, H, -L / 2), V(0, H, L / 2 + 0.05), 0.035, 4);
    });
  }
  b.collider(0, 0.75, 0, n * 3.6, 1.5, 2.6);
  b.clear(0, 0, n * 2.2);
}

export function palisade(c: BuildCtx) {
  // A ring of sharpened logs around the camp with a gap facing `face`.
  const { b, rng } = c;
  const R = c.size;
  const n = Math.floor((Math.PI * 2 * R) / 0.42);
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    if (Math.abs(Math.atan2(Math.sin(a - Math.PI / 2), Math.cos(a - Math.PI / 2))) < 0.35) continue; // the gate gap faces +Z
    const x = Math.cos(a) * R, z = Math.sin(a) * R, g = c.groundAt(x, z) - c.y0;
    const h = rng.range(2.6, 3.3);
    b.tint([rng.range(0.7, 0.9), rng.range(0.65, 0.8), 0.6], () => {
      b.get('wood').tube([V(x, g - 0.5, z), V(x, g + h, z), V(x, g + h + 0.5, z)], [0.19, 0.18, 0.02], 5, 1, 0.5, () => 0, false);
    });
    if (i % 6 === 0) {
      const p = b.world(x, g + h / 2, z);
      b.colliders.push({ x: p.x, y: p.y, z: p.z, hx: 0.25, hy: h / 2 + 0.5, hz: 1.35, yaw: b.heading - a });
    }
  }
  for (const y of [0.8, 2.0]) {
    for (let i = 0; i < n; i += 4) {
      const a = (i / n) * Math.PI * 2, a2 = ((i + 4) / n) * Math.PI * 2;
      if (Math.abs(Math.atan2(Math.sin(a - Math.PI / 2), Math.cos(a - Math.PI / 2))) < 0.45) continue;
      const g = c.groundAt(Math.cos(a) * R, Math.sin(a) * R) - c.y0;
      b.beam('wood', V(Math.cos(a) * (R - 0.2), g + y, Math.sin(a) * (R - 0.2)), V(Math.cos(a2) * (R - 0.2), g + y, Math.sin(a2) * (R - 0.2)), 0.06, 4);
    }
  }
}

export function gallows(c: BuildCtx) {
  const { b } = c;
  b.box('wood', 0, 1.1, 0, 3.2, 0.2, 3.2, { collide: true });
  for (const [x, z] of [[-1.5, -1.5], [1.5, -1.5], [-1.5, 1.5], [1.5, 1.5]]) b.cyl('wood', x, -0.2, z, 1.35, 0.12, 0.12, 6);
  b.cyl('wood', -1, 1.2, 0, 3.6, 0.13, 0.12, 6, { collide: true });
  b.beam('wood', V(-1.1, 4.6, 0), V(1.2, 4.6, 0), 0.11);
  b.beam('wood', V(-1, 3.6, 0), V(-0.1, 4.6, 0), 0.07);
  b.tint([0.75, 0.65, 0.45], () => b.beam('wood', V(0.9, 4.6, 0), V(0.9, 3.4, 0), 0.025, 4));
  for (let i = 0; i < 5; i++) b.box('wood', 0, 0.1 + i * 0.22, 2.0 + i * 0.25, 1, 0.08, 0.3);
  b.clear(0, 0, 3);
}

export function market(c: BuildCtx) {
  const { b, rng } = c;
  for (let i = 0; i < 4; i++) {
    const x = (i % 2) * 6 - 3, z = Math.floor(i / 2) * 5 - 2.5;
    b.at(x, c.groundAt(x, z) - c.y0, z, (i % 2) * Math.PI, () => {
      for (const [px, pz] of [[-1.4, -0.9], [1.4, -0.9], [-1.4, 0.9], [1.4, 0.9]]) b.cyl('wood', px, 0, pz, 2.5, 0.06, 0.06, 5);
      b.box('wood', 0, 0.9, 0.4, 2.8, 0.1, 1.0, { collide: true });
      b.tint(rng.pick([[0.9, 0.3, 0.25], [0.95, 0.85, 0.6], [0.3, 0.45, 0.7], [0.85, 0.55, 0.2]]), () => {
        const g = b.get('cloth');
        g.quad4([V(-1.6, 2.2, 1.2), V(1.6, 2.2, 1.2), V(1.6, 2.6, -1.1), V(-1.6, 2.6, -1.1)], V(0, 1, 0.3).normalize(), [0, 0, 1, 1]);
      });
      for (let k = 0; k < 4; k++) b.tint([rng.range(0.6, 1.3), rng.range(0.5, 1.1), rng.range(0.2, 0.6)], () => b.box('cloth', -1 + k * 0.65, 1.05, 0.4, 0.45, 0.2, 0.5));
    });
  }
  b.clear(0, 0, 7);
}

/** Shipyard: two slipways running into the water, a ship skeleton on one, a shed, timber stacks, a crane. */
export function shipyard(c: BuildCtx) {
  const { b, rng } = c;
  const len = 34;
  for (const sx of [-7, 7]) {
    // Slipway rails descend from the yard into the bay (+Z).
    for (const rx of [-1.6, 1.6]) {
      const g0 = c.groundAt(sx + rx, -6) - c.y0;
      b.beam('wood', V(sx + rx, g0 + 0.3, -6), V(sx + rx, -2.2 - c.y0, len - 6), 0.18, 5);
    }
    for (let z = -6; z < len - 6; z += 2) {
      const g = Math.max(c.groundAt(sx, z) - c.y0, -2.5 - c.y0);
      b.box('wood', sx, g + 0.05, z, 4.2, 0.2, 0.35);
    }
  }
  // Ship skeleton on the western way: keel, stem, sternpost and ribs, cradled on trestles.
  b.at(-7, c.groundAt(-7, 8) - c.y0 + 2.4, 8, 0, () => {
    const g = b.get('wood');
    g.push(new THREE.Matrix4().makeRotationX(-0.05));
    b.tint([1.15, 1.0, 0.85], () => {
      g.box(0, -3.4, 0, 0.5, 0.6, 24, 0.5);
      g.tube([V(0, -3.2, 11.5), V(0, -1, 13), V(0, 2.4, 14)], [0.3, 0.28, 0.25], 6, 1, 0.5, () => 0, true);
      g.box(0, -0.4, -12, 0.4, 6, 0.5, 0.5);
      hull(b, 24, 7, 3.6, { holes: 0.93, seed: 11, ribs: true });
    });
    g.pop();
  });
  for (let z = -2; z < 18; z += 4) for (const x of [-10.5, -3.5]) b.cyl('wood', x, c.groundAt(x, z) - c.y0 - 0.5, z, 3.2, 0.13, 0.12, 5);
  // Shed with open front, timber piles and a shear-legs crane.
  b.at(8, 0, -12, 0, () => {
    for (const [px, pz] of [[-5, -3], [5, -3], [-5, 3], [5, 3]]) b.cyl('wood', px, -0.5, pz, 4.5, 0.15, 0.14, 6, { collide: true });
    b.at(0, 4, 0, 0, () => b.gable('tile', 0, 0, 0, 10, 6, 2, 0.6, 0.2));
    for (let i = 0; i < 12; i++) b.tint([rng.range(0.9, 1.2), 0.95, 0.8], () => b.beam('wood', V(-4, 0.2 + Math.floor(i / 4) * 0.35, -2 + (i % 4) * 0.4), V(4, 0.2 + Math.floor(i / 4) * 0.35, -2 + (i % 4) * 0.4), 0.16, 4));
  });
  b.beam('wood', V(-11, 0, -2), V(-8.5, 13, 6), 0.2);
  b.beam('wood', V(-5, 0, -2), V(-7.5, 13, 6), 0.2);
  b.tint([0.8, 0.7, 0.5], () => b.beam('wood', V(-8, 13, 6), V(-8, 4, 8), 0.03, 3));
  b.clear(0, 0, 20);
}
