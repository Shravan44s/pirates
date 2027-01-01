/**
 * Decides which ground layer covers each terrain vertex: grass, rock, dirt and volcanic heat (sand is what is left).
 * Rules by height, slope and biome, plus the authored zones (town ground, camp clearings, paths, lava flows).
 */
import type { Biome } from '../core/types';
import type { IslandShape } from './shape';

const sstep = (a: number, b: number, v: number) => {
  const t = (v - a) / (b - a);
  const c = t < 0 ? 0 : t > 1 ? 1 : t;
  return c * c * (3 - 2 * c);
};

interface Seg { ax: number; az: number; bx: number; bz: number; w: number; kind: 'dirt' | 'clear' | 'path' | 'lava'; r: number }

export class SplatPainter {
  private readonly zones: Seg[] = [];
  private readonly crater: { x: number; z: number; r: number } | null = null;
  private readonly grassLine: number;

  constructor(private readonly shape: IslandShape, private readonly biome: Biome) {
    const a: [number, number] = [0, 0], b: [number, number] = [0, 0];
    for (const z of shape.layout.zones) {
      shape.locate(z.at, a);
      if (z.to) shape.locate(z.to, b); else { b[0] = a[0]; b[1] = a[1]; }
      this.zones.push({ ax: a[0] + shape.cx, az: a[1] + shape.cz, bx: b[0] + shape.cx, bz: b[1] + shape.cz, w: z.w ?? 0, kind: z.kind, r: z.r });
    }
    for (const f of shape.layout.features) {
      if (f.k === 'crater' && Array.isArray(f.at)) this.crater = { x: f.at[0] + shape.cx, z: f.at[1] + shape.cz, r: f.r };
    }
    this.grassLine = shape.p.beachH + (biome === 'mangrove' ? -0.3 : biome === 'reef' ? 0.5 : 0.7);
  }

  /** Writes 4 bytes (grass, rock, dirt, heat) for world (x, z) with height h and normal y `ny`. */
  paint(x: number, z: number, h: number, ny: number, out: Uint8Array, o: number) {
    const shape = this.shape, N = shape.noise, biome = this.biome;
    const u = x - shape.cx, v = z - shape.cz;
    const n1 = N.n(u / 23 + 50, v / 23), n2 = N.n(u / 7 - 20, v / 7 + 3);
    const slope = 1 - ny;

    let rock = sstep(0.13, 0.3, slope + n2 * 0.04);
    const cliff = shape.cliffMask(u, v);
    if (cliff > 0 && h > 2.5) rock = Math.max(rock, cliff * sstep(0.05, 0.16, slope));
    if (h < -3) rock = Math.max(rock, sstep(0.45, 0.7, n1 + 0.2 * n2) * sstep(-3, -8, h));
    if (biome === 'volcanic') rock = Math.max(rock, sstep(18, 55, h + n1 * 10) * 0.9);
    if (biome === 'storm' && h > 20) rock = Math.max(rock, sstep(0.2, 0.6, n1) * 0.7);
    if (biome === 'jungle' && h > 30) rock = Math.max(rock, sstep(0.1, 0.22, slope) * 0.9);

    const line = this.grassLine + n1 * 0.6 + n2 * 0.2;
    let grass = sstep(line, line + 1.3, h) * (1 - rock);
    if (biome === 'volcanic') grass *= sstep(0.0, 0.5, n1 + 0.15) * (1 - sstep(14, 35, h));
    if (biome === 'reef') grass *= sstep(-0.2, 0.3, n1);

    let dirt = 0, heat = 0;
    if (biome === 'mangrove') dirt = Math.max(dirt, sstep(1.6, 0.6, h) * sstep(-1.2, -0.2, h) * 0.9);
    for (const s of this.zones) {
      const d = segDist(x, z, s);
      if (s.kind === 'dirt') dirt = Math.max(dirt, sstep(s.r, s.r * 0.55, d + n2 * 2.5));
      else if (s.kind === 'path') dirt = Math.max(dirt, sstep(s.w * 0.5 + 0.8, s.w * 0.25, d + n2 * 0.7) * 0.95);
      else if (s.kind === 'lava') heat = Math.max(heat, sstep(s.w, s.w * 0.3, d + n1 * 3));
    }
    if (this.crater) {
      const d = Math.hypot(x - this.crater.x, z - this.crater.z) / this.crater.r;
      heat = Math.max(heat, sstep(0.75, 0.35, d + n2 * 0.08));
    }
    if (h < 0.3) heat *= sstep(-0.5, 0.3, h);
    if (heat > 0) rock = Math.max(rock, heat);
    dirt *= 1 - rock * 0.7;

    const sum = grass + rock + dirt;
    if (sum > 1) { grass /= sum; rock /= sum; dirt /= sum; }
    out[o] = grass * 255;
    out[o + 1] = rock * 255;
    out[o + 2] = dirt * 255;
    out[o + 3] = heat * 255;
  }

  /** True where vegetation should not grow (paths, town ground, clearings, lava). */
  cleared(x: number, z: number, margin = 0) {
    for (const s of this.zones) {
      const d = segDist(x, z, s);
      const r = s.kind === 'path' ? s.w * 0.5 + 1.2 : s.kind === 'lava' ? s.w + 4 : s.r;
      if (d < r + margin) return true;
    }
    return false;
  }
}

function segDist(x: number, z: number, s: Seg) {
  const dx = s.bx - s.ax, dz = s.bz - s.az;
  const l2 = dx * dx + dz * dz;
  let t = l2 > 0 ? ((x - s.ax) * dx + (z - s.az) * dz) / l2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const px = s.ax + dx * t - x, pz = s.az + dz * t - z;
  return Math.sqrt(px * px + pz * pz);
}
