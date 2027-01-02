/**
 * Pirate gear made in code and fitted to each dressed character: tricorn / shako hats, bandana, eyepatch, belt, sash,
 * marine cross-belts, officer epaulettes, long-coat skirts, scabbard, holster, and the hand-held cutlass, flintlock,
 * shovel, lantern and powder bomb. Everything ends up in one skinned geometry (one draw call); slots hide the pieces that
 * are not in use (the sword is either in the hand or in the scabbard).
 */
import * as THREE from 'three/webgpu';
import type { BodyFit } from './fit';
import { GeoBuilder, M, SURF, band, lathe, sheet, slab, thicken, tube, type Surface } from './geo';

/** Bit numbers of Look.gearMask. */
export const GearSlot = {
  always: 0, swordHand: 1, swordHip: 2, pistolHand: 3, pistolHip: 4, shovelHand: 5, shovelBack: 6, lanternHand: 7, bombHand: 8,
} as const;
export type GearSlotName = keyof typeof GearSlot;

export type HatKind = 'tricorn' | 'tricornGold' | 'shako' | 'none';

export interface GearSpec {
  hat?: HatKind;
  /** Feather in the hat band (captain). */
  feather?: boolean;
  bandana?: boolean;
  eyepatch?: boolean;
  belt?: boolean;
  sash?: boolean;
  crossBelts?: boolean;
  epaulettes?: boolean;
  /** Long-coat skirts from the waist to the knees, dyed with slot 0; `coatTrim` adds gold lace at the hem. */
  coat?: boolean;
  coatTrim?: boolean;
  sword?: boolean;
  pistol?: boolean;
  shovel?: boolean;
  lantern?: boolean;
  bomb?: boolean;
  /** Waistcoat over the shirt in this colour (hex), brass buttons down the front; `vestTrim` adds gold lace. */
  vest?: number;
  vestTrim?: boolean;
  /** White lace jabot at the throat. */
  cravat?: boolean;
  /** Wide leather strap over the right shoulder to the left hip, with a brass buckle. */
  baldric?: boolean;
  /** Gold hoop in one ear (1) or both (2). */
  earrings?: 1 | 2;
  /** The broad pirate belt with a big square buckle. */
  wideBelt?: boolean;
  /** Gold buttons down the coat front. */
  coatButtons?: boolean;
}

/** Bone indices the gear needs, by name, plus every bone's rest (bind) matrix. */
export interface RigInfo {
  index: Record<string, number>;
  rest: THREE.Matrix4[];
}

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

/** Hand-held items are modelled in a grip frame: Y along the grip (towards the thumb), X forward (past the knuckles). */
function gripMatrix(rig: RigInfo, hand: 'l' | 'r', extra = new THREE.Matrix4()) {
  const bone = rig.index[`hand_${hand}`];
  // Columns: grip X -> bone +Y (knuckles), grip Y -> bone +Z (thumb side), grip Z -> bone +X.
  const basis = new THREE.Matrix4().makeBasis(V(0, 1, 0), V(0, 0, 1), V(1, 0, 0));
  basis.setPosition(hand === 'r' ? -0.028 : 0.028, 0.085, 0.004);
  return { bone, m: rig.rest[bone].clone().multiply(basis).multiply(extra) };
}

export function buildGear(spec: GearSpec, fit: BodyFit, rig: RigInfo) {
  const b = new GeoBuilder();
  const head = rig.index.Head;
  if (spec.hat === 'tricorn' || spec.hat === 'tricornGold') tricorn(b, fit, head, spec.hat === 'tricornGold', !!spec.feather);
  if (spec.hat === 'shako') shako(b, fit, head);
  if (spec.bandana) bandana(b, fit, head);
  if (spec.eyepatch) eyepatch(b, fit, head);
  const beltY = rig.rest[rig.index.spine_01].elements[13] - 0.065;
  if (spec.coat) coatSkirt(b, fit, beltY, !!spec.coatTrim);
  if (spec.sash) sash(b, fit, beltY);
  if (spec.vest !== undefined) vest(b, fit, beltY, spec.vest, !!spec.vestTrim);
  if (spec.cravat) cravat(b, fit, beltY);
  if (spec.baldric) baldric(b, fit, beltY);
  if (spec.coat && spec.coatButtons) coatButtons(b, fit, beltY);
  if (spec.earrings) earrings(b, fit, head, spec.earrings);
  if (spec.belt) belt(b, fit, beltY, spec.sash ? 0.02 : 0.006, spec.wideBelt ? 1.6 : 1);
  if (spec.crossBelts) crossBelts(b, fit, beltY);
  if (spec.epaulettes) epaulettes(b, fit);
  const pelvis = rig.index.pelvis;
  if (spec.sword) {
    scabbard(b, fit, beltY, pelvis);
    const r = gripMatrix(rig, 'r');
    cutlass(b, r.m, { bone: r.bone, slot: GearSlot.swordHand });
  }
  if (spec.pistol) {
    holster(b, fit, beltY, pelvis);
    const r = gripMatrix(rig, 'r');
    flintlock(b, r.m, { bone: r.bone, slot: GearSlot.pistolHand });
  }
  if (spec.shovel) {
    const r = gripMatrix(rig, 'r', M(0, -0.32, 0));
    shovel(b, r.m, { bone: r.bone, slot: GearSlot.shovelHand });
    const spine = rig.index.spine_03;
    const back = M(-0.08, 0.78 + (rig.rest[spine].elements[13] - 1.31), fit.torsoZ - fit.torsoRadius(Math.PI, 1.2) - 0.04, 0, 0, Math.PI - 0.5);
    shovel(b, back, { bone: spine, slot: GearSlot.shovelBack });
  }
  if (spec.lantern) {
    const l = gripMatrix(rig, 'l');
    lantern(b, l.m, { bone: l.bone, slot: GearSlot.lanternHand });
  }
  if (spec.bomb) {
    const r = gripMatrix(rig, 'r', M(0.02, 0, 0));
    powderBomb(b, r.m, { bone: r.bone, slot: GearSlot.bombHand });
  }
  return finish(b, fit);
}

