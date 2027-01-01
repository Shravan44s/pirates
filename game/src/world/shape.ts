/**
 * The analytic height function of one island: coast, beaches, hills, cliffs, the sea shelf, plus authored features
 * (town terraces, harbour basins, craters, coves). The heightfield grids sample this; nothing else shapes the land.
 */
import type { IslandDef } from '../story/data';
import { Noise } from './noise';
import { DEFAULT_TERRAIN, type Feature, type IslandLayout, type TerrainParams, type Where } from './layout-types';

const sstep = (a: number, b: number, v: number) => {
  const t = v <= a ? 0 : v >= b ? 1 : (v - a) / (b - a);
  return t * t * (3 - 2 * t);
};
const smin = (a: number, b: number, k: number) => {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
};

/** Far from every island the floor is deep, with slow swells so it is not perfectly flat. */
export const deepFloor = (n: Noise, x: number, z: number) => -100 + 9 * n.fbm(x / 700, z / 700, 3);

type Resolved =
  | { k: 'hill'; x: number; z: number; r: number; h: number; cone: boolean }
  | { k: 'flat'; x: number; z: number; r: number; h: number; edge: number }
  | { k: 'basin'; x: number; z: number; r: number; depth: number; edge: number }
  | { k: 'crater'; x: number; z: number; r: number; depth: number };

export class IslandShape {
  readonly p: TerrainParams;
  readonly R: number;
  readonly cx: number;
  readonly cz: number;
  readonly noise: Noise;
  private readonly feats: Resolved[] = [];
  private readonly islets: { x: number; z: number; r: number }[] = [];
  private readonly coves: { dx: number; dz: number; cosW: number }[] = [];
  private readonly ax: number;
  private readonly az: number;
  private readonly sqAspect: number;

  constructor(readonly def: IslandDef, readonly layout: IslandLayout, readonly globalNoise: Noise) {
    this.p = { ...DEFAULT_TERRAIN, ...layout.terrain };
    this.R = def.radius;
    this.cx = def.x;
    this.cz = def.z;
    this.noise = new Noise(layout.seed);
    const r = (this.p.rot * Math.PI) / 180;
    this.ax = Math.sin(r);
    this.az = -Math.cos(r);
    this.sqAspect = Math.sqrt(this.p.aspect);
    for (const f of layout.features) this.resolve(f);
  }

  private static fixed(w: Where): [number, number] {
    if (!Array.isArray(w)) throw new Error('Terrain features need fixed positions');
    return [w[0], w[1]];
  }

  private resolve(f: Feature) {
    if (f.k === 'cove') {
      const a = (f.deg * Math.PI) / 180;
      this.coves.push({ dx: Math.sin(a), dz: -Math.cos(a), cosW: Math.cos((f.width * Math.PI) / 180) });
      return;
    }
    const [x, z] = IslandShape.fixed(f.at);
    if (f.k === 'islet') this.islets.push({ x, z, r: f.r });
    else if (f.k === 'hill') this.feats.push({ k: 'hill', x, z, r: f.r, h: f.h, cone: !!f.cone });
    else if (f.k === 'flat') this.feats.push({ k: 'flat', x, z, r: f.r, h: f.h, edge: f.edge });
    else if (f.k === 'basin') this.feats.push({ k: 'basin', x, z, r: f.r, depth: f.depth, edge: f.edge });
    else this.feats.push({ k: 'crater', x, z, r: f.r, depth: f.depth });
  }

  /** 0..1: how much of a landing cove covers this local point. */
  coveMask(u: number, v: number) {
    let m = 0;
    const len = Math.hypot(u, v) || 1;
    for (const c of this.coves) {
      const cos = (u * c.dx + v * c.dz) / len;
      m = Math.max(m, sstep(c.cosW, c.cosW + (1 - c.cosW) * 0.5, cos));
    }
    return m;
  }

  /** 0..1: where sea cliffs stand along the coast. */
  cliffMask(u: number, v: number) {
    const p = this.p;
    if (p.cliffH <= 0 || p.cliffCover <= 0) return 0;
    const n = 0.5 + 0.5 * this.noise.fbm(u / 260 + 7, v / 260 - 3, 3);
    const m = p.cliffCover >= 1 ? 1 : sstep(1 - p.cliffCover - 0.08, 1 - p.cliffCover + 0.08, n);
    return m * (1 - this.coveMask(u, v));
  }

  /** Signed distance (m, approx.) from the coastline: negative on land. */
  coastDist(u: number, v: number) {
    const p = this.p, N = this.noise, R = this.R;
    let x = u, z = v;
    if (p.aspect !== 1) {
      const a = u * this.ax + v * this.az, b = -u * this.az + v * this.ax;
      x = a / this.sqAspect;
      z = b * this.sqAspect;
    }
    const wx = x + p.warp * N.fbm(u / 190, v / 190, 3);
    const wz = z + p.warp * N.fbm(u / 190 + 40, v / 190 - 30, 3);
    const cs = R * p.coastScale;
    const e = N.fbm(u / cs + 100, v / cs, 4);
    let s = Math.hypot(wx, wz) - R * (1 + p.coastNoise * e);
    for (const it of this.islets) {
      const d = Math.hypot(u - it.x, v - it.z) - it.r * (1 + 0.3 * N.fbm(u / 60, v / 60 + 9, 3));
      s = smin(s, d, 40);
    }
    return s;
  }

