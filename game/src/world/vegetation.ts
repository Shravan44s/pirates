/**
 * Vegetation: scatter rules per plant kind (height, slope, ground layer, distance from the coast, biome, groves from
 * noise), run a few milliseconds per frame when an island comes near. Instances are stored sorted into 48 m cells;
 * every few frames the visible cells (distance + camera frustum) are copied, nearest first, into one near-LOD and one
 * far-LOD InstancedMesh per kind, so each kind costs one or two draw calls however many plants the island has.
 */
import * as THREE from 'three/webgpu';
import { Rng } from '../core/math';
import type { EnvironmentAPI, Quality } from '../core/types';
import type { Exclusion } from './props';
import type { IslandShape } from './shape';
import type { SplatPainter } from './splat';
import type { IslandTerrain } from './terrain';
import {
  bushGeometry, driftwoodGeometry, fernGeometry, grassGeometry, jungleTreeGeometry, makePlantMaterials, palmGeometry,
  rockGeometry, seaweedGeometry, type PlantMaterials,
} from './plants';

type KindId = 'palm' | 'tall' | 'round' | 'mangrove' | 'fern' | 'bush' | 'grass' | 'rock' | 'drift' | 'seaweed';

interface KindDef {
  near: THREE.BufferGeometry;
  far: THREE.BufferGeometry | null;
  mat: 'tree' | 'palm' | 'leaf' | 'rock' | 'drift';
  nearDist: number;
  farDist: number;
  shadow: boolean;
  spacing: number;
}

/** Geometry and materials shared by every island. */
export class VegetationAssets {
  readonly mats: PlantMaterials;
  readonly kinds: Record<KindId, KindDef>;
  /** If set, vegetation is also culled to this camera's view (plus a ring around it for shadows). */
  camera: THREE.Camera | null = null;

  constructor(readonly quality: Quality, readonly env?: EnvironmentAPI) {
    this.mats = makePlantMaterials();
    const q = quality.tier === 'low' ? 0.6 : quality.tier === 'medium' ? 0.8 : 1;
    const k = (near: THREE.BufferGeometry, far: THREE.BufferGeometry | null, mat: KindDef['mat'], nearDist: number, farDist: number, shadow: boolean, spacing: number): KindDef =>
      ({ near, far, mat, nearDist: nearDist * q, farDist: farDist * q, shadow, spacing });
    this.kinds = {
      palm: k(palmGeometry(11, 0), palmGeometry(11, 1), 'palm', 120, 900, true, 7),
      tall: k(jungleTreeGeometry(21, 0, 'tall'), jungleTreeGeometry(21, 1, 'tall'), 'tree', 150, 1100, true, 12),
      round: k(jungleTreeGeometry(31, 0, 'round'), jungleTreeGeometry(31, 1, 'round'), 'tree', 120, 800, true, 8),
      mangrove: k(jungleTreeGeometry(41, 0, 'mangrove'), jungleTreeGeometry(41, 1, 'mangrove'), 'tree', 110, 700, true, 6),
      fern: k(fernGeometry(51), null, 'leaf', 75, 75, false, 3.2),
      bush: k(bushGeometry(61), null, 'leaf', 170, 170, quality.tier !== 'low', 4.5),
      grass: k(grassGeometry(71), null, 'leaf', 48, 48, false, 1.7),
      rock: k(rockGeometry(81, 0), rockGeometry(81, 1), 'rock', 90, 600, quality.tier !== 'low', 6),
      drift: k(driftwoodGeometry(91), null, 'drift', 90, 90, quality.tier !== 'low', 9),
      seaweed: k(seaweedGeometry(101), null, 'leaf', 60, 60, false, 3),
    };
  }

  update() {
    const e = this.env;
    if (!e) return;
    this.mats.wind.dir.value.set(e.windDir.x, e.windDir.y);
    this.mats.wind.strength.value = Math.min(2.2, e.windSpeed / 9);
    this.mats.sunDir.value.copy(e.sunDir);
  }

