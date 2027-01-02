/**
 * How many pixels the game draws. Pure logic (no DOM), unit-tested in resolution.test.ts.
 *
 *   Output: the canvas. The display's own pixel density, capped by the pixel budget of the chosen resolution
 *   (1080p = 2.07 MP, 1440p = 3.69 MP, 4K = 8.29 MP, Native = no cap), never above the display's density. Auto gives
 *   desktops up to 4K (less on weaker tiers) and keeps phones and tablets at their tier's pixel-ratio cap.
 *
 *   Render scale: the 3D scene is drawn at `scale` (a tier floor .. 1) of the output inside the post chain, and temporal
 *   upscaling plus sharpening rebuild the full output from it, so a change never resizes the canvas. DynamicResolution
 *   moves the scale from the measured GPU time (or the frame time where the GPU can't be timed) with hysteresis: quickly
 *   down when over budget, slowly and only by prediction up, and a doubling ban on stepping up again whenever a step up
 *   had to be taken back, so it cannot oscillate.
 */
import type { Quality, QualityTier } from './types';

export type ResolutionChoice = 'auto' | '1080p' | '1440p' | '4k' | 'native';
export const RESOLUTION_CHOICES: readonly ResolutionChoice[] = ['auto', '1080p', '1440p', '4k', 'native'];

/** Pixels (width × height) of each named resolution. */
export const PIXEL_BUDGET = { '1080p': 1920 * 1080, '1440p': 2560 * 1440, '4k': 3840 * 2160 } as const;
export type BudgetName = keyof typeof PIXEL_BUDGET;
/** Smallest to largest: the steps Auto moves the output through on a desktop. */
export const BUDGET_STEPS: readonly BudgetName[] = ['1080p', '1440p', '4k'];
/** The most Auto allows on a desktop, by tier. */
export const AUTO_BUDGET: Record<QualityTier, BudgetName> = { low: '1080p', medium: '1440p', high: '4k', ultra: '4k' };

/** The largest canvas side every WebGPU device supports. */
const MAX_SIDE = 8192;

export const isResolutionChoice = (v: unknown): v is ResolutionChoice => RESOLUTION_CHOICES.includes(v as ResolutionChoice);

export interface Display {
  /** Layout size of the canvas, CSS pixels. */
  cssW: number;
  cssH: number;
  /** window.devicePixelRatio. */
  dpr: number;
  /** Phone or tablet (coarse pointer). */
  touch: boolean;
}

/**
 * Canvas pixel ratio for a resolution choice: the display's density, lowered to fit the pixel budget and the GPU's
 * largest texture. `autoBudget` overrides the tier's Auto budget (the engine steps it down when even the lowest render
 * scale cannot hold the frame rate).
 */
export function outputPixelRatio(d: Display, choice: ResolutionChoice, q: Pick<Quality, 'tier' | 'maxPixelRatio'>, autoBudget?: BudgetName): number {
  const dpr = d.dpr > 0 ? d.dpr : 1;
  const css = Math.max(1, d.cssW) * Math.max(1, d.cssH);
  let pr: number;
  if (choice === 'native') pr = dpr;
  else if (choice === 'auto' && d.touch) pr = Math.min(dpr, q.maxPixelRatio);
  else pr = Math.min(dpr, Math.sqrt(PIXEL_BUDGET[choice === 'auto' ? autoBudget ?? AUTO_BUDGET[q.tier] : choice] / css));
  return Math.max(0.25, Math.min(pr, MAX_SIDE / Math.max(1, d.cssW, d.cssH)));
}

/** Lowest render scale per tier: phones keep most of their few pixels, desktops lean on the temporal upscaler. */
export const SCALE_FLOOR: Record<QualityTier, number> = { low: 0.75, medium: 0.7, high: 0.6, ultra: 0.5 };
/** Desktop tiers never draw the scene with fewer pixels than 1280 × 720. */
const MIN_SCENE_PX = 1280 * 720;

export function scaleFloor(tier: QualityTier, outputPx: number): number {
  const f = SCALE_FLOOR[tier];
  if (tier === 'low' || tier === 'medium') return f;
  return Math.min(1, Math.max(f, Math.sqrt(MIN_SCENE_PX / Math.max(1, outputPx))));
}

/** Render scales are multiples of this (smaller changes are invisible and only cost a re-allocation). */
export const SCALE_STEP = 0.05;
/** Share of the frame the GPU may use; the rest covers the browser's compositor and timing noise. */
const GPU_SHARE = 0.85;

export interface DrsUpdate {
  /** The render scale now. */
  scale: number;
  /** It changed on this update. */
  changed: boolean;
  /** Auto only: -1 asks for a smaller output (pinned at the floor and still too slow), +1 for a bigger one, 0 neither. */
  output: -1 | 0 | 1;
}

/** Exponential moving average towards `v` with time constant `tau` seconds. */
const ema = (cur: number, v: number, dt: number, tau: number) => (cur < 0 ? v : cur + (v - cur) * (1 - Math.exp(-dt / tau)));

export class DynamicResolution {
  scale: number;
  floor: number;
  targetMs: number;
  /** Cost (ms) averaged over ~0.25 s (reacts to load) and ~1.5 s (judges headroom). -1 until the first sample. */
  fastMs = -1;
  slowMs = -1;
  private gpu = false;
  private over = 0;
  private under = 0;
  private pinned = 0;
  private room = 0;
  private cooldown = 0;
  private ban = 0;
  private banLen = 8;
  private sinceUp = Infinity;

  constructor(o: { targetMs: number; floor: number; scale?: number }) {
    this.targetMs = o.targetMs;
    this.floor = o.floor;
    this.scale = Math.max(o.floor, Math.min(1, o.scale ?? 1));
  }

