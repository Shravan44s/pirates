import { describe, expect, it } from 'vitest';
import { fitGait, gaitBlend, inWindow, limitGroundMove, strafeHips, type FootSample, type GaitClip } from './locomotion';

describe('limitGroundMove', () => {
  it('never moves further along the ground than asked (no slide down the slope)', () => {
    // Asked for 0.05 m downhill; the controller added a slide of the ground push.
    const mv = limitGroundMove({ x: 0.06, y: -0.02, z: 0.0 }, 0.05, true);
    expect(Math.hypot(mv.x, mv.z)).toBeCloseTo(0.05, 6);
    expect(mv.y).toBeCloseTo(-0.02, 6);
  });

  it('keeps a figure standing still exactly in place and never lifts it', () => {
    const mv = limitGroundMove({ x: 1e-4, y: 0.004, z: -3e-5 }, 0, true);
    expect(mv).toEqual({ x: 0, y: 0, z: 0 });
  });

  it('leaves smaller moves (along a wall, up a slope) and jumps alone', () => {
    expect(limitGroundMove({ x: 0.03, y: 0.01, z: 0.02 }, 0.05, true)).toEqual({ x: 0.03, y: 0.01, z: 0.02 });
    expect(limitGroundMove({ x: 0, y: 0.09, z: 0 }, 0, false)).toEqual({ x: 0, y: 0.09, z: 0 });
  });
});

describe('inWindow', () => {
  it('handles windows that wrap past the end of the cycle', () => {
    expect(inWindow(0.2, 0.1, 0.4)).toBe(true);
    expect(inWindow(0.45, 0.1, 0.4)).toBe(false);
    expect(inWindow(0.02, 0.5, 1.05)).toBe(true);
    expect(inWindow(0.07, 0.5, 1.05)).toBe(false);
    expect(inWindow(0.75, 0.5, 1.05)).toBe(true);
  });
});

/** A synthetic foot-locked cycle: each foot planted for `duty` of the cycle (left from 0, right from 0.5). */
function cycle(stride: number, duty: number, K = 64): FootSample[][] {
  return [0, 0.5].map((off) => Array.from({ length: K }, (_, k) => {
    const q = (k / K - off + 1) % 1;
    if (q < duty) {
      // Planted: moves back against the body at the stride rate; heel first, then the ball.
      const z = stride * (duty / 2 - q);
      const heelFirst = q < duty * 0.2;
      return { heelY: heelFirst ? 0 : 0.02 * (q / duty), heelZ: z - 0.07, ballY: heelFirst ? 0.03 : 0, ballZ: z + 0.14 };
    }
    // Swinging: forward from where it left the ground to where it lands.
    const u = (q - duty) / (1 - duty);
    const z = stride * duty * (u - 0.5);
    return { heelY: 0.15 * Math.sin(Math.PI * u) + 0.04, heelZ: z - 0.07, ballY: 0.15 * Math.sin(Math.PI * u) + 0.03, ballZ: z + 0.14 };
  }));
}

describe('fitGait', () => {
  it('measures stride and stance of a foot-locked cycle', () => {
    for (const [stride, duty] of [[1.5, 0.55], [3.0, 0.24], [4.2, 0.19]]) {
      const fit = fitGait(cycle(stride, duty));
      expect(fit.stride).toBeCloseTo(stride, 2);
      expect(Math.abs(fit.duty - duty)).toBeLessThan(2 / 64);
      expect(fit.stance[0][0]).toBeCloseTo(0, 1);
      expect(Math.abs(((fit.stance[1][0] - 0.5 + 1) % 1))).toBeLessThan(2 / 64);
    }
  });

  it('keeps the whole stance of a clip adapted to another body, whose soles sink mid-stance', () => {
    for (const [stride, duty] of [[1.5, 0.55], [3.0, 0.27]]) {
      const feet = cycle(stride, duty);
      feet.forEach((f, i) => f.forEach((s, k) => {
        const q = (k / f.length - i * 0.5 + 1) % 1;
        const sink = q < duty ? 0.03 * Math.sin((Math.PI * q) / duty) : 0;
        s.heelY -= sink;
        s.ballY -= sink;
      }));
      const fit = fitGait(feet);
      expect(fit.stride).toBeCloseTo(stride, 2);
      expect(Math.abs(fit.duty - duty)).toBeLessThan(2 / 64);
    }
  });
});

