/**
 * One island's ground: a coarse grid (8 m, built at start, drawn as the far silhouette) and a fine grid (2 m, built
 * over a few frames when the camera comes near) drawn as 256 m chunks with distance LOD. Chunk edges get skirts so
 * LOD seams never show gaps. Splat weights are painted once per grid vertex and reused by every LOD.
 */
import * as THREE from 'three/webgpu';
import { HeightGrid } from './heightgrid';
import type { IslandShape } from './shape';
import type { SplatPainter } from './splat';

export const FINE_CELL = 2;
export const COARSE_CELL = 8;
const CHUNK = 128; // cells per chunk side
const DEEP_CULL = -34; // chunks / far triangles entirely below this are never seen through the water
const FARTHER = 1100; // m past the coast where the far silhouette drops to 16 m cells

const indexCache = new Map<number, THREE.BufferAttribute>();

/** Shared index buffer for an m x m vertex block followed by 4 skirt strips of m vertices each. */
function chunkIndex(m: number) {
  let idx = indexCache.get(m);
  if (idx) return idx;
  const quads = (m - 1) * (m - 1);
  const skirt = 4 * (m - 1) * 4;
  const arr = new Uint32Array(quads * 6 + skirt * 3);
  let k = 0;
  for (let j = 0; j < m - 1; j++) {
    for (let i = 0; i < m - 1; i++) {
      const a = j * m + i, b = a + 1, c = a + m, d = c + 1;
      // Same diagonal as the Rapier heightfield: (x1, z0) to (x0, z1).
      arr[k++] = a; arr[k++] = c; arr[k++] = b;
      arr[k++] = b; arr[k++] = c; arr[k++] = d;
    }
  }
  const base = m * m;
  const edges: ((t: number) => number)[] = [
    (t) => t, // z = 0
    (t) => (m - 1) * m + t, // z = max
    (t) => t * m, // x = 0
    (t) => t * m + m - 1, // x = max
  ];
  for (let e = 0; e < 4; e++) {
    for (let t = 0; t < m - 1; t++) {
      const a = edges[e](t), b = edges[e](t + 1);
      const sa = base + e * m + t, sb = sa + 1;
      // Both windings: skirts are seen from whichever side the gap is on.
      arr[k++] = a; arr[k++] = sa; arr[k++] = b;
      arr[k++] = b; arr[k++] = sa; arr[k++] = sb;
      arr[k++] = a; arr[k++] = b; arr[k++] = sa;
      arr[k++] = b; arr[k++] = sb; arr[k++] = sa;
    }
  }
  idx = new THREE.BufferAttribute(arr, 1);
  indexCache.set(m, idx);
  return idx;
}

interface Chunk {
  ix0: number;
  iz0: number;
  /** Cells per side: CHUNK for parents, CHUNK / 2 for the four children a near parent splits into. */
  cells: number;
  kids: Chunk[] | null;
  minH: number;
  maxH: number;
  cx: number;
  cz: number;
  mesh: THREE.Mesh;
  step: number;
  geos: Map<number, THREE.BufferGeometry>;
}

export class IslandTerrain {
  readonly coarse: HeightGrid;
  fine: HeightGrid | null = null;
  /** Fine-grid splat (4 bytes per vertex), painted after the heights. */
  private fineSplat: Uint8Array | null = null;
  private splatRows = 0;
  readonly group = new THREE.Group();
  readonly far: THREE.Mesh;
  /** 16 m version of the far mesh for islands across the Reach. */
  farther!: THREE.Mesh;
  private chunks: Chunk[] = [];
  private readonly fineBounds: { x0: number; z0: number; n: number };
  /** True once the fine grid, its splat and the chunk list are ready. */
  ready = false;

