/**
 * Hull details for the near LOD: keel, stem, rudder, wales, gunports with lids, the stern (windows, gallery, quarter
 * galleries, taffrail, lanterns), the bow (figurehead, head rails, catheads, anchors), and the deck (helm, capstan,
 * hatches, breaks with stairs and railings, barrels, coils, the ship's boat). Props are human-scale on every class.
 */
import * as THREE from 'three/webgpu';
import type { Faction } from '../core/types';
import type { Livery, ShipDesign } from './design';
import { Parts, v3, type PieceStyle } from './geo';
import { HullShape } from './hull';
import type { RigInfo } from './rig';

export interface GunMount {
  /** Trunnion position (ship space) when run out. */
  pos: THREE.Vector3;
  /** Outward, horizontal. */
  dir: THREE.Vector3;
  /** +1 port (left, +X), -1 starboard (right, -X). */
  side: 1 | -1;
  /** Muzzle position when run out. */
  muzzle: THREE.Vector3;
  scale: number;
}

const _b = new THREE.Matrix4();

/** A box with its local axes along (ax, ay, az). */
function obox(P: Parts, c: THREE.Vector3, ax: THREE.Vector3, ay: THREE.Vector3, az: THREE.Vector3, sx: number, sy: number, sz: number, s: PieceStyle) {
  const g = new THREE.BoxGeometry(sx, sy, sz);
  _b.makeBasis(ax, ay, az).setPosition(c);
  P.add(g, _b, s);
}