/** Writes skin attributes: pieces on a bone are rigid; the rest borrow the nearest body vertex's weights. */
function finish(b: GeoBuilder, fit: BodyFit) {
  const g = b.build();
  const n = b.count, si: number[] = [], sw: number[] = [], p = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    if (b.bone[i] >= 0) { si.push(b.bone[i], 0, 0, 0); sw.push(1, 0, 0, 0); continue; }
    fit.nearestSkin(p.fromArray(b.pos, i * 3), si, sw);
  }
  g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4));
  g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4));
  g.setAttribute('gslot', new THREE.Float32BufferAttribute(b.slot, 1));
  return g;
}

// ---------------------------------------------------------------- head

/** Ring around the head at a given elevation profile (radians above the head centre), pushed out by `off`. */
function headRing(fit: BodyFit, n: number, elev: (a: number) => number, off: number) {
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2, e = elev(a);
    pts.push(fit.headPoint(V(Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e)), off));
  }
  return pts;
}

function tricorn(b: GeoBuilder, fit: BodyFit, bone: number, gold: boolean, feather: boolean) {
  const N = 36;
  // Worn slightly forward: the band sits lower on the brow than at the back.
  const ring = headRing(fit, N, (a) => 0.36 + 0.16 * (1 - Math.cos(a)) * 0.5, 0.012);
  const c = fit.headCenter, top = fit.headPoint(V(0, 1, -0.1), 0.015);
  const baseY = ring.reduce((s, p) => s + p.y, 0) / N;
  const crownH = Math.max(0.08, top.y - baseY + 0.02);
  const rad = (i: number) => V(ring[i].x - c.x, 0, ring[i].z - c.z);
  // Crown: near-vertical sides rounding into a low dome (mostly hidden behind the turned-up brim).
  const prof: [number, number][] = [[1, 0], [1.02, 0.4], [0.93, 0.75], [0.6, 0.95], [0, 1]];
  const crown = sheet(N, 6, (u, v, out) => {
    const i = Math.round(u * N) % N, k = v * (prof.length - 1), k0 = Math.min(prof.length - 2, Math.floor(k)), f = k - k0;
    const rf = THREE.MathUtils.lerp(prof[k0][0], prof[k0 + 1][0], f), hf = THREE.MathUtils.lerp(prof[k0][1], prof[k0 + 1][1], f);
    const d = rad(i).multiplyScalar(rf);
    out.set(c.x + d.x, THREE.MathUtils.lerp(ring[i].y, baseY, hf) + crownH * hf, c.z + d.z);
  }, true);
  b.add(thicken(crown, 0.004), new THREE.Matrix4(), SURF.felt, { bone });
  // Brim: a short flat ledge, then turned up into walls on three sides; from above the rim is a triangle with a point
  // at the front, and the walls are lowest at the three points.
  const rim: THREE.Vector3[] = [];
  const reach = (a: number) => {
    const phi = ((a % (Math.PI * 2 / 3)) + Math.PI * 2 / 3) % (Math.PI * 2 / 3) - Math.PI / 3;
    return Math.min(0.055 / Math.max(0.5, Math.cos(phi)), 0.1);
  };
  const wall = (a: number) => 0.1 * (0.82 - 0.18 * Math.cos(3 * a));
  const brim = sheet(N, 6, (u, v, out) => {
    const i = Math.round(u * N) % N, a = (i / N) * Math.PI * 2, d = rad(i).normalize(), R = reach(a);
    let x: number, y: number;
    if (v < 0.25) { x = R * 0.55 * (v / 0.25); y = 0; } else { const phi = ((v - 0.25) / 0.75) * Math.PI / 2; x = R * (0.55 + 0.45 * Math.sin(phi)); y = wall(a) * (1 - Math.cos(phi)); }
    out.set(ring[i].x + d.x * x, ring[i].y - 0.004 + y - 0.01 * (1 - Math.cos(a)) * 0.5 * (1 - v), ring[i].z + d.z * x);
    if (v === 1) rim[i] = out.clone();
  }, true);
  b.add(thicken(brim, 0.005), new THREE.Matrix4(), SURF.felt, { bone });
  if (gold) b.add(tube(rim, 0.0045, true, 4, N * 2), new THREE.Matrix4(), SURF.gold, { bone });
  // Hat band.
  const bandPts = ring.map((p) => p.clone().sub(c).setY(0).multiplyScalar(1.025).add(c).setY(p.y + 0.012));
  const out = bandPts.map((p) => p.clone().sub(c).setY(0).normalize());
  b.add(band(bandPts, out, out.map(() => V(0, 1, 0)), 0.022, 0.004, true), new THREE.Matrix4(), gold ? SURF.red : SURF.leatherDark, { bone });
  if (feather) {
    // A plume tucked in the band on the left, sweeping back and drooping at the tip.
    const base = bandPts[Math.round(N * 0.2)].clone().add(V(0.01, 0.02, -0.02));
    const quill = new THREE.CatmullRomCurve3([base, base.clone().add(V(0.025, 0.06, -0.04)), base.clone().add(V(0.04, 0.09, -0.11)), base.clone().add(V(0.05, 0.08, -0.19)), base.clone().add(V(0.05, 0.05, -0.24))]);
    const vane = sheet(16, 2, (u, v, o) => {
      const p = quill.getPoint(u), t = quill.getTangent(u), side = V(1, 0, 0).cross(t).normalize();
      const w = Math.sin(Math.PI * Math.min(1, u * 1.1 + 0.05)) * 0.024;
      o.copy(p).addScaledVector(side, (v - 0.5) * w * 2).add(V(0, 0, 0));
    });
    b.add(thicken(vane, 0.002), new THREE.Matrix4(), SURF.white, { bone });
  }
}

