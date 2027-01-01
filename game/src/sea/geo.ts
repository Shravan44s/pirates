/**
 * Geometry helpers for the procedural ships. A `Parts` collects many small pieces (boxes, spars, ropes, lathes) into ONE
 * merged BufferGeometry per material, so a whole ship draws in a handful of calls.
 *
 * Every piece carries the same vertex attributes so they merge:
 *   position, normal, uv
 *   color  (vec3)  paint / tint, multiplied with the wood texture
 *   surf   (vec3)  roughness, metalness, how much wood grain shows (0 = plain paint / iron, 1 = bare wood)
 *   rig    (vec4)  mast index (0 = hull, 1..3), swing kind (0 none, 1 braced yard, 2 boom / gaff), mast z, mast foot y
 * Extra per-bucket attributes (sails, hull, flags) are added with `extra`.
 */
import * as THREE from 'three/webgpu';

export interface PieceStyle {
  color?: THREE.ColorRepresentation;
  rough?: number;
  metal?: number;
  grain?: number;
  /** [mastIndex, swingKind, mastZ, mastFootY] */
  rig?: readonly [number, number, number, number];
  extra?: Record<string, readonly number[]>;
}

const _c = new THREE.Color();
const _p = new THREE.Vector3();
const _n = new THREE.Vector3();
const _nm = new THREE.Matrix3();
const NO_RIG = [0, 0, 0, 0] as const;

export class Parts {
  pos: number[] = [];
  nrm: number[] = [];
  uv: number[] = [];
  col: number[] = [];
  surf: number[] = [];
  rig: number[] = [];
  idx: number[] = [];
  extra: Record<string, { size: number; data: number[] }> = {};

  constructor(extraSizes: Record<string, number> = {}) {
    for (const k in extraSizes) this.extra[k] = { size: extraSizes[k], data: [] };
  }

  get vertexCount() { return this.pos.length / 3; }

