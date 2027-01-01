/**
 * Leaf, grass and bark textures painted in code on a canvas (no downloads). One 1024x1024 foliage atlas (albedo +
 * alpha cut-out) and two small bark textures. Transparent texels get the colour of their nearest leaf so mipmaps don't
 * grow dark fringes around cut-out edges.
 */
import * as THREE from 'three/webgpu';
import { Rng } from '../core/math';

/** UV rectangles in the atlas: [u0, v0, u1, v1], v measured from the top (textures are not flipped). */
export const ATLAS = {
  palm: [0, 0, 1, 0.25] as const,
  broadleaf: [[0, 0.25, 0.25, 0.5], [0.25, 0.25, 0.5, 0.5]] as const,
  fern: [0.5, 0.25, 1, 0.5] as const,
  grass: [0, 0.5, 0.5, 0.75] as const,
  /** The first bush cell carries blossoms. */
  bush: [[0.5, 0.5, 0.75, 0.75], [0.75, 0.5, 1, 0.75]] as const,
  smallLeaf: [[0, 0.75, 0.25, 1], [0.25, 0.75, 0.5, 1]] as const,
  seaweed: [0.5, 0.75, 1, 1] as const,
};

type Ctx = CanvasRenderingContext2D;
const S = 1024;

function canvas(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}

const hsl = (h: number, s: number, l: number, a = 1) => `hsla(${h},${s}%,${l}%,${a})`;

function leaf(ctx: Ctx, x: number, y: number, ang: number, len: number, wid: number, fill: string, vein?: string) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(ang);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.quadraticCurveTo(len * 0.45, -wid, len, 0);
  ctx.quadraticCurveTo(len * 0.45, wid, 0, 0);
  ctx.fillStyle = fill;
  ctx.fill();
  if (vein) {
    ctx.strokeStyle = vein;
    ctx.lineWidth = Math.max(0.6, wid * 0.12);
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(len * 0.92, 0); ctx.stroke();
  }
  ctx.restore();
}

/** Leaf shaded from a darker base to a lighter tip (reads as volume once many overlap). */
function leafG(ctx: Ctx, x: number, y: number, ang: number, len: number, wid: number, h: number, sat: number, l0: number, l1: number) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(ang);
  const g = ctx.createLinearGradient(0, 0, len, 0);
  g.addColorStop(0, hsl(h, sat, l0));
  g.addColorStop(1, hsl(h - 6, sat + 5, l1));
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.bezierCurveTo(len * 0.25, -wid, len * 0.7, -wid * 0.9, len, 0);
  ctx.bezierCurveTo(len * 0.7, wid * 0.9, len * 0.25, wid, 0, 0);
  ctx.fillStyle = g;
  ctx.fill();
  ctx.strokeStyle = hsl(h, sat - 10, l0 - 5, 0.6);
  ctx.lineWidth = Math.max(0.7, wid * 0.1);
  ctx.beginPath(); ctx.moveTo(len * 0.05, 0); ctx.lineTo(len * 0.9, 0); ctx.stroke();
  ctx.restore();
}

/** A round, irregular clump of leaves on a few twigs, lit from the top-left. */
function canopy(ctx: Ctx, r: Rng, ox: number, oy: number, w: number, h: number, twigs: number, per: number, size: number, hue: number, light: number, round: number) {
  const cx = ox + w / 2, cy = oy + h / 2, R = Math.min(w, h) / 2;
  for (let t = 0; t < twigs; t++) {
    const a = r.next() * Math.PI * 2, d = Math.sqrt(r.next()) * R * 0.5;
    const tx = cx + Math.cos(a) * d, ty = cy + Math.sin(a) * d;
    for (let j = 0; j < per; j++) {
      const out = Math.atan2(ty - cy, tx - cx);
      const ang = (d < R * 0.1 ? r.next() * Math.PI * 2 : out) + r.range(-1.3, 1.3);
      const len = size * r.range(0.75, 1.15);
      // Keep the leaf tips inside the cell.
      const ex = tx + Math.cos(ang) * len, ey = ty + Math.sin(ang) * len;
      if (Math.hypot(ex - cx, ey - cy) > R - 3) continue;
      const lit = ((cx - ex) + (cy - ey)) / (R * 2);
      const l = light + lit * 10 + r.range(-5, 5);
      leafG(ctx, tx, ty, ang, len, len * round, hue + r.range(-8, 8), 48 + r.next() * 18, l - 7, l + 9);
    }
  }
}