export function addHullDetails(d: ShipDesign, shape: HullShape, lv: Livery, faction: Faction, W: Parts, G: Parts, rig: RigInfo, nu: number) {
  const L = d.L, D = d.D;
  const guns: GunMount[] = [];
  const firePoints: THREE.Vector3[] = [];
  const dark = { color: lv.wale, rough: 0.7, grain: 0.3 };
  const trim = { color: lv.trim, rough: faction === 'navy' ? 0.35 : 0.6, metal: faction === 'navy' ? 1 : 0, grain: faction === 'navy' ? 0 : 0.5 };
  const iron = { color: 0x16171a, rough: 0.45, metal: 0.7, grain: 0 };
  const plain = (c: THREE.ColorRepresentation, rough = 0.75, grain = 0.8) => ({ color: c, rough, grain });
  const bottom = { color: lv.bottom, rough: lv.bottomMetal > 0 ? 0.4 : 0.8, metal: lv.bottomMetal, grain: 0.3 };
  const p = new THREE.Vector3(), n = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);

  // Keel, stem and sternpost, rudder.
  const kz0 = shape.zOf(0, 0), kz1 = shape.zOf(1, 0);
  W.box(0, -D - 0.15, (kz0 + kz1) / 2, 0.32, 0.36, kz1 - kz0, bottom);
  let prev = shape.point(1, 0, new THREE.Vector3()).setX(0);
  for (let i = 1; i <= 8; i++) {
    const q = shape.point(1, i / 8, new THREE.Vector3()).setX(0);
    q.z += 0.05;
    W.spar(prev, q, 0.2, 0.2, 6, i < 4 ? bottom : dark);
    prev = q;
  }
  const sp0 = shape.point(0, 0, new THREE.Vector3()).setX(0), sp1 = shape.point(0, 0.7, new THREE.Vector3()).setX(0);
  W.spar(sp0, sp1, 0.18, 0.18, 6, dark);
  const chord = Math.max(0.9, L * 0.045);
  const rudH = D + shape.sheerMid * 0.55;
  W.box(0, -D + rudH / 2, sp0.z - chord / 2 - 0.15, 0.26, rudH, chord, bottom, new THREE.Euler(-0.06, 0, 0));
  W.box(0, -D + rudH - 0.6, sp0.z - chord / 2 - 0.15, 0.28, 0.08, chord * 1.02, iron);

  // Wales and mouldings that stand proud of the planking.
  const rowsDepth = d.gunRows.map((y) => shape.sheerMid - y);
  for (const dep of rowsDepth) shape.buildStrip(W, nu, dep + 0.65, 0.3, 0.09, lv.wale, 0.6, 0);
  shape.buildStrip(W, nu, 0.07, 0.1, 0.05, lv.trim, trim.rough, trim.metal);
  if (d.gunRows.length > 1) shape.buildStrip(W, nu, rowsDepth[0] - 0.75, 0.12, 0.05, lv.trim, trim.rough, trim.metal);

  // Gunports, lids and gun mounts.
  const lid = faction === 'navy' || faction === 'pirate' ? lv.inner : lv.ports;
  d.gunRows.forEach((y0, r) => {
    const count = d.gunsPerRow[r];
    const covered = y0 < d.deckY - 0.3;
    const zA = covered ? -0.33 * L : d.quarter ? d.quarter.z0 + 1.0 : -0.3 * L;
    const zB = covered ? 0.29 * L : 0.27 * L;
    const portH = Math.min(0.62, 0.3 + d.gun * 0.14), portW = portH * 1.12;
    for (let k = 0; k < count; k++) {
      const z = count === 1 ? (zA + zB) / 2 : THREE.MathUtils.lerp(zA, zB, k / (count - 1));
      const y = y0 + (shape.sheerBase(z) - shape.sheerMid);
      for (const side of [1, -1] as const) {
        shape.surface(z, y, p, n);
        p.x *= side; n.x *= side;
        const out = new THREE.Vector3(n.x, 0, n.z).normalize();
        const along = new THREE.Vector3().crossVectors(up, out).normalize();
        obox(W, p.clone().addScaledVector(n, 0.02), out, up, along, 0.06, portH, portW, { color: 0x060504, rough: 1, grain: 0 });
        // Frame.
        for (const s of [1, -1]) {
          obox(W, p.clone().addScaledVector(n, 0.04).addScaledVector(up, s * (portH / 2 + 0.04)), out, up, along, 0.06, 0.08, portW + 0.16, trim);
        }
        // Lid, hinged at the top, propped open outwards.
        const a = 0.35;
        const dirL = out.clone().multiplyScalar(Math.cos(a)).addScaledVector(up, Math.sin(a));
        const nl = new THREE.Vector3().crossVectors(along, dirL).normalize();
        const hinge = p.clone().addScaledVector(up, portH / 2 + 0.03).addScaledVector(out, 0.05);
        obox(W, hinge.clone().addScaledVector(dirL, portH * 0.5), nl, dirL, along, 0.07, portH, portW, { color: lid, rough: 0.7, grain: 0.4 });
        const scale = d.gun / 2.2;
        const muzzle = p.clone().addScaledVector(out, 0.45);
        const pos = muzzle.clone().addScaledVector(out, -0.5 * d.gun);
        guns.push({ pos, dir: out, side, muzzle, scale: d.gun });
        if (!covered) {
          // Weather-deck guns sit on deck: their carriage shows (instanced), add breeching ropes.
          W.rope(pos.clone().addScaledVector(along, 0.3).setY(pos.y - 0.2 * scale), p.clone().addScaledVector(along, 0.5).addScaledVector(out, -0.1), 0.03, plain(lv.rope, 0.95, 0));
          W.rope(pos.clone().addScaledVector(along, -0.3).setY(pos.y - 0.2 * scale), p.clone().addScaledVector(along, -0.5).addScaledVector(out, -0.1), 0.03, plain(lv.rope, 0.95, 0));
        }
      }
    }
  });

  // Stern: windows, gallery, quarter galleries, taffrail, lanterns.
  const sternY = shape.sheerBase(-L / 2);
  const rowsW = d.gallery ? (d.gunRows.length > 1 ? 2 : 1) : 1;
  for (let rw = 0; rw < rowsW; rw++) {
    const wy = sternY - (d.gallery ? 1.5 : 0.85) - rw * 2.3 + shape.steps(-L / 2) * 0.55;
    const [u0, v0] = shape.solve(-L / 2 + 0.3, wy);
    const hw = shape.halfWidth(0, v0) * 0.8;
    const zt = shape.zOf(0, v0) - 0.08 * d.B / 2 - 0.02;
    void u0;
    const nW = d.windows - rw;
    const ww = Math.min(0.8, (hw * 2) / nW * 0.62), wh = d.gallery ? 1.0 : 0.55;
    for (let i = 0; i < nW; i++) {
      const x = nW === 1 ? 0 : THREE.MathUtils.lerp(-hw + ww, hw - ww, i / (nW - 1));
      G.box(x, wy, zt - 0.02, ww, wh, 0.06, {});
      W.box(x, wy, zt - 0.06, 0.05, wh, 0.05, dark);
      W.box(x, wy + wh * 0.15, zt - 0.06, ww, 0.05, 0.05, dark);
      W.box(x, wy, zt - 0.04, ww + 0.14, wh + 0.14, 0.03, trim);
    }
    // Cornice above each row.
    W.box(0, wy + wh / 2 + 0.2, zt - 0.12, hw * 2 + 0.4, 0.18, 0.3, trim);
    if (d.gallery) {
      // Balcony: floor, balusters and handrail.
      const fy = wy - wh / 2 - 0.25, gz = zt - 0.55;
      W.box(0, fy, gz, hw * 2 + 0.5, 0.16, 1.1, plain(lv.upper, 0.6, 0.4));
      for (let x = -hw; x <= hw + 1e-3; x += 0.34) W.box(x, fy + 0.45, gz - 0.45, 0.07, 0.75, 0.07, trim);
      W.box(0, fy + 0.86, gz - 0.45, hw * 2 + 0.1, 0.08, 0.1, trim);
      // Quarter galleries on both sides.
      for (const s of [1, -1]) {
        const qz = -L / 2 + 1.8;
        const qx = shape.halfWidthAt(qz, wy) + 0.32;
        W.box(s * qx, wy, qz, 0.7, wh + 0.9, 2.2, plain(lv.upper, 0.6, 0.4));
        W.box(s * qx, wy + wh / 2 + 0.55, qz, 0.9, 0.2, 2.4, trim);
        W.box(s * qx, wy - wh / 2 - 0.55, qz, 0.9, 0.2, 2.4, trim);
        G.box(s * (qx + 0.36), wy, qz - 0.4, 0.04, wh * 0.8, 0.55, {});
        G.box(s * (qx + 0.36), wy, qz + 0.4, 0.04, wh * 0.8, 0.55, {});
      }
    }
  }
  // Taffrail and its carving.
  const tz = shape.zOf(0, 1) + 0.1;
  const ty = shape.sheerY(tz);
  const thw = shape.halfWidth(0, 1);
  W.box(0, ty + 0.25, tz - 0.05, thw * 2, 0.5, 0.18, plain(lv.upper, 0.6, 0.4));
  W.box(0, ty + 0.52, tz - 0.05, thw * 2 + 0.1, 0.08, 0.24, trim);
  W.box(0, ty - 0.45, tz - 0.12, thw * 1.4, 0.55, 0.1, trim);
  // Stern lanterns on iron brackets.
  const nl = d.lanterns;
  for (let i = 0; i < nl; i++) {
    const x = nl === 1 ? 0 : THREE.MathUtils.lerp(-thw * 0.7, thw * 0.7, i / (nl - 1));
    const big = i === Math.floor(nl / 2) ? 1.35 : 1;
    const ly = ty + 0.9 * big;
    W.spar(v3(x, ty + 0.5, tz), v3(x, ly - 0.45 * big, tz - 0.25), 0.04, 0.04, 5, iron);
    G.box(x, ly, tz - 0.3, 0.38 * big, 0.55 * big, 0.38 * big, {});
    W.spar(v3(x, ly + 0.28 * big, tz - 0.3), v3(x, ly + 0.62 * big, tz - 0.3), 0.28 * big, 0.02, 6, iron);
    W.box(x, ly - 0.3 * big, tz - 0.3, 0.42 * big, 0.08, 0.42 * big, iron);
  }

  // Bow: figurehead on the stem head, head rails, catheads with anchors, hawse holes.
  const fv = 0.84;
  const fz = shape.zOf(1, fv), fy = shape.yOf(fv, fz);
  const fs = Math.max(0.7, L * 0.034);
  const figure = faction === 'navy' ? { color: 0xd4aa48, rough: 0.35, metal: 1, grain: 0 }
    : faction === 'pirate' ? plain(0x1a1614, 0.5, 0) : faction === 'merchant' ? plain(0xe8e0d0, 0.55, 0) : plain(0xcfc6b2, 0.65, 0.2);
  const fig = (g: THREE.BufferGeometry, x: number, y: number, z: number, rx: number, sx: number, sy: number, sz: number) => {
    W.add(g, new THREE.Matrix4().compose(v3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, 0, 0)), v3(sx, sy, sz)), figure);
  };
  fig(new THREE.SphereGeometry(1, 10, 8), 0, fy + 0.35 * fs, fz + 0.35 * fs, -0.75, 0.24 * fs, 0.62 * fs, 0.24 * fs);
  fig(new THREE.SphereGeometry(1, 10, 8), 0, fy + 0.86 * fs, fz + 0.78 * fs, 0, 0.17 * fs, 0.2 * fs, 0.18 * fs);
  for (const s of [1, -1]) fig(new THREE.SphereGeometry(1, 8, 6), s * 0.2 * fs, fy + 0.5 * fs, fz + 0.2 * fs, -0.3, 0.07 * fs, 0.5 * fs, 0.34 * fs);
  fig(new THREE.TorusGeometry(0.28 * fs, 0.08 * fs, 6, 12, Math.PI * 1.4), 0, fy - 0.05 * fs, fz + 0.05 * fs, 0, 1, 1, 1);
  const railFrom = shape.zOf(0.9, 0.95);
  for (const s of [1, -1]) {
    for (const k of [0, 1]) {
      const yA = shape.sheerBase(railFrom) - 0.6 - k * 0.7;
      const a = v3(s * shape.halfWidthAt(railFrom, yA), yA, railFrom);
      const b = v3(s * 0.12, fy + 0.1 * fs - k * 0.3, fz + 0.1 * fs);
      let q0 = a;
      for (let i = 1; i <= 4; i++) {
        const t = i / 4;
        const q = new THREE.Vector3().lerpVectors(a, b, t);
        q.y += Math.sin(t * Math.PI) * 0.35;
        q.x = THREE.MathUtils.lerp(a.x, b.x, t * t);
        W.spar(q0, q, 0.07, 0.07, 5, k === 0 ? trim : dark);
        q0 = q;
      }
    }
    // Cathead + anchor.
    const cz = shape.zOf(0.86, 1);
    const cy = shape.sheerY(cz) - 0.15;
    const cx = shape.halfWidthAt(cz, cy);
    const cEnd = v3(s * (cx + 1.1), cy + 0.2, cz + 0.55);
    W.spar(v3(s * (cx - 0.5), cy, cz - 0.2), cEnd, 0.16, 0.14, 6, dark);
    const as = Math.max(1.1, L * 0.055);
    const top = cEnd.clone().add(v3(0, -0.3, 0));
    const bot = top.clone().add(v3(0, -as, 0));
    W.spar(top, bot, 0.06 * as, 0.06 * as, 6, iron);
    W.spar(top.clone().add(v3(0, -0.12 * as, -0.45 * as)), top.clone().add(v3(0, -0.12 * as, 0.45 * as)), 0.04 * as, 0.04 * as, 5, plain(0x3a2a1c, 0.8, 0.6));
    for (const t of [1, -1]) W.spar(bot, bot.clone().add(v3(t * 0.42 * as, 0.32 * as, 0)), 0.05 * as, 0.05 * as, 5, iron);
    const hz = shape.zOf(0.93, 0.82), hy = shape.yOf(0.82, hz);
    shape.surface(hz, hy, p, n);
    W.spar(v3(s * p.x, p.y, p.z), v3(s * (p.x + n.x * 0.05), p.y + n.y * 0.05, p.z + n.z * 0.05), 0.22, 0.22, 8, { color: 0x050505, rough: 1, grain: 0 }, true);
  }

  // Deck furniture. Deck height at z = shape.deckY(z).
  const masts = rig.masts;
  const mainDeckAt = (z: number) => shape.steps(z) < 0.02;
  // Helm wheel on the quarterdeck.
  const helmZ = masts.length === 3 ? masts[2].z + 2.2 : d.quarter ? d.quarter.z0 - 1.6 : -0.36 * L;
  const hy = shape.deckY(helmZ);
  const wheelC = v3(0, hy + 1.15, helmZ);
  const woodDark = plain(0x4a3020, 0.6, 0.7);
  const brass = { color: 0xb08a3a, rough: 0.3, metal: 1, grain: 0 };
  W.add(new THREE.TorusGeometry(0.7, 0.045, 6, 24), new THREE.Matrix4().makeTranslation(wheelC.x, wheelC.y, wheelC.z), woodDark);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const e = v3(Math.cos(a) * 0.92, Math.sin(a) * 0.92, 0).add(wheelC);
    W.spar(wheelC, e, 0.03, 0.025, 5, woodDark);
  }
  W.spar(v3(0, wheelC.y, helmZ - 0.15), v3(0, wheelC.y, helmZ + 0.1), 0.1, 0.1, 8, brass, true);
  for (const s of [1, -1]) W.box(s * 0.3, hy + 0.6, helmZ - 0.25, 0.12, 1.2, 0.5, woodDark);
  W.box(0, hy + 0.5, helmZ + 1.0, 0.55, 1.0, 0.5, plain(lv.upper, 0.6, 0.5));
  W.spar(v3(0, hy + 1.0, helmZ + 1.0), v3(0, hy + 1.25, helmZ + 1.0), 0.2, 0.12, 8, brass, true);

  // Capstan on the main deck.
  const mainM = masts.reduce((a, b) => (b.top > a.top ? b : a));
  let capZ = mainM.z - 2.4;
  if (!mainDeckAt(capZ) || Math.abs(capZ - helmZ) < 2) capZ = mainM.z + 2.4;
  const cy0 = shape.deckY(capZ);
  W.spar(v3(0, cy0, capZ), v3(0, cy0 + 0.9, capZ), 0.42, 0.34, 10, woodDark, true);
  W.spar(v3(0, cy0 + 0.9, capZ), v3(0, cy0 + 1.05, capZ), 0.55, 0.55, 10, woodDark, true);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI;
    W.box(0, cy0 + 0.98, capZ, Math.cos(a) * 2.6 + 0.08, 0.07, Math.sin(a) * 2.6 + 0.08, woodDark);
  }

  // Hatches (gratings) between the masts, barrels, crates and coils near each mast.
  const hatchZs: number[] = [];
  for (let i = 0; i < masts.length; i++) {
    const a = masts[i].z, b = i + 1 < masts.length ? masts[i + 1].z : helmZ;
    const z = (a + b) / 2;
    if (Math.abs(z - capZ) > 2 && Math.abs(z - helmZ) > 2) hatchZs.push(z);
  }
  for (const z of hatchZs) {
    const y = shape.deckY(z);
    const w = Math.min(2.2, d.B * 0.3);
    W.box(0, y + 0.15, z, w + 0.3, 0.3, w * 1.2 + 0.3, plain(0x5a4028, 0.7, 0.8));
    W.box(0, y + 0.31, z, w, 0.04, w * 1.2, plain(0x251810, 0.9, 0.6));
    for (let i = -3; i <= 3; i++) W.box((i / 3.5) * w / 2, y + 0.33, z, 0.05, 0.04, w * 1.2, plain(0x6a5034, 0.8, 0.8));
  }
  const barrel = plain(0x6a4a2c, 0.75, 0.9);
  const hoop = { color: 0x222222, rough: 0.5, metal: 0.6, grain: 0 };
  masts.forEach((m, i) => {
    const y = shape.deckY(m.z);
    // Fife rail around the mast foot, with a coil on deck.
    W.box(0, y + 0.75, m.z + 0.9, 1.6, 0.1, 0.12, woodDark);
    W.box(0.8, y + 0.38, m.z + 0.9, 0.1, 0.76, 0.1, woodDark);
    W.box(-0.8, y + 0.38, m.z + 0.9, 0.1, 0.76, 0.1, woodDark);
    W.add(new THREE.TorusGeometry(0.32, 0.07, 5, 14).rotateX(Math.PI / 2), new THREE.Matrix4().makeTranslation(0.55, y + 0.07, m.z - 0.8), plain(lv.rope, 0.95, 0));
    const side = i % 2 ? 1 : -1;
    const bz = m.z + (i === 0 ? -1.4 : 1.6);
    if (!mainDeckAt(bz) && i > 0) return;
    const bx = side * (shape.halfWidthAt(bz, y + 0.5) - 0.75);
    for (let k = 0; k < 3; k++) {
      const x = bx - side * (k % 2) * 0.62, z = bz + (k === 2 ? 0.6 : 0);
      W.spar(v3(x, y, z), v3(x, y + 0.85, z), 0.28, 0.28, 10, barrel, true);
      for (const hy2 of [0.15, 0.7]) W.spar(v3(x, y + hy2, z), v3(x, y + hy2 + 0.05, z), 0.295, 0.295, 10, hoop);
    }
    W.box(bx - side * 0.2, y + 0.35, bz - 1.0, 0.7, 0.7, 0.7, plain(0x7a5a3a, 0.8, 1), new THREE.Euler(0, 0.3 * side, 0));
    firePoints.push(v3(0, y + 0.2, m.z + 1.6), v3(bx, y + 0.2, bz));
  });
  firePoints.push(v3(0, hy + 0.2, helmZ + 1.5));

  // Deck breaks: bulkhead with doors and windows when tall, railing and stairs always.
  const breaks: { z0: number; h: number; dir: 1 | -1 }[] = [];
  if (d.quarter) breaks.push({ z0: d.quarter.z0, h: d.quarter.h, dir: 1 });
  if (d.poop) breaks.push({ z0: d.poop.z0, h: d.poop.h, dir: 1 });
  if (d.forecastle) breaks.push({ z0: d.forecastle.z0, h: d.forecastle.h, dir: -1 });
  for (const br of breaks) {
    const zHigh = br.z0 - br.dir * 0.25, zLow = br.z0 + br.dir * 0.25;
    const yHigh = shape.deckY(zHigh), yLow = shape.deckY(zLow);
    const h = yHigh - yLow;
    const hw = shape.halfWidthAt(br.z0, yHigh) - 0.2;
    const face = br.z0 + br.dir * 0.2;
    if (h > 0.8) {
      W.box(0, yLow + h / 2, face, hw * 2, h, 0.14, plain(lv.inner, 0.65, 0.5));
      for (const s of [1, -1]) {
        W.box(s * 0.9, yLow + 0.95, face + br.dir * 0.08, 0.9, 1.8, 0.05, plain(0x2a1a10, 0.7, 0.8));
        G.box(s * hw * 0.55, yLow + Math.min(h - 0.45, 1.3), face + br.dir * 0.08, 0.5, 0.4, 0.04, {});
      }
      W.box(0, yHigh + 0.02, face, hw * 2 + 0.1, 0.12, 0.3, trim);
    }
    // Balustrade along the break with a gap for the stairs.
    for (let x = -hw; x <= hw + 1e-3; x += 0.42) {
      if (Math.abs(Math.abs(x) - hw * 0.55) < 0.55) continue;
      W.box(x, yHigh + 0.45, face - br.dir * 0.1, 0.08, 0.9, 0.08, plain(lv.inner, 0.6, 0.5));
    }
    W.box(0, yHigh + 0.92, face - br.dir * 0.1, hw * 2, 0.08, 0.14, plain(lv.wale, 0.6, 0.5));
    // Stairs up both sides.
    const steps = Math.max(2, Math.ceil(h / 0.24));
    for (const s of [1, -1]) {
      for (let k = 0; k < steps; k++) {
        const t = (k + 0.5) / steps;
        W.box(s * hw * 0.55, yLow + t * h, face + br.dir * (1 - t) * Math.max(0.6, h * 0.8), 0.9, 0.06, 0.26, woodDark);
      }
    }
  }

  // Ship's boat (covered) on the main deck of the bigger ships.
  if (L >= 30) {
    const bz = (masts[0].z + masts[1].z) / 2;
    const by = shape.deckY(bz) + 0.6;
    const boat = new HullShape({ ...d, L: 6.5, B: 2, D: 0.5, deckY: 0.1, bulwark: 0.5, bowRise: 0.25, sternRise: 0.15, quarter: null, poop: null, forecastle: null });
    const skin = boat.buildSkin(12, 5);
    W.addRaw(skin.attributes.position.array, skin.attributes.normal.array, skin.attributes.uv.array, skin.index!.array, new THREE.Matrix4().makeTranslation(d.B * 0.12, by, bz), plain(0xe0d8c4, 0.6, 0.5));
    skin.dispose();
    W.box(d.B * 0.12, by + 0.5, bz, 1.7, 0.08, 5.2, plain(0xa89a7a, 0.9, 0));
    for (const s of [1, -1]) W.box(d.B * 0.12 + s * 0.6, by - 0.25, bz, 0.2, 0.5, 4.5, woodDark);
  }
  return { guns, firePoints };
}
