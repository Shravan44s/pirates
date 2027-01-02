/**
 * Sounds that are synthesised in the browser instead of downloaded: cannons, explosions, thunder, the cannonball
 * whistle, flintlock shots, the ship's bell, war drums, a fuse, a flapping sail, the gem sparkle, and a shovel load of
 * sand leaving the blade and landing on the pile.
 * Each recipe writes mono samples with plain DSP (noise, one-pole and biquad filters, envelopes). They cost nothing to
 * download and every variant is different but repeatable (seeded). About 2-10 ms of CPU per variant.
 */
import { Rng } from '../math';

export type Recipe = 'cannon' | 'cannonFar' | 'explosion' | 'thunder' | 'whistle' | 'pistol' | 'musket' | 'bell' | 'drum' | 'fuse' | 'flap' | 'sparkle'
  | 'sandToss' | 'sandThud';

const TAU = Math.PI * 2;

/** Second-order filter (RBJ cookbook). Coefficients can change per block for sweeps. */
class Biquad {
  private b0 = 1; private b1 = 0; private b2 = 0; private a1 = 0; private a2 = 0;
  private x1 = 0; private x2 = 0; private y1 = 0; private y2 = 0;
  constructor(private sr: number) {}
  private set(b0: number, b1: number, b2: number, a0: number, a1: number, a2: number) {
    this.b0 = b0 / a0; this.b1 = b1 / a0; this.b2 = b2 / a0; this.a1 = a1 / a0; this.a2 = a2 / a0;
  }
  bandpass(f: number, q: number) {
    const w = (TAU * Math.min(f, this.sr * 0.45)) / this.sr, al = Math.sin(w) / (2 * q);
    this.set(al, 0, -al, 1 + al, -2 * Math.cos(w), 1 - al);
    return this;
  }
  lowpass(f: number, q = 0.707) {
    const w = (TAU * Math.min(f, this.sr * 0.45)) / this.sr, al = Math.sin(w) / (2 * q), c = Math.cos(w);
    this.set((1 - c) / 2, 1 - c, (1 - c) / 2, 1 + al, -2 * c, 1 - al);
    return this;
  }
  highpass(f: number, q = 0.707) {
    const w = (TAU * Math.min(f, this.sr * 0.45)) / this.sr, al = Math.sin(w) / (2 * q), c = Math.cos(w);
    this.set((1 + c) / 2, -(1 + c), (1 + c) / 2, 1 + al, -2 * c, 1 - al);
    return this;
  }
  run(x: number) {
    const y = this.b0 * x + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1; this.x1 = x; this.y2 = this.y1; this.y1 = y;
    return y;
  }
}

/** Slowly varying random value in [0, 1] (smooth value noise over time), used for rolling rumbles and flutter. */
class Wobble {
  private pts: Float32Array;
  constructor(rng: Rng, private rate: number, seconds: number) {
    this.pts = new Float32Array(Math.ceil(seconds * rate) + 3);
    for (let i = 0; i < this.pts.length; i++) this.pts[i] = rng.next();
  }
  at(t: number) {
    const x = t * this.rate, i = Math.floor(x), f = x - i, u = f * f * (3 - 2 * f);
    const n = this.pts.length;
    return this.pts[i % n] * (1 - u) + this.pts[(i + 1) % n] * u;
  }
}

const decay = (t: number, tau: number) => (t < 0 ? 0 : Math.exp(-t / tau));
/** Attack-then-exponential-decay envelope. */
const ad = (t: number, attack: number, tau: number) => (t < 0 ? 0 : t < attack ? t / attack : Math.exp(-(t - attack) / tau));

function normalize(buf: Float32Array, peak = 0.95) {
  let m = 0;
  for (let i = 0; i < buf.length; i++) m = Math.max(m, Math.abs(buf[i]));
  if (m > 0) for (let i = 0; i < buf.length; i++) buf[i] *= peak / m;
  return buf;
}

/** Soft saturation: gives booms weight without harsh digital clipping. */
function saturate(buf: Float32Array, drive: number) {
  const k = Math.tanh(drive);
  for (let i = 0; i < buf.length; i++) buf[i] = Math.tanh(buf[i] * drive) / k;
}

