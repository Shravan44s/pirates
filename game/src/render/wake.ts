/**
 * Foam left on the water by hulls and impacts. Wake points live in a ring buffer with their birth time; every frame
 * the ones near the camera are splatted into a small world-anchored foam map (R8, toroidal), which the ocean shader
 * samples. Old foam spreads out and fades; the two arms of a Kelvin wake open up behind each point.
 */
import * as THREE from 'three/webgpu';

const MAX_POINTS = 1536;
const MAX_RINGS = 24;
const MAX_TRACKS = 16;
const LIFE = 45; // s a wake point lives
const RING_LIFE = 3.2;

export class WakeMap {
  readonly texture: THREE.DataTexture;
  /** World metres covered by the map (centred on the camera). */
  readonly span: number;
  readonly center = new THREE.Vector2();
  private readonly res: number;
  private readonly cell: number;
  private readonly acc: Float32Array;
  private readonly data: Uint8Array;
  // wake points: x, z, dirX, dirZ, width, strength, birth
  private readonly pts = new Float32Array(MAX_POINTS * 7);
  private head = 0;
  private count = 0;
  private readonly rings = new Float32Array(MAX_RINGS * 4); // x, z, strength, birth
  private ringHead = 0;
  // one tracker per hull, so a point is only laid down every `spacing` metres of travel
  private readonly tracks = new Float32Array(MAX_TRACKS * 4); // x, z, lastTime, used
  private time = 0;

  constructor(res = 256, cell = 1.5) {
    this.res = res;
    this.cell = cell;
    this.span = res * cell;
    this.acc = new Float32Array(res * res);
    this.data = new Uint8Array(res * res);
    this.texture = new THREE.DataTexture(this.data, res, res, THREE.RedFormat, THREE.UnsignedByteType);
    this.texture.wrapS = this.texture.wrapT = THREE.RepeatWrapping;
    this.texture.magFilter = this.texture.minFilter = THREE.LinearFilter;
    this.texture.needsUpdate = true;
  }

  addWake(x: number, z: number, dirX: number, dirZ: number, speed: number, width: number) {
    if (speed < 0.4) return;
    let best = -1, bestD = 12;
    for (let i = 0; i < MAX_TRACKS; i++) {
      const o = i * 4;
      if (!this.tracks[o + 3] || this.time - this.tracks[o + 2] > 1) continue;
      const d = Math.hypot(x - this.tracks[o], z - this.tracks[o + 1]);
      if (d < bestD) { bestD = d; best = i; }
    }
    const spacing = Math.max(0.8, width * 0.35);
    if (best >= 0) {
      const o = best * 4;
      this.tracks[o + 2] = this.time;
      if (bestD < spacing) return;
      this.tracks[o] = x; this.tracks[o + 1] = z;
    } else {
      let slot = 0, oldest = Infinity;
      for (let i = 0; i < MAX_TRACKS; i++) {
        const t = this.tracks[i * 4 + 3] ? this.tracks[i * 4 + 2] : -Infinity;
        if (t < oldest) { oldest = t; slot = i; }
      }
      const o = slot * 4;
      this.tracks.set([x, z, this.time, 1], o);
    }
    const len = Math.hypot(dirX, dirZ) || 1;
    const o = this.head * 7;
    this.pts[o] = x; this.pts[o + 1] = z;
    this.pts[o + 2] = dirX / len; this.pts[o + 3] = dirZ / len;
    this.pts[o + 4] = width;
    this.pts[o + 5] = Math.min(1, 0.25 + speed / 8);
    this.pts[o + 6] = this.time;
    this.head = (this.head + 1) % MAX_POINTS;
    this.count = Math.min(MAX_POINTS, this.count + 1);
  }

  addImpact(x: number, z: number, strength: number) {
    this.rings.set([x, z, strength, this.time], this.ringHead * 4);
    this.ringHead = (this.ringHead + 1) % MAX_RINGS;
  }

  update(dt: number, camX: number, camZ: number) {
    this.time += dt;
    const { res, cell, acc } = this;
    // snap the window to whole texels so the texture never swims
    const cx = Math.round(camX / cell), cz = Math.round(camZ / cell);
    this.center.set(cx * cell, cz * cell);
    acc.fill(0);
    const half = res / 2 - 4;
    for (let n = 0; n < this.count; n++) {
      const o = n * 7;
      const age = this.time - this.pts[o + 6];
      if (age > LIFE || age < 0) continue;
      const x = this.pts[o], z = this.pts[o + 1];
      if (Math.abs(x / cell - cx) > half || Math.abs(z / cell - cz) > half) continue;
      const w = this.pts[o + 4];
      const fade = Math.exp(-age / 11) * Math.min(1, age * 3 + 0.3) * this.pts[o + 5];
      if (fade < 0.02) continue;
      // the turbulent trail straight behind the hull widens with time
      const r = w * (0.45 + age * 0.06);
      this.splat(x, z, r, fade * 0.9);
      // Kelvin arms: two foam lines peeling away sideways
      const dx = this.pts[o + 2], dz = this.pts[o + 3];
      const side = w * 0.5 + age * 0.9;
      const armFade = fade * 0.55 * Math.min(1, age * 1.5);
      if (armFade > 0.03) {
        const ar = w * 0.22 + age * 0.05;
        this.splat(x - dz * side, z + dx * side, ar, armFade);
        this.splat(x + dz * side, z - dx * side, ar, armFade);
      }
    }
    for (let n = 0; n < MAX_RINGS; n++) {
      const o = n * 4;
      const age = this.time - this.rings[o + 3];
      if (!this.rings[o + 2] || age > RING_LIFE || age < 0) continue;
      const s = this.rings[o + 2];
      const radius = (1.2 + age * 3.2) * Math.sqrt(s);
      const fade = (1 - age / RING_LIFE) * Math.min(1, s);
      const steps = Math.max(8, Math.ceil((radius * Math.PI * 2) / (cell * 1.2)));
      for (let i = 0; i < steps; i++) {
        const a = (i / steps) * Math.PI * 2;
        this.splat(this.rings[o] + Math.cos(a) * radius, this.rings[o + 1] + Math.sin(a) * radius, cell * 1.1, fade);
      }
      this.splat(this.rings[o], this.rings[o + 1], radius * 0.6, fade * 0.6 * Math.max(0, 1 - age));
    }
    const data = this.data;
    for (let i = 0; i < acc.length; i++) {
      const v = acc[i];
      data[i] = v <= 0 ? 0 : v >= 1 ? 255 : (v * 255) | 0;
    }
    this.texture.needsUpdate = true;
  }

  /** Soft round blob of foam (max-blended so overlaps do not blow out). */
  private splat(x: number, z: number, radius: number, strength: number) {
    const { res, cell, acc } = this;
    const rt = Math.max(0.75, radius / cell);
    const px = x / cell, pz = z / cell;
    const x0 = Math.floor(px - rt), x1 = Math.ceil(px + rt);
    const z0 = Math.floor(pz - rt), z1 = Math.ceil(pz + rt);
    const inv = 1 / (rt * rt);
    for (let tz = z0; tz <= z1; tz++) {
      const dz = tz - pz;
      const row = (((tz % res) + res) % res) * res;
      for (let tx = x0; tx <= x1; tx++) {
        const dx = tx - px;
        const d2 = (dx * dx + dz * dz) * inv;
        if (d2 >= 1) continue;
        const v = strength * (1 - d2) * (1 - d2);
        const i = row + (((tx % res) + res) % res);
        if (v > acc[i]) acc[i] = v;
      }
    }
  }
}