function shako(b: GeoBuilder, fit: BodyFit, bone: number) {
  const N = 28, c = fit.headCenter;
  const ring = headRing(fit, N, (a) => 0.42 + 0.1 * (1 - Math.cos(a)) * 0.5, 0.01);
  const topY = Math.max(...ring.map((p) => p.y)) + 0.16;
  const body = sheet(N, 6, (u, v, o) => {
    const i = Math.round(u * N) % N, p = ring[i], d = V(p.x - c.x, 0, p.z - c.z);
    o.set(c.x + d.x * (1 + 0.1 * v), THREE.MathUtils.lerp(p.y, topY, v), c.z + d.z * (1 + 0.1 * v));
  }, true);
  b.add(thicken(body, 0.004), new THREE.Matrix4(), SURF.felt, { bone });
  const r = ring.map((p) => V(p.x - c.x, 0, p.z - c.z).length()).reduce((s, x) => s + x, 0) / N;
  b.add(new THREE.CylinderGeometry(r * 1.1, r * 1.1, 0.008, N), M(c.x, topY, c.z), SURF.leatherDark, { bone });
  const rim = ring.map((p) => V(c.x + (p.x - c.x) * 1.1, topY - 0.004, c.z + (p.z - c.z) * 1.1));
  b.add(tube(rim, 0.004, true, 5, N), new THREE.Matrix4(), SURF.white, { bone });
  b.add(tube(ring.map((p) => p.clone().add(V(0, 0.004, 0))), 0.005, true, 5, N), new THREE.Matrix4(), SURF.leatherDark, { bone });
  // Brass front plate, visor, plume.
  const front = ring[0];
  const plate = new THREE.Shape();
  plate.moveTo(0, 0); plate.quadraticCurveTo(0.045, 0.01, 0.042, 0.07); plate.lineTo(0, 0.1); plate.lineTo(-0.042, 0.07); plate.quadraticCurveTo(-0.045, 0.01, 0, 0);
  b.add(slab(plate, 0.002, 0.0015), M(front.x, front.y + 0.04, front.z + 0.01, -0.09), SURF.brass, { bone });
  const visor = sheet(12, 3, (u, v, o) => {
    const a = (u - 0.5) * 2.2, p = fit.headPoint(V(Math.sin(a), Math.sin(0.42), Math.cos(a)), 0.012);
    o.set(p.x + Math.sin(a) * v * 0.035, p.y - v * 0.01, p.z + Math.cos(a) * v * 0.045);
  });
  b.add(thicken(visor, 0.004), new THREE.Matrix4(), SURF.leatherDark, { bone });
  b.add(new THREE.SphereGeometry(0.03, 12, 8), M(front.x, topY + 0.035, front.z + 0.002, 0, 0, 0, 1, 1.5, 1), SURF.white, { bone });
  b.add(new THREE.CylinderGeometry(0.018, 0.018, 0.012, 14), M(front.x, topY - 0.01, front.z + 0.015, Math.PI / 2), SURF.red, { bone });
}

function bandana(b: GeoBuilder, fit: BodyFit, bone: number) {
  const N = 28;
  // Covers the crown; the edge runs just above the brows and dips behind the ears to the nape.
  const edge = (a: number) => 0.3 - 0.75 * Math.pow((1 - Math.cos(a)) * 0.5, 1.4);
  const cap = sheet(N, 7, (u, v, o) => {
    const a = u * Math.PI * 2, e = THREE.MathUtils.lerp(edge(a), Math.PI / 2 - 0.02, Math.pow(v, 0.85));
    fit.headPoint(V(Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e)), 0.007 + 0.004 * v, o);
  }, true);
  b.add(thicken(cap, 0.003), new THREE.Matrix4(), SURF.cloth, { bone });
  // Knot at the back and two short tails.
  const knot = fit.headPoint(V(0, Math.sin(-0.3), -1), 0.012);
  b.add(new THREE.SphereGeometry(0.022, 8, 6), M(knot.x, knot.y, knot.z - 0.008, 0, 0, 0, 1.2, 0.9, 0.9), SURF.cloth, { bone });
  for (const s of [-1, 1]) {
    const tail = sheet(2, 6, (u, v, o) => o.set(knot.x + s * (0.012 + v * 0.03) + (u - 0.5) * (0.04 - v * 0.015), knot.y - v * 0.11, knot.z - 0.02 - v * 0.03 * (1 - v)));
    b.add(thicken(tail, 0.003), new THREE.Matrix4(), SURF.cloth, { bone });
  }
}