function fadeOut(buf: Float32Array, sr: number, seconds: number) {
  const n = Math.min(buf.length, Math.floor(seconds * sr));
  for (let i = 0; i < n; i++) buf[buf.length - 1 - i] *= i / n;
}

/** Cross-fade the tail into the head so the buffer loops without a click. Returns a shorter buffer. */
export function makeLoop(buf: Float32Array, sr: number, seconds: number) {
  const n = Math.min(Math.floor(seconds * sr), Math.floor(buf.length / 3));
  const out = buf.slice(0, buf.length - n);
  for (let i = 0; i < n; i++) {
    const t = i / n, a = Math.sqrt(1 - t), b = Math.sqrt(t);
    out[i] = buf[i] * b + buf[buf.length - n + i] * a;
  }
  return out;
}

/** Deep low-frequency body: a sine whose pitch falls (the chest-thump of a big gun). */
function addThump(out: Float32Array, sr: number, at: number, f0: number, f1: number, sweep: number, tau: number, amp: number) {
  let ph = 0;
  const start = Math.floor(at * sr);
  for (let i = start; i < out.length; i++) {
    const t = (i - start) / sr;
    const f = f1 + (f0 - f1) * Math.exp(-t / sweep);
    ph += (TAU * f) / sr;
    const e = ad(t, 0.004, tau);
    if (e < 1e-4 && t > 0.05) break;
    out[i] += Math.sin(ph) * e * amp;
  }
}

/** A noise burst through a low-pass that closes over time (the blast itself). */
function addBlast(out: Float32Array, sr: number, rng: Rng, at: number, fHi: number, fLo: number, sweep: number, tau: number, amp: number) {
  const lp = new Biquad(sr), lp2 = new Biquad(sr);
  const start = Math.floor(at * sr);
  for (let i = start; i < out.length; i++) {
    const t = (i - start) / sr;
    if ((i - start) % 32 === 0) { const f = fLo + (fHi - fLo) * Math.exp(-t / sweep); lp.lowpass(f, 0.8); lp2.lowpass(f, 0.6); }
    const e = ad(t, 0.002, tau);
    if (e < 1e-4 && t > 0.05) break;
    out[i] += lp2.run(lp.run(rng.next() * 2 - 1)) * e * amp;
  }
}

/** The sharp supersonic crack at the very front of a shot (bright, a few milliseconds). */
function addCrack(out: Float32Array, sr: number, rng: Rng, at: number, tau: number, amp: number, hp = 900) {
  const f = new Biquad(sr).highpass(hp, 0.6);
  const start = Math.floor(at * sr), n = Math.floor(tau * 8 * sr);
  for (let i = 0; i < n && start + i < out.length; i++) out[start + i] += f.run(rng.next() * 2 - 1) * decay(i / sr, tau) * amp;
}

/** Long rolling low rumble (brown noise, low-passed, with slow random swells): the echo of a blast over water. */
function addRumble(out: Float32Array, sr: number, rng: Rng, at: number, cutoff: number, attack: number, tau: number, amp: number, rollRate = 5) {
  const lp = new Biquad(sr).lowpass(cutoff, 0.7), lp2 = new Biquad(sr).lowpass(cutoff * 1.3, 0.6);
  const wob = new Wobble(rng, rollRate, out.length / sr + 1);
  let b = 0;
  const start = Math.floor(at * sr);
  for (let i = start; i < out.length; i++) {
    const t = (i - start) / sr;
    b = (b + 0.02 * (rng.next() * 2 - 1)) / 1.02;
    const e = ad(t, attack, tau) * (0.45 + 0.55 * wob.at(t));
    out[i] += lp2.run(lp.run(b * 3.5)) * e * amp;
  }
}

/** Copy `src` into `out` delayed and low-passed: reflections off the sea and nearby hulls. */
function addEcho(out: Float32Array, src: Float32Array, sr: number, delay: number, gain: number, cutoff: number) {
  const lp = new Biquad(sr).lowpass(cutoff, 0.6);
  const d = Math.floor(delay * sr);
  for (let i = d; i < out.length; i++) out[i] += lp.run(src[i - d]) * gain;
}