  constructor(
    readonly shape: IslandShape,
    private readonly painter: SplatPainter,
    private readonly material: THREE.Material,
    private readonly minStep: number,
  ) {
    const p = shape.p;
    const half = Math.ceil((shape.R * 1.2 + p.shelfW + 240) / COARSE_CELL) * COARSE_CELL;
    const n = (half * 2) / COARSE_CELL;
    this.coarse = new HeightGrid(shape.cx - half, shape.cz - half, n, COARSE_CELL, (x, z) => shape.worldHeight(x, z));
    this.coarse.build();
    this.fineBounds = this.measureFine();
    this.far = this.buildFar();
    this.group.add(this.far);
    this.group.name = `terrain-${shape.def.id}`;
  }

  /** The fine grid covers everything above the deep-cull depth (found on the coarse grid) plus a margin, in whole chunks. */
  private measureFine() {
    const c = this.coarse;
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
    for (let iz = 0; iz <= c.n; iz++) {
      for (let ix = 0; ix <= c.n; ix++) {
        if (c.h[iz * c.stride + ix] > DEEP_CULL - 4) {
          const x = c.x0 + ix * c.cell, z = c.z0 + iz * c.cell;
          if (x < x0) x0 = x; if (x > x1) x1 = x;
          if (z < z0) z0 = z; if (z > z1) z1 = z;
        }
      }
    }
    const margin = 40;
    const span = Math.max(x1 - x0, z1 - z0) + margin * 2;
    const chunks = Math.ceil(span / (CHUNK * FINE_CELL));
    const size = chunks * CHUNK * FINE_CELL;
    const mx = (x0 + x1) / 2, mz = (z0 + z1) / 2;
    const snap = (v: number) => Math.round(v / FINE_CELL) * FINE_CELL;
    return { x0: snap(mx - size / 2), z0: snap(mz - size / 2), n: chunks * CHUNK };
  }

  /** Far silhouette: the coarse grid, skipping cells deep under water. One draw call. */
  private buildFar() {
    const c = this.coarse, m = c.n + 1;
    const pos = new Float32Array(m * m * 3), nor = new Float32Array(m * m * 3), spl = new Uint8Array(m * m * 4);
    for (let iz = 0; iz < m; iz++) {
      for (let ix = 0; ix < m; ix++) {
        const i = iz * m + ix, x = c.x0 + ix * c.cell, z = c.z0 + iz * c.cell, h = c.h[i];
        pos[i * 3] = x - this.shape.cx; pos[i * 3 + 1] = h; pos[i * 3 + 2] = z - this.shape.cz;
        c.vertexNormal(ix, iz, 1, nor, i * 3);
        this.painter.paint(x, z, h, nor[i * 3 + 1], spl, i * 4);
      }
    }
    // From out at sea only the shallows show through the water, so the far silhouette stops well above DEEP_CULL.
    const index = (step: number, cull: number) => {
      const idx: number[] = [];
      for (let iz = 0; iz < c.n; iz += step) {
        for (let ix = 0; ix < c.n; ix += step) {
          const ix1 = Math.min(c.n, ix + step), iz1 = Math.min(c.n, iz + step);
          const a = iz * m + ix, b = iz * m + ix1, cc = iz1 * m + ix, d = iz1 * m + ix1;
          if (Math.max(c.h[a], c.h[b], c.h[cc], c.h[d]) < cull) continue;
          idx.push(a, cc, b, b, cc, d);
        }
      }
      return idx;
    };
    const attrs = {
      position: new THREE.BufferAttribute(pos, 3),
      normal: new THREE.BufferAttribute(nor, 3),
      splat: new THREE.BufferAttribute(spl, 4, true),
    };
    const make = (name: string, step: number, cull: number) => {
      const g = new THREE.BufferGeometry();
      for (const [k, v] of Object.entries(attrs)) g.setAttribute(k, v);
      g.setIndex(index(step, cull));
      const mesh = new THREE.Mesh(g, this.material);
      mesh.position.set(this.shape.cx, 0, this.shape.cz);
      mesh.receiveShadow = true;
      mesh.name = name;
      return mesh;
    };
    this.farther = make('farther', 2, -8);
    this.group.add(this.farther);
    return make('far', 1, -16);
  }