const fitOf = (stride: number, duty: number) => ({ stride, duty, stance: [[0, duty], [0.5, 0.5 + duty]] as [number, number][] });
const GAITS: GaitClip[] = [
  { speed: 1.6, fit: fitOf(1.4, 0.55) },
  { speed: 4.0, fit: fitOf(2.8, 0.24) },
  { speed: 6.6, fit: fitOf(3.9, 0.19) },
];

describe('gaitBlend', () => {
  it('is all idle at a stop and all walk at the walking speed', () => {
    expect(gaitBlend(0, 0, GAITS).idle).toBe(1);
    const walk = gaitBlend(1.6, 0, GAITS);
    expect(walk.idle).toBeCloseTo(0, 6);
    expect(walk.w[0]).toBeCloseTo(1, 6);
  });

  it('keeps planted feet still at every speed: the phase rate matches the blended stride', () => {
    for (const v of [0.2, 0.5, 1.0, 1.6, 2.6, 4.0, 4.6, 5.5, 6.6, 7.4]) {
      const b = gaitBlend(v, 0.1, GAITS);
      const stride = b.w.reduce((s, w, i) => s + w * GAITS[i].fit.stride, 0);
      // A planted foot moves back against the body at rate * stride; the body moves forward at v.
      expect(b.rate * stride).toBeCloseTo(v, 6);
      expect(b.idle + b.w.reduce((s, w) => s + w, 0)).toBeCloseTo(1, 6);
    }
  });

  it('slows the step towards a stop instead of freezing or spinning the legs', () => {
    let last = Infinity;
    for (const v of [1.6, 1.2, 0.8, 0.4, 0.1]) {
      const b = gaitBlend(v, 0, GAITS);
      expect(b.rate).toBeLessThanOrEqual(last + 1e-9);
      expect(b.rate).toBeGreaterThan(0.5);
      last = b.rate;
    }
  });

  it('follows each cycle\'s stance windows and counts a figure standing still as planted', () => {
    const b = gaitBlend(4.0, 0.1, GAITS);
    expect(b.stance[0]).toBeCloseTo(1, 6);
    expect(b.stance[1]).toBeCloseTo(0, 6);
    const still = gaitBlend(0, 0.3, GAITS);
    expect(still.stance).toEqual([1, 1]);
    expect(still.swing).toEqual([0, 0]);
  });

  it('lifts the swinging foot of a slow walk half blended with idle', () => {
    // Walk stance windows: left [0, 0.55), right [0.5, 1.05). At 0.78 the left foot is half way through its swing.
    const slow = gaitBlend(0.5, 0.775, GAITS);
    expect(slow.idle).toBeGreaterThan(0.3);
    expect(slow.stance[0]).toBeCloseTo(0, 6);
    expect(slow.swing[0]).toBeCloseTo(1, 6);
    expect(slow.stance[1]).toBeCloseTo(1, 6);
    expect(slow.swing[1]).toBeCloseTo(0, 6);
  });
});

describe('strafeHips', () => {
  it('turns the hips towards the way of travel and backpedals beyond the side', () => {
    expect(strafeHips(0.5, false)).toEqual({ back: false, hips: 0.5 });
    const back = strafeHips(Math.PI * 0.85, false);
    expect(back.back).toBe(true);
    expect(back.hips).toBeCloseTo(-Math.PI * 0.15, 6);
    expect(strafeHips(Math.PI, false).hips).toBeCloseTo(0, 6);
  });

  it('does not flicker between forwards and backwards near the side', () => {
    expect(strafeHips(1.7, false).back).toBe(false);
    expect(strafeHips(1.7, true).back).toBe(true);
    expect(strafeHips(1.3, true).back).toBe(false);
  });
});
