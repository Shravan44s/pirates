/**
 * Terrain and prop texture sets (public/assets/terrain). Each set is two WebPs built from CC0 Poly Haven scans:
 * `<name>_d` = albedo RGB + height A, `<name>_n` = OpenGL normal RGB + roughness A.
 * Alpha carries data, so images are decoded without premultiplying (ImageBitmap, premultiplyAlpha: 'none').
 * Textures are created immediately (empty until loaded) so materials can be built synchronously.
 */
import * as THREE from 'three/webgpu';

export type TexName =
  | 'sand' | 'grass' | 'forest' | 'mud' | 'rock' | 'basalt'
  | 'planks' | 'stonewall' | 'rooftiles' | 'thatch' | 'plaster';

export interface TexSet { d: THREE.Texture; n: THREE.Texture }

const BASE = '/assets/terrain/';
const cache = new Map<TexName, TexSet>();
const pending: Promise<void>[] = [];

function make(url: string, srgb: boolean) {
  // No image yet: the renderer binds a default texture until the bitmap arrives and needsUpdate is set.
  const tex = new THREE.Texture();
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.flipY = false;
  tex.anisotropy = 8;
  const p = fetch(url)
    .then((r) => (r.ok ? r.blob() : Promise.reject(new Error(`${url}: ${r.status}`))))
    .then((b) => createImageBitmap(b, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }))
    .then((bmp) => {
      tex.image = bmp;
      tex.needsUpdate = true;
    })
    .catch((e) => console.warn('terrain texture', e));
  pending.push(p);
  return tex;
}

export function texSet(name: TexName): TexSet {
  let s = cache.get(name);
  if (!s) {
    s = { d: make(`${BASE}${name}_d.webp`, true), n: make(`${BASE}${name}_n.webp`, false) };
    cache.set(name, s);
  }
  return s;
}

/** Resolves once every texture requested so far has loaded (or failed). */
export const texturesReady = () => Promise.all(pending).then(() => undefined);

let noiseTex: THREE.DataTexture | null = null;

/** Tileable 256x256 value-noise texture: R fine, G medium, B coarse, A cellular-ish blotches. For macro variation. */
export function noiseTexture() {
  if (noiseTex) return noiseTex;
  const S = 256;
  const data = new Uint8Array(S * S * 4);
  const hash = (x: number, y: number, s: number) => {
    let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(s, 1442695041);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
  };
  const vnoise = (x: number, y: number, period: number, s: number) => {
    const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
    const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
    const p = (i: number, j: number) => hash(((i % period) + period) % period, ((j % period) + period) % period, s);
    const a = p(xi, yi), b = p(xi + 1, yi), c = p(xi, yi + 1), d = p(xi + 1, yi + 1);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  };
  const fbm = (x: number, y: number, base: number, oct: number, s: number) => {
    let sum = 0, amp = 0.5, norm = 0, f = base;
    for (let o = 0; o < oct; o++) {
      sum += amp * vnoise((x / S) * f, (y / S) * f, f, s + o);
      norm += amp; amp *= 0.5; f *= 2;
    }
    return sum / norm;
  };
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const i = (y * S + x) * 4;
      data[i] = fbm(x, y, 16, 3, 1) * 255;
      data[i + 1] = fbm(x, y, 6, 4, 7) * 255;
      data[i + 2] = fbm(x, y, 2, 5, 13) * 255;
      const b = fbm(x, y, 8, 2, 21);
      data[i + 3] = Math.min(255, Math.max(0, (b - 0.35) * 3 * 255));
    }
  }
  noiseTex = new THREE.DataTexture(data, S, S, THREE.RGBAFormat);
  noiseTex.wrapS = noiseTex.wrapT = THREE.RepeatWrapping;
  noiseTex.magFilter = THREE.LinearFilter;
  noiseTex.minFilter = THREE.LinearMipmapLinearFilter;
  noiseTex.generateMipmaps = true;
  noiseTex.needsUpdate = true;
  return noiseTex;
}
