/**
 * Textures the sea is made of, generated in code at start-up (no downloads):
 *   - detail: RG = tiling ripple normal (x, z), B = foam bubbles pattern, A = ripple height. Mipmapped, repeats.
 *   - seabed test map: a sandy island with a reef shelf, to see shallow water before the islands exist.
 */
import * as THREE from 'three/webgpu';
import { Rng } from '../core/math';

/** 256 x 256 tiling detail texture (about 40 ms to build). */
export function makeDetailTexture(size = 256, seed = 7): THREE.DataTexture {
  const rng = new Rng(seed);
  // ripple height: a sum of sinusoids with integer wave numbers, so it tiles exactly; amplitude falls with frequency
  const waves: [number, number, number, number][] = [];
  for (let i = 0; i < 56; i++) {
    let kx = 0, ky = 0;
    while (kx === 0 && ky === 0) { kx = rng.int(-14, 14); ky = rng.int(-14, 14); }
    const kl = Math.hypot(kx, ky);
    if (kl < 2.5) { i--; continue; }
    waves.push([kx, ky, 1 / Math.pow(kl, 1.35), rng.range(0, Math.PI * 2)]);
  }
  const n = size * size;
  const hx = new Float32Array(n), hy = new Float32Array(n), h = new Float32Array(n);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let sx = 0, sy = 0, sh = 0;
      const u = (x / size) * Math.PI * 2, v = (y / size) * Math.PI * 2;
      for (const [kx, ky, a, ph] of waves) {
        const th = kx * u + ky * v + ph;
        // sharpen the ripples a little (trochoid-like): more of a crest, less of a trough
        const s = Math.sin(th), c = Math.cos(th);
        sh += a * s;
        sx += a * kx * c;
        sy += a * ky * c;
      }
      const i = y * size + x;
      hx[i] = sx; hy[i] = sy; h[i] = sh;
    }
  }
  let maxS = 0, maxH = 0;
  for (let i = 0; i < n; i++) { maxS = Math.max(maxS, Math.abs(hx[i]), Math.abs(hy[i])); maxH = Math.max(maxH, Math.abs(h[i])); }
  const foam = worley(size, 9, rng);
  const data = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) {
    data[i * 4] = Math.round((hx[i] / maxS) * 127 + 128);
    data[i * 4 + 1] = Math.round((hy[i] / maxS) * 127 + 128);
    data[i * 4 + 2] = Math.round(foam[i] * 255);
    data[i * 4 + 3] = Math.round((h[i] / maxH) * 127 + 128);
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Foam bubbles: cell edges of a tiling Worley (F2 - F1) pattern, which looks like the lacy web foam leaves behind,
 * with a second finer layer for the small bubbles.
 */
function worley(size: number, cells: number, rng: Rng) {
  const layer = (c: number) => {
    const pts = new Float32Array(c * c * 2);
    for (let i = 0; i < c * c; i++) { pts[i * 2] = rng.next(); pts[i * 2 + 1] = rng.next(); }
    const out = new Float32Array(size * size);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const fx = (x / size) * c, fy = (y / size) * c;
        const cx = Math.floor(fx), cy = Math.floor(fy);
        let d1 = 9, d2 = 9;
        for (let oy = -1; oy <= 1; oy++) {
          for (let ox = -1; ox <= 1; ox++) {
            const gx = cx + ox, gy = cy + oy;
            const wx = ((gx % c) + c) % c, wy = ((gy % c) + c) % c;
            const px = gx + pts[(wy * c + wx) * 2], py = gy + pts[(wy * c + wx) * 2 + 1];
            const d = Math.hypot(px - fx, py - fy);
            if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) d2 = d;
          }
        }
        out[y * size + x] = d2 - d1;
      }
    }
    return out;
  };
  const a = layer(cells), b = layer(cells * 3);
  const out = new Float32Array(size * size);
  for (let i = 0; i < out.length; i++) {
    const web = 1 - Math.min(1, a[i] / 0.22); // bright along cell edges
    const fine = 1 - Math.min(1, b[i] / 0.3);
    out[i] = Math.min(1, web * 0.75 + fine * 0.45);
  }
  return out;
}

/**
 * Test seabed: a round island (sand above water) ringed by a shallow turquoise shelf that drops to deep water.
 * Half-float heights in metres (half floats filter everywhere; 32-bit floats do not on every GPU), covering `size` metres. Use with `ocean.setSeabed(tex, cx - size / 2, cz - size / 2, size)`.
 */
export function makeTestSeabed(res = 256, size = 600, islandRadius = 60): THREE.DataTexture {
  const data = new Uint16Array(res * res);
  const rng = new Rng(3);
  const bumps: [number, number, number][] = [];
  for (let i = 0; i < 12; i++) bumps.push([rng.range(-1, 1) * size * 0.3, rng.range(-1, 1) * size * 0.3, rng.range(8, 30)]);
  for (let y = 0; y < res; y++) {
    for (let x = 0; x < res; x++) {
      const wx = (x / (res - 1) - 0.5) * size, wz = (y / (res - 1) - 0.5) * size;
      const ang = Math.atan2(wz, wx);
      const r = Math.hypot(wx, wz) / (islandRadius * (1 + 0.18 * Math.sin(ang * 3) + 0.1 * Math.cos(ang * 5)));
      // dome above water inside the island, a gentle sandy shelf out to ~2.2 radii, then a drop-off to 40 m
      let hgt = r < 1 ? 6 * (1 - r * r) : r < 2.4 ? -Math.pow((r - 1) / 1.4, 1.6) * 5.5 : -5.5 - (r - 2.4) * 18;
      for (const [bx, bz, br] of bumps) {
        const d = Math.hypot(wx - bx, wz - bz) / br;
        if (d < 1) hgt += (1 - d * d) * 1.6; // coral heads
      }
      data[y * res + x] = THREE.DataUtils.toHalfFloat(Math.max(-40, hgt));
    }
  }
  const tex = new THREE.DataTexture(data, res, res, THREE.RedFormat, THREE.HalfFloatType);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}
