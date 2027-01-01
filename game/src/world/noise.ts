/**
 * Fast seeded 2D gradient noise for terrain shaping. The island height functions call this millions of times while
 * building heightfields, so it uses a flat permutation table and no closures or allocation per call.
 */
import { Rng } from '../core/math';

const GRAD_X = new Float32Array(16);
const GRAD_Z = new Float32Array(16);
for (let i = 0; i < 16; i++) {
  const a = (i / 16) * Math.PI * 2 + 0.2;
  GRAD_X[i] = Math.cos(a);
  GRAD_Z[i] = Math.sin(a);
}

export class Noise {
  private readonly p = new Uint8Array(512);

  constructor(seed: number | string) {
    const rng = new Rng(seed);
    const base = new Uint8Array(256);
    for (let i = 0; i < 256; i++) base[i] = i;
    for (let i = 255; i > 0; i--) {
      const j = Math.floor(rng.next() * (i + 1));
      const t = base[i]; base[i] = base[j]; base[j] = t;
    }
    for (let i = 0; i < 512; i++) this.p[i] = base[i & 255];
  }

  /** Gradient noise, roughly in [-1, 1]. */
  n(x: number, z: number): number {
    const p = this.p;
    const xf0 = Math.floor(x), zf0 = Math.floor(z);
    const xi = xf0 & 255, zi = zf0 & 255;
    const fx = x - xf0, fz = z - zf0;
    const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
    const v = fz * fz * fz * (fz * (fz * 6 - 15) + 10);
    const a = p[xi] + zi, b = p[xi + 1] + zi;
    const g00 = p[a] & 15, g10 = p[b] & 15, g01 = p[a + 1] & 15, g11 = p[b + 1] & 15;
    const d00 = GRAD_X[g00] * fx + GRAD_Z[g00] * fz;
    const d10 = GRAD_X[g10] * (fx - 1) + GRAD_Z[g10] * fz;
    const d01 = GRAD_X[g01] * fx + GRAD_Z[g01] * (fz - 1);
    const d11 = GRAD_X[g11] * (fx - 1) + GRAD_Z[g11] * (fz - 1);
    const x0 = d00 + (d10 - d00) * u, x1 = d01 + (d11 - d01) * u;
    return (x0 + (x1 - x0) * v) * 1.41;
  }

  /** Fractal sum, roughly in [-1, 1]. */
  fbm(x: number, z: number, octaves = 5, gain = 0.5, lac = 2.03): number {
    let sum = 0, amp = 1, norm = 0;
    for (let o = 0; o < octaves; o++) {
      sum += amp * this.n(x + o * 17.3, z - o * 9.1);
      norm += amp;
      amp *= gain;
      x *= lac; z *= lac;
    }
    return sum / norm;
  }

  /** Ridged fractal in [0, 1]: sharp crests where the noise crosses zero (mountain ridges, channels). */
  ridged(x: number, z: number, octaves = 4): number {
    let sum = 0, amp = 1, norm = 0, prev = 1;
    for (let o = 0; o < octaves; o++) {
      let r = 1 - Math.abs(this.n(x + o * 31.7, z + o * 11.3));
      r *= r;
      sum += r * amp * prev;
      norm += amp;
      prev = r;
      amp *= 0.5;
      x *= 2.01; z *= 2.01;
    }
    return sum / norm;
  }
}
