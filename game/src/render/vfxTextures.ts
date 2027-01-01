/**
 * Particle textures, generated in code at start-up (no downloads).
 *   smoke atlas (4 x 4 frames of 128 px): RG = puff normal (x, y) for lighting, A = density.
 *     0-7 billowing puffs, 8 droplet, 9 water streak, 10 dust wisp, 11 soft ball, 12-15 torn puffs
 *   glow atlas (4 x 4 frames of 64 px), R = brightness:
 *     0 flash starburst, 1-2 flame tongues, 3 spark, 4 glint star, 5 ember, 6 fireball, 7 shock ring
 */
import * as THREE from 'three/webgpu';
import { Rng, fbm2, noise2 } from '../core/math';

export const SMOKE = { puff: 0, puffCount: 8, droplet: 8, streak: 9, dust: 10, ball: 11, torn: 12 } as const;
export const GLOW = { flash: 0, flame: 1, spark: 3, glint: 4, ember: 5, fireball: 6, ring: 7 } as const;

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

export function makeSmokeAtlas(): THREE.DataTexture {
  const F = 128, N = 4, W = F * N;
  const data = new Uint8Array(W * W * 4);
  const dens = new Float32Array(F * F);
  const rng = new Rng(21);
  for (let f = 0; f < 16; f++) {
    const fx = (f % N) * F, fy = Math.floor(f / N) * F;
    const seed = f * 13.7;
    // density field for this frame
    const blobs: [number, number, number][] = [];
    const nb = f < 8 ? 9 : f >= 12 ? 6 : 0;
    for (let b = 0; b < nb; b++) {
      const a = rng.range(0, Math.PI * 2), r = rng.range(0, f >= 12 ? 0.24 : 0.2);
      blobs.push([Math.cos(a) * r, Math.sin(a) * r, rng.range(0.12, 0.21)]);
    }
    for (let y = 0; y < F; y++) {
      for (let x = 0; x < F; x++) {
        const u = (x + 0.5) / F - 0.5, v = (y + 0.5) / F - 0.5;
        const r = Math.hypot(u, v);
        let d = 0;
        if (f < 8 || f >= 12) {
          // domain-warped billows: a cluster of soft balls eaten away by fractal noise at the edges
          const wu = u + 0.06 * fbm2(u * 4 + seed, v * 4, 3, f + 80), wv = v + 0.06 * fbm2(u * 4, v * 4 - seed, 3, f + 90);
          for (const [bx, by, br] of blobs) {
            const q = Math.hypot(wu - bx, wv - by) / br;
            d += Math.exp(-q * q * 1.7);
          }
          const n = fbm2(wu * 5 + seed, wv * 5 - seed, 5, f);
          const n2 = fbm2(wu * 13 - seed, wv * 13 + seed, 4, f + 40);
          // soft density profile: dense-ish core, long wispy falloff, lumpy modulation inside
          d = 1 - Math.exp(-d * 1.7);
          d = d * (0.7 + 0.38 * n) + 0.14 * n2 - (f >= 12 ? 0.14 : 0.03);
          d = clamp01(d) * clamp01((0.5 - r) / 0.24);
          d = Math.sqrt(d * d * (3 - 2 * d));
        } else if (f === SMOKE.droplet) {
          d = clamp01(1 - r / 0.42);
          d = Math.pow(d, 0.6);
        } else if (f === SMOKE.streak) {
          const q = Math.hypot(u / 0.16, (v + 0.1) / 0.42);
          d = clamp01(1 - q) * (0.7 + 0.5 * fbm2(u * 10, v * 30, 3, 5));
        } else if (f === SMOKE.dust) {
          d = clamp01(1 - r / 0.48) * (0.35 + 0.9 * fbm2(u * 5 + 3, v * 5, 5, 9)) - 0.1;
        } else {
          d = Math.exp(-(r * r) / 0.035);
        }
        dens[y * F + x] = clamp01(f < 8 || f >= 12 ? d : d * 1.25);
      }
    }
    // normals from a sphere-ish bulge plus the density gradient: lit puffs look round and lumpy
    for (let y = 0; y < F; y++) {
      for (let x = 0; x < F; x++) {
        const i = y * F + x;
        const xl = dens[y * F + Math.max(0, x - 1)], xr = dens[y * F + Math.min(F - 1, x + 1)];
        const yd = dens[Math.max(0, y - 1) * F + x], yu = dens[Math.min(F - 1, y + 1) * F + x];
        const u = (x + 0.5) / F - 0.5, v = (y + 0.5) / F - 0.5;
        let nx = -(xr - xl) * 6 + u * 1.6, ny = -(yu - yd) * 6 + v * 1.6;
        const l = Math.hypot(nx, ny);
        if (l > 0.95) { nx *= 0.95 / l; ny *= 0.95 / l; }
        const o = ((fy + y) * W + fx + x) * 4;
        data[o] = Math.round(nx * 127 + 128);
        data[o + 1] = Math.round(ny * 127 + 128);
        data[o + 2] = 255;
        data[o + 3] = Math.round(dens[i] * 255);
      }
    }
  }
  return finish(data, W);
}