  /** Builds the fine grid a slice at a time. Returns true when everything is ready. `budget` is rows per call. */
  buildFine(budget = Infinity) {
    if (this.ready) return true;
    if (!this.fine) {
      const b = this.fineBounds;
      this.fine = new HeightGrid(b.x0, b.z0, b.n, FINE_CELL, (x, z) => this.shape.worldHeight(x, z));
      this.fineSplat = new Uint8Array((b.n + 1) * (b.n + 1) * 4);
    }
    const g = this.fine;
    if (!g.done) { g.build(budget); return false; }
    if (this.splatRows < g.stride) {
      const end = Math.min(g.stride, this.splatRows + Math.max(1, Math.floor(budget * 1.5)));
      const tmp = new Float32Array(3);
      for (let iz = this.splatRows; iz < end; iz++) {
        for (let ix = 0; ix < g.stride; ix++) {
          g.vertexNormal(ix, iz, 1, tmp, 0);
          const i = iz * g.stride + ix;
          this.painter.paint(g.x0 + ix * g.cell, g.z0 + iz * g.cell, g.h[i], tmp[1], this.fineSplat!, i * 4);
        }
      }
      this.splatRows = end;
      if (this.splatRows < g.stride) return false;
    }
    this.makeChunks();
    this.ready = true;
    return true;
  }

  private makeChunks() {
    const g = this.fine!;
    const per = g.n / CHUNK;
    for (let cz = 0; cz < per; cz++) {
      for (let cx = 0; cx < per; cx++) {
        const c = this.newChunk(cx * CHUNK, cz * CHUNK, CHUNK);
        if (c) this.chunks.push(c);
      }
    }
  }

  private newChunk(ix0: number, iz0: number, cells: number): Chunk | null {
    const g = this.fine!;
    const [minH, maxH] = g.range(ix0, iz0, cells);
    if (maxH < DEEP_CULL) return null;
    const mesh = new THREE.Mesh(new THREE.BufferGeometry(), this.material);
    mesh.position.set(g.x0 + ix0 * g.cell, 0, g.z0 + iz0 * g.cell);
    mesh.receiveShadow = true;
    mesh.visible = false;
    mesh.name = `chunk-${ix0}-${iz0}-${cells}`;
    this.group.add(mesh);
    const half = (cells * g.cell) / 2;
    return { ix0, iz0, cells, kids: null, minH, maxH, cx: mesh.position.x + half, cz: mesh.position.z + half, mesh, step: 0, geos: new Map() };
  }

  private chunkGeometry(c: Chunk, step: number) {
    let geo = c.geos.get(step);
    if (geo) return geo;
    const g = this.fine!, spl = this.fineSplat!;
    const m = c.cells / step + 1;
    const count = m * m + 4 * m;
    const pos = new Float32Array(count * 3), nor = new Float32Array(count * 3), sp = new Uint8Array(count * 4);
    for (let j = 0; j < m; j++) {
      for (let i = 0; i < m; i++) {
        const ix = c.ix0 + i * step, iz = c.iz0 + j * step, v = j * m + i, gi = iz * g.stride + ix;
        pos[v * 3] = i * step * g.cell; pos[v * 3 + 1] = g.h[gi]; pos[v * 3 + 2] = j * step * g.cell;
        g.vertexNormal(ix, iz, step, nor, v * 3);
        sp[v * 4] = spl[gi * 4]; sp[v * 4 + 1] = spl[gi * 4 + 1]; sp[v * 4 + 2] = spl[gi * 4 + 2]; sp[v * 4 + 3] = spl[gi * 4 + 3];
      }
    }
    const drop = step * g.cell * 0.8 + 1.5;
    const edgeVert = [(t: number) => t, (t: number) => (m - 1) * m + t, (t: number) => t * m, (t: number) => t * m + m - 1];
    for (let e = 0; e < 4; e++) {
      for (let t = 0; t < m; t++) {
        const src = edgeVert[e](t), dst = m * m + e * m + t;
        pos[dst * 3] = pos[src * 3]; pos[dst * 3 + 1] = pos[src * 3 + 1] - drop; pos[dst * 3 + 2] = pos[src * 3 + 2];
        nor[dst * 3] = nor[src * 3]; nor[dst * 3 + 1] = nor[src * 3 + 1]; nor[dst * 3 + 2] = nor[src * 3 + 2];
        for (let q = 0; q < 4; q++) sp[dst * 4 + q] = sp[src * 4 + q];
      }
    }
    geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    geo.setAttribute('splat', new THREE.BufferAttribute(sp, 4, true));
    geo.setIndex(chunkIndex(m));
    const size = c.cells * g.cell;
    geo.boundingBox = new THREE.Box3(new THREE.Vector3(0, c.minH - drop, 0), new THREE.Vector3(size, c.maxH, size));
    geo.boundingSphere = geo.boundingBox.getBoundingSphere(new THREE.Sphere());
    c.geos.set(step, geo);
    return geo;
  }