function eyepatch(b: GeoBuilder, fit: BodyFit, bone: number) {
  const e = fit.eyeR, c = fit.headCenter;
  const dir = e.clone().sub(c).normalize();
  const patch = sheet(10, 4, (u, v, o) => {
    const a = u * Math.PI * 2, r = v;
    const d = dir.clone().add(V(Math.cos(a) * r * 0.2, Math.sin(a) * r * 0.17, 0)).normalize();
    fit.headPoint(d, 0.008 - r * r * 0.004, o);
  }, true);
  b.add(thicken(patch, 0.003), new THREE.Matrix4(), SURF.leatherDark, { bone });
  const patchAz = Math.atan2(dir.x, dir.z), patchEl = Math.asin(dir.y);
  const strap = headRing(fit, 40, (a) => patchEl + 0.55 * (1 - Math.cos(a - patchAz)) * 0.5, 0.005);
  const out = strap.map((p) => p.clone().sub(c).normalize());
  const up = strap.map((p, i) => { const t = strap[(i + 1) % strap.length].clone().sub(p); return t.cross(out[i]).normalize(); });
  b.add(band(strap, out, up, 0.008, 0.002, true), new THREE.Matrix4(), SURF.leatherDark, { bone });
}

// ---------------------------------------------------------------- waist and torso

/** Points around the torso at height y following the widest surface of a band, pushed out by `off`. */
function waistRing(fit: BodyFit, n: number, y: number, half: number, off: number) {
  const pts: THREE.Vector3[] = [], outs: THREE.Vector3[] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2, r = fit.bandRadius(a, y - half, y + half) + off;
    pts.push(V(Math.sin(a) * r, y, Math.cos(a) * r + fit.torsoZ));
    outs.push(V(Math.sin(a), 0, Math.cos(a)));
  }
  return { pts, outs, ups: pts.map(() => V(0, 1, 0)) };
}

function belt(b: GeoBuilder, fit: BodyFit, y: number, off: number, k = 1) {
  const w = waistRing(fit, 32, y, 0.03 * k, off);
  b.add(band(w.pts, w.outs, w.ups, 0.045 * k, 0.007, true), new THREE.Matrix4(), SURF.leather);
  const f = w.pts[0];
  if (k > 1) { b.add(new THREE.BoxGeometry(0.1, 0.085, 0.008), M(f.x, f.y, f.z + 0.008), SURF.brass); b.add(new THREE.BoxGeometry(0.07, 0.058, 0.01), M(f.x, f.y, f.z + 0.011), SURF.leatherDark); return; }
  // Buckle: a brass frame and the tongue.
  const frame = new THREE.Shape();
  frame.moveTo(-0.032, -0.027); frame.lineTo(0.032, -0.027); frame.lineTo(0.032, 0.027); frame.lineTo(-0.032, 0.027); frame.lineTo(-0.032, -0.027);
  const hole = new THREE.Path();
  hole.moveTo(-0.022, -0.017); hole.lineTo(-0.022, 0.017); hole.lineTo(0.022, 0.017); hole.lineTo(0.022, -0.017); hole.lineTo(-0.022, -0.017);
  frame.holes.push(hole);
  b.add(slab(frame, 0.004, 0.002), M(f.x, f.y, f.z + 0.01), SURF.brass);
  b.add(new THREE.BoxGeometry(0.046, 0.035, 0.004), M(f.x, f.y, f.z + 0.005), SURF.leatherDark);
}

function sash(b: GeoBuilder, fit: BodyFit, y: number) {
  const w = waistRing(fit, 48, y - 0.01, 0.06, 0.008);
  // Soft folds: the sash bunches a little all the way round.
  w.pts.forEach((p, i) => p.addScaledVector(w.outs[i], 0.0035 * Math.sin(i * 2.1) + 0.002 * Math.sin(i * 5.3)));
  b.add(band(w.pts, w.outs, w.ups, 0.1, 0.006, true), new THREE.Matrix4(), SURF.cloth);
  // Knot on the left hip and two tails down the thigh.
  const a = 1.75, k = fit.torsoPoint(a, y, 0.03);
  b.add(new THREE.SphereGeometry(0.035, 8, 6), M(k.x, k.y, k.z, 0, a, 0, 1, 0.8, 0.7), SURF.cloth);
  for (const [da, len] of [[-0.16, 0.2], [0.12, 0.15]]) {
    const pts: THREE.Vector3[] = [], outs: THREE.Vector3[] = [], ups: THREE.Vector3[] = [];
    for (let i = 0; i <= 8; i++) {
      const t = i / 8, yy = y - 0.02 - t * len, aa = a + da * (0.3 + t);
      const p = fit.torsoPoint(aa, yy, 0.02 + t * 0.012);
      pts.push(p); outs.push(V(Math.sin(aa), 0, Math.cos(aa))); ups.push(V(Math.cos(aa), 0, -Math.sin(aa)));
    }
    b.add(band(pts, outs, ups, 0.05, 0.004, false), new THREE.Matrix4(), SURF.cloth);
  }
}

// ---------------------------------------------------------------- pirate finery