  dispose() {
    for (const k of Object.values(this.kinds)) { k.near.dispose(); k.far?.dispose(); }
    for (const m of [this.mats.leaf, this.mats.palmBark, this.mats.treeBark, this.mats.rock, this.mats.basalt]) m.dispose();
  }
}

interface KindRuntime {
  id: KindId;
  def: KindDef;
  /** Matrices (16 floats) and colours (3) sorted by cell; cellStart[c]..cellStart[c + 1] are the instances of cell c. */
  mats: Float32Array;
  cols: Float32Array;
  cellStart: Int32Array;
  near: THREE.InstancedMesh;
  far: THREE.InstancedMesh | null;
}

const CELL = 48;
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const _n = new THREE.Vector3();
const _box = new THREE.Box3();
const _frustum = new THREE.Frustum();
const _pm = new THREE.Matrix4();
const _splat = new Float32Array(4);

export class IslandVegetation {
  readonly group = new THREE.Group();
  private readonly kinds: KindRuntime[] = [];
  private readonly cellsX: number;
  private readonly cellMin: Float32Array;
  private readonly cellMax: Float32Array;
  private readonly x0: number;
  private readonly z0: number;
  private gen: Generator<void, void, void> | null;
  private readonly lastCam = new THREE.Vector3(1e9, 0, 0);
  private readonly lastDir = new THREE.Vector3();
  private refreshIn = 0;
  private readonly order: number[] = [];
  private readonly cellDist: Float32Array;

  constructor(
    private readonly shape: IslandShape,
    private readonly painter: SplatPainter,
    private readonly terrain: IslandTerrain,
    private readonly exclusions: Exclusion[],
    private readonly assets: VegetationAssets,
    private readonly quality: Quality,
  ) {
    const g = terrain.fine!;
    this.x0 = g.x0; this.z0 = g.z0;
    this.cellsX = Math.ceil(g.size / CELL);
    const nc = this.cellsX * this.cellsX;
    this.cellMin = new Float32Array(nc);
    this.cellMax = new Float32Array(nc);
    this.cellDist = new Float32Array(nc);
    const per = CELL / g.cell;
    for (let cz = 0; cz < this.cellsX; cz++) {
      for (let cx = 0; cx < this.cellsX; cx++) {
        const [lo, hi] = g.range(cx * per, cz * per, per);
        this.cellMin[cz * this.cellsX + cx] = lo - 1;
        this.cellMax[cz * this.cellsX + cx] = hi + 25;
        this.order.push(cz * this.cellsX + cx);
      }
    }
    this.group.name = `vegetation-${shape.def.id}`;
    this.gen = this.generate();
  }

  /** Runs the scatter to completion now (benches, spawning). */
  finish() {
    if (!this.gen) return;
    for (let r = this.gen.next(); !r.done; r = this.gen.next()) { /* run to the end */ }
    this.gen = null;
    this.refreshIn = 0;
  }

  update(cam: THREE.Vector3, near: boolean) {
    this.group.visible = near;
    if (!near) return;
    if (this.gen) {
      const t0 = performance.now();
      while (performance.now() - t0 < 3) {
        if (this.gen.next().done) { this.gen = null; this.refreshIn = 0; break; }
      }
    }
    const camObj = this.assets.camera;
    const dir = camObj ? camObj.getWorldDirection(_n) : _n.set(0, 0, 1);
    this.refreshIn--;
    if (this.refreshIn <= 0 || cam.distanceToSquared(this.lastCam) > 9 || dir.dot(this.lastDir) < 0.995) {
      this.refresh(cam);
      this.lastCam.copy(cam);
      this.lastDir.copy(dir);
      this.refreshIn = 30;
    }
  }

  // ---------------------------------------------------------------- scatter