  /**
   * Shows the fine chunks (near) or the far mesh. Picks each chunk's LOD from camera distance; parents close to the
   * camera split into four half-size children so full 2 m detail only covers the ground right around the player.
   * Builds at most `buildBudget` new chunk geometries per call so a LOD change never stalls a frame.
   */
  updateLod(cam: THREE.Vector3, near: boolean, shadowDist: number, buildBudget = 2) {
    const useFine = near && this.ready;
    const away = Math.hypot(cam.x - this.shape.cx, cam.z - this.shape.cz) - this.shape.R;
    this.far.visible = !useFine && away < FARTHER;
    this.farther.visible = !useFine && away >= FARTHER;
    this.budget = buildBudget;
    for (const c of this.chunks) {
      if (!useFine) { this.hide(c); continue; }
      const d = this.chunkDist(c, cam);
      if (d < 130 && this.minStep === 1) {
        if (!c.kids) {
          const h = c.cells / 2;
          c.kids = [[0, 0], [h, 0], [0, h], [h, h]].map(([a, b]) => this.newChunk(c.ix0 + a, c.iz0 + b, h)).filter((k): k is Chunk => !!k);
        }
        // Keep the parent up until every child has geometry, so a split never opens a hole.
        let all = true;
        for (const k of c.kids) {
          const kd = this.chunkDist(k, cam);
          this.show(k, kd < 75 ? 1 : 2, kd, shadowDist);
          if (k.step === 0) all = false;
        }
        if (all) { c.mesh.visible = false; continue; }
        for (const k of c.kids) k.mesh.visible = false;
      } else if (c.kids) {
        for (const k of c.kids) k.mesh.visible = false;
      }
      // Low tier (minStep 2) pulls the rings in: 4 m cells out to 220 m, 8 m to 520 m.
      let step = this.minStep > 1 ? (d < 220 ? 2 : d < 520 ? 4 : 8) : d < 380 ? 2 : d < 800 ? 4 : 8;
      step = Math.max(step, this.minStep);
      if (c.maxH < -8) step = Math.max(step, 4);
      this.show(c, step, d, shadowDist);
    }
  }

  private budget = 0;

  private chunkDist(c: Chunk, cam: THREE.Vector3) {
    const half = c.cells * FINE_CELL * 0.5;
    const dx = Math.max(0, Math.abs(cam.x - c.cx) - half), dz = Math.max(0, Math.abs(cam.z - c.cz) - half);
    const dy = Math.max(0, cam.y - c.maxH);
    return Math.sqrt(dx * dx + dz * dz + dy * dy);
  }

  private show(c: Chunk, step: number, d: number, shadowDist: number) {
    if (step !== c.step && (c.geos.has(step) || this.budget > 0 || c.step === 0)) {
      if (!c.geos.has(step)) this.budget--;
      c.mesh.geometry = this.chunkGeometry(c, step);
      c.step = step;
      // Drop geometries two or more levels away to bound memory.
      for (const k of [...c.geos.keys()]) if (k > step * 2 || k * 2 < step) { c.geos.get(k)!.dispose(); c.geos.delete(k); }
    }
    c.mesh.visible = c.step !== 0;
    c.mesh.castShadow = d < shadowDist && c.maxH > 1;
  }

