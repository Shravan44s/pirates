/**
 * Masts, yards, tops, bowsprit, standing + running rigging, sails and flags for one ship design.
 * Written into `Parts` buckets (wood = spars + rope, sail, flag); merged per ship by the model.
 *
 * Sail vertices carry: furl (furled position), billow (belly offset at full fill), bnrm (belly normal),
 * sailInfo (tier 1..3 = which sail level sets it, kind 0 square / 1 fore-and-aft).
 * Tiers: 1 = topsails + main fore-and-aft + staysail (battle sail), 2 = topgallants + jibs, 3 = courses + spanker.
 */
import * as THREE from 'three/webgpu';
import type { ShipDesign } from './design';
import type { Livery } from './design';
import type { HullShape } from './hull';
import { Parts, v3 } from './geo';

export interface MastInfo { index: number; z: number; foot: number; top: number; r0: number; lowerHead: number; topHead: number }
export interface RigInfo {
  masts: MastInfo[];
  /** Bowsprit tip. */
  bowTip: THREE.Vector3;
}

interface SailGrid { nx: number; ny: number }
const LEVELS: { grid: SailGrid; sparSeg: number; ropes: 'all' | 'stays' | 'none' }[] = [
  { grid: { nx: 12, ny: 10 }, sparSeg: 10, ropes: 'all' },
  { grid: { nx: 6, ny: 4 }, sparSeg: 6, ropes: 'stays' },
  { grid: { nx: 2, ny: 2 }, sparSeg: 4, ropes: 'none' },
];

export interface RigTargets { wood: Parts; sail: Parts; flag: Parts | null }

/** Add a sail grid. `at(u, v)` is the set position; `furlAt(u, v)` the furled one; `belly(u, v)` the belly depth (m, along `dir`). */
function addSail(
  parts: Parts, g: SailGrid, at: (u: number, v: number, o: THREE.Vector3) => void, furlAt: (u: number, v: number, o: THREE.Vector3) => void,
  belly: (u: number, v: number) => number, dir: THREE.Vector3, tier: number, kind: number, rig: readonly [number, number, number, number], uvX: [number, number],
) {
  const nx = g.nx, ny = g.ny;
  const pos: number[] = [], bpos: number[] = [], furl: number[] = [], bil: number[] = [], uv: number[] = [], idx: number[] = [];
  const p = new THREE.Vector3();
  for (let j = 0; j <= ny; j++) {
    for (let i = 0; i <= nx; i++) {
      const u = i / nx, v = j / ny;
      at(u, v, p);
      pos.push(p.x, p.y, p.z);
      const b = belly(u, v);
      bpos.push(p.x + dir.x * b, p.y + dir.y * b, p.z + dir.z * b);
      bil.push(dir.x * b, dir.y * b, dir.z * b);
      furlAt(u, v, p);
      furl.push(p.x, p.y, p.z);
      uv.push(uvX[0] + u * (uvX[1] - uvX[0]), 1 - v);
    }
  }
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const a = j * (nx + 1) + i, b = a + 1, c = a + nx + 1, d = c + 1;
    idx.push(a, c, b, b, c, d);
  }
  // Normals of the flat and of the full-belly shapes, oriented so the flat normal points along `dir`.
  const flat = normalsOf(pos, idx), full = normalsOf(bpos, idx);
  const flip = flat[0] * dir.x + flat[1] * dir.y + flat[2] * dir.z < 0 ? -1 : 1;
  for (let i = 0; i < flat.length; i++) { flat[i] *= flip; full[i] *= flip; }
  const n = pos.length / 3;
  const info: number[] = [];
  for (let i = 0; i < n; i++) info.push(tier, kind);
  parts.addRaw(pos, flat, uv, idx, null, { rig, extra: { furl, billow: bil, bnrm: Array.from(full), sailInfo: info } });
}

function normalsOf(pos: number[], idx: number[]) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  const out = Array.from(g.attributes.normal.array as Float32Array);
  g.dispose();
  return out;
}

