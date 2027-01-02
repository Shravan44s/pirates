import { describe, expect, it } from 'vitest';
import { DynamicResolution, PIXEL_BUDGET, isResolutionChoice, outputPixelRatio, scaleFloor, type Display } from './resolution';

const HIGH = { tier: 'high', maxPixelRatio: 2 } as const;
const LOW = { tier: 'low', maxPixelRatio: 1 } as const;
const MEDIUM = { tier: 'medium', maxPixelRatio: 1.5 } as const;
const desk = (cssW: number, cssH: number, dpr: number): Display => ({ cssW, cssH, dpr, touch: false });
/** Canvas size in pixels for a display and choice. */
const canvas = (d: Display, pr: number) => `${Math.round(d.cssW * pr)}x${Math.round(d.cssH * pr)}`;

describe('output resolution', () => {
  it('gives desktops the display density up to the pixel budget', () => {
    const uhd = desk(1920, 1080, 2); // a 4K monitor at 200%
    expect(canvas(uhd, outputPixelRatio(uhd, 'auto', HIGH))).toBe('3840x2160');
    expect(canvas(uhd, outputPixelRatio(uhd, '4k', HIGH))).toBe('3840x2160');
    expect(canvas(uhd, outputPixelRatio(uhd, '1440p', HIGH))).toBe('2560x1440');
    expect(canvas(uhd, outputPixelRatio(uhd, '1080p', HIGH))).toBe('1920x1080');
    const mac = desk(1470, 956, 2); // a 14" MacBook: 5.6 MP native, under the 4K budget
    expect(canvas(mac, outputPixelRatio(mac, 'auto', HIGH))).toBe('2940x1912');
    const qhd = desk(2560, 1440, 1.5); // a 4K monitor at 150%
    expect(canvas(qhd, outputPixelRatio(qhd, 'auto', HIGH))).toBe('3840x2160');
  });

  it('never goes above the display density, except nothing caps Native', () => {
    const plain = desk(2560, 1440, 1);
    expect(outputPixelRatio(plain, '4k', HIGH)).toBe(1);
    const five = desk(2560, 1440, 2); // 5K: 14.7 MP
    expect(outputPixelRatio(five, 'native', HIGH)).toBe(2);
    expect(outputPixelRatio(five, 'auto', HIGH) ** 2 * 2560 * 1440).toBeCloseTo(PIXEL_BUDGET['4k'], -2);
  });

  it('keeps Auto within the tier and its stepped-down budget', () => {
    const uhd = desk(1920, 1080, 2);
    expect(canvas(uhd, outputPixelRatio(uhd, 'auto', LOW))).toBe('1920x1080');
    expect(canvas(uhd, outputPixelRatio(uhd, 'auto', MEDIUM))).toBe('2560x1440');
    expect(canvas(uhd, outputPixelRatio(uhd, 'auto', HIGH, '1440p'))).toBe('2560x1440');
  });

  it('keeps phones at their tier cap on Auto', () => {
    const phone: Display = { cssW: 390, cssH: 844, dpr: 3, touch: true };
    expect(outputPixelRatio(phone, 'auto', LOW)).toBe(1);
    expect(outputPixelRatio(phone, 'auto', MEDIUM)).toBe(1.5);
    expect(outputPixelRatio(phone, 'native', LOW)).toBe(3);
  });

  it('stays inside the largest texture and above a quarter pixel', () => {
    expect(outputPixelRatio(desk(8000, 4000, 2), 'native', HIGH)).toBeCloseTo(8192 / 8000);
    expect(outputPixelRatio(desk(10000, 10000, 1), '1080p', HIGH)).toBe(0.25);
  });

  it('recognises the saved choices', () => {
    expect(isResolutionChoice('4k')).toBe(true);
    expect(isResolutionChoice('8k')).toBe(false);
    expect(isResolutionChoice(undefined)).toBe(false);
  });
});

