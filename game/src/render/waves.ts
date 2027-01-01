/**
 * The wave set of the sea: a sum of Gerstner waves, evaluated the same way on the CPU (ships, buoyancy) and on the GPU
 * (the drawn surface). Wavelengths are fixed so nothing jumps when the wind changes; only amplitude, sharpness and the
 * prevailing direction move, smoothly. Phases are accumulated on the CPU in double precision and sent as uniforms, so
 * the GPU never sees a large time value and both sides agree exactly.
 */
import * as THREE from 'three/webgpu';
import { Fn, cos, dot, float, sin, smoothstep, uniformArray, vec2, vec3, vec4 } from 'three/tsl';
import type { Node } from 'three/webgpu';
import { clamp, damp, dampAngle } from '../core/math';

export const WAVE_COUNT = 8;
const G = 9.81;
const TAU = Math.PI * 2;

/** Wavelength (m), direction offset from the wind (rad), share of the sea height, calm-water chop amplitude (m). */
const SPEC: [number, number, number, number][] = [
  [96, 0.0, 0.5, 0.22],
  [61, 0.42, 0.36, 0.15],
  [39, -0.35, 0.26, 0.11],
  [24.5, 0.85, 0.15, 0.085],
  [15.2, -0.7, 0.09, 0.06],
  [9.4, 0.22, 0.055, 0.04],
  [5.9, -1.2, 0.035, 0.028],
  [3.7, 1.35, 0.022, 0.018],
];

export type Vec2Node = Node<'vec2'>;
export type FloatNode = Node<'float'>;

export interface WaveGpu {
  /** Displacement (x, y, z) of the parameter point `p` (world xz before displacement). `dist` fades small waves far away. */
  displace: (p: Vec2Node, dist: FloatNode) => Node<'vec3'>;
  /**
   * Surface tangent frame at `p`: returns vec4(normal.xyz, jacobian). The Jacobian drops below ~0.4 where the surface
   * is squeezed into a crest, which is where foam belongs.
   */
  normal: (p: Vec2Node, dist: FloatNode, fadeScale: FloatNode) => Node<'vec4'>;
}

export class Waves {
  readonly length = new Float64Array(WAVE_COUNT);
  readonly k = new Float64Array(WAVE_COUNT);
  readonly omega = new Float64Array(WAVE_COUNT);
  readonly amp = new Float64Array(WAVE_COUNT);
  readonly q = new Float64Array(WAVE_COUNT);
  readonly dx = new Float64Array(WAVE_COUNT);
  readonly dz = new Float64Array(WAVE_COUNT);
  readonly phase = new Float64Array(WAVE_COUNT);
  /** Vertex displacement of wave i fades out between 0.7 and 1 times this distance from the camera. */
  readonly fadeEnd = new Float64Array(WAVE_COUNT);
  /** Camera position used for the distance fade (same on CPU and GPU). */
  camX = 0;
  camZ = 0;
  /** Largest crest height right now (m), for shading. */
  maxHeight = 0.5;
  /** Prevailing wave direction (rad) and wave energy 0..1; both follow the wind slowly. */
  private angle: number;
  private energy = 0.3;
  private sharp = 0.6;

  /** GPU mirrors: (dirX, dirZ, amplitude, Q) and (k, phase, fadeEnd, 0). */
  private readonly aVals: THREE.Vector4[] = [];
  private readonly bVals: THREE.Vector4[] = [];
  readonly uA = uniformArray([] as THREE.Vector4[], 'vec4');
  readonly uB = uniformArray([] as THREE.Vector4[], 'vec4');

  constructor(windAngle = 0.6) {
    this.angle = windAngle;
    for (let i = 0; i < WAVE_COUNT; i++) {
      this.length[i] = SPEC[i][0];
      this.k[i] = TAU / SPEC[i][0];
      this.omega[i] = Math.sqrt(G * this.k[i]);
      this.phase[i] = i * 1.7;
      this.fadeEnd[i] = 1e6;
      this.aVals.push(new THREE.Vector4());
      this.bVals.push(new THREE.Vector4());
    }
    this.uA.array = this.aVals;
    this.uB.array = this.bVals;
    this.shape(1);
  }