function cannon(rng: Rng, sr: number) {
  const out = new Float32Array(Math.floor(sr * 3.4));
  addCrack(out, sr, rng, 0, 0.004, 0.9);
  addBlast(out, sr, rng, 0, 4200, 180, 0.09, 0.16, 1.1);
  addThump(out, sr, 0, rng.range(72, 86), rng.range(34, 40), 0.12, 0.26, 1.3);
  addRumble(out, sr, rng, 0.02, rng.range(160, 220), 0.05, rng.range(0.8, 1.1), 0.9);
  const dry = out.slice();
  addEcho(out, dry, sr, rng.range(0.28, 0.4), 0.28, 900);
  addEcho(out, dry, sr, rng.range(0.7, 0.95), 0.14, 500);
  saturate(out, 1.6);
  fadeOut(out, sr, 0.6);
  return normalize(out);
}

function cannonFar(rng: Rng, sr: number) {
  const out = new Float32Array(Math.floor(sr * 4.2));
  addBlast(out, sr, rng, 0, 900, 120, 0.12, 0.22, 1);
  addThump(out, sr, 0, rng.range(60, 70), rng.range(30, 36), 0.15, 0.35, 1.2);
  addRumble(out, sr, rng, 0.05, rng.range(110, 150), 0.15, rng.range(1.4, 1.9), 1.1, 3);
  const dry = out.slice();
  addEcho(out, dry, sr, rng.range(0.5, 0.8), 0.35, 400);
  addEcho(out, dry, sr, rng.range(1.2, 1.6), 0.2, 300);
  saturate(out, 1.3);
  fadeOut(out, sr, 0.8);
  return normalize(out);
}

function explosion(rng: Rng, sr: number) {
  const out = new Float32Array(Math.floor(sr * 4.6));
  addCrack(out, sr, rng, 0, 0.008, 0.8, 600);
  addBlast(out, sr, rng, 0, 5000, 150, 0.25, 0.35, 1.2);
  addThump(out, sr, 0, rng.range(55, 65), rng.range(24, 30), 0.2, 0.5, 1.4);
  addRumble(out, sr, rng, 0.05, rng.range(180, 260), 0.1, rng.range(1.3, 1.7), 1.0, 6);
  // Debris: a shower of short wooden/metal crackles falling after the blast.
  const bp = new Biquad(sr);
  const pops = 40 + Math.floor(rng.next() * 30);
  for (let k = 0; k < pops; k++) {
    const at = 0.08 + Math.pow(rng.next(), 1.7) * 2.2, len = Math.floor(sr * rng.range(0.004, 0.02));
    bp.bandpass(rng.range(600, 3500), rng.range(2, 6));
    const a = rng.range(0.1, 0.45) * Math.exp(-at / 1.2), s = Math.floor(at * sr);
    for (let i = 0; i < len && s + i < out.length; i++) out[s + i] += bp.run(rng.next() * 2 - 1) * decay(i / sr, len / sr / 3) * a;
  }
  const dry = out.slice();
  addEcho(out, dry, sr, rng.range(0.35, 0.5), 0.3, 700);
  saturate(out, 1.8);
  fadeOut(out, sr, 0.8);
  return normalize(out);
}