describe('render scale floor', () => {
  it('is fixed for phones and keeps at least 720p of scene on desktops', () => {
    expect(scaleFloor('low', 1e6)).toBe(0.75);
    expect(scaleFloor('medium', 8e6)).toBe(0.7);
    expect(scaleFloor('high', PIXEL_BUDGET['4k'])).toBe(0.6);
    expect(scaleFloor('ultra', PIXEL_BUDGET['4k'])).toBe(0.5);
    expect(scaleFloor('high', PIXEL_BUDGET['1080p'])).toBeCloseTo(2 / 3);
    expect(scaleFloor('ultra', 1280 * 720)).toBe(1);
  });
});

/** A deterministic +-1 noise source. */
const noise = (seed: number) => () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return (seed / 2 ** 32) * 2 - 1;
};

interface Run { scales: number[]; changes: number; reversals: number; ups: number[]; outputs: number[] }

/** Runs the scaler at 60 fps for `seconds` against a cost model (ms at a given scale and time). */
function run(drs: DynamicResolution, seconds: number, cost: (scale: number, t: number) => number, o: { gpu?: boolean; hold?: (t: number) => boolean; upRatio?: number } = {}): Run {
  const dt = 1 / 60;
  const r: Run = { scales: [], changes: 0, reversals: 0, ups: [], outputs: [] };
  let lastDir = 0;
  for (let i = 0, t = 0; t < seconds; i++, t = i * dt) {
    const before = drs.scale;
    const u = drs.update(dt, cost(drs.scale, t), o.gpu ?? true, o.hold?.(t) ?? false, o.upRatio ?? 0);
    if (u.output) r.outputs.push(u.output);
    if (u.changed) {
      r.changes++;
      r.scales.push(+u.scale.toFixed(3));
      const dir = Math.sign(u.scale - before);
      if (dir > 0) r.ups.push(t);
      if (lastDir && dir !== lastDir) r.reversals++;
      lastDir = dir;
    }
  }
  return r;
}

const TARGET = 1000 / 60;
const BUDGET = TARGET * 0.85;

