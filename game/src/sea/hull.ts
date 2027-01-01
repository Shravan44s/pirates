/**
 * The hull, lofted from cross-sections. Local frame: +Z bow, +Y up, +X port (left when facing the bow), waterline y = 0.
 *
 * A point on the port side is (u, v): u runs stern (0) -> bow (1), v runs keel (0) -> sheer (1).
 *   - Sections are round-bilged amidships, V-shaped at the ends, with tumblehome above the widest point.
 *   - The stem curves back at the forefoot; the sternpost rakes; a transom closes the stern above the run.
 *   - The sheer line rises at both ends and steps up at the quarterdeck / poop / forecastle.
 */
import * as THREE from 'three/webgpu';
import { clamp, smoothstep } from '../core/math';
import type { ShipDesign } from './design';
import { Parts } from './geo';

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();

export class HullShape {
  readonly L: number;
  readonly B2: number;
  readonly D: number;
  /** Sheer height amidships. */
  readonly sheerMid: number;

  constructor(readonly d: ShipDesign) {
    this.L = d.L;
    this.B2 = d.B / 2;
    this.D = d.D;
    this.sheerMid = d.deckY + d.bulwark;
  }

  /** The smooth sheer line without the raised-deck steps. */
  sheerBase(z: number) {
    const zn = clamp(z / (this.L / 2), -1, 1);
    return this.sheerMid + (zn > 0 ? this.d.bowRise : this.d.sternRise) * zn * zn;
  }

  /** Height of the raised-deck steps at z. */
  steps(z: number) {
    const { quarter, poop, forecastle } = this.d;
    let h = 0;
    if (quarter) h += quarter.h * smoothstep(quarter.z0 + 0.2, quarter.z0 - 0.2, z);
    if (poop) h += poop.h * smoothstep(poop.z0 + 0.2, poop.z0 - 0.2, z);
    if (forecastle) h += forecastle.h * smoothstep(forecastle.z0 - 0.2, forecastle.z0 + 0.2, z);
    return h;
  }

  sheerY(z: number) { return this.sheerBase(z) + this.steps(z); }
  /** Weather-deck height (including raised decks). */
  deckY(z: number) { return this.sheerY(z) - this.d.bulwark; }

  /** Length position of (u, v): the stem curves back at the forefoot and the sternpost rakes forward at the keel. */
  zOf(u: number, v: number) {
    const L = this.L;
    let z = -L / 2 + u * L;
    if (u < 0.3) { const w = (1 - u / 0.3) ** 2; z += w * 0.05 * L * (1 - v) ** 1.5; }
    if (u > 0.6) { const w = ((u - 0.6) / 0.4) ** 2; z -= w * 0.17 * L * (1 - v) ** 2; }
    return z;
  }

  yOf(v: number, z: number) {
    return -this.D + v * (this.sheerBase(z) + this.D) + this.steps(z) * smoothstep(0.72, 1, v);
  }

  halfWidth(u: number, v: number) {
    const tall = clamp((this.sheerMid - 3) / 6, 0, 1);
    const bilge = 1 - (1 - Math.min(v / 0.58, 1)) ** 2.4;
    const tumble = 1 - (0.1 + 0.12 * tall) * smoothstep(0.6, 1, v) ** 1.4;
    const vee = Math.pow(v, 0.8) * (1 - 0.1 * smoothstep(0.7, 1, v));
    const eB = smoothstep(0.55, 1, u), eS = smoothstep(0.42, 0, u) * 0.75;
    const sec = THREE.MathUtils.lerp(bilge * tumble, vee, Math.max(eB, eS));
    let lng: number;
    if (u > 0.55) {
      const s = (u - 0.55) / 0.45;
      lng = Math.pow(Math.max(0, 1 - Math.pow(s, 1.7 + 0.9 * v)), 0.55);
    } else {
      const s = (0.55 - u) / 0.55;
      const transom = 0.7 * smoothstep(0.32, 0.92, v);
      lng = 1 - (1 - transom) * Math.pow(s, 2.2);
    }
    return Math.max(this.B2 * sec * lng, 0.1);
  }

  /** Port-side point at (u, v). */
  point(u: number, v: number, out: THREE.Vector3) {
    const z = this.zOf(u, v);
    return out.set(this.halfWidth(u, v), this.yOf(v, z), z);
  }

