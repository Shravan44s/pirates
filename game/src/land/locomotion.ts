/**
 * Pure locomotion maths shared by the captain's controller, the people on foot and the animation (no three.js, so it
 * is unit-tested in locomotion.test.ts):
 *   limitGroundMove   what the character controller may move a standing or walking figure in one step;
 *   fitGait           stride and stance windows of a foot-locked cycle, measured from the clip on each body;
 *   gaitBlend         clip weights, foot-locked phase rate and stance of each foot at a ground speed;
 *   strafeHips        how far the legs turn away from the chest when moving sideways or backwards (aiming, guarding).
 */

export interface Vec3Like { x: number; y: number; z: number }

/**
 * Keeps one step of Rapier's character controller honest on walkable ground. Rapier turns any part of the push into
 * the ground that it cannot take into a slide along the slope whenever the horizontal input points even slightly
 * downhill, nudges the shape along contact normals, and carries it with kinematic bodies it touches (people walking
 * past). So: never further along the ground than `maxStep` (the distance asked for), and when standing still on the
 * ground (`maxStep` 0), no movement along it and no lift (no auto-step onto someone brushing past). Changes `mv`.
 */
export function limitGroundMove(mv: Vec3Like, maxStep: number, grounded: boolean): Vec3Like {
  const h = Math.hypot(mv.x, mv.z);
  if (h > maxStep) {
    const k = maxStep > 0 ? maxStep / h : 0;
    mv.x = k ? mv.x * k : 0;
    mv.z = k ? mv.z * k : 0;
  }
  if (maxStep <= 0 && grounded && mv.y > 0) mv.y = 0;
  return mv;
}

/** Speeds below this (m/s) are standing still: a damped velocity never quite reaches zero on its own. */
export const STILL = 1e-3;

/** Stride (m per cycle), stance share and stance window [start, end) of each foot (left, right) of a gait cycle. */
export interface GaitFit {
  stride: number;
  duty: number;
  stance: [number, number][];
}

/** One sample of a foot over the cycle in root space (forward = +z): heights and forward positions of heel and ball. */
export interface FootSample { heelY: number; heelZ: number; ballY: number; ballZ: number }

/** True if phase `p` (0..1) lies in the window [a, b); `b` may pass 1 (the window wraps round). */
export function inWindow(p: number, a: number, b: number) {
  const u = (((p - a) % 1) + 1) % 1;
  return u < b - a;
}

/**
 * Measures a foot-locked cycle from samples of both feet at K evenly spaced phases. A foot is in stance while the lower
 * of its heel and ball is within `tol` of the lowest it gets; the stride is minus the slope of the forward position of
 * whichever of the two is on the ground, against phase (the median over the stance, so the heel-to-ball hand-over does
 * not count). The window is the longest run of stance samples, wrapping round the end of the cycle.
 */
export function fitGait(feet: FootSample[][], tol = 0.02): GaitFit {
  const slopes: number[] = [];
  const stance: [number, number][] = [];
  for (const f of feet) {
    const K = f.length;
    const low = f.map((s) => Math.min(s.heelY, s.ballY));
    const min = Math.min(...low);
    const down = low.map((y) => y < min + tol);
    // Longest run of stance samples, allowing it to wrap past the end of the cycle.
    let best = 0, bestStart = 0;
    for (let i = 0; i < K; i++) {
      if (!down[i] || down[(i + K - 1) % K]) continue;
      let n = 0;
      while (n < K && down[(i + n) % K]) n++;
      if (n > best) { best = n; bestStart = i; }
    }
    if (best === 0 && down.every(Boolean)) best = K;
    stance.push([bestStart / K, (bestStart + best) / K]);
    for (let n = 0; n < best - 1; n++) {
      const a = f[(bestStart + n) % K], b = f[(bestStart + n + 1) % K];
      const onBall = a.ballY <= a.heelY;
      const dz = onBall ? b.ballZ - a.ballZ : b.heelZ - a.heelZ;
      slopes.push(-dz * K);
    }
  }
  slopes.sort((a, b) => a - b);
  const stride = slopes.length ? slopes[Math.floor(slopes.length / 2)] : 0;
  const duty = stance.reduce((s, w) => s + (w[1] - w[0]), 0) / Math.max(1, stance.length);
  return { stride, duty, stance };
}

