/**
 * Smooth motion for things simulated on someone else's computer. Each remote object keeps a short history of the states
 * it was sent, stamped with the sender's clock. We draw it about 100 ms in the past, between two real states; when the
 * next state is late, it keeps moving along its last velocity (dead reckoning) for a short while, then waits.
 * Pure maths (no three.js), tested in interp.test.ts.
 */
import { lerpAngle } from './pack';

export interface Kin { x: number; y: number; z: number; yaw: number; vx: number; vz: number }
interface Sample extends Kin { t: number }

/** How far in the past remote things are drawn (ms). Covers one lost or late packet at 10 Hz. */
export const INTERP_DELAY = 100;
/** Longest dead reckoning past the newest state (ms) before the object waits where it is. */
export const MAX_EXTRAPOLATION = 300;
const KEEP = 24;

export type SampleKind = 'interp' | 'extrap' | 'hold' | 'empty';

export class InterpBuffer {
  private readonly s: Sample[] = [];

  get size() { return this.s.length; }
  get newest(): Readonly<Sample> | null { return this.s[this.s.length - 1] ?? null; }

  /** Adds a state stamped `t` (sender ms). Old or repeated stamps are ignored (packets can arrive out of order). */
  push(t: number, k: Kin) {
    const last = this.s[this.s.length - 1];
    if (last && t <= last.t) return;
    this.s.push({ t, x: k.x, y: k.y, z: k.z, yaw: k.yaw, vx: k.vx, vz: k.vz });
    if (this.s.length > KEEP) this.s.shift();
  }

  /** Forgets the history (a teleport, a respawn): the next state is drawn at once. */
  clear() { this.s.length = 0; }

  /** Writes the state at sender time `t` into `out`. */
  sample(t: number, out: Kin): SampleKind {
    const s = this.s, n = s.length;
    if (!n) return 'empty';
    if (t <= s[0].t || n === 1) {
      copy(out, s[0]);
      if (n === 1 && t > s[0].t) return this.reckon(s[0], t, out);
      return 'hold';
    }
    const last = s[n - 1];
    if (t >= last.t) return this.reckon(last, t, out);
    // Binary search for the pair around t.
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (s[mid].t <= t) lo = mid; else hi = mid;
    }
    const a = s[lo], b = s[hi];
    const k = (t - a.t) / Math.max(1e-6, b.t - a.t);
    // Drop what can no longer be needed (keep one state behind the draw time).
    if (lo > 1) s.splice(0, lo - 1);
    out.x = a.x + (b.x - a.x) * k;
    out.y = a.y + (b.y - a.y) * k;
    out.z = a.z + (b.z - a.z) * k;
    out.yaw = lerpAngle(a.yaw, b.yaw, k);
    out.vx = a.vx + (b.vx - a.vx) * k;
    out.vz = a.vz + (b.vz - a.vz) * k;
    return 'interp';
  }

  private reckon(last: Sample, t: number, out: Kin): SampleKind {
    const dt = Math.min(t - last.t, MAX_EXTRAPOLATION) / 1000;
    copy(out, last);
    out.x += last.vx * dt;
    out.z += last.vz * dt;
    return t - last.t > MAX_EXTRAPOLATION ? 'hold' : 'extrap';
  }
}

function copy(out: Kin, s: Kin) {
  out.x = s.x; out.y = s.y; out.z = s.z; out.yaw = s.yaw; out.vx = s.vx; out.vz = s.vz;
}

/**
 * Maps a sender's clock onto ours. The offset is the smallest (local receive time - sender stamp) seen: the packet
 * that travelled fastest. It follows a lower value at once and drifts up slowly, so a lag spike does not shift the
 * playback, while a real change (a sleeping tab, clock drift) is followed within a few seconds.
 */
export class ClockSync {
  private offset: number | null = null;

  observe(senderTs: number, localNow: number) {
    const o = localNow - senderTs;
    if (this.offset === null || o < this.offset) this.offset = o;
    else this.offset += Math.min(o - this.offset, 50) * 0.02;
  }

  /** Sender time to draw now: our clock minus the offset, minus the interpolation delay. */
  renderTime(localNow: number, delay = INTERP_DELAY) {
    return this.offset === null ? -Infinity : localNow - this.offset - delay;
  }

  get ready() { return this.offset !== null; }
}