function thunder(rng: Rng, sr: number) {
  const dur = rng.range(6, 7.5);
  const out = new Float32Array(Math.floor(sr * dur));
  const near = rng.chance(0.5);
  if (near) {
    addCrack(out, sr, rng, 0.02, 0.03, 0.7, 1500);
    addBlast(out, sr, rng, 0.02, 3000, 200, 0.3, 0.3, 0.8);
  }
  // A few rolls: each a swell of low brown noise at a random time and width.
  const lp = new Biquad(sr).lowpass(near ? 320 : 180, 0.7), lp2 = new Biquad(sr).lowpass(near ? 420 : 240, 0.6);
  const rolls = Array.from({ length: 4 + Math.floor(rng.next() * 4) }, () => ({ t: rng.range(0.1, dur * 0.6), w: rng.range(0.25, 1.1), a: rng.range(0.4, 1) }));
  let b = 0;
  const wob = new Wobble(rng, 9, dur + 1);
  for (let i = 0; i < out.length; i++) {
    const t = i / sr;
    b = (b + 0.02 * (rng.next() * 2 - 1)) / 1.02;
    let e = 0;
    for (const r of rolls) { const x = (t - r.t) / r.w; e += r.a * Math.exp(-x * x) * (x > 0 ? Math.exp(-x * 0.3) : 1); }
    e *= Math.exp(-t / (dur * 0.5)) * (0.5 + 0.5 * wob.at(t));
    out[i] += lp2.run(lp.run(b * 4)) * e;
  }
  saturate(out, 1.4);
  fadeOut(out, sr, 1.2);
  return normalize(out);
}

function whistle(rng: Rng, sr: number) {
  // A cannonball tearing past: a falling, doppler-shifted whoosh that swells and cuts off as it passes.
  const dur = rng.range(1.3, 1.6), pass = dur * 0.72;
  const out = new Float32Array(Math.floor(sr * dur));
  const narrow = new Biquad(sr), wide = new Biquad(sr);
  const f0 = rng.range(2400, 2900), f1 = rng.range(600, 800);
  const wob = new Wobble(rng, 30, dur + 1);
  for (let i = 0; i < out.length; i++) {
    const t = i / sr;
    if (i % 32 === 0) {
      const k = 1 / (1 + Math.exp(-(t - pass) * 9)); // fast pitch drop around the moment of passing
      const f = f0 + (f1 - f0) * k;
      narrow.bandpass(f, 22); wide.bandpass(f * 0.7, 3);
    }
    const x = rng.next() * 2 - 1;
    const swell = t < pass ? Math.pow(t / pass, 2.2) : Math.exp(-(t - pass) / 0.12);
    out[i] = (narrow.run(x) * 3 + wide.run(x) * 0.8) * swell * (0.7 + 0.3 * wob.at(t));
  }
  fadeOut(out, sr, 0.1);
  return normalize(out, 0.9);
}

function gunshot(rng: Rng, sr: number, big: boolean) {
  const out = new Float32Array(Math.floor(sr * (big ? 2.6 : 1.9)));
  const bang = big ? rng.range(0.05, 0.07) : rng.range(0.04, 0.06);
  addCrack(out, sr, rng, 0, 0.0008, 0.25, 2500); // flint strikes the frizzen
  // Priming pan flashes: a short bright fizz before the main charge.
  const hp = new Biquad(sr).bandpass(3500, 1.2);
  for (let i = Math.floor(0.008 * sr); i < bang * sr; i++) out[i] += hp.run(rng.next() * 2 - 1) * 0.25 * (1 - i / (bang * sr));
  addCrack(out, sr, rng, bang, big ? 0.004 : 0.003, 1, 1200);
  addBlast(out, sr, rng, bang, big ? 3200 : 4000, big ? 300 : 500, 0.05, big ? 0.1 : 0.06, 1);
  addThump(out, sr, bang, big ? 95 : 130, big ? 45 : 65, 0.05, big ? 0.09 : 0.06, big ? 0.9 : 0.6);
  addRumble(out, sr, rng, bang + 0.01, big ? 600 : 800, 0.02, big ? 0.6 : 0.4, big ? 0.5 : 0.35, 8);
  const dry = out.slice();
  addEcho(out, dry, sr, rng.range(0.18, 0.3), 0.22, 1500);
  saturate(out, 1.5);
  fadeOut(out, sr, 0.4);
  return normalize(out);
}