  /** Sets how far from the camera each wave is still worth displacing, from the ocean grid spacing (m per m of distance). */
  setGridDensity(spacingPerMetre: number, nearSpacing: number) {
    for (let i = 0; i < WAVE_COUNT; i++) {
      // a wave needs about 4 vertices per wavelength to be drawn without shimmering
      const d = (this.length[i] / 4 - nearSpacing) / spacingPerMetre;
      this.fadeEnd[i] = i < 2 ? 1e6 : Math.max(20, d);
    }
  }

  /**
   * Advance the waves. `windAngle` is atan2(windDir.y, windDir.x); `windSpeed` m/s; `storm` 0..1.
   * Called from fixed(): the CPU surface is exact at fixed-step times.
   */
  step(dt: number, windAngle: number, windSpeed: number, storm: number) {
    for (let i = 0; i < WAVE_COUNT; i++) this.phase[i] = (this.phase[i] + this.omega[i] * dt) % TAU;
    const target = clamp(Math.max((windSpeed - 3) / 16, storm * 0.95), 0, 1);
    // seas build and calm slowly (tens of seconds), the direction swings slower still
    this.energy = damp(this.energy, target, 0.08, dt);
    this.angle = dampAngle(this.angle, windAngle, 0.02, dt);
    this.sharp = damp(this.sharp, 0.55 + 0.35 * target, 0.1, dt);
    this.shape(dt);
  }

  /** Jump straight to the wind's state (level start, bench). */
  settle(windAngle: number, windSpeed: number, storm: number) {
    this.energy = clamp(Math.max((windSpeed - 3) / 16, storm * 0.95), 0, 1);
    this.angle = windAngle;
    this.sharp = 0.55 + 0.35 * this.energy;
    this.shape(1);
  }

  private shape(_dt: number) {
    const e = this.energy;
    // crest-to-trough height of the dominant swell: ~0.5 m calm, ~2 m fresh breeze, ~6 m storm
    const H = 0.35 + 5.6 * Math.pow(e, 1.7);
    let sumKA = 0;
    let maxH = 0;
    for (let i = 0; i < WAVE_COUNT; i++) {
      const [, off, share, chop] = SPEC[i];
      let a = (H / 2) * share + chop * (0.6 + e);
      a = Math.min(a, 0.3 / this.k[i]); // never steeper than k*a = 0.3
      this.amp[i] = a;
      sumKA += this.k[i] * a;
      maxH += a;
      const ang = this.angle + off * (1 - 0.3 * e); // storms line the waves up with the wind
      this.dx[i] = Math.cos(ang);
      this.dz[i] = Math.sin(ang);
    }
    this.maxHeight = maxH;
    // Gerstner sharpness: the sum of Q k a stays below 1, so crests sharpen but never loop over
    for (let i = 0; i < WAVE_COUNT; i++) this.q[i] = sumKA > 0 ? Math.min(1, this.sharp / sumKA) : 0;
  }

  /** Upload to the GPU. `lag` (s) rewinds the phases so the drawn sea matches the interpolated (alpha) frame. */
  upload(lag: number) {
    for (let i = 0; i < WAVE_COUNT; i++) {
      this.aVals[i].set(this.dx[i], this.dz[i], this.amp[i], this.q[i]);
      this.bVals[i].set(this.k[i], (this.phase[i] - this.omega[i] * lag) % TAU, this.fadeEnd[i], 0);
    }
  }

  private fade(i: number, dist: number) {
    const e = this.fadeEnd[i];
    if (dist <= e * 0.7) return 1;
    if (dist >= e) return 0;
    const t = (dist - e * 0.7) / (e * 0.3);
    return 1 - t * t * (3 - 2 * t);
  }

  /** Displacement of parameter point (px, pz). Writes into `out` (x, y, z). */
  displacement(px: number, pz: number, out: THREE.Vector3) {
    const dist = Math.hypot(px - this.camX, pz - this.camZ);
    let x = 0, y = 0, z = 0;
    for (let i = 0; i < WAVE_COUNT; i++) {
      const a = this.amp[i] * this.fade(i, dist);
      if (a === 0) continue;
      const th = this.k[i] * (this.dx[i] * px + this.dz[i] * pz) - this.phase[i];
      const c = Math.cos(th);
      const qa = this.q[i] * a * c;
      x += qa * this.dx[i];
      z += qa * this.dz[i];
      y += a * Math.sin(th);
    }
    return out.set(x, y, z);
  }