describe('dynamic resolution', () => {
  it('leaves a light load at full scale', () => {
    const drs = new DynamicResolution({ targetMs: TARGET, floor: 0.6 });
    const n = noise(1);
    expect(run(drs, 60, () => 10 * (1 + 0.1 * n())).changes).toBe(0);
    expect(drs.scale).toBe(1);
  });

  it('drops straight to a scale that fits and stays there', () => {
    const drs = new DynamicResolution({ targetMs: TARGET, floor: 0.6 });
    const n = noise(2);
    const r = run(drs, 120, (s) => (2 + 20 * s * s) * (1 + 0.05 * n()));
    expect(r.changes).toBeLessThanOrEqual(2);
    expect(r.reversals).toBe(0);
    expect(2 + 20 * drs.scale ** 2).toBeLessThan(BUDGET);
    expect(drs.scale).toBeGreaterThanOrEqual(0.7);
  });

  it('does not oscillate on a noisy load right at the budget line', () => {
    const drs = new DynamicResolution({ targetMs: TARGET, floor: 0.6 });
    const n = noise(3);
    const r = run(drs, 300, (s) => BUDGET * 1.01 * s * s * (1 + 0.08 * n()));
    expect(r.changes).toBeLessThanOrEqual(2);
    expect(r.reversals).toBe(0);
  });

  it('climbs back once a heavy moment has passed, several steps at a time', () => {
    const drs = new DynamicResolution({ targetMs: TARGET, floor: 0.6 });
    const heavy = (t: number) => t < 20;
    const r = run(drs, 60, (s, t) => (heavy(t) ? 24 : 8) * s * s);
    expect(drs.scale).toBe(1);
    const downs = r.changes - r.ups.length;
    expect(downs).toBeGreaterThanOrEqual(1);
    expect(r.ups.length).toBeLessThanOrEqual(3);
    expect(r.ups[0]).toBeGreaterThan(20);
  });

  it('backs off for longer each time a step up has to be taken back', () => {
    const drs = new DynamicResolution({ targetMs: TARGET, floor: 0.6 });
    // a cliff the pixel-count prediction cannot see: fine below 0.9, far over budget above it
    const r = run(drs, 300, (s) => (s < 0.9 ? 8 : 18));
    expect(r.ups.length).toBeGreaterThanOrEqual(2);
    expect(r.ups.length).toBeLessThanOrEqual(6);
    const gaps = r.ups.slice(1).map((t, i) => t - r.ups[i]);
    for (let i = 1; i < gaps.length; i++) expect(gaps[i]).toBeGreaterThan(gaps[i - 1] * 1.5);
  });

  it('while held, steps down only when frames are being missed and never up or across outputs', () => {
    const heavy = new DynamicResolution({ targetMs: TARGET, floor: 0.6 });
    const n = noise(5);
    // over the budget but inside the frame: a cutscene keeps its resolution
    expect(run(heavy, 30, () => TARGET * 0.95 * (1 + 0.03 * n()), { hold: () => true }).changes).toBe(0);
    expect(run(heavy, 5, (s) => TARGET * 0.95 * s * s).changes).toBeGreaterThan(0);
    // missing frames: down even while held, but no step back up until released
    const missing = new DynamicResolution({ targetMs: TARGET, floor: 0.6 });
    const held = run(missing, 30, (s, t) => (t < 10 ? 24 : 6) * s * s, { hold: () => true });
    expect(held.changes).toBeGreaterThan(0);
    expect(held.ups).toEqual([]);
    expect(held.outputs).toEqual([]);
    run(missing, 20, (s) => 6 * s * s);
    expect(missing.scale).toBe(1);
  });

  it('ignores single-frame hitches', () => {
    const drs = new DynamicResolution({ targetMs: TARGET, floor: 0.6 });
    expect(run(drs, 60, (_s, t) => (t % 2 < 1 / 60 ? 120 : 10)).changes).toBe(0);
  });

  it('without a GPU timer, holds a vsync-locked frame rate and steps down one notch at a time when slow', () => {
    const locked = new DynamicResolution({ targetMs: TARGET, floor: 0.6 });
    const n = noise(4);
    expect(run(locked, 60, () => TARGET * (1 + 0.03 * n()), { gpu: false }).changes).toBe(0);
    const slow = new DynamicResolution({ targetMs: TARGET, floor: 0.6 });
    const r = run(slow, 10, (s) => (s > 0.8 ? 33.3 : TARGET), { gpu: false });
    expect(r.scales.every((v, i) => i === 0 || r.scales[i - 1] - v < 0.051)).toBe(true);
    expect(slow.scale).toBeLessThanOrEqual(0.8);
  });

  it('asks Auto for a smaller output only when even the floor misses frames', () => {
    const drs = new DynamicResolution({ targetMs: TARGET, floor: 0.6 });
    const r = run(drs, 20, () => 30);
    expect(drs.scale).toBe(0.6);
    expect(r.outputs).toContain(-1);
    // over the 85% budget at the floor but still inside the frame: keep the output
    const busy = new DynamicResolution({ targetMs: TARGET, floor: 0.6 });
    expect(run(busy, 30, () => TARGET * 0.92).outputs).toEqual([]);
  });

  it('asks Auto for a bigger output only with a wide margin held for a long time', () => {
    const roomy = new DynamicResolution({ targetMs: TARGET, floor: 0.6 });
    expect(run(roomy, 25, () => 5, { upRatio: 1.78 }).outputs).toEqual([1]);
    const tight = new DynamicResolution({ targetMs: TARGET, floor: 0.6 });
    expect(run(tight, 60, () => 7, { upRatio: 1.78 }).outputs).toEqual([]);
  });

  it('knows its headroom from the GPU time, and restarts fresh on a new output', () => {
    const drs = new DynamicResolution({ targetMs: TARGET, floor: 0.5 });
    expect(drs.headroom).toBe(1);
    run(drs, 5, () => 7);
    expect(drs.headroom).toBeCloseTo(Math.sqrt((BUDGET * 0.8) / 7), 2);
    drs.restart(0.7);
    expect(drs.scale).toBe(0.7);
    expect(drs.slowMs).toBe(-1);
    drs.restart(0.2);
    expect(drs.scale).toBe(0.5);
  });
});