function palmFrond(ctx: Ctx, r: Rng) {
  const y0 = 128, x0 = 8, x1 = 1016;
  // Leaflets first so the rachis sits on top.
  for (let side = -1; side <= 1; side += 2) {
    for (let i = 0; i < 84; i++) {
      const t = i / 84;
      const x = x0 + (x1 - x0) * t;
      const len = 122 * Math.sin(Math.PI * (0.08 + 0.9 * t)) * (0.88 + r.next() * 0.2) + 8;
      const ang = side * (0.9 - t * 0.35) + r.range(-0.05, 0.05);
      const l = 27 + r.next() * 10 - t * 3;
      const hue = 80 + r.range(-6, 10) + (t > 0.9 ? -18 : 0);
      leafG(ctx, x, y0, ang, len, 7 + r.next() * 2.5, hue, 50 + r.next() * 12, l - 6, l + 10);
      if (r.chance(0.12)) leaf(ctx, x + len * 0.8 * Math.cos(ang), y0 + len * 0.8 * Math.sin(ang), ang, len * 0.18, 4, hsl(38, 45, 38));
    }
  }
  ctx.strokeStyle = hsl(60, 35, 30);
  ctx.lineWidth = 7;
  ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y0); ctx.stroke();
  ctx.strokeStyle = hsl(60, 30, 45);
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(x0, y0 - 1); ctx.lineTo(x1, y0 - 1); ctx.stroke();
}

function fern(ctx: Ctx, r: Rng) {
  const ox = 512, y0 = 384, x0 = ox + 6, x1 = ox + 506;
  for (let side = -1; side <= 1; side += 2) {
    for (let i = 0; i < 46; i++) {
      const t = i / 46;
      const x = x0 + (x1 - x0) * t;
      const len = 96 * Math.sin(Math.PI * (0.12 + 0.86 * t)) + 6;
      const ang = side * (1.15 - t * 0.3);
      for (let k = 0; k < 7; k++) {
        const kt = k / 7;
        const px = x + Math.cos(ang) * len * kt, py = y0 + Math.sin(ang) * len * kt;
        leaf(ctx, px, py, ang + side * 0.9, len * 0.2 * (1 - kt * 0.6), 4, hsl(95 + r.range(-6, 6), 50, 27 + r.next() * 8));
        leaf(ctx, px, py, ang - side * 0.9, len * 0.2 * (1 - kt * 0.6), 4, hsl(95 + r.range(-6, 6), 50, 25 + r.next() * 8));
      }
      ctx.strokeStyle = hsl(90, 40, 24);
      ctx.lineWidth = 1.4;
      ctx.beginPath(); ctx.moveTo(x, y0); ctx.lineTo(x + Math.cos(ang) * len, y0 + Math.sin(ang) * len); ctx.stroke();
    }
  }
  ctx.strokeStyle = hsl(80, 35, 22);
  ctx.lineWidth = 4;
  ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y0); ctx.stroke();
}