  private *generate(): Generator<void, void, void> {
    const { shape, terrain } = this;
    const layout = shape.layout, biome = shape.def.biome, veg = layout.veg;
    const density = this.quality.density;
    const g = terrain.fine!;
    const N = shape.noise;
    const ids: KindId[] = ['palm', 'tall', 'round', 'rock', 'bush', 'fern', 'drift', 'seaweed', 'grass'];
    if (veg.mangroves) ids.splice(1, 0, 'mangrove');
    for (const id of ids) {
      const def = this.assets.kinds[id];
      const rng = new Rng(`${shape.def.id}:${id}`);
      const mats: number[] = [], cols: number[] = [], cells: number[] = [];
      const add = (x: number, y: number, z: number, yaw: number, tilt: number, tiltDir: number, sx: number, sy: number, col: [number, number, number]) => {
        _e.set(Math.cos(tiltDir) * tilt, yaw, Math.sin(tiltDir) * tilt, 'YXZ');
        _q.setFromEuler(_e);
        _m.compose(_p.set(x, y, z), _q, _s.set(sx, sy, sx));
        for (let i = 0; i < 16; i++) mats.push(_m.elements[i]);
        cols.push(col[0], col[1], col[2]);
        const cx = Math.floor((x - this.x0) / CELL), cz = Math.floor((z - this.z0) / CELL);
        cells.push(Math.max(0, Math.min(this.cellsX - 1, cz)) * this.cellsX + Math.max(0, Math.min(this.cellsX - 1, cx)));
      };
      const spacing = def.spacing / Math.sqrt(Math.max(0.15, density));
      const span = g.size;
      let rowTimer = 0;
      for (let z = g.z0 + spacing / 2; z < g.z0 + span; z += spacing) {
        for (let x = g.x0 + spacing / 2; x < g.x0 + span; x += spacing) {
          const px = x + rng.range(-0.45, 0.45) * spacing, pz = z + rng.range(-0.45, 0.45) * spacing;
          const h = g.sample(px, pz);
          if (h < -7 || h > 400) continue;
          const roll = rng.next();
          terrain.splatAt(px, pz, _splat);
          const [gr, rk, dt, heat] = _splat;
          if (heat > 0.05) continue;
          g.normal(px, pz, _n);
          const ny = _n.y;
          const u = px - shape.cx, v = pz - shape.cz;
          let p = 0;
          switch (id) {
            case 'palm': {
              if (h < 0.9 || h > 40 || ny < 0.86 || rk > 0.3 || dt > 0.35) break;
              const inland = -shape.coastDist(u, v);
              const grove = smooth(-0.35, 0.45, N.n(u / 55 + 4, v / 55));
              p = veg.palms * grove * (inland < 90 ? smooth(2, 12, inland) * (1 - 0.8 * smooth(35, 90, inland)) : 0.12);
              if (biome === 'jungle') p *= 0.7;
              break;
            }
            case 'tall': case 'round': {
              if (gr < 0.45 || h < 2.5 || ny < 0.74) break;
              const inland = -shape.coastDist(u, v);
              const forest = smooth(-0.25, 0.35, N.fbm(u / 90 - 7, v / 90 + 2, 3));
              const coastMin = id === 'tall' ? 35 : 16;
              p = veg.jungle * forest * smooth(coastMin, coastMin + 40, inland) * (id === 'tall' ? 0.75 : 0.85);
              if (biome === 'jungle') p = Math.min(1, p * 1.3 + 0.25 * smooth(coastMin, coastMin + 30, inland));
              break;
            }
            case 'mangrove': {
              if (h < -1.2 || h > 1.8) break;
              p = (veg.mangroves ?? 0) * 0.85 * smooth(-0.6, 0.2, N.n(u / 35, v / 35 + 9));
              break;
            }
            case 'fern': {
              if (gr < 0.35 || h < 1.4 || ny < 0.7) break;
              const forest = smooth(-0.25, 0.35, N.fbm(u / 90 - 7, v / 90 + 2, 3));
              p = veg.ferns * (0.15 + 0.75 * forest);
              break;
            }
            case 'bush': {
              if (gr < 0.3 || h < 1.2 || ny < 0.7) break;
              p = veg.bushes * (0.25 + 0.35 * smooth(-0.2, 0.5, N.n(u / 30, v / 30 - 5)));
              break;
            }
            case 'grass': {
              if (ny < 0.8 || rk > 0.4) break;
              if (gr > 0.5) p = veg.grass * 0.75 * (1 - 0.5 * smooth(-0.25, 0.35, N.fbm(u / 90 - 7, v / 90 + 2, 3)));
              else if (h > shape.p.beachH * 0.7 && h < shape.p.beachH + 1.2 && dt < 0.2) p = veg.grass * 0.08; // dune grass
              break;
            }
            case 'rock': {
              if (rk > 0.35 && h > -6) p = veg.rocks * (ny < 0.9 ? 0.35 : 0.2);
              else if (h > -3 && h < 1.4 && shape.cliffMask(u, v) > 0.3) p = veg.rocks * 0.6;
              else if (h > -2.5 && h < 0.8) p = veg.rocks * 0.04 * smooth(0.2, 0.6, N.n(u / 40 + 11, v / 40));
              else if (gr > 0.5) p = veg.rocks * 0.02;
              break;
            }
            case 'drift': {
              if (h < 0.45 || h > shape.p.beachH * 0.8 || gr > 0.2 || rk > 0.2) break;
              p = 0.22;
              break;
            }
            case 'seaweed': {
              if (h > -2.2 || h < -7 || rk > 0.5) break;
              p = 0.5 * smooth(-0.1, 0.5, N.n(u / 20 + 3, v / 20));
              break;
            }
          }
          if (roll >= p) continue;
          const clearR = id === 'grass' || id === 'seaweed' ? 0.5 : id === 'fern' || id === 'bush' ? 1.5 : 3;
          if (this.painter.cleared(px, pz, id === 'grass' ? -1 : 0) || this.excluded(px, pz, clearR)) continue;
          const yaw = rng.next() * Math.PI * 2;
          const br = rng.range(0.82, 1.12);
          switch (id) {
            case 'palm': {
              const s = rng.range(0.85, 1.25);
              add(px, h - 0.2, pz, yaw, rng.range(0, 0.12), rng.next() * 6.28, s * rng.range(0.9, 1.1), s, [br * rng.range(0.9, 1.08), br, br * rng.range(0.85, 1)]);
              break;
            }
            case 'tall': case 'round': case 'mangrove': {
              const s = rng.range(0.8, 1.25);
              add(px, h - (id === 'mangrove' ? 0 : 0.4), pz, yaw, rng.range(0, 0.06), rng.next() * 6.28, s, s * rng.range(0.9, 1.15), [br * rng.range(0.85, 1.1), br, br * rng.range(0.75, 1)]);
              break;
            }
            case 'rock': {
              const big = rk > 0.35 ? rng.range(0.8, 3.2) : rng.range(0.4, 1.6);
              add(px, h - big * 0.25, pz, yaw, rng.range(0, 0.5), rng.next() * 6.28, big * rng.range(0.8, 1.3), big * rng.range(0.6, 1.1), [br, br, br]);
              break;
            }
            case 'drift':
              add(px, h - 0.1, pz, yaw, 0.05, rng.next() * 6.28, rng.range(0.7, 1.2), 1, [br, br, br]);
              break;
            case 'grass': {
              const dune = gr <= 0.5;
              const s = rng.range(0.8, 1.4);
              add(px, h, pz, yaw, rng.range(0, 0.15), rng.next() * 6.28, s, s * (dune ? 1.2 : 1), dune ? [1.1 * br, 1.05 * br, 0.75 * br] : [br, br * rng.range(0.95, 1.1), br * 0.9]);
              break;
            }
            default: {
              const s = rng.range(0.75, 1.3);
              add(px, h - 0.05, pz, yaw, rng.range(0, 0.15), rng.next() * 6.28, s, s, [br, br * rng.range(0.95, 1.08), br * rng.range(0.85, 1.05)]);
            }
          }
        }
        if (++rowTimer % 4 === 0) yield;
      }
      if (id === 'palm' || id === 'tall') this.forcedTrees(id, add, rng);
      this.finishKind(id, def, mats, cols, cells);
      yield;
    }
  }