/** Waistcoat: two front panels that wrap round to the back, a V-neck opening up towards the chest, and buttons. */
function vest(b: GeoBuilder, fit: BodyFit, y: number, color: number, trim: boolean) {
  const N = 22, R = 9, bottom = y - 0.07, S = { color, rough: 0.62 };
  // Lower at the armpits than at the chest and back, so the arms never pass through it.
  const top = (a: number) => y + 0.4 - 0.13 * Math.pow(Math.abs(Math.sin(a)), 2);
  const open = (v: number) => 0.06 + 0.26 * Math.pow(v, 1.6);
  for (const side of [1, -1]) {
    const panel = sheet(N, R, (u, v, o) => {
      const a = side * THREE.MathUtils.lerp(open(v), Math.PI, u);
      const yy = THREE.MathUtils.lerp(bottom, top(a), v);
      const r = fit.bandRadius(a, yy - 0.02, yy + 0.02) + 0.011 + (1 - v) * 0.006;
      o.set(Math.sin(a) * r, yy, Math.cos(a) * r + fit.torsoZ);
    });
    if (side < 0) {
      const idx = panel.getIndex()!;
      for (let i = 0; i < idx.count; i += 3) { const t = idx.getX(i); idx.setX(i, idx.getX(i + 1)); idx.setX(i + 1, t); }
      panel.computeVertexNormals();
    }
    b.add(thicken(panel, 0.005), new THREE.Matrix4(), S);
    // Front edge: gold lace on a captain's, a darker piping on a sailor's.
    const edge: THREE.Vector3[] = [];
    for (let j = 0; j <= R; j++) {
      const v = j / R, a = side * open(v), yy = THREE.MathUtils.lerp(bottom, top(a), v);
      edge.push(fit.torsoPoint(a, yy, 0.0175 + (1 - v) * 0.006));
    }
    b.add(tube(edge, trim ? 0.0045 : 0.003, false, 5, R * 3), new THREE.Matrix4(), trim ? SURF.gold : SURF.leatherDark);
  }
  // Buttons on the left edge.
  for (let i = 0; i < 5; i++) {
    const v = 0.08 + i * 0.16, a = open(v) + 0.03, yy = THREE.MathUtils.lerp(bottom, top(a), v);
    const p = fit.torsoPoint(a, yy, 0.019 + (1 - v) * 0.006);
    b.add(new THREE.SphereGeometry(0.008, 8, 6), M(p.x, p.y, p.z, 0, 0, 0, 1, 1, 0.6), trim ? SURF.gold : SURF.brass);
  }
}

/** Lace at the throat: three falling ruffles. */
function cravat(b: GeoBuilder, fit: BodyFit, y: number) {
  // A jabot: a small knot under the chin, then overlapping ruffles that widen as they fall.
  const knot = fit.torsoPoint(0, y + 0.5, 0.012);
  b.add(new THREE.SphereGeometry(0.02, 10, 8), M(knot.x, knot.y, knot.z, 0, 0, 0, 1.3, 0.9, 0.8), SURF.white);
  for (let i = 0; i < 4; i++) {
    const yy = y + 0.475 - i * 0.03, p = fit.torsoPoint(0, yy, 0.01 + i * 0.003);
    const w = 0.024 + i * 0.007;
    b.add(new THREE.ConeGeometry(w, 0.05, 12, 1, true), M(p.x, p.y - 0.01, p.z, -0.35, 0, 0, 1.25, 1, 0.55), SURF.white);
  }
}

/** Sword strap: right shoulder, across the chest and back, to the left hip. */
function baldric(b: GeoBuilder, fit: BodyFit, y: number) {
  const top = 1.45 + (y - 1.0) * 0.6;
  // Angles run continuously: up the back from the left hip, over the right shoulder (3PI/2), down the front to the left hip.
  const path: [number, number][] = [[Math.PI - 0.75, y + 0.02], [Math.PI + 0.75, top - 0.1], [1.5 * Math.PI, top], [2 * Math.PI - 0.75, top - 0.1], [2 * Math.PI + 0.75, y + 0.02]];
  const curve = new THREE.CatmullRomCurve3(path.map(([a, yy]) => V(a, yy, 0)));
  const pts: THREE.Vector3[] = [], outs: THREE.Vector3[] = [], ups: THREE.Vector3[] = [];
  const n = 40;
  for (let i = 0; i <= n; i++) {
    const q = curve.getPoint(i / n);
    pts.push(fit.torsoPoint(q.x, q.y, 0.024)); outs.push(V(Math.sin(q.x), 0, Math.cos(q.x)));
  }
  for (let i = 0; i <= n; i++) ups.push(pts[Math.min(n, i + 1)].clone().sub(pts[Math.max(0, i - 1)]).normalize().cross(outs[i]).normalize());
  b.add(band(pts, outs, ups, 0.065, 0.006, false), new THREE.Matrix4(), SURF.leather);
  const c = curve.getPoint(0.72), p = fit.torsoPoint(c.x, c.y, 0.032);
  b.add(new THREE.BoxGeometry(0.06, 0.07, 0.008), M(p.x, p.y, p.z, 0, c.x, 0.5), SURF.brass);
}

/** Gold buttons down both edges of the coat front, above the belt. */
function coatButtons(b: GeoBuilder, fit: BodyFit, y: number) {
  for (const s of [1, -1]) for (let i = 0; i < 4; i++) {
    const p = fit.torsoPoint(s * 0.42, y + 0.08 + i * 0.075, 0.016);
    b.add(new THREE.SphereGeometry(0.009, 8, 6), M(p.x, p.y, p.z, 0, 0, 0, 1, 1, 0.6), SURF.gold);
  }
}

function earrings(b: GeoBuilder, fit: BodyFit, bone: number, n: 1 | 2) {
  for (const s of n === 2 ? [1, -1] : [1]) {
    const p = fit.headPoint(V(s, -0.55, -0.12), -0.004);
    b.add(new THREE.TorusGeometry(0.013, 0.0022, 6, 16), M(p.x + s * 0.004, p.y - 0.018, p.z, 0, Math.PI / 2, 0), SURF.gold, { bone });
  }
}