function grass(ctx: Ctx, r: Rng) {
  const ox = 0, oy = 512, w = 512, h = 256;
  for (let i = 0; i < 300; i++) {
    const bx = ox + 40 + r.next() * (w - 80);
    const lean = r.range(-0.6, 0.6);
    const hgt = h * r.range(0.35, 0.97);
    const tipX = bx + lean * hgt * 0.8, tipY = oy + h - hgt;
    const wid = r.range(2, 4.2);
    const hue = 72 + r.range(-12, 18), l = 36 + r.next() * 20;
    const g = ctx.createLinearGradient(0, oy + h, 0, tipY);
    g.addColorStop(0, hsl(hue - 8, 40, l * 0.75));
    g.addColorStop(0.6, hsl(hue, 45, l));
    g.addColorStop(1, hsl(hue - 18, 40, l + 14));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(bx - wid, oy + h);
    ctx.quadraticCurveTo(bx + lean * hgt * 0.2 - wid * 0.4, oy + h - hgt * 0.55, tipX, tipY);
    ctx.quadraticCurveTo(bx + lean * hgt * 0.2 + wid * 0.4, oy + h - hgt * 0.55, bx + wid, oy + h);
    ctx.fill();
  }
}

function seaweed(ctx: Ctx, r: Rng) {
  const ox = 512, oy = 768, w = 512, h = 256;
  for (let i = 0; i < 22; i++) {
    const bx = ox + 20 + r.next() * (w - 40);
    const amp = r.range(8, 22), ph = r.next() * 6;
    const wid = r.range(6, 13);
    ctx.fillStyle = hsl(r.range(35, 75), 45, r.range(18, 30));
    ctx.beginPath();
    const steps = 20;
    for (let s = 0; s <= steps; s++) {
      const t = s / steps, y = oy + h - t * h * r.range(0.93, 1);
      ctx.lineTo(bx + Math.sin(t * 7 + ph) * amp * t - wid * (1 - t * 0.6), y);
    }
    for (let s = steps; s >= 0; s--) {
      const t = s / steps, y = oy + h - t * h * 0.97;
      ctx.lineTo(bx + Math.sin(t * 7 + ph) * amp * t + wid * (1 - t * 0.6), y);
    }
    ctx.fill();
  }
}

/** Nearest-colour fill of transparent texels (a few dilation passes, then the average leaf colour). */
function bleed(img: ImageData) {
  const { data, width, height } = img;
  let sr = 0, sg = 0, sb = 0, n = 0;
  for (let i = 0; i < data.length; i += 4) if (data[i + 3] > 128) { sr += data[i]; sg += data[i + 1]; sb += data[i + 2]; n++; }
  const filled = new Uint8Array(width * height);
  for (let i = 0; i < width * height; i++) filled[i] = data[i * 4 + 3] > 8 ? 1 : 0;
  for (let pass = 0; pass < 6; pass++) {
    const next = filled.slice();
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = y * width + x;
        if (filled[i]) continue;
        let r = 0, g = 0, b = 0, c = 0;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const xx = x + dx, yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= width || yy >= height) continue;
          const j = yy * width + xx;
          if (filled[j]) { r += data[j * 4]; g += data[j * 4 + 1]; b += data[j * 4 + 2]; c++; }
        }
        if (c) { data[i * 4] = r / c; data[i * 4 + 1] = g / c; data[i * 4 + 2] = b / c; next[i] = 1; }
      }
    }
    filled.set(next);
  }
  const ar = n ? sr / n : 60, ag = n ? sg / n : 90, ab = n ? sb / n : 40;
  for (let i = 0; i < width * height; i++) if (!filled[i]) { data[i * 4] = ar; data[i * 4 + 1] = ag; data[i * 4 + 2] = ab; }
}