  /** The frame's cost budget in the units of the signal in use. */
  get budget() { return this.gpu ? this.targetMs * GPU_SHARE : this.targetMs * 1.08; }

  /** How many times the render scale could grow and keep the GPU under 80% of its budget (1 when not known). */
  get headroom() { return this.gpu && this.slowMs > 0 ? Math.sqrt((this.budget * 0.8) / this.slowMs) : 1; }

  /** Jump to a scale on the same output: averages are rescaled by the pixel change, timers restart. */
  set(scale: number, cooldown = 1) {
    // rounded so that sums of steps land on exact values (0.6, not 0.6000000000000001)
    const next = Math.max(this.floor, Math.min(1, Math.round(scale * 1e6) / 1e6));
    const k = (next / this.scale) ** 2;
    if (this.fastMs > 0) this.fastMs *= k;
    if (this.slowMs > 0) this.slowMs *= k;
    this.scale = next;
    this.over = this.under = this.pinned = this.room = 0;
    this.cooldown = Math.max(this.cooldown, cooldown);
  }

  /** The output changed size (setting, tier, Auto step): start again from `scale`, averaging afresh. */
  restart(scale: number, cooldown = 1.5) {
    this.set(scale, cooldown);
    this.fastMs = this.slowMs = -1;
  }

  /**
   * One frame. `costMs`: the GPU time of the frame when `gpu` is true, else its wall time (vsync-quantised, so headroom
   * only shows on displays faster than the target). `hold` (cutscenes): no steps up and no output changes, and a step
   * down only when frames are really being missed, since a juddering cutscene is worse than a softer one. `upRatio`: how
   * much more an Auto output step up would cost (its pixel ratio), 0 when there is none.
   */
  update(dt: number, costMs: number, gpu: boolean, hold = false, upRatio = 0): DrsUpdate {
    const same: DrsUpdate = { scale: this.scale, changed: false, output: 0 };
    this.cooldown = Math.max(0, this.cooldown - dt);
    this.ban = Math.max(0, this.ban - dt);
    this.sinceUp += dt;
    if (gpu !== this.gpu) { this.gpu = gpu; this.fastMs = this.slowMs = -1; this.over = this.under = 0; }
    // A frame 4x over target is a hitch (shader compile, tab switch, GC), not load: it says nothing about resolution.
    if (!(costMs > 0) || costMs > this.targetMs * 4 || dt <= 0) return same;
    this.fastMs = ema(this.fastMs, costMs, dt, 0.25);
    this.slowMs = ema(this.slowMs, costMs, dt, 1.5);
    if (hold) this.under = this.pinned = this.room = 0;

    const budget = this.budget;
    const atFloor = this.scale <= this.floor + 1e-6;
    // Down: sustained load over budget. Decays instead of resetting, so noise around the line still adds up.
    const limit = hold && gpu ? this.targetMs : budget;
    this.over = this.fastMs > limit ? this.over + dt : Math.max(0, this.over - dt * 2);
    if (!atFloor && this.cooldown === 0 && this.over >= (gpu ? 0.5 : 1)) {
      // GPU time scales with the pixels drawn (scale squared): aim just under budget in one move, at most 0.2 down.
      const want = gpu ? this.scale * Math.sqrt((budget * 0.92) / this.fastMs) : this.scale - SCALE_STEP;
      const q = Math.floor(want / SCALE_STEP + 1e-6) * SCALE_STEP;
      const next = Math.max(this.floor, this.scale - 0.2, Math.min(this.scale - SCALE_STEP, q));
      // A step up that had to be taken back soon after: stop trying for a while, twice as long each time.
      if (this.sinceUp < 5) { this.ban = this.banLen; this.banLen = Math.min(128, this.banLen * 2); }
      this.set(next, 1);
      return { scale: this.scale, changed: true, output: 0 };
    }
    if (hold) return same;
    // Auto's output steps down only when even the floor misses frames (with a GPU timer: nearly the whole frame busy).
    this.pinned = atFloor && this.fastMs > (gpu ? this.targetMs * 0.95 : budget) ? this.pinned + dt : 0;

    // Up: only when the cost one step higher is predicted to fit with room to spare, held for a while.
    const known = gpu || this.slowMs < this.targetMs * 0.8; // wall time under the target: a faster display shows headroom
    if (this.scale < 1 && this.ban === 0 && this.cooldown === 0) {
      // One step, or with a GPU timer as far as the cost is predicted to stay under 80% of the budget (at most 0.15).
      let up = Math.min(1, this.scale + SCALE_STEP);
      if (gpu) up = Math.min(1, this.scale + 0.15, Math.max(up, Math.floor((this.scale * this.headroom) / SCALE_STEP + 1e-6) * SCALE_STEP));
      const fits = known
        ? this.slowMs * (up / this.scale) ** 2 < (gpu ? budget : this.targetMs) * 0.9
        : this.fastMs <= this.targetMs * 1.02; // vsync-locked without a GPU timer: probe after a long calm spell
      this.under = fits ? this.under + dt : 0;
      if (this.under >= (known ? 2.5 : 10)) {
        this.set(up, 1.5);
        this.sinceUp = 0;
        return { scale: this.scale, changed: true, output: 0 };
      }
    }
    // Auto output: a whole step up in pixels must fit with a wide margin, for a long time (it resizes everything).
    this.room = gpu && this.scale >= 1 && upRatio > 0 && this.slowMs * upRatio < budget * 0.75 ? this.room + dt : 0;
    if (this.pinned >= 5) { this.pinned = 0; return { ...same, output: -1 }; }
    if (this.room >= 20) { this.room = 0; return { ...same, output: 1 }; }
    return same;
  }
}