function bell(rng: Rng, sr: number) {
  // Ship's bell rung twice ("ding-ding"). Inharmonic partials of a real bell, each with its own decay.
  const out = new Float32Array(Math.floor(sr * 4.2));
  const f0 = rng.range(640, 720);
  const partials: [number, number, number][] = [[0.5, 0.35, 4], [1, 1, 3], [1.19, 0.45, 2.2], [1.5, 0.35, 1.8], [2, 0.5, 1.5], [2.52, 0.3, 1], [3.01, 0.2, 0.8], [4.1, 0.14, 0.5], [5.4, 0.08, 0.3]];
  const strikes = [[0, 1], [rng.range(0.42, 0.5), 0.8]];
  for (const [at, amp] of strikes) {
    const s = Math.floor(at * sr);
    for (const [ratio, a, tau] of partials) {
      const f = f0 * ratio * (1 + (rng.next() - 0.5) * 0.004), ph0 = rng.next() * TAU;
      for (let i = s; i < out.length; i++) {
        const t = (i - s) / sr, e = decay(t, tau) * Math.min(1, t / 0.002);
        if (e < 1e-4) break;
        out[i] += Math.sin(ph0 + TAU * f * t) * a * amp * e * (1 + 0.15 * Math.sin(TAU * 2.2 * t)); // slow beating
      }
    }
    addCrack(out, sr, rng, at, 0.002, 0.5 * amp, 2000); // clapper strike
  }
  fadeOut(out, sr, 0.5);
  return normalize(out, 0.9);
}

function drum(rng: Rng, sr: number) {
  // War drums beating to quarters: "ba-da ba-da BOOM".
  const out = new Float32Array(Math.floor(sr * 2.6));
  const hits: [number, number][] = [[0, 0.7], [0.17, 0.5], [0.5, 0.75], [0.67, 0.55], [1.0, 1]];
  for (const [at, a] of hits) {
    const j = at + rng.range(-0.008, 0.008);
    addThump(out, sr, j, rng.range(105, 120), rng.range(52, 60), 0.05, a > 0.9 ? 0.55 : 0.3, a);
    addThump(out, sr, j, 190, 150, 0.03, 0.12, a * 0.3);
    addBlast(out, sr, rng, j, 2500, 400, 0.02, 0.035, a * 0.5); // the skin slap
  }
  addRumble(out, sr, rng, 1.0, 150, 0.02, 0.6, 0.3, 4);
  saturate(out, 1.3);
  fadeOut(out, sr, 0.4);
  return normalize(out);
}

function fuse(rng: Rng, sr: number) {
  // A burning fuse: steady hiss with random sparky pops. Made loopable.
  const out = new Float32Array(Math.floor(sr * 2.4));
  const hp = new Biquad(sr).highpass(2500, 0.7), bp = new Biquad(sr).bandpass(5000, 1.5);
  const wob = new Wobble(rng, 14, 3);
  let pop = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / sr;
    if (rng.next() < 40 / sr) pop = rng.range(0.6, 1.2);
    pop *= 0.9985;
    const x = rng.next() * 2 - 1;
    out[i] = hp.run(x) * (0.25 + 0.2 * wob.at(t)) + bp.run(x) * pop;
  }
  return normalize(makeLoop(out, sr, 0.25), 0.8);
}

function flap(rng: Rng, sr: number) {
  // Canvas snapping in the wind: a rustle with flutter, punctuated by sharp cloth snaps.
  const out = new Float32Array(Math.floor(sr * 1.4));
  const bp = new Biquad(sr).bandpass(700, 0.8), snapF = new Biquad(sr).lowpass(2200, 0.7);
  const flutter = rng.range(9, 15);
  for (let i = 0; i < out.length; i++) {
    const t = i / sr;
    const e = Math.sin(Math.PI * Math.min(1, t / 1.3)) * (0.5 + 0.5 * Math.sin(TAU * flutter * t));
    out[i] = bp.run(rng.next() * 2 - 1) * e * 0.5;
  }
  const snaps = 2 + Math.floor(rng.next() * 3);
  for (let k = 0; k < snaps; k++) {
    const s = Math.floor(rng.range(0.05, 1.1) * sr), a = rng.range(0.6, 1);
    for (let i = 0; i < sr * 0.15 && s + i < out.length; i++) out[s + i] += snapF.run(rng.next() * 2 - 1) * ad(i / sr, 0.003, 0.03) * a;
  }
  fadeOut(out, sr, 0.1);
  return normalize(out, 0.9);
}