  /** (u, v) of the hull surface at length z and height y (port side). */
  solve(z: number, y: number): [number, number] {
    let u = clamp(z / this.L + 0.5, 0, 1), v = 0.5;
    for (let it = 0; it < 3; it++) {
      let lo = 0, hi = 1;
      for (let k = 0; k < 14; k++) { v = (lo + hi) / 2; if (this.yOf(v, this.zOf(u, v)) < y) lo = v; else hi = v; }
      lo = 0; hi = 1;
      for (let k = 0; k < 16; k++) { u = (lo + hi) / 2; if (this.zOf(u, v) < z) lo = u; else hi = u; }
    }
    return [u, v];
  }

  /** Half-breadth of the hull at length z and height y. */
  halfWidthAt(z: number, y: number) {
    const [u, v] = this.solve(z, y);
    return this.halfWidth(u, v);
  }

  /** Surface point and outward normal (port side) at length z, height y. */
  surface(z: number, y: number, pos: THREE.Vector3, nrm: THREE.Vector3) {
    const [u, v] = this.solve(z, y);
    this.point(u, v, pos);
    const e = 0.01;
    this.point(Math.min(1, u + e), v, _a).sub(this.point(Math.max(0, u - e), v, _b));
    this.point(u, Math.min(1, v + e), _b).sub(this.point(u, Math.max(0, v - e), _c));
    nrm.crossVectors(_b, _a).normalize();
    if (nrm.x < 0) nrm.negate();
    return pos;
  }

  /** Station list: cosine spacing (dense at the ends) plus extra stations either side of each deck step. */
  stations(n: number) {
    const us: number[] = [];
    for (let i = 0; i <= n; i++) us.push(0.5 - 0.5 * Math.cos((i / n) * Math.PI));
    if (n >= 20) {
      for (const s of [this.d.quarter, this.d.poop]) if (s) us.push(s.z0 / this.L + 0.5 - 0.2 / this.L, s.z0 / this.L + 0.5 + 0.2 / this.L);
      const f = this.d.forecastle;
      if (f) { const [u0] = this.solve(f.z0 - 0.2, this.sheerMid); const [u1] = this.solve(f.z0 + 0.2, this.sheerMid); us.push(u0, u1); }
    }
    us.sort((a, b) => a - b);
    return us.filter((u, i) => i === 0 || u - us[i - 1] > 1e-4);
  }

