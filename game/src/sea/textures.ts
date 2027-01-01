/**
 * Ship textures, painted in code on canvases at load (no downloads): hull/deck planking (colour + height for bump),
 * sailcloth per faction (weave, panel seams, reef bands, patches or tatters, the Armada crest), and flags.
 * Built once, cached, shared by every ship.
 */
import * as THREE from 'three/webgpu';
import type { Faction } from '../core/types';
import { Rng } from '../core/math';

function canvas(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d', { willReadFrequently: true })!] as const;
}

function tex(c: HTMLCanvasElement, srgb: boolean, repeat = true) {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.needsUpdate = true;
  return t;
}

/** Cheap 1D value noise for grain along a plank. */
function grainNoise(rng: Rng, n: number) {
  const a = new Float32Array(n);
  let v = 0;
  for (let i = 0; i < n; i++) { v = v * 0.93 + (rng.next() - 0.5) * 0.35; a[i] = v; }
  return a;
}

export interface PlankTextures { color: THREE.Texture; height: THREE.Texture }
let planks: PlankTextures | null = null;

/**
 * 1024 x 1024, 16 strakes (rows). The colour is a light neutral oak so paint and tints multiply over it.
 * Height: seams and butt joints are low, treenails are dimples, grain is a faint ripple.
 */