function sparkle(rng: Rng, sr: number) {
  // Glassy pentatonic pings rising, with a breath of high shimmer: a gem catching the light.
  const out = new Float32Array(Math.floor(sr * 1.5));
  const scale = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24];
  const base = rng.range(1700, 2000), n = 6 + Math.floor(rng.next() * 3);
  let idx = Math.floor(rng.next() * 3);
  for (let k = 0; k < n; k++) {
    const at = k * rng.range(0.045, 0.07), f = base * Math.pow(2, scale[Math.min(idx, scale.length - 1)] / 12);
    idx += 1 + Math.floor(rng.next() * 2);
    const s = Math.floor(at * sr), a = 0.5 + 0.5 * (1 - k / n);
    for (let i = s; i < out.length; i++) {
      const t = (i - s) / sr, e = decay(t, 0.25) * Math.min(1, t / 0.001);
      if (e < 1e-4) break;
      out[i] += (Math.sin(TAU * f * t) + 0.3 * Math.sin(TAU * f * 2.76 * t) * decay(t, 0.05)) * e * a;
    }
  }
  const hp = new Biquad(sr).highpass(7000, 0.7);
  for (let i = 0; i < out.length; i++) out[i] += hp.run(rng.next() * 2 - 1) * 0.08 * ad(i / sr, 0.05, 0.3);
  fadeOut(out, sr, 0.2);
  return normalize(out, 0.85);
}

function sandToss(rng: Rng, sr: number) {
  // A shovel load leaving the blade: a soft whoosh, then a shower of grains that thins out as the load spreads.
  const out = new Float32Array(Math.floor(sr * 0.7));
  const lp = new Biquad(sr).lowpass(700, 0.7), bp = new Biquad(sr).bandpass(rng.range(2600, 3600), 0.9), hp = new Biquad(sr).highpass(1500, 0.7);
  let grain = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / sr, x = rng.next() * 2 - 1;
    if (rng.next() < (900 * decay(t, 0.22)) / sr) grain = rng.range(0.4, 1);
    grain *= 0.992;
    out[i] = lp.run(x) * ad(t, 0.04, 0.09) * 0.9 + bp.run(x) * ad(t, 0.03, 0.2) * 0.6 + hp.run(x) * grain * 0.35;
  }
  fadeOut(out, sr, 0.08);
  return normalize(out, 0.85);
}

function sandThud(rng: Rng, sr: number) {
  // Damp sand landing on the pile: a soft low thump and a patter of grains settling after it.
  const out = new Float32Array(Math.floor(sr * 0.5));
  addThump(out, sr, 0, rng.range(120, 160), 60, 0.03, 0.07, 0.9);
  addBlast(out, sr, rng, 0, 1800, 250, 0.03, 0.06, 0.7);
  const bp = new Biquad(sr).bandpass(3000, 1);
  for (let i = 0; i < out.length; i++) out[i] += bp.run(rng.next() * 2 - 1) * ad(i / sr - 0.02, 0.02, 0.12) * 0.25;
  fadeOut(out, sr, 0.08);
  return normalize(out, 0.8);
}

/** Render one variant of a recipe as mono samples at `sr`. The same (recipe, variant) always gives the same sound. */
export function synthesize(recipe: Recipe, variant: number, sr: number): Float32Array {
  const rng = new Rng(`${recipe}:${variant}`);
  switch (recipe) {
    case 'cannon': return cannon(rng, sr);
    case 'cannonFar': return cannonFar(rng, sr);
    case 'explosion': return explosion(rng, sr);
    case 'thunder': return thunder(rng, sr);
    case 'whistle': return whistle(rng, sr);
    case 'pistol': return gunshot(rng, sr, false);
    case 'musket': return gunshot(rng, sr, true);
    case 'bell': return bell(rng, sr);
    case 'drum': return drum(rng, sr);
    case 'fuse': return fuse(rng, sr);
    case 'flap': return flap(rng, sr);
    case 'sparkle': return sparkle(rng, sr);
    case 'sandToss': return sandToss(rng, sr);
    case 'sandThud': return sandThud(rng, sr);
  }
}