function toTexture(img: ImageData, srgb = true) {
  const t = new THREE.DataTexture(new Uint8Array(img.data.buffer.slice(0)), img.width, img.height, THREE.RGBAFormat);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

export function makeFoliageAtlas() {
  const c = canvas(S, S);
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  const r = new Rng('foliage');
  palmFrond(ctx, r);
  canopy(ctx, r, 0, 256, 256, 256, 9, 16, 44, 102, 30, 0.38);
  canopy(ctx, r, 256, 256, 256, 256, 9, 16, 40, 96, 33, 0.42);
  fern(ctx, r);
  grass(ctx, r);
  canopy(ctx, r, 512, 512, 256, 256, 14, 18, 30, 108, 30, 0.5);
  canopy(ctx, r, 768, 512, 256, 256, 14, 18, 28, 100, 32, 0.55);
  // A few hibiscus-like blossoms in the bush cluster for colour.
  for (let i = 0; i < 10; i++) {
    const a0 = r.next() * Math.PI * 2, d0 = Math.sqrt(r.next()) * 90;
    const x = 640 + Math.cos(a0) * d0, y = 640 + Math.sin(a0) * d0;
    for (let p = 0; p < 5; p++) leaf(ctx, x, y, (p / 5) * Math.PI * 2 + r.next(), 11, 6, hsl(r.pick([350, 5, 330, 40]), 80, 52));
    ctx.fillStyle = hsl(50, 90, 60);
    ctx.beginPath(); ctx.arc(x, y, 2.5, 0, Math.PI * 2); ctx.fill();
  }
  canopy(ctx, r, 0, 768, 256, 256, 14, 20, 28, 88, 27, 0.34);
  canopy(ctx, r, 256, 768, 256, 256, 14, 20, 26, 84, 29, 0.34);
  seaweed(ctx, r);
  const img = ctx.getImageData(0, 0, S, S);
  bleed(img);
  return toTexture(img);
}

/** Palm trunk: stacked leaf-scar rings over fibrous grey-brown bark. Tiles in both directions. */
export function makePalmBark() {
  const W = 256, H = 256;
  const c = canvas(W, H);
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  const r = new Rng('palmbark');
  ctx.fillStyle = hsl(32, 14, 52);
  ctx.fillRect(0, 0, W, H);
  for (let i = 0; i < 900; i++) {
    ctx.fillStyle = hsl(30 + r.range(-6, 8), 14 + r.next() * 10, 28 + r.next() * 30, 0.35);
    ctx.fillRect(r.next() * W, r.next() * H, 1 + r.next() * 2, 4 + r.next() * 14);
  }
  const rings = 4;
  for (let k = 0; k < rings; k++) {
    const y = (k / rings) * H;
    const g = ctx.createLinearGradient(0, y, 0, y + H / rings);
    g.addColorStop(0, 'rgba(20,14,8,0.55)');
    g.addColorStop(0.18, 'rgba(60,45,30,0.0)');
    g.addColorStop(0.75, 'rgba(255,240,220,0.08)');
    g.addColorStop(1, 'rgba(20,14,8,0.45)');
    ctx.fillStyle = g;
    ctx.fillRect(0, y, W, H / rings);
  }
  return toTexture(ctx.getImageData(0, 0, W, H));
}

/** Broadleaf tree bark: vertical fissures. */
export function makeTreeBark() {
  const W = 256, H = 256;
  const c = canvas(W, H);
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  const r = new Rng('treebark');
  ctx.fillStyle = hsl(30, 14, 44);
  ctx.fillRect(0, 0, W, H);
  for (let i = 0; i < 70; i++) {
    const x = r.next() * W;
    ctx.strokeStyle = hsl(25, 16, r.range(20, 30), 0.8);
    ctx.lineWidth = r.range(1.5, 5);
    ctx.beginPath();
    ctx.moveTo(x, 0);
    for (let y = 0; y <= H; y += 16) ctx.lineTo(x + Math.sin(y * 0.05 + i) * 4, y);
    ctx.stroke();
  }
  for (let i = 0; i < 600; i++) {
    ctx.fillStyle = hsl(r.range(20, 90), 15, r.range(25, 45), 0.25);
    ctx.fillRect(r.next() * W, r.next() * H, 2, 2 + r.next() * 5);
  }
  return toTexture(ctx.getImageData(0, 0, W, H));
}