export function makeGlowAtlas(): THREE.DataTexture {
  const F = 64, N = 4, W = F * N;
  const data = new Uint8Array(W * W * 4);
  for (let f = 0; f < 16; f++) {
    const fx = (f % N) * F, fy = Math.floor(f / N) * F;
    for (let y = 0; y < F; y++) {
      for (let x = 0; x < F; x++) {
        const u = (x + 0.5) / F - 0.5, v = (y + 0.5) / F - 0.5;
        const r = Math.hypot(u, v);
        const a = Math.atan2(v, u);
        let b = 0;
        if (f === GLOW.flash) {
          const rays = Math.pow(Math.abs(Math.cos(a * 3 + noise2(a * 2, 0, 3))), 8) * 0.6 + 0.4;
          b = Math.exp(-r * r * 60) + Math.exp(-r * 9) * rays * 0.6;
          b *= clamp01((0.5 - r) / 0.1);
        } else if (f === 1 || f === 2) {
          // flame tongue: wide at the bottom, licking upwards, broken up by noise
          const vv = v + 0.32;
          const width = 0.3 * (1 - clamp01(vv / 0.85)) + 0.03;
          const wob = noise2(vv * 9 + f * 5, f, 7) * 0.06;
          b = clamp01(1 - Math.abs(u - wob * vv * 2) / width) * clamp01(vv / 0.08) * clamp01((0.8 - vv) / 0.5);
          b *= 0.6 + 0.6 * fbm2(u * 10 + f, v * 6, 3, f);
          b = Math.pow(clamp01(b), 1.3);
        } else if (f === GLOW.spark || f === GLOW.ember) {
          b = Math.exp(-r * r * (f === GLOW.spark ? 90 : 45));
        } else if (f === GLOW.glint) {
          const cross = Math.exp(-Math.abs(u) * 60) * Math.exp(-Math.abs(v) * 7) + Math.exp(-Math.abs(v) * 60) * Math.exp(-Math.abs(u) * 7);
          b = Math.exp(-r * r * 160) + cross * 0.8;
        } else if (f === GLOW.fireball) {
          b = clamp01(1 - r / 0.46) * (0.55 + 0.7 * fbm2(u * 7, v * 7, 4, 33));
          b = Math.pow(clamp01(b), 1.2);
        } else if (f === GLOW.ring) {
          b = Math.exp(-Math.pow((r - 0.38) / 0.04, 2));
        } else {
          b = Math.exp(-r * r * 30);
        }
        const o = ((fy + y) * W + fx + x) * 4;
        const c = Math.round(clamp01(b) * 255);
        data[o] = data[o + 1] = data[o + 2] = c;
        data[o + 3] = 255;
      }
    }
  }
  return finish(data, W);
}

function finish(data: Uint8Array, w: number) {
  const t = new THREE.DataTexture(data, w, w, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}
