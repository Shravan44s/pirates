/**
 * Builds one merged geometry out of many small shaped pieces, each with its own PBR values, gear slot and bone.
 * Output attributes: position, normal, color (linear albedo), pbr (roughness, metalness, glow, dye slot + 1), and for
 * skinned gear also skinIndex / skinWeight / gslot.
 */
import * as THREE from 'three/webgpu';

export interface Surface {
  color: THREE.ColorRepresentation;
  rough: number;
  metal?: number;
  glow?: number;
  /** 0..3: take the character's dye of that slot (color then only sets brightness via its red channel). */
  dye?: number;
}

export const SURF = {
  felt: { color: 0x0d0b0a, rough: 0.92 },
  feltBrown: { color: 0x2a1a10, rough: 0.9 },
  leather: { color: 0x3b2314, rough: 0.62 },
  leatherDark: { color: 0x1a110b, rough: 0.55 },
  leatherWhite: { color: 0xd8d2c2, rough: 0.7 },
  brass: { color: 0xc8942e, rough: 0.32, metal: 0.85 },
  gold: { color: 0xf0b43a, rough: 0.25, metal: 0.85 },
  steel: { color: 0xc4c8cc, rough: 0.25, metal: 0.8 },
  iron: { color: 0x6a6a6c, rough: 0.5, metal: 0.7 },
  ironDark: { color: 0x3a3838, rough: 0.55, metal: 0.6 },
  wood: { color: 0x5a3418, rough: 0.55 },
  woodDark: { color: 0x2e190c, rough: 0.5 },
  woodLight: { color: 0x8a6035, rough: 0.7 },
  cloth: { color: 0xeeeeee, rough: 0.88, dye: 3 },
  white: { color: 0xe8e4da, rough: 0.8 },
  feather: { color: 0xdedad2, rough: 0.6 },
  red: { color: 0x7a0c08, rough: 0.8 },
  glass: { color: 0xffb347, rough: 0.1, glow: 1 },
  black: { color: 0x080808, rough: 0.5 },
} satisfies Record<string, Surface>;

const _v = new THREE.Vector3(), _n = new THREE.Vector3(), _c = new THREE.Color(), _nm = new THREE.Matrix3();

export class GeoBuilder {
  pos: number[] = [];
  nrm: number[] = [];
  col: number[] = [];
  pbr: number[] = [];
  idx: number[] = [];
  /** Bone per vertex; -1 = take weights from the nearest body vertex later. */
  bone: number[] = [];
  slot: number[] = [];

  get count() { return this.pos.length / 3; }

  /** Adds a geometry transformed by `m`. */
  add(geo: THREE.BufferGeometry, m: THREE.Matrix4, s: Surface, opts: { slot?: number; bone?: number } = {}) {
    const p = geo.getAttribute('position'), n = geo.getAttribute('normal');
    if (!n) geo.computeVertexNormals();
    const nn = geo.getAttribute('normal');
    const base = this.count;
    _nm.getNormalMatrix(m);
    _c.set(s.color);
    for (let i = 0; i < p.count; i++) {
      _v.fromBufferAttribute(p, i).applyMatrix4(m);
      _n.fromBufferAttribute(nn, i).applyMatrix3(_nm).normalize();
      this.pos.push(_v.x, _v.y, _v.z);
      this.nrm.push(_n.x, _n.y, _n.z);
      this.col.push(_c.r, _c.g, _c.b);
      this.pbr.push(s.rough, s.metal ?? 0, s.glow ?? 0, s.dye !== undefined ? s.dye + 1 : 0);
      this.bone.push(opts.bone ?? -1);
      this.slot.push(opts.slot ?? 0);
    }
    const index = geo.getIndex();
    if (index) for (let i = 0; i < index.count; i++) this.idx.push(base + index.getX(i));
    else for (let i = 0; i < p.count; i++) this.idx.push(base + i);
    geo.dispose();
    return this;
  }

  /** Plain geometry for props (no skin). */
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nrm, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('pbr', new THREE.Float32BufferAttribute(this.pbr, 4));
    g.setIndex(this.count > 65535 ? new THREE.Uint32BufferAttribute(this.idx, 1) : new THREE.Uint16BufferAttribute(this.idx, 1));
    g.computeBoundingSphere();
    return g;
  }
}

// ---------- shape helpers (all return indexed geometries with normals) ----------

export const M = (x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx) =>
  new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(sx, sy, sz));

/** A closed tube through points (for rims, straps, guards). */
export function tube(points: THREE.Vector3[], radius: number, closed = false, radial = 6, segs = points.length * 3) {
  const curve = new THREE.CatmullRomCurve3(points, closed, 'centripetal');
  return new THREE.TubeGeometry(curve, segs, radius, radial, closed);
}