  /** Landmark trees: the leaning palm, the twin palms, the giant tree. */
  private forcedTrees(id: KindId, add: (x: number, y: number, z: number, yaw: number, tilt: number, tiltDir: number, sx: number, sy: number, col: [number, number, number]) => void, rng: Rng) {
    const shape = this.shape, g = this.terrain.fine!;
    const l: [number, number] = [0, 0];
    for (const t of shape.layout.trees) {
      shape.locate(t.at, l);
      const x = l[0] + shape.cx, z = l[1] + shape.cz, h = g.sample(x, z);
      const face = ((t.face ?? 0) * Math.PI) / 180;
      // The palm geometry leans along its local +X: yaw it so that points along the compass bearing, and tilt it
      // further the same way (a -Z roll tips +Y towards +X).
      const yawTo = (bearing: number) => Math.PI / 2 - bearing;
      const LEAN = -Math.PI / 2;
      if (id === 'palm' && t.kind === 'leaningPalm') {
        add(x, h - 0.3, z, yawTo(face), 0.42, LEAN, 1.2, 1.15, [1.05, 1, 0.9]);
      } else if (id === 'palm' && t.kind === 'twinPalms') {
        const sx = Math.cos(face) * 1.4, sz = Math.sin(face) * 1.4;
        add(x - sx, h - 0.3, z - sz, yawTo(face - Math.PI / 2), 0.2, LEAN, 1.15, 1.2, [1, 1, 0.95]);
        add(x + sx, h - 0.3, z + sz, yawTo(face + Math.PI / 2), 0.2, LEAN, 1.1, 1.3, [1, 1, 0.95]);
      } else if (id === 'tall' && t.kind === 'bigTree') {
        add(x, h - 0.6, z, rng.next() * 6.28, 0, 0, 1.7, 1.6, [1, 1, 1]);
      }
    }
  }