function crossBelts(b: GeoBuilder, fit: BodyFit, y: number) {
  const top = 1.45 + (y - 1.0) * 0.6;
  for (const s of [1, -1]) {
    // Over one shoulder, across the chest and back, down to the opposite hip.
    const path: [number, number][] = [[Math.PI + s * 0.75, y + 0.04], [Math.PI + s * 1.15, top - 0.1], [s * Math.PI / 2, top], [s * 1.15, top - 0.1], [-s * 0.75, y + 0.04]];
    const curve = new THREE.CatmullRomCurve3(path.map(([a, yy]) => V(a, yy, 0)));
    const pts: THREE.Vector3[] = [], outs: THREE.Vector3[] = [], ups: THREE.Vector3[] = [];
    const n = 40;
    for (let i = 0; i <= n; i++) {
      const q = curve.getPoint(i / n), a = q.x, yy = q.y;
      const p = fit.torsoPoint(a, yy, 0.008 + 0.004 * s);
      pts.push(p); outs.push(V(Math.sin(a), 0, Math.cos(a)));
    }
    for (let i = 0; i <= n; i++) {
      const t = pts[Math.min(n, i + 1)].clone().sub(pts[Math.max(0, i - 1)]).normalize();
      ups.push(t.cross(outs[i]).normalize());
    }
    b.add(band(pts, outs, ups, 0.045, 0.004, false), new THREE.Matrix4(), SURF.leatherWhite);
  }
  const chest = fit.torsoPoint(0, y + 0.2, 0.018);
  b.add(new THREE.CylinderGeometry(0.024, 0.024, 0.005, 16), M(chest.x, chest.y, chest.z, Math.PI / 2), SURF.brass);
}

function epaulettes(b: GeoBuilder, fit: BodyFit) {
  for (const s of [1, -1]) {
    const a = s * Math.PI / 2, p = fit.torsoPoint(a, 1.47, 0.0);
    p.y = Math.max(p.y, 1.43);
    b.add(new THREE.CylinderGeometry(0.055, 0.06, 0.012, 20), M(p.x - s * 0.02, p.y + 0.02, p.z, 0, 0, -s * 0.28, 1, 1, 0.8), SURF.gold);
    for (let i = 0; i < 10; i++) {
      const t = (i / 9 - 0.5) * 2.4, fx = p.x - s * 0.02 + s * 0.055 * Math.cos(t * 0.6) * 0.9, fz = p.z + 0.05 * Math.sin(t);
      b.add(new THREE.CylinderGeometry(0.004, 0.004, 0.05, 5), M(fx + s * 0.01, p.y - 0.008, fz, 0, 0, -s * 0.25), SURF.gold);
    }
  }
}

function coatSkirt(b: GeoBuilder, fit: BodyFit, y: number, trim: boolean) {
  const bottom = 0.5, open = 0.42, vent = 0.04, N = 40, R = 10;
  for (const side of [1, -1]) {
    // One panel per side, from the front opening round to the back vent.
    const a0 = side * open, a1 = side * (Math.PI - vent);
    const panel = sheet(N, R, (u, v, o) => {
      const a = THREE.MathUtils.lerp(a0, a1, u), yy = THREE.MathUtils.lerp(y + 0.02, bottom, v);
      // Never inside the body above this height, then flaring out.
      let r = 0;
      for (let k = 0; k <= 6; k++) r = Math.max(r, fit.torsoRadius(a, THREE.MathUtils.lerp(yy, y, k / 6)));
      r += 0.018 + Math.pow(v, 1.3) * 0.09 * (0.6 + 0.4 * Math.abs(Math.sin(a)));
      // Pleats that open up towards the hem, deeper at the back where a long coat gathers.
      r += Math.pow(v, 1.2) * (0.008 + 0.01 * Math.abs(Math.cos(a))) * Math.sin(a * 11 + side * 0.7);
      o.set(Math.sin(a) * r, yy, Math.cos(a) * r + fit.torsoZ);
    });
    if (side < 0) {
      const idx = panel.getIndex()!;
      for (let i = 0; i < idx.count; i += 3) { const t = idx.getX(i); idx.setX(i, idx.getX(i + 1)); idx.setX(i + 1, t); }
      panel.computeVertexNormals();
    }
    b.add(thicken(panel, 0.006), new THREE.Matrix4(), { color: 0xd8d8d8, rough: 0.85, dye: 0 });
    if (trim) {
      const hem: THREE.Vector3[] = [];
      for (let i = 0; i <= N; i++) {
        const a = THREE.MathUtils.lerp(a0, a1, i / N);
        let r = 0;
        for (let k = 0; k <= 6; k++) r = Math.max(r, fit.torsoRadius(a, THREE.MathUtils.lerp(bottom, y, k / 6)));
        r += 0.018 + 0.09 * (0.6 + 0.4 * Math.abs(Math.sin(a))) + 0.002;
        hem.push(V(Math.sin(a) * r, bottom + 0.008, Math.cos(a) * r + fit.torsoZ));
      }
      b.add(tube(hem, 0.005, false, 5, N * 2), new THREE.Matrix4(), SURF.gold);
    }
  }
}

function scabbard(b: GeoBuilder, fit: BodyFit, y: number, bone: number) {
  const a = 2.05, p = fit.torsoPoint(a, y - 0.02, 0.045);
  // Hangs from the belt on the left hip, tilted well back so the stride clears it.
  const m = M(p.x, p.y, p.z, -0.85, a, 0.18);
  const sheath = lathe([[0.0, -0.66], [0.012, -0.64], [0.02, -0.5], [0.024, -0.2], [0.024, 0.0], [0.0, 0.0]], 10, 1.5, 0.55);
  b.add(sheath, m, SURF.leatherDark, { bone });
  b.add(new THREE.CylinderGeometry(0.027, 0.027, 0.03, 10), m.clone().multiply(M(0, -0.015, 0, 0, 0, 0, 1.5, 1, 0.6)), SURF.brass, { bone });
  b.add(new THREE.ConeGeometry(0.016, 0.05, 10), m.clone().multiply(M(0, -0.655, 0, Math.PI, 0, 0, 1.4, 1, 0.6)), SURF.brass, { bone });
  // The hilt shows above the scabbard only while the sword is sheathed.
  cutlass(b, m.clone().multiply(M(0, 0.09, 0, 0, Math.PI / 2, 0)), { bone, slot: GearSlot.swordHip, hiltOnly: true });
}