/** A flat band of `width` along a closed or open loop, with thickness, facing outward from `normals`. */
export function band(points: THREE.Vector3[], outward: THREE.Vector3[], up: THREE.Vector3[], width: number, thick: number, closed: boolean) {
  const n = points.length, pos: number[] = [], idx: number[] = [];
  // Four corners per station: outer-top, outer-bottom, inner-bottom, inner-top.
  for (let i = 0; i < n; i++) {
    const p = points[i], o = outward[i], u = up[i];
    for (const [du, dn] of [[0.5, 1], [-0.5, 1], [-0.5, 0], [0.5, 0]]) {
      pos.push(p.x + u.x * width * du + o.x * thick * dn, p.y + u.y * width * du + o.y * thick * dn, p.z + u.z * width * du + o.z * thick * dn);
    }
  }
  const segs = closed ? n : n - 1;
  for (let i = 0; i < segs; i++) {
    const a = i * 4, b = ((i + 1) % n) * 4;
    for (let k = 0; k < 4; k++) {
      const k2 = (k + 1) % 4;
      idx.push(a + k, b + k, b + k2, a + k, b + k2, a + k2);
    }
  }
  if (!closed) {
    idx.push(0, 1, 2, 0, 2, 3);
    const e = (n - 1) * 4;
    idx.push(e, e + 2, e + 1, e, e + 3, e + 2);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  // Split hard edges a little by flat-ish normals: duplicate-free, so smooth normals are fine for thin bands.
  g.computeVertexNormals();
  return g;
}

/** Surface of revolution from (radius, height) pairs, optionally squashed into an ellipse. */
export function lathe(profile: [number, number][], segs = 24, sx = 1, sz = 1) {
  const g = new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), segs);
  g.scale(sx, 1, sz);
  g.computeVertexNormals();
  return g;
}

/** Extruded 2D outline with a bevelled edge (blades, shovel heads, pistol stocks). */
export function slab(shape: THREE.Shape, depth: number, bevel: number, curveSegs = 4) {
  const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 1, curveSegments: curveSegs });
  g.translate(0, 0, -depth / 2);
  g.deleteAttribute('uv');
  return g;
}

/** A parametric grid surface (u around, v along) given a point function; optional thickness by normal offset. */
export function sheet(nu: number, nv: number, f: (u: number, v: number, out: THREE.Vector3) => void, closedU = false) {
  const pos: number[] = [], idx: number[] = [], p = new THREE.Vector3();
  const cu = closedU ? nu : nu + 1;
  for (let j = 0; j <= nv; j++) for (let i = 0; i < cu; i++) { f(i / nu, j / nv, p); pos.push(p.x, p.y, p.z); }
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
    const i2 = closedU ? (i + 1) % nu : i + 1;
    const a = j * cu + i, b = j * cu + i2, c = (j + 1) * cu + i2, d = (j + 1) * cu + i;
    idx.push(a, b, c, a, c, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Gives a one-sided sheet a back face and a rim by offsetting along its normals. */
export function thicken(g: THREE.BufferGeometry, t: number) {
  const p = g.getAttribute('position'), n = g.getAttribute('normal'), index = g.getIndex()!;
  const cnt = p.count, pos = new Float32Array(cnt * 6);
  for (let i = 0; i < cnt; i++) {
    pos[i * 3] = p.getX(i); pos[i * 3 + 1] = p.getY(i); pos[i * 3 + 2] = p.getZ(i);
    pos[(cnt + i) * 3] = p.getX(i) - n.getX(i) * t; pos[(cnt + i) * 3 + 1] = p.getY(i) - n.getY(i) * t; pos[(cnt + i) * 3 + 2] = p.getZ(i) - n.getZ(i) * t;
  }
  const idx: number[] = [];
  const edges = new Map<string, number>();
  for (let i = 0; i < index.count; i += 3) {
    const a = index.getX(i), b = index.getX(i + 1), c = index.getX(i + 2);
    idx.push(a, b, c, cnt + a, cnt + c, cnt + b);
    for (const [x, y] of [[a, b], [b, c], [c, a]]) {
      const k = x < y ? `${x},${y}` : `${y},${x}`;
      edges.set(k, (edges.get(k) ?? 0) + 1);
    }
  }
  // Boundary edges (used once) get a rim quad.
  for (let i = 0; i < index.count; i += 3) {
    const a = index.getX(i), b = index.getX(i + 1), c = index.getX(i + 2);
    for (const [x, y] of [[a, b], [b, c], [c, a]]) {
      const k = x < y ? `${x},${y}` : `${y},${x}`;
      if (edges.get(k) === 1) idx.push(y, x, cnt + x, y, cnt + x, cnt + y);
    }
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setIndex(idx);
  out.computeVertexNormals();
  g.dispose();
  return out;
}
