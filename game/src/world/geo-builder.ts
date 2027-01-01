/**
 * Accumulates triangles (position, normal, uv, sway weights, colour) and emits one BufferGeometry. Plants and props
 * are built from many small parts; building straight into flat arrays avoids thousands of tiny geometries.
 * `sway` = (bend, flutter): how much the whole-plant wind bend and the leaf flutter move a vertex.
 */
import * as THREE from 'three/webgpu';

const _m = new THREE.Matrix4();
const _nm = new THREE.Matrix3();
const _p = new THREE.Vector3();
const _n = new THREE.Vector3();
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();

export class GeoBuilder {
  readonly pos: number[] = [];
  readonly nor: number[] = [];
  readonly uv: number[] = [];
  readonly sway: number[] = [];
  readonly col: number[] = [];
  readonly idx: number[] = [];
  /** Transform applied to everything added (set with `push` / `pop`). */
  private mat = new THREE.Matrix4();
  private stack: THREE.Matrix4[] = [];
  /** Colour written with each vertex (props use it for weathering / variation). */
  color: [number, number, number] = [1, 1, 1];
  swayDefault: [number, number] = [0, 0];

  get count() { return this.pos.length / 3; }

  push(m: THREE.Matrix4) {
    this.stack.push(this.mat.clone());
    this.mat.multiply(m);
    return this;
  }

  pop() {
    this.mat = this.stack.pop() ?? new THREE.Matrix4();
    return this;
  }

  vert(px: number, py: number, pz: number, nx: number, ny: number, nz: number, u: number, v: number, s0 = this.swayDefault[0], s1 = this.swayDefault[1]) {
    _p.set(px, py, pz).applyMatrix4(this.mat);
    _nm.getNormalMatrix(this.mat);
    _n.set(nx, ny, nz).applyMatrix3(_nm).normalize();
    this.pos.push(_p.x, _p.y, _p.z);
    this.nor.push(_n.x, _n.y, _n.z);
    this.uv.push(u, v);
    this.sway.push(s0, s1);
    this.col.push(this.color[0], this.color[1], this.color[2]);
    return this.count - 1;
  }

  tri(a: number, b: number, c: number) { this.idx.push(a, b, c); }
  quad(a: number, b: number, c: number, d: number) { this.idx.push(a, b, c, a, c, d); }

  /** A box centred at (cx, cy, cz) with size (sx, sy, sz); UVs in metres scaled by `uvScale` (box-projected). */
  box(cx: number, cy: number, cz: number, sx: number, sy: number, sz: number, uvScale = 1, rotY = 0) {
    if (rotY) this.push(_m.makeRotationY(rotY).setPosition(cx, cy, cz)); else this.push(_m.makeTranslation(cx, cy, cz));
    const hx = sx / 2, hy = sy / 2, hz = sz / 2;
    const faces: [number, number, number, number, number, number, number, number, number][] = [
      // normal, u axis, v axis
      [1, 0, 0, 0, 0, -1, 0, 1, 0], [-1, 0, 0, 0, 0, 1, 0, 1, 0],
      [0, 1, 0, 1, 0, 0, 0, 0, -1], [0, -1, 0, 1, 0, 0, 0, 0, 1],
      [0, 0, 1, 1, 0, 0, 0, 1, 0], [0, 0, -1, -1, 0, 0, 0, 1, 0],
    ];
    for (const [nx, ny, nz, ux, uy, uz, vx, vy, vz] of faces) {
      const du = Math.abs(ux) * hx + Math.abs(uy) * hy + Math.abs(uz) * hz;
      const dv = Math.abs(vx) * hx + Math.abs(vy) * hy + Math.abs(vz) * hz;
      const ox = nx * hx, oy = ny * hy, oz = nz * hz;
      const base = this.count;
      for (const [su, sv] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        const x = ox + ux * du * su + vx * dv * sv, y = oy + uy * du * su + vy * dv * sv, z = oz + uz * du * su + vz * dv * sv;
        this.vert(x, y, z, nx, ny, nz, (su * du + du) * uvScale, (sv * dv + dv) * uvScale);
      }
      this.quad(base, base + 1, base + 2, base + 3);
    }
    this.pop();
  }