  /** Height at island-local (u, v), without the deep-sea floor clamp. */
  height(u: number, v: number): number {
    const p = this.p, N = this.noise;
    const s = this.coastDist(u, v);
    const cliff = this.cliffMask(u, v);
    const cove = this.coves.length ? this.coveMask(u, v) : 0;
    let h: number;
    if (s >= 0) {
      const shD = p.shallowD + cliff * 7;
      const shW = p.shallowW * (1 - 0.7 * cliff);
      const shallow = shD * (1 - Math.exp(-s / shW));
      const t = Math.min(1, s / p.shelfW);
      const shelf = 37 * t * t * (3 - 2 * t);
      const drop = 60 * sstep(p.shelfW * 0.85, p.shelfW + 220, s);
      const rip = 0.5 * N.fbm(u / 23, v / 23, 2) * sstep(0, 20, s);
      h = -(shallow + shelf + drop) + rip;
    } else {
      const inland = -s;
      const bw = p.beachW * (1 + cove * 0.8);
      const bt = Math.min(1, inland / bw);
      const beach = p.beachH * (1 - (1 - bt) * (1 - bt));
      let cliffs = 0;
      if (cliff > 0) {
        // Cliff height and set-back wander along the coast; the face gets buttresses and gullies.
        const vary = Math.min(1.15, Math.max(0.3, 0.72 + 1.1 * N.fbm(u / 110 + 11, v / 110 - 4, 3)));
        const at = Math.max(2, p.cliffAt + 8 * N.fbm(u / 45 - 2, v / 45 + 9, 2) + 5 * N.ridged(u / 17 + 3, v / 17, 2));
        const k = sstep(at, at + p.cliffW, inland);
        const face = k * (1 - k) * 4;
        cliffs = p.cliffH * cliff * vary * k + cliff * face * (3.5 * N.ridged(u / 11, v / 11, 3) - 1.5);
      }
      const core = sstep(bw * 0.6, bw * 0.6 + p.rise, inland);
      const hs = p.hillScale;
      const hn = 0.5 + 0.5 * N.fbm(u / hs, v / hs, 5);
      const rid = p.ridge > 0 ? N.ridged(u / (hs * 1.3) + 5, v / (hs * 1.3), 4) : 0;
      let hills = p.hillH * Math.pow(core, p.hillPow) * (hn * (1 - p.ridge) + rid * p.ridge);
      if (p.terrace > 0) {
        const step = 11;
        const tt = hills / step, fl = Math.floor(tt);
        hills = hills + ((fl + sstep(0.3, 0.7, tt - fl)) * step - hills) * p.terrace;
      }
      const dunes = p.dunes * N.fbm(u / 15, v / 15, 2) * (1 - core * 0.8) * sstep(0, 10, inland);
      const rough = 0.5 * N.fbm(u / 7, v / 7, 2) * core;
      h = beach + cliffs + hills * (1 - 0.5 * cove * (1 - core)) + dunes + rough;
      if (p.channels > 0) {
        // Winding creeks: where a low-frequency noise crosses zero, cut a channel down below sea level.
        const c = Math.abs(N.fbm(u / 110 + 3, v / 110 - 8, 3));
        const depth = p.channels * (1 - sstep(0.03, 0.09, c)) * sstep(4, 20, inland);
        h -= depth + 0.6 * depth * (h > 0 ? 1 : 0);
      }
    }
    for (const f of this.feats) h = this.applyFeature(f, u, v, h);
    return h;
  }

  private applyFeature(f: Resolved, u: number, v: number, h: number) {
    const dx = u - f.x, dz = v - f.z;
    const d = Math.sqrt(dx * dx + dz * dz);
    switch (f.k) {
      case 'hill': {
        if (d >= f.r) return h;
        const t = d / f.r;
        if (f.cone) {
          const gully = 1 + 0.12 * this.noise.ridged(u / 40, v / 40, 3) - 0.06;
          return h + f.h * Math.pow(1 - t, 1.6) * gully;
        }
        return h + f.h * (0.5 + 0.5 * Math.cos(Math.PI * t));
      }
      case 'flat': {
        if (d >= f.r + f.edge) return h;
        const m = 1 - sstep(f.r, f.r + f.edge, d);
        return h + (f.h + 0.15 * this.noise.n(u / 9, v / 9) - h) * m;
      }
      case 'basin': {
        if (d >= f.r + f.edge) return h;
        const m = 1 - sstep(f.r, f.r + f.edge, d);
        return Math.min(h, h + (-f.depth - h) * m);
      }
      case 'crater': {
        const t = d / f.r;
        if (t > 1.6) return h;
        const rim = 7 * Math.exp(-((t - 1) * (t - 1)) / 0.05);
        const bowl = f.depth * (1 - sstep(0.45, 1.0, t));
        return h + rim - bowl;
      }
    }
  }

  /** World-space height including the deep-sea floor. */
  worldHeight(x: number, z: number) {
    return Math.max(this.height(x - this.cx, z - this.cz), deepFloor(this.globalNoise, x, z));
  }

  /** Resolves a `Where` to local (x, z). Bearing form: walk out along the bearing to the first point below `h`. */
  locate(w: Where, out: [number, number] = [0, 0]): [number, number] {
    if (Array.isArray(w)) { out[0] = w[0]; out[1] = w[1]; return out; }
    const spec = w as Exclude<Where, readonly [number, number]>;
    const a = (spec.deg * Math.PI) / 180, dx = Math.sin(a), dz = -Math.cos(a);
    let dist = spec.from ?? this.R * 0.15;
    const maxD = this.R * 2.2;
    while (dist < maxD && this.height(dx * dist, dz * dist) >= spec.h) dist += 1;
    dist += spec.off ?? 0;
    const side = spec.side ?? 0;
    out[0] = dx * dist - dz * side;
    out[1] = dz * dist + dx * side;
    return out;
  }
}