function holster(b: GeoBuilder, fit: BodyFit, y: number, bone: number) {
  const a = -1.75, p = fit.torsoPoint(a, y - 0.06, 0.028);
  const m = M(p.x, p.y, p.z, 0.15, a, 0);
  const shape = new THREE.Shape();
  shape.moveTo(-0.04, 0.05); shape.lineTo(0.04, 0.05); shape.lineTo(0.03, -0.12); shape.quadraticCurveTo(0, -0.15, -0.03, -0.12); shape.lineTo(-0.04, 0.05);
  b.add(slab(shape, 0.03, 0.006), m, SURF.leather, { bone });
  b.add(new THREE.BoxGeometry(0.02, 0.05, 0.036), m.clone().multiply(M(0, 0.05, 0)), SURF.leatherDark, { bone });
  // Pistol in the holster: butt up, barrel down.
  flintlock(b, m.clone().multiply(M(0, 0.03, 0.0, 0, Math.PI / 2, Math.PI / 2 + 0.2)).multiply(M(-0.09, -0.03, 0)), { bone, slot: GearSlot.pistolHip });
}

// ---------------------------------------------------------------- hand-held

interface Put { bone: number; slot: number; hiltOnly?: boolean }

export function cutlass(b: GeoBuilder, m: THREE.Matrix4, o: Put) {
  const at = (x: number, y: number, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx) => m.clone().multiply(M(x, y, z, rx, ry, rz, sx, sy, sz));
  // Grip with wire wrap (ridged lathe), brass pommel, shell guard and knuckle bow.
  const ridges: [number, number][] = [[0, -0.058]];
  for (let i = 0; i <= 12; i++) ridges.push([0.0125 + (i % 2) * 0.0015, -0.055 + i * 0.0095]);
  ridges.push([0, 0.062]);
  b.add(lathe(ridges, 10, 1.15, 0.9), at(0, 0), SURF.woodDark, o);
  b.add(new THREE.SphereGeometry(0.016, 8, 6), at(0, -0.066, 0, 0, 0, 0, 1, 0.8, 1), SURF.brass, o);
  const shell = sheet(10, 3, (u, v, p) => {
    const a = (u - 0.5) * Math.PI * 1.3, r = 0.018 + v * 0.03;
    p.set(Math.cos(a) * r * 1.2 + 0.008, 0.062 + v * 0.008 - v * v * 0.02, Math.sin(a) * r * 0.75);
  });
  b.add(thicken(shell, 0.003), at(0, 0), SURF.brass, o);
  b.add(tube([V(0.05, 0.06, 0), V(0.062, 0.02, 0), V(0.055, -0.03, 0), V(0.03, -0.06, 0), V(0.012, -0.066, 0)], 0.0045, false, 6, 20), at(0, 0), SURF.brass, o);
  b.add(new THREE.SphereGeometry(0.012, 8, 6), at(-0.028, 0.063, 0, 0, 0, 0, 1.3, 0.6, 0.8), SURF.brass, o);
  if (o.hiltOnly) return;
  // Curved broad blade with a clipped point; the edge faces forward (+X, past the knuckles).
  const L = 0.66, y0 = 0.068, shape = new THREE.Shape(), steps = 14;
  const centre = (t: number) => -0.03 * t * t, width = (t: number) => 0.036 + 0.012 * Math.sin(t * Math.PI * 0.8);
  shape.moveTo(centre(0) - width(0) / 2, y0);
  for (let i = 1; i <= steps; i++) { const t = (i / steps) * 0.92; shape.lineTo(centre(t) - width(t) / 2, y0 + t * L); }
  shape.lineTo(centre(1) - 0.006, y0 + L);
  for (let i = steps; i >= 0; i--) { const t = (i / steps) * 0.92, tip = i === steps ? 0.012 : 0; shape.lineTo(centre(t) + width(t) / 2 - tip, y0 + t * L); }
  b.add(slab(shape, 0.0025, 0.0014, 2), at(0, 0), SURF.steel, o);
  // Fuller (a dark groove) along the back of the blade.
  b.add(new THREE.BoxGeometry(0.006, L * 0.6, 0.0052), at(-0.01, y0 + L * 0.32, 0, 0, 0, 0.03), SURF.iron, o);
}