export function plankTextures(): PlankTextures {
  if (planks) return planks;
  const S = 1024, rows = 16, rh = S / rows;
  const [cc, cx] = canvas(S, S);
  const [hc, hx] = canvas(S, S);
  const rng = new Rng('planks');
  const col = cx.createImageData(S, S), hgt = hx.createImageData(S, S);
  const cd = col.data, hd = hgt.data;
  for (let r = 0; r < rows; r++) {
    // Butt joints: each strake is made of boards of random length, staggered from the row above.
    const butts: number[] = [];
    let x = Math.floor(rng.range(0, 380));
    while (x < S + 400) { butts.push(x % S); x += Math.floor(rng.range(300, 520)); }
    const boardTone: number[] = butts.map(() => rng.range(0.82, 1.12));
    const hueShift: number[] = butts.map(() => rng.range(-0.05, 0.05));
    const grain = [grainNoise(rng, S), grainNoise(rng, S), grainNoise(rng, S)];
    for (let yy = 0; yy < rh; yy++) {
      const y = r * rh + yy;
      const edge = Math.min(yy, rh - 1 - yy);
      const seam = edge < 1.5 ? 0 : edge < 3 ? 0.5 : 1;
      const g = grain[yy % 3];
      for (let px = 0; px < S; px++) {
        // Which board along the strake are we on?
        let b = 0;
        for (let k = 0; k < butts.length; k++) if (((px - butts[k]) % S + S) % S < ((px - butts[b]) % S + S) % S) b = k;
        const dx = ((px - butts[b]) % S + S) % S;
        const butt = dx < 2 ? 0.1 : dx < 3 ? 0.6 : 1;
        // Treenails: pairs of dowels near each butt and every ~128px along the board.
        const nailX = dx % 128;
        const nail = (nailX > 6 && nailX < 11) && (Math.abs(yy - rh * 0.28) < 2.5 || Math.abs(yy - rh * 0.72) < 2.5);
        const gr = Math.sin(px * 0.09 + g[px] * 9 + yy * 0.35) * 0.5 + g[(px * 3) % S] * 0.8;
        const tone = boardTone[b] * (0.9 + gr * 0.12) * (nail ? 0.55 : 1) * (0.55 + 0.45 * seam * butt);
        const i = (y * S + px) * 4;
        cd[i] = Math.min(255, 178 * tone * (1 + hueShift[b]));
        cd[i + 1] = Math.min(255, 150 * tone);
        cd[i + 2] = Math.min(255, 116 * tone * (1 - hueShift[b]));
        cd[i + 3] = 255;
        const h = 200 * seam * butt * (nail ? 0.7 : 1) + gr * 14 + 30;
        hd[i] = hd[i + 1] = hd[i + 2] = Math.max(0, Math.min(255, h));
        hd[i + 3] = 255;
      }
    }
  }
  cx.putImageData(col, 0, 0);
  hx.putImageData(hgt, 0, 0);
  // Weathering: soft blotches of grime and salt.
  for (let i = 0; i < 220; i++) {
    const x = rng.range(0, S), y = rng.range(0, S), r = rng.range(10, 60);
    const gr = cx.createRadialGradient(x, y, 0, x, y, r);
    const dark = rng.chance(0.6);
    gr.addColorStop(0, dark ? 'rgba(40,30,20,0.10)' : 'rgba(230,225,210,0.08)');
    gr.addColorStop(1, 'rgba(0,0,0,0)');
    cx.fillStyle = gr;
    cx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  planks = { color: tex(cc, true), height: tex(hc, false) };
  return planks;
}

interface SailStyle { base: string; seam: string; dirt: string; patches: number; tatter: number; emblem: boolean }
const SAIL_STYLE: Record<Faction, SailStyle> = {
  player: { base: '#e4dac4', seam: 'rgba(120,100,70,0.35)', dirt: 'rgba(90,70,40,0.28)', patches: 7, tatter: 0.15, emblem: false },
  navy: { base: '#f2efe6', seam: 'rgba(110,110,110,0.25)', dirt: 'rgba(90,90,80,0.12)', patches: 0, tatter: 0, emblem: true },
  pirate: { base: '#3b3432', seam: 'rgba(0,0,0,0.45)', dirt: 'rgba(110,20,15,0.35)', patches: 5, tatter: 1, emblem: true },
  merchant: { base: '#eadcb8', seam: 'rgba(120,95,60,0.3)', dirt: 'rgba(100,80,40,0.2)', patches: 2, tatter: 0, emblem: false },
};

const sailCache = new Map<Faction, THREE.Texture>();

/**
 * 1024 x 512: left half is plain cloth, right half is the same cloth with the faction emblem. Sails that carry the
 * emblem map their UVs into the right half. Alpha holds tears for tattered pirate canvas (the material alpha-tests it).
 */
export function sailTexture(f: Faction): THREE.Texture {
  const hit = sailCache.get(f);
  if (hit) return hit;
  const st = SAIL_STYLE[f];
  const W = 1024, H = 512, half = 512;
  const [c, x] = canvas(W, H);
  const rng = new Rng(`sail-${f}`);
  for (let side = 0; side < 2; side++) {
    const ox = side * half;
    x.save();
    x.beginPath();
    x.rect(ox, 0, half, H);
    x.clip();
    x.fillStyle = st.base;
    x.fillRect(ox, 0, half, H);
    // Cloth panels (vertical seams) and their slightly different tones.
    const panels = 12;
    for (let p = 0; p < panels; p++) {
      x.fillStyle = `rgba(${rng.chance(0.5) ? '255,255,255' : '0,0,0'},${rng.range(0.01, 0.05)})`;
      x.fillRect(ox + (p * half) / panels, 0, half / panels, H);
      x.fillStyle = st.seam;
      x.fillRect(ox + (p * half) / panels, 0, 2, H);
    }
    // Reef bands with reef points near the head of the sail.
    for (const ry of [0.14, 0.26]) {
      x.fillStyle = st.seam;
      x.fillRect(ox, ry * H, half, 3);
      for (let k = 8; k < half; k += 22) x.fillRect(ox + k, ry * H - 5, 2, 12);
    }
    // Bolt rope border.
    x.strokeStyle = st.seam;
    x.lineWidth = 6;
    x.strokeRect(ox + 3, 3, half - 6, H - 6);
    // Weave: fine noise.
    const img = x.getImageData(ox, 0, half, H);
    for (let i = 0; i < img.data.length; i += 4) {
      const n = (rng.next() - 0.5) * 14 + (((i >> 2) % 2) ? 4 : -4);
      img.data[i] += n; img.data[i + 1] += n; img.data[i + 2] += n;
    }
    x.putImageData(img, ox, 0);
    // Grime toward the foot and at the clews.
    const gr = x.createLinearGradient(0, H * 0.45, 0, H);
    gr.addColorStop(0, 'rgba(0,0,0,0)');
    gr.addColorStop(1, st.dirt);
    x.fillStyle = gr;
    x.fillRect(ox, 0, half, H);
    // Patches (sewn squares of other canvas).
    for (let p = 0; p < st.patches; p++) {
      const w = rng.range(30, 90), h = rng.range(30, 80), px = ox + rng.range(20, half - w - 20), py = rng.range(40, H - h - 20);
      x.fillStyle = f === 'pirate' ? 'rgba(90,25,20,0.8)' : `rgba(${rng.range(150, 200)},${rng.range(130, 170)},${rng.range(90, 130)},0.55)`;
      x.fillRect(px, py, w, h);
      x.setLineDash([4, 4]);
      x.strokeStyle = 'rgba(40,30,20,0.6)';
      x.lineWidth = 2;
      x.strokeRect(px + 2, py + 2, w - 4, h - 4);
      x.setLineDash([]);
    }
    if (side === 1 && st.emblem) {
      if (f === 'navy') drawCrest(x, ox + half / 2, H * 0.55, 150, '#1c2f5c', '#c9a23a');
      else drawSkull(x, ox + half / 2, H * 0.52, 120, 'rgba(150,25,20,0.9)');
    }
    x.restore();
  }
  // Tatters: punch holes and tear the foot (alpha).
  if (st.tatter > 0) {
    x.globalCompositeOperation = 'destination-out';
    for (let i = 0; i < 26 * st.tatter; i++) {
      const px = rng.range(0, W), py = rng.range(H * 0.25, H);
      x.beginPath();
      const r = rng.range(4, 18) * st.tatter;
      for (let k = 0; k < 7; k++) {
        const a = (k / 7) * Math.PI * 2, rr = r * rng.range(0.5, 1.4);
        if (k === 0) x.moveTo(px + Math.cos(a) * rr, py + Math.sin(a) * rr);
        else x.lineTo(px + Math.cos(a) * rr, py + Math.sin(a) * rr);
      }
      x.fill();
    }
    // Ragged foot: triangles torn out of the bottom edge.
    x.beginPath();
    x.moveTo(0, H);
    for (let px = 0; px <= W; px += 14) x.lineTo(px, H - rng.range(0, 38) * st.tatter - (rng.chance(0.1) ? 50 * st.tatter : 0));
    x.lineTo(W, H);
    x.fill();
    x.globalCompositeOperation = 'source-over';
  }
  const t = tex(c, true, false);
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  sailCache.set(f, t);
  return t;
}

/** The Iron Armada crest (original design): a crowned ring around a fouled anchor, between two laurel sprigs. */
export function drawCrest(x: CanvasRenderingContext2D, cx: number, cy: number, s: number, dark: string, gold: string) {
  x.save();
  x.translate(cx, cy);
  x.scale(s / 100, s / 100);
  // Laurels.
  x.fillStyle = gold;
  for (const side of [-1, 1]) {
    for (let i = 0; i < 7; i++) {
      const a = Math.PI * 0.6 + (i / 7) * Math.PI * 0.75;
      const px = side * Math.cos(a) * -58, py = Math.sin(a) * 50 + 6;
      x.save();
      x.translate(px, py);
      x.rotate(side * (a - Math.PI * 0.35));
      x.beginPath();
      x.ellipse(0, 0, 11, 4.5, 0, 0, Math.PI * 2);
      x.fill();
      x.restore();
    }
  }
  // Ring.
  x.lineWidth = 9;
  x.strokeStyle = gold;
  x.beginPath();
  x.arc(0, 0, 42, 0, Math.PI * 2);
  x.stroke();
  x.fillStyle = dark;
  x.beginPath();
  x.arc(0, 0, 37, 0, Math.PI * 2);
  x.fill();
  // Anchor.
  x.strokeStyle = gold;
  x.lineWidth = 6;
  x.lineCap = 'round';
  x.beginPath();
  x.moveTo(0, -26); x.lineTo(0, 24);
  x.moveTo(-14, -14); x.lineTo(14, -14);
  x.moveTo(-22, 10); x.quadraticCurveTo(-18, 28, 0, 27); x.quadraticCurveTo(18, 28, 22, 10);
  x.stroke();
  x.beginPath();
  x.arc(0, -31, 5, 0, Math.PI * 2);
  x.stroke();
  // Crown.
  x.fillStyle = gold;
  x.beginPath();
  x.moveTo(-30, -48); x.lineTo(-34, -72); x.lineTo(-17, -58); x.lineTo(0, -80); x.lineTo(17, -58); x.lineTo(34, -72); x.lineTo(30, -48);
  x.closePath();
  x.fill();
  x.restore();
}

/** A skull (pirate emblems and flags). */
export function drawSkull(x: CanvasRenderingContext2D, cx: number, cy: number, s: number, color: string, bones = true) {
  x.save();
  x.translate(cx, cy);
  x.scale(s / 100, s / 100);
  x.fillStyle = color;
  x.strokeStyle = color;
  if (bones) {
    x.lineWidth = 12;
    x.lineCap = 'round';
    x.beginPath();
    x.moveTo(-48, 18); x.lineTo(48, 62);
    x.moveTo(48, 18); x.lineTo(-48, 62);
    x.stroke();
    for (const [bx, by] of [[-48, 18], [48, 62], [48, 18], [-48, 62]]) { x.beginPath(); x.arc(bx, by, 9, 0, Math.PI * 2); x.fill(); }
  }
  x.beginPath();
  x.ellipse(0, -8, 34, 32, 0, 0, Math.PI * 2);
  x.fill();
  x.fillRect(-20, 12, 40, 24);
  x.globalCompositeOperation = 'destination-out';
  x.beginPath(); x.ellipse(-13, -4, 9, 10, 0, 0, Math.PI * 2); x.fill();
  x.beginPath(); x.ellipse(13, -4, 9, 10, 0, 0, Math.PI * 2); x.fill();
  x.beginPath(); x.moveTo(0, 8); x.lineTo(-5, 16); x.lineTo(5, 16); x.fill();
  for (let i = -2; i <= 2; i++) x.fillRect(i * 7 - 1, 26, 2, 10);
  x.restore();
}

const flagCache = new Map<Faction, THREE.Texture>();

/** 256 x 160 flag per faction. */
export function flagTexture(f: Faction): THREE.Texture {
  const hit = flagCache.get(f);
  if (hit) return hit;
  const W = 256, H = 160;
  const [c, x] = canvas(W, H);
  if (f === 'player') {
    x.fillStyle = '#111';
    x.fillRect(0, 0, W, H);
    // Skull over crossed cutlasses.
    x.strokeStyle = '#eee';
    x.lineWidth = 7;
    for (const s of [-1, 1]) {
      x.beginPath();
      x.moveTo(W / 2 - s * 60, 140);
      x.quadraticCurveTo(W / 2 - s * 10, 80, W / 2 + s * 55, 30);
      x.stroke();
      x.fillStyle = '#eee';
      x.fillRect(W / 2 - s * 60 - 10, 126, 20, 6);
    }
    drawSkull(x, W / 2, 70, 80, '#f0ece0', false);
  } else if (f === 'navy') {
    x.fillStyle = '#1b2d57';
    x.fillRect(0, 0, W, H);
    x.fillStyle = '#c9a23a';
    x.fillRect(0, 0, W, 10);
    x.fillRect(0, H - 10, W, 10);
    drawCrest(x, W / 2, H / 2 + 14, 88, '#1b2d57', '#d8b24a');
  } else if (f === 'pirate') {
    x.fillStyle = '#7a1410';
    x.fillRect(0, 0, W, H);
    drawSkull(x, W / 2, 62, 95, '#111');
  } else {
    const stripes = ['#e8e0c8', '#2f5f46', '#e8e0c8', '#2f5f46', '#e8e0c8'];
    stripes.forEach((s, i) => { x.fillStyle = s; x.fillRect(0, (i * H) / 5, W, H / 5 + 1); });
    x.fillStyle = '#c9a23a';
    x.beginPath(); x.arc(64, H / 2, 26, 0, Math.PI * 2); x.fill();
  }
  // Wear: darken the fly end a little, fray it.
  const gr = x.createLinearGradient(0, 0, W, 0);
  gr.addColorStop(0.6, 'rgba(0,0,0,0)');
  gr.addColorStop(1, 'rgba(0,0,0,0.25)');
  x.fillStyle = gr;
  x.fillRect(0, 0, W, H);
  x.globalCompositeOperation = 'destination-out';
  const rng = new Rng(`flag-${f}`);
  x.beginPath();
  x.moveTo(W, 0);
  for (let y = 0; y <= H; y += 8) x.lineTo(W - rng.range(0, f === 'pirate' || f === 'player' ? 26 : 8), y);
  x.lineTo(W, H);
  x.fill();
  const t = tex(c, true, false);
  flagCache.set(f, t);
  return t;
}

/** A 1 x 256 strip: hull paint by height below the sheer line. Built per ship class + livery. */
export function bandTexture(bands: { from: number; to: number; color: THREE.Color; metal?: number }[], range: number): THREE.DataTexture {
  const N = 256;
  const data = new Uint8Array(N * 4);
  for (let i = 0; i < N; i++) {
    const d = (i / (N - 1)) * range; // metres below the sheer
    let col = bands[bands.length - 1].color, metal = 0;
    for (const b of bands) if (d >= b.from && d < b.to) { col = b.color; metal = b.metal ?? 0; break; }
    const c = col.clone().convertLinearToSRGB();
    data[i * 4] = c.r * 255;
    data[i * 4 + 1] = c.g * 255;
    data[i * 4 + 2] = c.b * 255;
    data[i * 4 + 3] = metal * 255;
  }
  const t = new THREE.DataTexture(data, 1, N, THREE.RGBAFormat);
  t.colorSpace = THREE.SRGBColorSpace;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}