  /**
   * A tube through `pts` with radii `radii`; `radial` sides. UV u wraps around (0..uScale), v runs along in metres
   * times vScale. `bend(i)` gives the sway weight per ring. Caps are omitted (ends are hidden in the ground / crown).
   */
  tube(pts: THREE.Vector3[], radii: number[], radial: number, uScale = 1, vScale = 1, bend?: (i: number) => number, cap = false) {
    const rings = pts.length;
    let along = 0;
    const base = this.count;
    const up = new THREE.Vector3(0, 1, 0);
    for (let i = 0; i < rings; i++) {
      const t = _a.copy(pts[Math.min(rings - 1, i + 1)]).sub(pts[Math.max(0, i - 1)]).normalize();
      const side = _b.copy(Math.abs(t.y) > 0.95 ? new THREE.Vector3(1, 0, 0) : up).cross(t).normalize();
      const fwd = new THREE.Vector3().crossVectors(t, side).normalize();
      if (i > 0) along += pts[i].distanceTo(pts[i - 1]);
      const s = bend ? bend(i) : this.swayDefault[0];
      for (let r = 0; r <= radial; r++) {
        const a = (r / radial) * Math.PI * 2;
        const cx = Math.cos(a), sz = Math.sin(a);
        const nx = side.x * cx + fwd.x * sz, ny = side.y * cx + fwd.y * sz, nz = side.z * cx + fwd.z * sz;
        const rad = radii[i];
        this.vert(pts[i].x + nx * rad, pts[i].y + ny * rad, pts[i].z + nz * rad, nx, ny, nz, (r / radial) * uScale, along * vScale, s, this.swayDefault[1]);
      }
    }
    for (let i = 0; i < rings - 1; i++) {
      for (let r = 0; r < radial; r++) {
        const a = base + i * (radial + 1) + r, b = a + 1, c = a + radial + 1, d = c + 1;
        this.idx.push(a, c, b, b, c, d);
      }
    }
    if (cap) {
      const last = pts[rings - 1], t = _a.copy(last).sub(pts[rings - 2]).normalize();
      const centre = this.vert(last.x, last.y, last.z, t.x, t.y, t.z, 0.5, along * vScale, bend ? bend(rings - 1) : 0);
      const ring0 = base + (rings - 1) * (radial + 1);
      for (let r = 0; r < radial; r++) this.tri(ring0 + r, ring0 + r + 1, centre);
    }
  }

  /** A vertical cylinder (props: posts, piles, barrels, towers). */
  cylinder(x: number, y0: number, z: number, h: number, r0: number, r1: number, radial: number, uScale = 1, cap = true) {
    const pts = [new THREE.Vector3(x, y0, z), new THREE.Vector3(x, y0 + h, z)];
    this.tube(pts, [r0, r1], radial, uScale, 1, undefined, false);
    if (cap) {
      const base = this.count;
      const c = this.vert(x, y0 + h, z, 0, 1, 0, 0.5, 0.5);
      for (let r = 0; r <= radial; r++) {
        const a = (r / radial) * Math.PI * 2;
        this.vert(x + Math.cos(a) * r1, y0 + h, z + Math.sin(a) * r1, 0, 1, 0, 0.5 + Math.cos(a) * 0.5, 0.5 + Math.sin(a) * 0.5);
      }
      for (let r = 0; r < radial; r++) this.tri(c, base + 2 + r, base + 1 + r);
    }
  }

  /** A quad from four corners (counter-clockwise seen from the front) with a given normal and uv rectangle. */
  quad4(p: THREE.Vector3[], n: THREE.Vector3, uv: [number, number, number, number], sway?: [number, number][]) {
    const b = this.count;
    const uvs = [[uv[0], uv[1]], [uv[2], uv[1]], [uv[2], uv[3]], [uv[0], uv[3]]];
    for (let i = 0; i < 4; i++) this.vert(p[i].x, p[i].y, p[i].z, n.x, n.y, n.z, uvs[i][0], uvs[i][1], sway?.[i][0], sway?.[i][1]);
    this.quad(b, b + 1, b + 2, b + 3);
  }

  /** Appends another builder's output through the current transform. */
  append(o: GeoBuilder) {
    const base = this.count;
    for (let i = 0; i < o.count; i++) {
      const save = this.color;
      this.color = [o.col[i * 3], o.col[i * 3 + 1], o.col[i * 3 + 2]];
      this.vert(o.pos[i * 3], o.pos[i * 3 + 1], o.pos[i * 3 + 2], o.nor[i * 3], o.nor[i * 3 + 1], o.nor[i * 3 + 2], o.uv[i * 2], o.uv[i * 2 + 1], o.sway[i * 2], o.sway[i * 2 + 1]);
      this.color = save;
    }
    for (const i of o.idx) this.idx.push(base + i);
  }

  build(opts: { sway?: boolean; color?: boolean } = {}) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    if (opts.sway) g.setAttribute('sway', new THREE.Float32BufferAttribute(this.sway, 2));
    if (opts.color) g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(this.count > 65535 ? new THREE.Uint32BufferAttribute(this.idx, 1) : new THREE.Uint16BufferAttribute(this.idx, 1));
    g.computeBoundingSphere();
    g.computeBoundingBox();
    return g;
  }
}