export function buildRig(d: ShipDesign, shape: HullShape, lv: Livery, t: RigTargets, level: 0 | 1 | 2, emblem: boolean): RigInfo {
  const L = d.L, B = d.B;
  const lod = LEVELS[level];
  const seg = lod.sparSeg;
  const spar = { color: lv.spar, rough: 0.7, grain: 0.8 };
  const iron = { color: 0x1a1a1a, rough: 0.5, metal: 0.6, grain: 0 };
  const rope = { color: lv.rope, rough: 0.95, grain: 0 };
  const W = t.wood;
  const r0base = 0.011 * L + 0.1;
  const masts: MastInfo[] = [];
  const mainIdx = d.masts.reduce((bi, m, i, a) => (m.top > a[bi].top ? i : bi), 0);
  const sternZ = -L / 2;
  const sheerAt = (z: number) => shape.sheerY(z);

  d.masts.forEach((md, mi) => {
    const index = mi + 1;
    const z = md.z;
    const foot = shape.deckY(z);
    const H = md.top - foot;
    const r0 = r0base * (0.75 + 0.25 * md.yard);
    const lowerHead = foot + 0.47 * H, topHead = foot + 0.75 * H;
    masts.push({ index, z, foot, top: md.top, r0, lowerHead, topHead });
    const rigM = [index, 0, z, foot] as const;
    const rigY = [index, 1, z, foot] as const;
    const rigB = [index, 2, z, foot] as const;
    const ms = { ...spar, rig: rigM };
    // Lower mast, topmast, topgallant with doublings and caps.
    W.spar(v3(0, foot - 0.5, z), v3(0, lowerHead + 0.4, z), r0, r0 * 0.82, seg, ms);
    W.spar(v3(0, lowerHead - 0.9, z - r0 * 1.5), v3(0, topHead + 0.3, z - r0 * 1.5), r0 * 0.6, r0 * 0.45, seg, ms);
    W.spar(v3(0, topHead - 0.6, z - r0 * 2.4), v3(0, md.top, z - r0 * 2.4), r0 * 0.36, r0 * 0.2, Math.max(4, seg - 3), ms);
    if (level < 2) {
      W.box(0, lowerHead + 0.45, z - r0 * 0.7, r0 * 2.2, 0.3, r0 * 3.6, { ...spar, color: 0x2a2018, rig: rigM });
      // Fighting top + crosstrees.
      const tw = Math.max(1.6, B * 0.34), td = Math.max(1.2, B * 0.24);
      W.box(0, lowerHead - 0.2, z - r0 * 0.6, tw, 0.18, td, { ...spar, rig: rigM });
      if (level === 0) W.box(0, lowerHead - 0.02, z - r0 * 0.6 - td / 2 + 0.05, tw, 0.3, 0.08, { ...spar, rig: rigM });
      W.box(0, topHead - 0.35, z - r0 * 1.5, tw * 0.55, 0.12, 0.14, { ...spar, rig: rigM });
      W.box(0, topHead - 0.35, z - r0 * 1.5, 0.14, 0.12, td * 0.6, { ...spar, rig: rigM });
      W.spar(v3(0, md.top, z - r0 * 2.4), v3(0, md.top + 0.18, z - r0 * 2.4), r0 * 0.5, r0 * 0.5, 8, { ...spar, rig: rigM }, true);
      if (level === 0) W.spar(v3(0, foot - 0.02, z), v3(0, foot + 0.35, z), r0 * 1.5, r0 * 1.25, 10, { ...spar, rig: rigM }, true);
    }

    // Square sails. Yard heights above the foot, top sail first.
    const yardDefs = [
      { k: 'tg', y: foot + 0.91 * H, half: B * 0.58 * md.yard, tier: 2 },
      { k: 'top', y: foot + 0.69 * H, half: B * 0.84 * md.yard, tier: 1 },
      { k: 'course', y: foot + 0.44 * H, half: B * 1.06 * md.yard, tier: 3 },
    ];
    let sails: string[] = [];
    if (md.square === 3) sails = ['tg', 'top', 'course'];
    else if (md.square === 2) sails = md.gaff ? ['tg', 'top'] : ['top', 'course'];
    else if (md.square === 1) sails = ['top'];
    const yz = z + r0 + 0.25;
    if (md.square > 0) {
      for (const yd of yardDefs) {
        const has = sails.includes(yd.k) || (yd.k === 'course' && md.square > 0);
        if (!has) continue;
        const yr = Math.max(0.08, r0 * 0.38);
        const ys = { ...spar, rig: rigY };
        W.spar(v3(0, yd.y, yz), v3(yd.half, yd.y, yz), yr, yr * 0.45, Math.max(4, seg - 4), ys);
        W.spar(v3(0, yd.y, yz), v3(-yd.half, yd.y, yz), yr, yr * 0.45, Math.max(4, seg - 4), ys);
        if (lod.ropes === 'all') {
          // Lifts (yardarm to masthead) and a sagging footrope under the yard.
          const headY = yd.k === 'course' ? lowerHead : yd.k === 'top' ? topHead : md.top - 0.3;
          for (const s of [1, -1]) {
            W.rope(v3(s * yd.half * 0.96, yd.y, yz), v3(0, headY, z), 0.03, { ...rope, rig: rigY });
            W.sagRope(v3(s * 0.4, yd.y - 0.2, yz + 0.15), v3(s * yd.half * 0.95, yd.y - 0.15, yz + 0.15), 0.35, 0.025, { ...rope, rig: rigY }, 3);
          }
        }
      }
      sails.forEach((k) => {
        const yi = yardDefs.findIndex((y) => y.k === k);
        const top = yardDefs[yi];
        const below = yardDefs[yi + 1];
        const yTop = top.y - 0.25;
        const yBot = below ? below.y + 0.35 : foot + d.bulwark + 1.6;
        const wTop = top.half * 1.9, wBot = below ? below.half * 1.92 : top.half * 2.05;
        const h = yTop - yBot;
        const depth = 0.21 * (wTop + wBot) / 2;
        const isEmblem = emblem && mi === mainIdx && (k === 'course' || (k === 'top' && md.square === 1));
        addSail(t.sail, lod.grid,
          (u, v, o) => o.set((u - 0.5) * THREE.MathUtils.lerp(wTop, wBot, v), yTop - v * h + Math.sin(u * Math.PI) * v * v * 0.05 * h, yz + 0.15),
          (u, v, o) => {
            const a = v * Math.PI * 4.6 + u * 3;
            const r = 0.13 + 0.07 * Math.sin(u * 23 + v * 5);
            o.set((u - 0.5) * wTop * 0.94, yTop + 0.05 + Math.cos(a) * r, yz + 0.3 + Math.sin(a) * r);
          },
          (u, v) => depth * Math.pow(Math.sin(u * Math.PI), 0.8) * Math.pow(v, 0.55) * (1 - 0.3 * v),
          new THREE.Vector3(0, 0, 1), top.tier, 0, rigY, isEmblem ? [0.5, 1] : [0, 0.5]);
      });
    }

    // Gaff sail (sloop / brigantine main, spanker on the mizzen) with boom and gaff.
    if (md.gaff) {
      const boomY = foot + 1.9;
      const over = mi === d.masts.length - 1 ? (d.masts.length === 1 ? 0.14 * L : 0.09 * L) : 0;
      const boomLen = z - sternZ + over - r0;
      const gaffY = foot + (d.masts.length === 1 ? 0.6 : md.square > 0 ? 0.42 : 0.62) * H;
      const gaffLen = boomLen * (md.square > 0 ? 0.62 : 0.72);
      const gz0 = z - r0 - 0.1;
      const gEnd = v3(0, gaffY + gaffLen * 0.5, gz0 - gaffLen * 0.86);
      const bEnd = v3(0, boomY, gz0 - boomLen);
      const bs = { ...spar, rig: rigB };
      W.spar(v3(0, boomY, gz0), bEnd, r0 * 0.42, r0 * 0.3, Math.max(4, seg - 4), bs);
      W.spar(v3(0, gaffY, gz0), gEnd, r0 * 0.36, r0 * 0.24, Math.max(4, seg - 4), bs);
      if (lod.ropes === 'all') {
        W.rope(gEnd, v3(0, topHead - 0.4, z), 0.03, { ...rope, rig: rigB });
        W.rope(v3(0, gaffY + gaffLen * 0.25, gz0 - gaffLen * 0.43), v3(0, lowerHead, z), 0.03, { ...rope, rig: rigB });
        W.rope(bEnd, v3(0, shape.sheerY(bEnd.z) + 0.2, Math.max(bEnd.z, sternZ + 0.6)), 0.035, rope);
      }
      const tack = v3(0, boomY + 0.25, gz0 - 0.15), throat = v3(0, gaffY - 0.2, gz0 - 0.15);
      const peak = gEnd.clone().add(v3(0, -0.25, 0.35)), clew = bEnd.clone().add(v3(0, 0.25, 0.35));
      const depth = 0.13 * (tack.z - clew.z);
      const A = new THREE.Vector3(), Bv = new THREE.Vector3();
      addSail(t.sail, lod.grid,
        (u, v, o) => { A.lerpVectors(throat, peak, u); Bv.lerpVectors(tack, clew, u); o.lerpVectors(A, Bv, v); },
        (u, v, o) => {
          const a = v * Math.PI * 4 + u * 2, r = 0.16 + 0.06 * Math.sin(u * 19);
          o.set(Math.sin(a) * r, boomY + 0.3 + Math.cos(a) * r * 0.8, THREE.MathUtils.lerp(tack.z, clew.z, u));
        },
        (u, v) => depth * Math.pow(Math.sin(u * Math.PI), 0.7) * (0.35 + 0.65 * Math.sin(v * Math.PI * 0.9 + 0.15)),
        new THREE.Vector3(1, 0, 0), d.masts.length <= 2 && mi === d.masts.length - 1 ? 1 : 3, 1, rigB, [0, 0.5]);
    }

    // Standing rigging: shrouds + ratlines, topmast shrouds, backstays.
    if (lod.ropes !== 'none') {
      const nShroud = Math.max(3, Math.min(7, Math.round(L / 7)));
      const chainY = shape.sheerBase(z) - 0.5;
      for (const s of [1, -1]) {
        const xs = shape.halfWidthAt(z, chainY) + 0.55;
        const bottoms: THREE.Vector3[] = [], tops: THREE.Vector3[] = [];
        for (let k = 0; k < nShroud; k++) {
          const bz = z + 0.2 - k * 0.75 * (0.6 + L / 60);
          bottoms.push(v3(s * xs, chainY + 0.55, bz));
          tops.push(v3(s * r0 * 1.2, lowerHead - 0.15, z - r0 * 0.3));
        }
        const sr = { ...rope, rig: rigM };
        if (lod.ropes === 'all') {
          bottoms.forEach((b, k) => W.rope(b, tops[k], 0.045, sr, 4));
          // Channel (chain wale) and deadeyes.
          W.box(s * (xs - 0.3), chainY + 0.2, (bottoms[0].z + bottoms[nShroud - 1].z) / 2, 0.7, 0.14, bottoms[0].z - bottoms[nShroud - 1].z + 1, { ...spar, color: lv.wale });
          for (const b of bottoms) W.spar(v3(b.x, b.y - 0.2, b.z), v3(b.x, b.y + 0.15, b.z), 0.11, 0.11, 6, { ...iron, color: 0x141210 }, true);
          // Ratlines: rungs every ~0.42 m up the shrouds.
          const rungs = Math.floor((lowerHead - chainY - 1.2) / 0.42);
          for (let r = 1; r < rungs; r++) {
            const f = r / rungs;
            if (f > 0.9) break;
            for (let k = 0; k < nShroud - 1; k++) {
              const a = new THREE.Vector3().lerpVectors(bottoms[k], tops[k], f);
              const b = new THREE.Vector3().lerpVectors(bottoms[k + 1], tops[k + 1], f);
              W.rope(a, b, 0.018, sr, 3);
            }
          }
          // Topmast shrouds from the edge of the top to the topmast head, with a few ratlines.
          const tw = Math.max(1.6, B * 0.34) / 2;
          const tb = [0, 1, 2].map((k) => v3(s * (tw - 0.1), lowerHead - 0.1, z - r0 * 0.6 - k * 0.35));
          const tt = v3(s * r0 * 0.6, topHead - 0.4, z - r0 * 1.5);
          for (const b of tb) W.rope(b, tt, 0.03, sr, 3);
          for (let r = 1; r < 8; r++) {
            const f = r / 9;
            W.rope(new THREE.Vector3().lerpVectors(tb[0], tt, f), new THREE.Vector3().lerpVectors(tb[2], tt, f), 0.015, sr, 3);
          }
          // Backstays from the topmast head and topgallant head down to the channels, aft of the shrouds.
          const bz = bottoms[nShroud - 1].z - 0.8;
          W.rope(v3(s * xs, chainY + 0.55, bz), v3(s * r0 * 0.5, topHead - 0.2, z - r0 * 1.5), 0.04, sr);
          W.rope(v3(s * xs, chainY + 0.55, bz - 0.6), v3(s * r0 * 0.3, md.top - 0.5, z - r0 * 2.4), 0.03, sr);
        } else {
          W.rope(bottoms[0], tops[0], 0.08, sr, 3);
          W.rope(bottoms[nShroud - 1], tops[nShroud - 1], 0.08, sr, 3);
        }
      }
    }
  });

  // Bowsprit and jib-boom from the stem head.
  const stemZ = shape.zOf(1, 1) - 0.4;
  const stemY = sheerAt(stemZ) - 0.3;
  const dir = v3(0, Math.sin(d.bowsprit.angle), Math.cos(d.bowsprit.angle));
  const bsBase = v3(0, stemY - 0.6, stemZ - 2.5);
  const bsEnd = bsBase.clone().addScaledVector(dir, d.bowsprit.len * 0.62 + 2.5);
  const bowTip = bsBase.clone().addScaledVector(dir, d.bowsprit.len + 2.5);
  W.spar(bsBase, bsEnd, r0base * 0.85, r0base * 0.55, seg, spar);
  W.spar(bsEnd.clone().addScaledVector(dir, -1.5), bowTip, r0base * 0.38, r0base * 0.24, Math.max(4, seg - 3), spar);
  if (level < 2) W.box(0, bsEnd.y, bsEnd.z, r0base * 1.25, r0base * 1.25, 0.35, { ...spar, color: 0x2a2018 }, new THREE.Euler(-d.bowsprit.angle, 0, 0));

  // Stays and headsails. The foremast is the first mast.
  const fore = masts[0];
  const stays: { top: THREE.Vector3; bot: THREE.Vector3 }[] = [
    { top: v3(0, fore.lowerHead - 0.2, fore.z + fore.r0), bot: bsBase.clone().addScaledVector(dir, 2.8) },
    { top: v3(0, fore.topHead - 0.3, fore.z), bot: bsEnd.clone() },
    { top: v3(0, fore.top - 0.6, fore.z), bot: bowTip.clone() },
  ];
  if (lod.ropes !== 'none') {
    for (const s of stays) W.rope(s.top, s.bot, 0.05, { ...rope, rig: [1, 0, fore.z, fore.foot] });
    // Bobstay under the bowsprit and stays between masts.
    W.rope(bowTip, v3(0, 0.3, shape.zOf(1, 0.5) - 0.3), 0.05, rope);
    for (let i = 1; i < masts.length; i++) {
      const a = masts[i], b = masts[i - 1];
      W.rope(v3(0, a.lowerHead - 0.2, a.z + a.r0), v3(0, b.foot + 1.2, b.z - b.r0), 0.06, { ...rope, rig: [a.index, 0, a.z, a.foot] });
      W.rope(v3(0, a.topHead - 0.3, a.z), v3(0, b.lowerHead - 0.2, b.z), 0.045, { ...rope, rig: [a.index, 0, a.z, a.foot] });
      W.rope(v3(0, a.top - 0.5, a.z), v3(0, b.topHead - 0.3, b.z), 0.035, { ...rope, rig: [a.index, 0, a.z, a.foot] });
    }
  }
  const jibTiers = [1, 2, 2];
  for (let j = 0; j < d.jibs; j++) {
    const s = stays[Math.min(stays.length - 1, j)];
    const head = new THREE.Vector3().lerpVectors(s.bot, s.top, 0.86);
    const tack = new THREE.Vector3().lerpVectors(s.bot, s.top, 0.06);
    const luff = head.distanceTo(tack);
    const clew = v3(0, tack.y + 0.9 + j * 0.4, tack.z - luff * (0.5 + j * 0.03));
    if (clew.z < fore.z + 1) clew.z = fore.z + 1 + j * 0.3;
    const depth = 0.11 * luff;
    const Bv = new THREE.Vector3();
    addSail(t.sail, lod.grid,
      (u, v, o) => { Bv.lerpVectors(tack, clew, u); o.lerpVectors(head, Bv, v); },
      (u, v, o) => {
        const f = 0.9 + 0.1 * v;
        o.lerpVectors(head, tack, f).add(v3(Math.sin(u * 20) * 0.1, 0.12 * u, -0.1 * u));
      },
      (u, v) => depth * Math.sin(u * Math.PI) * Math.pow(Math.sin(v * Math.PI * 0.95 + 0.05), 0.8),
      new THREE.Vector3(1, 0, 0), jibTiers[j], 1, [0, 0, 0, 0], [0, 0.5]);
  }

  // Flags: at the main masthead (falls with the mast) and the stern ensign on its staff.
  if (t.flag) {
    const mm = masts[mainIdx];
    const fs = Math.max(1.6, L * 0.08);
    addFlag(t.flag, v3(0, mm.top + 0.1 + fs * 0.62, mm.z - mm.r0 * 2.4), fs, fs * 0.62, [mm.index, 0, mm.z, mm.foot]);
    const sz = shape.zOf(0, 1) + 0.25;
    const sy = sheerAt(sz);
    W.spar(v3(0, sy - 0.2, sz), v3(0, sy + fs * 1.5, sz - 0.5), 0.06, 0.04, 5, spar);
    addFlag(t.flag, v3(0, sy + fs * 1.5, sz - 0.5), fs * 0.9, fs * 0.56, [0, 0, 0, 0]);
  }

  return { masts, bowTip };
}

function addFlag(parts: Parts, pivot: THREE.Vector3, w: number, h: number, rig: readonly [number, number, number, number]) {
  const nx = 8, ny = 3;
  const pos: number[] = [], nrm: number[] = [], uv: number[] = [], idx: number[] = [];
  for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) {
    const u = i / nx, v = j / ny;
    pos.push(pivot.x, pivot.y - v * h, pivot.z + u * w);
    nrm.push(1, 0, 0);
    uv.push(u, 1 - v);
  }
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const a = j * (nx + 1) + i, b = a + 1, c = a + nx + 1, d = c + 1;
    idx.push(a, c, b, b, c, d);
  }
  parts.addRaw(pos, nrm, uv, idx, null, { rig, extra: { pivot: [pivot.x, pivot.y, pivot.z] } });
}