  /**
   * The outer skin (both sides + transom) for the hull material. Attributes: position, normal, uv (metres of planking),
   * band (y, depth below the smooth sheer), damage (0..1, written when hit).
   */
  buildSkin(nu: number, nv: number): THREE.BufferGeometry {
    const us = this.stations(nu);
    const vs: number[] = [];
    for (let j = 0; j <= nv; j++) vs.push(Math.pow(j / nv, 0.92));
    const NU = us.length, NV = vs.length;
    const pos: number[] = [], uv: number[] = [], band: number[] = [], idx: number[] = [];
    const p = new THREE.Vector3();
    // Girth amidships sets the plank width so strakes converge towards the ends like real planking.
    let girthMid = 0;
    for (let j = 1; j < NV; j++) girthMid += this.point(0.5, vs[j], _a).distanceTo(this.point(0.5, vs[j - 1], _b));
    const tileV = 4.5; // metres of girth per texture tile (16 strakes)
    for (const side of [1, -1]) {
      const base = pos.length / 3;
      for (let i = 0; i < NU; i++) {
        let girth = 0;
        const arcs: number[] = [0];
        for (let j = 1; j < NV; j++) { girth += this.point(us[i], vs[j], _a).distanceTo(this.point(us[i], vs[j - 1], _b)); arcs.push(girth); }
        for (let j = 0; j < NV; j++) {
          this.point(us[i], vs[j], p);
          pos.push(p.x * side, p.y, p.z);
          uv.push(p.z / 3.5, ((arcs[j] / Math.max(girth, 1e-3)) * girthMid) / tileV);
          band.push(p.y, this.sheerBase(p.z) - p.y);
        }
      }
      for (let i = 0; i < NU - 1; i++) {
        for (let j = 0; j < NV - 1; j++) {
          const a = base + i * NV + j, b = a + NV, c = a + 1, d = b + 1;
          if (side > 0) idx.push(a, c, b, c, d, b);
          else idx.push(a, b, c, c, b, d);
        }
      }
    }
    // Transom: rows across the stern where the hull is wide enough.
    const tBase = pos.length / 3;
    const cols = 4;
    let rowsAdded = 0;
    for (let j = 0; j < NV; j++) {
      this.point(0, vs[j], p);
      if (p.x < 0.15 && j < NV - 1) continue;
      for (let k = 0; k <= cols; k++) {
        const x = p.x * (k / cols * 2 - 1);
        const bulge = 0.06 * this.B2 * (1 - (k / cols * 2 - 1) ** 2);
        pos.push(x, p.y, p.z - bulge);
        uv.push(x / 3.5, p.y / 4.5);
        band.push(p.y, this.sheerBase(p.z) - p.y);
      }
      rowsAdded++;
    }
    for (let r = 0; r < rowsAdded - 1; r++) {
      for (let k = 0; k < cols; k++) {
        const a = tBase + r * (cols + 1) + k, b = a + 1, c = a + cols + 1, d = c + 1;
        idx.push(a, c, b, b, c, d);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setAttribute('band', new THREE.Float32BufferAttribute(band, 2));
    g.setAttribute('damage', new THREE.Float32BufferAttribute(new Float32Array(pos.length / 3), 1));
    g.setIndex(idx);
    g.computeVertexNormals();
    g.computeBoundingSphere();
    return g;
  }

  /**
   * Inside of the bulwarks, the cap rail and the weather deck, into the wood parts.
   * `inner` = bulwark paint, `rail` = cap rail colour, `deck` = deck planking colour.
   */
  buildDeckAndBulwarks(parts: Parts, nu: number, inner: THREE.Color, rail: THREE.Color, deck: THREE.Color) {
    const us = this.stations(nu).filter((u) => u > 0.002 && u < 0.985);
    const t = 0.16;
    const rows: { z: number; yd: number; ys: number; xo: number[]; ys2: number[] }[] = [];
    for (const u of us) {
      const z = this.zOf(u, 1);
      const yd = this.deckY(z), ys = this.sheerY(z);
      const xo: number[] = [], ys2: number[] = [];
      for (let r = 0; r <= 3; r++) {
        const y = yd + ((ys - yd) * r) / 3;
        xo.push(this.halfWidthAt(z, y));
        ys2.push(y);
      }
      rows.push({ z, yd, ys, xo, ys2 });
    }
    // Deck: three verts across per station (port edge, centre with camber, starboard edge).
    {
      const pos: number[] = [], nrm: number[] = [], uv: number[] = [], idx: number[] = [];
      rows.forEach((r, i) => {
        const x = Math.max(0.05, r.xo[0] - t);
        const camber = 0.02 * this.d.B;
        pos.push(x, r.yd, r.z, 0, r.yd + camber, r.z, -x, r.yd, r.z);
        nrm.push(0, 1, 0, 0, 1, 0, 0, 1, 0);
        uv.push(r.z / 3.5, x / 4.5, r.z / 3.5, 0, r.z / 3.5, -x / 4.5);
        if (i > 0) {
          const a = (i - 1) * 3, b = i * 3;
          idx.push(a, a + 1, b, b, a + 1, b + 1, a + 1, a + 2, b + 1, b + 1, a + 2, b + 2);
        }
      });
      parts.addRaw(pos, nrm, uv, idx, null, { color: deck, rough: 0.82, grain: 1 });
    }
    // Inner bulwarks (both sides) and the cap rail.
    for (const side of [1, -1]) {
      const pos: number[] = [], nrm: number[] = [], uv: number[] = [], idx: number[] = [];
      const rp: number[] = [], rn: number[] = [], ru: number[] = [], ri: number[] = [];
      rows.forEach((r, i) => {
        for (let k = 0; k <= 3; k++) {
          const x = Math.max(0.04, r.xo[k] - t);
          pos.push(x * side, r.ys2[k], r.z);
          nrm.push(-side, 0, 0);
          uv.push(r.z / 3.5, r.ys2[k] / 4.5);
        }
        const xo = r.xo[3] + 0.05, xi = Math.max(0.02, r.xo[3] - t - 0.05), y = r.ys + 0.06;
        rp.push(xo * side, y, r.z, xi * side, y, r.z, xo * side, y - 0.14, r.z);
        rn.push(0, 1, 0, 0, 1, 0, side, 0, 0);
        ru.push(r.z / 3.5, 0, r.z / 3.5, 0.1, r.z / 3.5, 0.15);
        if (i > 0) {
          const a = (i - 1) * 4, b = i * 4;
          for (let k = 0; k < 3; k++) {
            if (side > 0) idx.push(a + k, b + k, a + k + 1, b + k, b + k + 1, a + k + 1);
            else idx.push(a + k, a + k + 1, b + k, b + k, a + k + 1, b + k + 1);
          }
          const c = (i - 1) * 3, d = i * 3;
          if (side > 0) ri.push(c, c + 1, d, c + 1, d + 1, d, c + 2, c, d + 2, c, d, d + 2);
          else ri.push(c, d, c + 1, c + 1, d, d + 1, c + 2, d + 2, c, c, d + 2, d);
        }
      });
      parts.addRaw(pos, nrm, uv, idx, null, { color: inner, rough: 0.7, grain: 0.55 });
      parts.addRaw(rp, rn, ru, ri, null, { color: rail, rough: 0.6, grain: 0.6 });
    }
    // Inside of the transom (taffrail) closing the stern bulwarks.
    const r0 = rows[0];
    parts.box(0, (r0.yd + r0.ys) / 2, r0.z + 0.1, (r0.xo[0] - t) * 2, r0.ys - r0.yd, 0.12, { color: inner, rough: 0.7, grain: 0.5 });
    parts.box(0, r0.ys + 0.04, r0.z, r0.xo[3] * 2 + 0.1, 0.12, 0.34, { color: rail, rough: 0.6, grain: 0.6 });
  }

  /** A raised strip following the hull at `depth` below the smooth sheer line (wales, rub rails, gilded mouldings). */
  buildStrip(parts: Parts, nu: number, depth: number, height: number, out: number, color: THREE.Color, rough: number, metal: number) {
    const us = this.stations(nu);
    const p = new THREE.Vector3(), n = new THREE.Vector3();
    for (const side of [1, -1]) {
      const pos: number[] = [], nrm: number[] = [], uv: number[] = [], idx: number[] = [];
      let count = 0;
      for (const u of us) {
        const z = this.zOf(u, 0.9);
        const yc = this.sheerBase(z) - depth;
        if (yc < -this.D * 0.5 || this.solve(z, yc)[0] > 0.985) continue;
        for (const dy of [height / 2, -height / 2]) {
          this.surface(z, yc + dy, p, n);
          pos.push(p.x * side, p.y, p.z);
          nrm.push(n.x * side, n.y, n.z);
          pos.push((p.x + n.x * out) * side, p.y + n.y * out, p.z + n.z * out);
          nrm.push(n.x * side, n.y + (dy > 0 ? 0.6 : -0.6), n.z);
          uv.push(z / 3.5, 0, z / 3.5, 0.05);
        }
        if (count > 0) {
          const a = (count - 1) * 4, b = count * 4;
          // Quads: top (0-1), face (1-3), bottom (3-2).
          const quads: [number, number][] = [[0, 1], [1, 3], [3, 2]];
          for (const [k0, k1] of quads) {
            if (side > 0) idx.push(a + k0, b + k0, a + k1, b + k0, b + k1, a + k1);
            else idx.push(a + k0, a + k1, b + k0, b + k0, a + k1, b + k1);
          }
        }
        count++;
      }
      parts.addRaw(pos, nrm, uv, idx, null, { color, rough, metal, grain: metal > 0.5 ? 0 : 0.4 });
    }
  }

  /** Points for the convex-hull collider (hull below the rail). */
  colliderPoints(): Float32Array {
    const out: number[] = [];
    const p = new THREE.Vector3();
    for (let i = 0; i <= 10; i++) {
      for (let j = 0; j <= 4; j++) {
        this.point(i / 10, Math.min(1, j / 4), p);
        out.push(p.x, p.y, p.z, -p.x, p.y, p.z);
      }
    }
    return new Float32Array(out);
  }
}