export function flintlock(b: GeoBuilder, m: THREE.Matrix4, o: Put) {
  const at = (x: number, y: number, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx) => m.clone().multiply(M(x, y, z, rx, ry, rz, sx, sy, sz));
  // Stock: grip curving down and back, forestock under the barrel.
  const stock = new THREE.Shape();
  stock.moveTo(-0.03, -0.075);
  stock.quadraticCurveTo(-0.005, -0.09, 0.018, -0.07);
  stock.lineTo(0.022, 0.03);
  stock.lineTo(0.24, 0.045);
  stock.lineTo(0.24, 0.062);
  stock.lineTo(-0.012, 0.07);
  stock.quadraticCurveTo(-0.03, 0.06, -0.022, 0.03);
  stock.lineTo(-0.03, -0.075);
  b.add(slab(stock, 0.024, 0.005), at(0, 0), SURF.wood, o);
  b.add(new THREE.SphereGeometry(0.02, 8, 6), at(-0.008, -0.078, 0, 0, 0, 0.4, 1.35, 0.7, 0.9), SURF.brass, o);
  // Barrel with muzzle ring and breech.
  b.add(new THREE.CylinderGeometry(0.009, 0.011, 0.3, 10), at(0.15, 0.067, 0, 0, 0, -Math.PI / 2), SURF.iron, o);
  b.add(new THREE.CylinderGeometry(0.0125, 0.0125, 0.012, 14), at(0.296, 0.067, 0, 0, 0, -Math.PI / 2), SURF.brass, o);
  b.add(new THREE.CylinderGeometry(0.0125, 0.0125, 0.03, 14), at(0.02, 0.066, 0, 0, 0, -Math.PI / 2), SURF.brass, o);
  // Lock plate, hammer, frizzen, trigger guard and trigger.
  b.add(new THREE.BoxGeometry(0.06, 0.02, 0.004), at(0.035, 0.05, 0.014), SURF.iron, o);
  b.add(new THREE.BoxGeometry(0.008, 0.03, 0.006), at(0.012, 0.075, 0.014, 0, 0, 0.5), SURF.iron, o);
  b.add(new THREE.BoxGeometry(0.006, 0.022, 0.008), at(0.045, 0.078, 0.012, 0, 0, -0.2), SURF.iron, o);
  b.add(new THREE.TorusGeometry(0.02, 0.0025, 5, 14, Math.PI * 1.1), at(0.045, 0.028, 0, 0, 0, Math.PI * 0.95), SURF.brass, o);
  b.add(new THREE.BoxGeometry(0.004, 0.018, 0.004), at(0.04, 0.03, 0, 0, 0, 0.3), SURF.iron, o);
}

export function shovel(b: GeoBuilder, m: THREE.Matrix4, o: { bone: number; slot: number }) {
  const at = (x: number, y: number, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx) => m.clone().multiply(M(x, y, z, rx, ry, rz, sx, sy, sz));
  // The shaft runs from the socket right up into the D-grip.
  b.add(new THREE.CylinderGeometry(0.016, 0.018, 0.91, 8), at(0, -0.005), SURF.woodLight, o);
  // D-grip at the top.
  b.add(tube([V(0, 0.44, 0), V(-0.045, 0.5, 0), V(-0.04, 0.58, 0), V(0, 0.6, 0), V(0.04, 0.58, 0), V(0.045, 0.5, 0), V(0, 0.44, 0)], 0.011, false, 6, 24), at(0, 0), SURF.woodLight, o);
  // Iron socket and a dished blade.
  b.add(new THREE.CylinderGeometry(0.02, 0.028, 0.12, 10), at(0, -0.5), SURF.iron, o);
  const blade = sheet(10, 8, (u, v, p) => {
    const x = (u - 0.5) * 0.24 * (1 - 0.25 * v * v), y = -0.55 - v * 0.27 - (v > 0.8 ? (v - 0.8) * 0.15 * (1 - Math.abs(u - 0.5) * 2) : 0);
    p.set(x, y, 0.03 * Math.pow(Math.abs(u - 0.5) * 2, 2) - 0.01);
  });
  b.add(thicken(blade, 0.004), at(0, 0), SURF.iron, o);
}

export function lantern(b: GeoBuilder, m: THREE.Matrix4, o: { bone: number; slot: number }) {
  // Hangs from the fist by its ring; modelled hanging along -X of the grip frame (towards the floor when the arm is down).
  const at = (x: number, y: number, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx) => m.clone().multiply(M(x, y, z, rx, ry, rz, sx, sy, sz)).multiply(M(0, 0, 0, 0, 0, Math.PI / 2));
  b.add(new THREE.TorusGeometry(0.03, 0.004, 6, 16), at(0, 0, 0, 0, Math.PI / 2, 0), SURF.brass, o);
  b.add(new THREE.ConeGeometry(0.06, 0.05, 8), at(0, -0.055), SURF.brass, o);
  b.add(new THREE.CylinderGeometry(0.045, 0.045, 0.13, 8, 1, true), at(0, -0.145), SURF.glass, o);
  b.add(new THREE.CylinderGeometry(0.02, 0.02, 0.06, 8), at(0, -0.15), { color: 0xfff0c0, rough: 0.3, glow: 2 }, o);
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    b.add(new THREE.CylinderGeometry(0.005, 0.005, 0.14, 5), at(Math.cos(a) * 0.05, -0.145, Math.sin(a) * 0.05), SURF.brass, o);
  }
  b.add(new THREE.CylinderGeometry(0.058, 0.062, 0.02, 8), at(0, -0.22), SURF.brass, o);
}

export function powderBomb(b: GeoBuilder, m: THREE.Matrix4, o: { bone: number; slot: number }) {
  b.add(new THREE.SphereGeometry(0.055, 16, 12), m, SURF.black, o);
  b.add(new THREE.CylinderGeometry(0.018, 0.02, 0.02, 10), m.clone().multiply(M(0, 0.06, 0)), SURF.iron, o);
  b.add(tube([V(0, 0.07, 0), V(0.01, 0.09, 0.005), V(0.02, 0.1, 0)], 0.003, false, 4, 8), m, SURF.white, o);
}

/** Dropped / held-alone props reuse the same builders without a skeleton. */
export function propGeometry(kind: 'cutlass' | 'flintlock' | 'shovel' | 'lantern' | 'bomb') {
  const b = new GeoBuilder(), m = new THREE.Matrix4(), o = { bone: 0, slot: 0 };
  if (kind === 'cutlass') cutlass(b, m, o);
  else if (kind === 'flintlock') flintlock(b, m, o);
  else if (kind === 'shovel') shovel(b, m, o);
  else if (kind === 'lantern') lantern(b, m, o);
  else powderBomb(b, m, o);
  return b.build();
}

export type { Surface };
