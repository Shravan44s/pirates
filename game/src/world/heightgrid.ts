/**
 * A square grid of heights sampled from an island's shape. Interpolation uses the same two triangles per cell as the
 * Rapier heightfield and the rendered mesh (diagonal from (x1, z0) to (x0, z1)), so what characters stand on, what
 * groundHeight() returns and what is drawn agree exactly.
 */
import type * as THREE from 'three/webgpu';

export class HeightGrid {
  /** Heights, row-major: index = iz * (n + 1) + ix. */
  readonly h: Float32Array;
  readonly stride: number;
  /** Rows filled so far (the grid can be built over several frames). */
  rowsDone = 0;
  minH = Infinity;
  maxH = -Infinity;

  constructor(
    /** World x/z of the grid's first corner. */
    readonly x0: number,
    readonly z0: number,
    /** Cells per side. */
    readonly n: number,
    /** Cell size (m). */
    readonly cell: number,
    private readonly fn: (x: number, z: number) => number,
  ) {
    this.stride = n + 1;
    this.h = new Float32Array(this.stride * this.stride);
  }

  get size() { return this.n * this.cell; }
  get done() { return this.rowsDone >= this.stride; }

  /** Fill up to `rows` more rows; returns true once complete. */
  build(rows = Infinity) {
    const end = Math.min(this.stride, this.rowsDone + rows);
    const { h, stride, cell, x0, z0, fn } = this;
    for (let iz = this.rowsDone; iz < end; iz++) {
      const z = z0 + iz * cell;
      const o = iz * stride;
      for (let ix = 0; ix < stride; ix++) {
        const v = fn(x0 + ix * cell, z);
        h[o + ix] = v;
        if (v < this.minH) this.minH = v;
        if (v > this.maxH) this.maxH = v;
      }
    }
    this.rowsDone = end;
    return this.done;
  }

  contains(x: number, z: number) {
    const s = this.size;
    return x >= this.x0 && z >= this.z0 && x <= this.x0 + s && z <= this.z0 + s;
  }

  at(ix: number, iz: number) {
    const n = this.n;
    ix = ix < 0 ? 0 : ix > n ? n : ix;
    iz = iz < 0 ? 0 : iz > n ? n : iz;
    return this.h[iz * this.stride + ix];
  }

  /** Height at world (x, z), triangle-interpolated like the Rapier heightfield. Clamped at the grid edge. */
  sample(x: number, z: number) {
    const gx = (x - this.x0) / this.cell, gz = (z - this.z0) / this.cell;
    const n = this.n;
    let ix = Math.floor(gx), iz = Math.floor(gz);
    if (ix < 0) ix = 0; else if (ix > n - 1) ix = n - 1;
    if (iz < 0) iz = 0; else if (iz > n - 1) iz = n - 1;
    let u = gx - ix, v = gz - iz;
    u = u < 0 ? 0 : u > 1 ? 1 : u;
    v = v < 0 ? 0 : v > 1 ? 1 : v;
    const s = this.stride, o = iz * s + ix, h = this.h;
    const h00 = h[o], h10 = h[o + 1], h01 = h[o + s], h11 = h[o + s + 1];
    if (u + v <= 1) return h00 + u * (h10 - h00) + v * (h01 - h00);
    return h11 + (1 - u) * (h01 - h11) + (1 - v) * (h10 - h11);
  }

  /** Smooth normal at world (x, z) from central differences. */
  normal(x: number, z: number, out: THREE.Vector3) {
    const e = this.cell;
    const dx = this.sample(x + e, z) - this.sample(x - e, z);
    const dz = this.sample(x, z + e) - this.sample(x, z - e);
    return out.set(-dx, 2 * e, -dz).normalize();
  }

  /** Normal at a grid vertex (for mesh building). Writes into arr at offset o. */
  vertexNormal(ix: number, iz: number, step: number, arr: Float32Array, o: number) {
    const dx = this.at(ix + step, iz) - this.at(ix - step, iz);
    const dz = this.at(ix, iz + step) - this.at(ix, iz - step);
    const sx = -dx, sy = 2 * step * this.cell, sz = -dz;
    const l = 1 / Math.sqrt(sx * sx + sy * sy + sz * sz);
    arr[o] = sx * l; arr[o + 1] = sy * l; arr[o + 2] = sz * l;
  }

  /** Min / max height inside a block of cells (for culling and bounds). */
  range(ix0: number, iz0: number, cells: number): [number, number] {
    let lo = Infinity, hi = -Infinity;
    for (let iz = iz0; iz <= iz0 + cells; iz++) {
      for (let ix = ix0; ix <= ix0 + cells; ix++) {
        const v = this.at(ix, iz);
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
    }
    return [lo, hi];
  }

  /** Column-major copy of a block for a Rapier heightfield (index = ix * rows + iz). */
  rapierBlock(ix0: number, iz0: number, cells: number) {
    const m = cells + 1;
    const out = new Float32Array(m * m);
    for (let ix = 0; ix < m; ix++) for (let iz = 0; iz < m; iz++) out[ix * m + iz] = this.at(ix0 + ix, iz0 + iz);
    return out;
  }
}