/** A locomotion cycle the blend can use: its ground speed as built and what fitGait measured on this body. */
export interface GaitClip { speed: number; fit: GaitFit }

/** Weights of idle and the moving cycles (in the order given), the phase rate (cycles/s) and each foot's stance share. */
export interface Blend { idle: number; w: number[]; rate: number; stance: [number, number] }

/** Slowest step (cycles/s) of a walk that shortens towards a stop: real walkers shorten the stride and slow the step. */
const MIN_CADENCE = 0.55;

/**
 * Blends a speed-sorted set of foot-locked cycles at ground speed `v` and phase `phase`:
 *  - below the first cycle's speed the walk fades into idle by shortening the stride (its weight is the share of its
 *    stride the speed needs at a cadence that slows from the walk's own towards MIN_CADENCE), so the feet stay
 *    planted all the way down to a stop instead of skating;
 *  - between two cycles, weights are linear in speed; above the last, the last alone;
 *  - the phase rate is the speed over the blended stride (idle adds none), so planted feet stay put.
 * The stance share of each foot (0..1) is what the pose of that foot is worth as planted: idle counts as planted.
 */
export function gaitBlend(v: number, phase: number, gaits: GaitClip[]): Blend {
  const n = gaits.length;
  const w = new Array<number>(n).fill(0);
  let idle = 0;
  const g0 = gaits[0];
  const s0 = Math.max(0.05, g0.fit.stride);
  if (v <= g0.speed) {
    const own = g0.speed / s0;
    const cadence = MIN_CADENCE + (own - MIN_CADENCE) * Math.min(1, Math.max(0, v) / g0.speed);
    w[0] = Math.min(1, Math.max(0, v) / (s0 * cadence));
    idle = 1 - w[0];
  } else {
    let i = 0;
    while (i < n - 1 && v > gaits[i + 1].speed) i++;
    if (i >= n - 1) w[n - 1] = 1;
    else {
      const k = (v - gaits[i].speed) / (gaits[i + 1].speed - gaits[i].speed);
      w[i] = 1 - k;
      w[i + 1] = k;
    }
  }
  let stride = 0;
  for (let i = 0; i < n; i++) stride += w[i] * gaits[i].fit.stride;
  const rate = stride > 1e-4 ? Math.max(0, v) / stride : 0;
  const stance: [number, number] = [idle, idle];
  for (let i = 0; i < n; i++) {
    if (w[i] <= 0) continue;
    const s = gaits[i].fit.stance;
    for (let f = 0; f < 2; f++) if (s[f] && inWindow(phase, s[f][0], s[f][1])) stance[f] += w[i];
  }
  return { idle, w, rate, stance };
}

/**
 * Legs for moving at `rel` radians off the way the chest faces (0 ahead, +/-PI behind): within about 100 degrees the
 * cycle plays forwards with the hips turned towards the way of travel; further round it plays backwards (a backpedal)
 * with the hips turned the other way. `back` is the current choice; the switch has a dead band so it does not flicker.
 * Returns the new choice and the hip turn (radians, limited to what a spine can take back).
 */
export function strafeHips(rel: number, back: boolean, limit = 1.45): { back: boolean; hips: number } {
  const a = Math.atan2(Math.sin(rel), Math.cos(rel));
  const abs = Math.abs(a);
  const goBack = back ? abs > 1.4 : abs > 1.9;
  const hips = goBack ? Math.atan2(Math.sin(a - Math.PI), Math.cos(a - Math.PI)) : a;
  return { back: goBack, hips: Math.max(-limit, Math.min(limit, hips)) };
}