  private excluded(x: number, z: number, r: number) {
    for (const e of this.exclusions) {
      const dx = x - e.x, dz = z - e.z, rr = e.r + r;
      if (dx * dx + dz * dz < rr * rr) return true;
    }
    return false;
  }

  private finishKind(id: KindId, def: KindDef, mats: number[], cols: number[], cells: number[]) {
    const n = cells.length;
    const nc = this.cellsX * this.cellsX;
    const cellStart = new Int32Array(nc + 1);
    for (const c of cells) cellStart[c + 1]++;
    for (let c = 0; c < nc; c++) cellStart[c + 1] += cellStart[c];
    const fill = cellStart.slice(0, nc);
    const M = new Float32Array(n * 16), C = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const j = fill[cells[i]]++;
      for (let k = 0; k < 16; k++) M[j * 16 + k] = mats[i * 16 + k];
      for (let k = 0; k < 3; k++) C[j * 3 + k] = cols[i * 3 + k];
    }
    const m = this.assets.mats, biome = this.shape.def.biome;
    const mat = def.mat === 'palm' ? [m.palmBark, m.leaf] : def.mat === 'tree' ? [m.treeBark, m.leaf] : def.mat === 'leaf' ? m.leaf
      : def.mat === 'drift' ? m.treeBark : biome === 'volcanic' || biome === 'storm' ? m.basalt : m.rock;
    const cap = Math.max(1, n);
    const make = (geo: THREE.BufferGeometry, shadow: boolean) => {
      const im = new THREE.InstancedMesh(geo, mat, cap);
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      im.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3);
      im.instanceColor.setUsage(THREE.DynamicDrawUsage);
      im.count = 0;
      im.frustumCulled = false;
      im.castShadow = shadow;
      im.receiveShadow = true;
      im.name = `${id}`;
      this.group.add(im);
      return im;
    };
    const near = make(def.near, def.shadow);
    const far = def.far ? make(def.far, false) : null;
    this.kinds.push({ id, def, mats: M, cols: C, cellStart, near, far });
  }

  // ---------------------------------------------------------------- streaming

  private refresh(cam: THREE.Vector3) {
    const camObj = this.assets.camera;
    if (camObj) {
      camObj.updateMatrixWorld();
      _pm.multiplyMatrices((camObj as THREE.PerspectiveCamera).projectionMatrix, camObj.matrixWorldInverse);
      _frustum.setFromProjectionMatrix(_pm, THREE.WebGPUCoordinateSystem);
    }
    const nc = this.cellsX * this.cellsX;
    for (let c = 0; c < nc; c++) {
      const cx = c % this.cellsX, cz = (c - cx) / this.cellsX;
      const bx0 = this.x0 + cx * CELL, bz0 = this.z0 + cz * CELL;
      const dx = Math.max(0, bx0 - cam.x, cam.x - bx0 - CELL), dz = Math.max(0, bz0 - cam.z, cam.z - bz0 - CELL);
      let d = Math.sqrt(dx * dx + dz * dz);
      if (camObj && d > 40) {
        _box.min.set(bx0, this.cellMin[c], bz0);
        _box.max.set(bx0 + CELL, this.cellMax[c], bz0 + CELL);
        if (!_frustum.intersectsBox(_box)) d = Infinity;
      }
      this.cellDist[c] = d;
    }
    this.order.sort((a, b) => this.cellDist[a] - this.cellDist[b]);
    for (const k of this.kinds) this.fillKind(k, cam);
  }

  private fillKind(k: KindRuntime, cam: THREE.Vector3) {
    const nearD2 = k.def.nearDist * k.def.nearDist, farD2 = k.def.farDist * k.def.farDist;
    const nm = k.near.instanceMatrix.array as Float32Array, nc = k.near.instanceColor!.array as Float32Array;
    const fm = k.far ? (k.far.instanceMatrix.array as Float32Array) : null, fc = k.far ? (k.far.instanceColor!.array as Float32Array) : null;
    let nn = 0, nf = 0;
    const { mats, cols, cellStart } = k;
    for (const c of this.order) {
      if (this.cellDist[c] > k.def.farDist) break;
      for (let i = cellStart[c]; i < cellStart[c + 1]; i++) {
        const o = i * 16;
        const dx = mats[o + 12] - cam.x, dz = mats[o + 14] - cam.z, dy = mats[o + 13] - cam.y;
        const d2 = dx * dx + dz * dz + dy * dy * 0.25;
        if (d2 < nearD2) {
          nm.set(mats.subarray(o, o + 16), nn * 16);
          nc.set(cols.subarray(i * 3, i * 3 + 3), nn * 3);
          nn++;
        } else if (fm && fc && d2 < farD2) {
          fm.set(mats.subarray(o, o + 16), nf * 16);
          fc.set(cols.subarray(i * 3, i * 3 + 3), nf * 3);
          nf++;
        }
      }
    }
    const upd = (im: THREE.InstancedMesh, n: number) => {
      im.count = n;
      im.visible = n > 0;
      if (!n) return;
      im.instanceMatrix.clearUpdateRanges();
      im.instanceMatrix.addUpdateRange(0, n * 16);
      im.instanceMatrix.needsUpdate = true;
      im.instanceColor!.clearUpdateRanges();
      im.instanceColor!.addUpdateRange(0, n * 3);
      im.instanceColor!.needsUpdate = true;
    };
    upd(k.near, nn);
    if (k.far) upd(k.far, nf);
  }

  /** Instance counts per kind (bench stats). */
  stats() {
    const out: Record<string, { total: number; near: number; far: number }> = {};
    for (const k of this.kinds) out[k.id] = { total: k.cellStart[k.cellStart.length - 1], near: k.near.count, far: k.far?.count ?? 0 };
    return out;
  }

  dispose() {
    for (const k of this.kinds) { k.near.dispose(); k.far?.dispose(); }
    this.group.removeFromParent();
  }
}

function smooth(a: number, b: number, v: number) {
  const t = Math.max(0, Math.min(1, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
}