  private hide(c: Chunk) {
    c.mesh.visible = false;
    if (c.kids) for (const k of c.kids) k.mesh.visible = false;
  }

  private forEachChunk(fn: (c: Chunk) => void) {
    for (const c of this.chunks) {
      fn(c);
      if (c.kids) for (const k of c.kids) fn(k);
    }
  }

  /** Lower the ground around (x, z) (a dug hole) and paint it dirt. Returns true if the fine grid changed. */
  dent(x: number, z: number, radius: number, depth: number) {
    const g = this.fine;
    if (!g || !this.ready) return false;
    const r = Math.ceil(radius / g.cell) + 1;
    const cx = Math.round((x - g.x0) / g.cell), cz = Math.round((z - g.z0) / g.cell);
    for (let iz = cz - r; iz <= cz + r; iz++) {
      for (let ix = cx - r; ix <= cx + r; ix++) {
        if (ix < 0 || iz < 0 || ix > g.n || iz > g.n) continue;
        const d = Math.hypot(g.x0 + ix * g.cell - x, g.z0 + iz * g.cell - z) / radius;
        if (d >= 1.6) continue;
        const i = iz * g.stride + ix;
        const k = d < 1 ? 1 - d * d : 0;
        g.h[i] -= depth * k;
        const dirt = Math.max(0, Math.min(1, 1.5 - d)) * 255;
        const s = this.fineSplat!;
        s[i * 4 + 2] = Math.max(s[i * 4 + 2], dirt);
        s[i * 4] = Math.min(s[i * 4], 255 - dirt);
      }
    }
    this.forEachChunk((c) => {
      const span = c.cells * g.cell;
      const lx = x - (g.x0 + c.ix0 * g.cell), lz = z - (g.z0 + c.iz0 * g.cell);
      if (lx < -radius * 2 || lz < -radius * 2 || lx > span + radius * 2 || lz > span + radius * 2) return;
      for (const geo of c.geos.values()) geo.dispose();
      c.geos.clear();
      c.step = 0;
    });
    return true;
  }

  /** Splat weights (0..1: grass, rock, dirt, heat) at the fine-grid vertex nearest (x, z). */
  splatAt(x: number, z: number, out: Float32Array) {
    const g = this.fine, s = this.fineSplat;
    if (!g || !s) { out.fill(0); return out; }
    const ix = Math.max(0, Math.min(g.n, Math.round((x - g.x0) / g.cell)));
    const iz = Math.max(0, Math.min(g.n, Math.round((z - g.z0) / g.cell)));
    const i = (iz * g.stride + ix) * 4;
    out[0] = s[i] / 255; out[1] = s[i + 1] / 255; out[2] = s[i + 2] / 255; out[3] = s[i + 3] / 255;
    return out;
  }

  /** Forget the fine grid and its chunks (the island is far away again). The far mesh stays. */
  dropFine() {
    this.forEachChunk((c) => {
      for (const g of c.geos.values()) g.dispose();
      c.mesh.removeFromParent();
    });
    this.chunks = [];
    this.fine = null;
    this.fineSplat = null;
    this.splatRows = 0;
    this.ready = false;
  }

  /** Stats for the bench HUD. */
  visibleTriangles() {
    let t = 0;
    const count = (g: THREE.BufferGeometry) => (g.index ? g.index.count / 3 : 0);
    if (this.far.visible) t += count(this.far.geometry);
    if (this.farther.visible) t += count(this.farther.geometry);
    this.forEachChunk((c) => { if (c.mesh.visible) t += count(c.mesh.geometry); });
    return t;
  }

  dispose() {
    this.far.geometry.dispose();
    this.farther.geometry.dispose();
    this.forEachChunk((c) => { for (const g of c.geos.values()) g.dispose(); });
    this.group.removeFromParent();
  }
}