  /** Append raw arrays, transformed by `m`. */
  addRaw(pos: ArrayLike<number>, nrm: ArrayLike<number>, uv: ArrayLike<number>, idx: ArrayLike<number> | null, m: THREE.Matrix4 | null, s: PieceStyle) {
    const base = this.vertexCount;
    const n = pos.length / 3;
    if (m) _nm.getNormalMatrix(m);
    _c.set(s.color ?? 0xffffff);
    const rough = s.rough ?? 0.8, metal = s.metal ?? 0, grain = s.grain ?? 1;
    const rig = s.rig ?? NO_RIG;
    for (let i = 0; i < n; i++) {
      _p.set(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]);
      _n.set(nrm[i * 3], nrm[i * 3 + 1], nrm[i * 3 + 2]);
      if (m) { _p.applyMatrix4(m); _n.applyMatrix3(_nm).normalize(); }
      this.pos.push(_p.x, _p.y, _p.z);
      this.nrm.push(_n.x, _n.y, _n.z);
      this.uv.push(uv[i * 2], uv[i * 2 + 1]);
      this.col.push(_c.r, _c.g, _c.b);
      this.surf.push(rough, metal, grain);
      this.rig.push(rig[0], rig[1], rig[2], rig[3]);
    }
    for (const k in this.extra) {
      const e = this.extra[k];
      const v = s.extra?.[k];
      for (let i = 0; i < n; i++) for (let j = 0; j < e.size; j++) e.data.push(v ? (v.length === e.size ? v[j] : v[i * e.size + j]) : 0);
    }
    if (idx) for (let i = 0; i < idx.length; i++) this.idx.push(idx[i] + base);
    else for (let i = 0; i < n; i++) this.idx.push(base + i);
  }

  /** Append a three.js geometry (indexed or not). */
  add(g: THREE.BufferGeometry, m: THREE.Matrix4 | null, s: PieceStyle) {
    const p = g.attributes.position.array, nr = g.attributes.normal.array;
    const uv = g.attributes.uv ? g.attributes.uv.array : new Float32Array((p.length / 3) * 2);
    this.addRaw(p, nr, uv, g.index ? g.index.array : null, m, s);
    g.dispose();
  }

  /** A box with texture coordinates in metres (so wood grain keeps its scale). Centre + size, optional rotation. */
  box(cx: number, cy: number, cz: number, sx: number, sy: number, sz: number, s: PieceStyle, rot?: THREE.Euler) {
    const g = new THREE.BoxGeometry(sx, sy, sz);
    const uv = g.attributes.uv as THREE.BufferAttribute;
    const nr = g.attributes.normal;
    for (let i = 0; i < uv.count; i++) {
      const ax = Math.abs(nr.getX(i)), ay = Math.abs(nr.getY(i));
      const [w, h] = ax > 0.5 ? [sz, sy] : ay > 0.5 ? [sz, sx] : [sx, sy];
      uv.setXY(i, uv.getX(i) * w * 0.25, uv.getY(i) * h * 0.25);
    }
    _m.compose(_p.set(cx, cy, cz), _q.setFromEuler(rot ?? _e0), _s1);
    this.add(g, _m, s);
  }

  /** A tapered round spar from a to b (masts, yards, bowsprit, cannons). */
  spar(a: THREE.Vector3, b: THREE.Vector3, r0: number, r1: number, seg: number, s: PieceStyle, caps = false) {
    const len = a.distanceTo(b);
    const g = new THREE.CylinderGeometry(r1, r0, len, seg, 1, !caps);
    const uv = g.attributes.uv as THREE.BufferAttribute;
    // Grain runs along the spar: texture U along the length, V stays inside one strake (no seams).
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getY(i) * len * 0.09, 0.012 + uv.getX(i) * 0.035);
    placeAlong(a, b);
    this.add(g, _m, s);
  }

  /** A thin straight line of rope: a 3- or 4-sided tube without caps. Fast path (no three.js geometry). */
  rope(a: THREE.Vector3, b: THREE.Vector3, r: number, s: PieceStyle, sides = 3) {
    _d.subVectors(b, a);
    const len = _d.length();
    if (len < 1e-4) return;
    _d.divideScalar(len);
    _t1.set(Math.abs(_d.y) < 0.9 ? 0 : 1, Math.abs(_d.y) < 0.9 ? 1 : 0, 0).cross(_d).normalize();
    _t2.crossVectors(_d, _t1);
    const pos: number[] = [], nrm: number[] = [], uv: number[] = [], idx: number[] = [];
    for (let i = 0; i < sides; i++) {
      const ang = (i / sides) * Math.PI * 2;
      const cx = Math.cos(ang), sy = Math.sin(ang);
      const nx = _t1.x * cx + _t2.x * sy, ny = _t1.y * cx + _t2.y * sy, nz = _t1.z * cx + _t2.z * sy;
      pos.push(a.x + nx * r, a.y + ny * r, a.z + nz * r, b.x + nx * r, b.y + ny * r, b.z + nz * r);
      nrm.push(nx, ny, nz, nx, ny, nz);
      uv.push(i / sides, 0, i / sides, len * 2);
      const j = (i + 1) % sides;
      idx.push(i * 2, j * 2, i * 2 + 1, i * 2 + 1, j * 2, j * 2 + 1);
    }
    this.addRaw(pos, nrm, uv, idx, null, s);
  }

  /** A rope that sags under its own weight between a and b. */
  sagRope(a: THREE.Vector3, b: THREE.Vector3, sag: number, r: number, s: PieceStyle, segs = 4) {
    let prev = a.clone();
    for (let i = 1; i <= segs; i++) {
      const t = i / segs;
      const p = new THREE.Vector3().lerpVectors(a, b, t);
      p.y -= Math.sin(t * Math.PI) * sag;
      this.rope(prev, p, r, s);
      prev = p;
    }
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nrm, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('surf', new THREE.Float32BufferAttribute(this.surf, 3));
    g.setAttribute('rig', new THREE.Float32BufferAttribute(this.rig, 4));
    for (const k in this.extra) g.setAttribute(k, new THREE.Float32BufferAttribute(this.extra[k].data, this.extra[k].size));
    const vc = this.vertexCount;
    g.setIndex(vc > 65535 ? new THREE.Uint32BufferAttribute(this.idx, 1) : new THREE.Uint16BufferAttribute(this.idx, 1));
    g.computeBoundingSphere();
    g.computeBoundingBox();
    return g;
  }
}

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _s1 = new THREE.Vector3(1, 1, 1);
const _e0 = new THREE.Euler();
const _d = new THREE.Vector3();
const _t1 = new THREE.Vector3();
const _t2 = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);

/** Sets the module matrix `_m` to place a Y-aligned, centred piece between a and b. */
function placeAlong(a: THREE.Vector3, b: THREE.Vector3) {
  _d.subVectors(b, a).normalize();
  _q.setFromUnitVectors(_up, _d);
  _m.compose(_p.addVectors(a, b).multiplyScalar(0.5), _q, _s1);
}

/** Matrix for a piece at a position with Euler rotation and scale. */
export function trs(x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
  return new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(sx, sy, sz));
}

export const v3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