  /** Finds the parameter point whose displaced position lands on world (x, z). Gerstner waves move points sideways. */
  private invert(x: number, z: number, out: THREE.Vector3) {
    let px = x, pz = z;
    for (let it = 0; it < 4; it++) {
      this.displacement(px, pz, out);
      px = x - out.x;
      pz = z - out.z;
    }
    _p.set(px, 0, pz);
    return _p;
  }

  heightAt(x: number, z: number) {
    const p = this.invert(x, z, _d);
    return this.displacement(p.x, p.z, _d).y;
  }

  /** Height and unit normal at world (x, z). */
  sample(x: number, z: number, normal: THREE.Vector3) {
    const p = this.invert(x, z, _d);
    const px = p.x, pz = p.z;
    const dist = Math.hypot(px - this.camX, pz - this.camZ);
    let txx = 1, tzz = 1, txz = 0, hx = 0, hz = 0, y = 0;
    for (let i = 0; i < WAVE_COUNT; i++) {
      const a = this.amp[i] * this.fade(i, dist);
      if (a === 0) continue;
      const k = this.k[i], dx = this.dx[i], dz = this.dz[i];
      const th = k * (dx * px + dz * pz) - this.phase[i];
      const s = Math.sin(th), c = Math.cos(th);
      const qka = this.q[i] * k * a * s;
      txx -= qka * dx * dx;
      tzz -= qka * dz * dz;
      txz -= qka * dx * dz;
      hx += k * a * dx * c;
      hz += k * a * dz * c;
      y += a * s;
    }
    normal.set(hz * txz - tzz * hx, tzz * txx - txz * txz, txz * hx - hz * txx).normalize();
    return y;
  }

  /** TSL versions of the same sums. */
  gpu(): WaveGpu {
    const uA = this.uA, uB = this.uB;
    const displace = Fn(([p, dist]: [Vec2Node, FloatNode]) => {
      const d = vec3(0, 0, 0).toVar();
      for (let i = 0; i < WAVE_COUNT; i++) {
        const a = uA.element(i) as unknown as Node<'vec4'>, b = uB.element(i) as unknown as Node<'vec4'>;
        const amp = a.z.mul(float(1).sub(smoothstep(b.z.mul(0.7), b.z, dist)));
        const th = b.x.mul(dot(a.xy, p)).sub(b.y);
        const qa = a.w.mul(amp).mul(cos(th));
        d.addAssign(vec3(qa.mul(a.x), amp.mul(sin(th)), qa.mul(a.y)));
      }
      return d;
    });
    const normal = Fn(([p, dist, fadeScale]: [Vec2Node, FloatNode, FloatNode]) => {
      const t = vec3(1, 1, 0).toVar(); // txx, tzz, txz
      const h = vec2(0, 0).toVar();
      for (let i = 0; i < WAVE_COUNT; i++) {
        const a = uA.element(i) as unknown as Node<'vec4'>, b = uB.element(i) as unknown as Node<'vec4'>;
        // fade by pixel footprint, not the vertex grid: a wave smaller than a few pixels only adds glitter noise
        const lambda = float(TAU).div(b.x);
        const amp = a.z.mul(float(1).sub(smoothstep(lambda.mul(fadeScale), lambda.mul(fadeScale).mul(3), dist)));
        const th = b.x.mul(dot(a.xy, p)).sub(b.y);
        const ka = b.x.mul(amp);
        const qks = a.w.mul(ka).mul(sin(th));
        t.subAssign(vec3(qks.mul(a.x).mul(a.x), qks.mul(a.y).mul(a.y), qks.mul(a.x).mul(a.y)));
        h.addAssign(a.xy.mul(ka.mul(cos(th))));
      }
      const n = vec3(h.y.mul(t.z).sub(t.y.mul(h.x)), t.y.mul(t.x).sub(t.z.mul(t.z)), t.z.mul(h.x).sub(h.y.mul(t.x)));
      return vec4(n.normalize(), t.x.mul(t.y).sub(t.z.mul(t.z)));
    });
    return {
      displace: (p, dist) => displace(p, dist) as unknown as Node<'vec3'>,
      normal: (p, dist, fadeScale) => normal(p, dist, fadeScale) as unknown as Node<'vec4'>,
    };
  }
}

const _p = new THREE.Vector3();
const _d = new THREE.Vector3();
