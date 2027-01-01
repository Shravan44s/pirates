/**
 * Measures a dressed character in its rest pose so code-made gear fits it: the shape of the head (for hats, bandanas,
 * eyepatch straps), the torso and hips (belts, sashes, cross-belts, coat skirts), the eyes, and the skin weights of the
 * nearest surface (so a belt or coat skirt bends with the body instead of riding one bone).
 */
import * as THREE from 'three/webgpu';

const AZ = 32, EL = 16;

export class BodyFit {
  readonly headCenter = new THREE.Vector3();
  readonly eyeL = new THREE.Vector3();
  readonly eyeR = new THREE.Vector3();
  private head = new Float32Array(AZ * EL);
  private torso: Float32Array;
  private readonly y0 = 0.2;
  private readonly dy = 0.02;
  private readonly rows: number;
  readonly torsoZ: number;
  private grid = new Map<number, number[]>();
  private pts: Float32Array;
  private sIdx: Float32Array;
  private sW: Float32Array;

  /**
   * `surfaces` are the character's visible meshes (body, clothes, hair). `headBone`/`armBones` are skeleton indices.
   */
  constructor(surfaces: THREE.BufferGeometry[], eyes: THREE.BufferGeometry | null, headBone: number, armBones: Set<number>) {
    const pts: number[] = [], si: number[] = [], sw: number[] = [], arm: number[] = [];
    const headPts: THREE.Vector3[] = [];
    const v = new THREE.Vector3();
    for (const g of surfaces) {
      const p = g.getAttribute('position'), ji = g.getAttribute('skinIndex'), jw = g.getAttribute('skinWeight');
      const used = new Uint8Array(p.count);
      const index = g.getIndex();
      if (index) for (let i = 0; i < index.count; i++) used[index.getX(i)] = 1;
      else used.fill(1);
      for (let i = 0; i < p.count; i++) {
        if (!used[i]) continue;
        v.fromBufferAttribute(p, i);
        pts.push(v.x, v.y, v.z);
        let top = 0, topW = -1, headW = 0;
        for (let k = 0; k < 4; k++) {
          const j = ji.getComponent(i, k), w = jw.getComponent(i, k);
          si.push(j); sw.push(w);
          if (w > topW) { topW = w; top = j; }
          if (j === headBone) headW += w;
        }
        if (headW > 0.6) headPts.push(v.clone());
        arm.push(armBones.has(top) ? 1 : 0);
      }
    }
    this.pts = Float32Array.from(pts);
    this.sIdx = Float32Array.from(si);
    this.sW = Float32Array.from(sw);

    // Head: a spherical map of the farthest surface in each direction from the middle of the head.
    const box = new THREE.Box3().setFromPoints(headPts);
    box.getCenter(this.headCenter);
    this.headCenter.y -= (box.max.y - box.min.y) * 0.05;
    for (const p of headPts) {
      const d = v.subVectors(p, this.headCenter), r = d.length();
      const b = this.bin(d);
      if (r > this.head[b]) this.head[b] = r;
    }
    fillAndSmooth(this.head, AZ, EL);

    // Torso: a cylindrical map (azimuth x height) of the farthest surface from the body's vertical axis.
    this.rows = Math.ceil((1.9 - this.y0) / this.dy);
    this.torso = new Float32Array(AZ * this.rows);
    let zs = 0, zn = 0;
    for (let i = 0; i < this.pts.length / 3; i++) if (!arm[i] && this.pts[i * 3 + 1] > 0.9 && this.pts[i * 3 + 1] < 1.4) { zs += this.pts[i * 3 + 2]; zn++; }
    this.torsoZ = zn ? zs / zn : 0;
    for (let i = 0; i < this.pts.length / 3; i++) {
      if (arm[i]) continue;
      const x = this.pts[i * 3], y = this.pts[i * 3 + 1], z = this.pts[i * 3 + 2] - this.torsoZ;
      const row = Math.floor((y - this.y0) / this.dy);
      if (row < 0 || row >= this.rows) continue;
      const a = Math.floor(((Math.atan2(x, z) / (Math.PI * 2) + 1) % 1) * AZ) % AZ;
      const r = Math.hypot(x, z), k = row * AZ + a;
      if (r > this.torso[k]) this.torso[k] = r;
    }
    fillAndSmooth(this.torso, AZ, this.rows);

    if (eyes) {
      const p = eyes.getAttribute('position');
      let nl = 0, nr = 0;
      for (let i = 0; i < p.count; i++) {
        v.fromBufferAttribute(p, i);
        if (v.x > 0) { this.eyeL.add(v); nl++; } else { this.eyeR.add(v); nr++; }
      }
      this.eyeL.divideScalar(Math.max(1, nl));
      this.eyeR.divideScalar(Math.max(1, nr));
    }

    for (let i = 0; i < this.pts.length / 3; i++) {
      const k = this.cell(this.pts[i * 3], this.pts[i * 3 + 1], this.pts[i * 3 + 2]);
      let list = this.grid.get(k);
      if (!list) this.grid.set(k, (list = []));
      list.push(i);
    }
  }

  private bin(d: THREE.Vector3) {
    const az = ((Math.atan2(d.x, d.z) / (Math.PI * 2) + 1) % 1) * AZ;
    const el = (Math.asin(THREE.MathUtils.clamp(d.y / (d.length() || 1), -1, 1)) / Math.PI + 0.5) * EL;
    return Math.min(EL - 1, Math.floor(el)) * AZ + (Math.floor(az) % AZ);
  }

  /** Distance from the head centre to the surface (skin or hair) in direction `dir` (need not be normalised). */
  headRadius(dir: THREE.Vector3) {
    const d = dir.clone().normalize();
    const az = ((Math.atan2(d.x, d.z) / (Math.PI * 2) + 1) % 1) * AZ - 0.5;
    const el = (Math.asin(THREE.MathUtils.clamp(d.y, -1, 1)) / Math.PI + 0.5) * EL - 0.5;
    return bilinear(this.head, AZ, EL, az, el);
  }

  /** Point on the head surface in direction `dir`, pushed out by `offset`. */
  headPoint(dir: THREE.Vector3, offset: number, out = new THREE.Vector3()) {
    const d = dir.clone().normalize();
    return out.copy(this.headCenter).addScaledVector(d, this.headRadius(d) + offset);
  }

  /** Distance from the body axis to the outer surface (clothes included) at azimuth `a` (0 = front, +PI/2 = left) and height `y`. */
  torsoRadius(a: number, y: number) {
    const az = ((a / (Math.PI * 2) + 1) % 1) * AZ - 0.5;
    const row = (y - this.y0) / this.dy - 0.5;
    return bilinear(this.torso, AZ, this.rows, az, row);
  }

  /** Point on the torso surface at (azimuth, height) pushed out by `offset`; `out` also gets the outward normal in `n`. */
  torsoPoint(a: number, y: number, offset: number, out = new THREE.Vector3()) {
    const r = this.torsoRadius(a, y) + offset;
    return out.set(Math.sin(a) * r, y, Math.cos(a) * r + this.torsoZ);
  }

  /** The widest the torso gets around a height band (to keep belts outside every fold). */
  bandRadius(a: number, y0: number, y1: number) {
    let r = 0;
    for (let y = y0; y <= y1 + 1e-6; y += this.dy * 0.5) r = Math.max(r, this.torsoRadius(a, y));
    return r;
  }

  private cell(x: number, y: number, z: number) {
    const c = 0.04;
    return ((Math.floor(x / c) + 512) * 1024 + (Math.floor(y / c) + 512)) * 1024 + (Math.floor(z / c) + 512);
  }

  /** Skin indices/weights of the surface vertex nearest `p`. */
  nearestSkin(p: THREE.Vector3, idx: number[], w: number[]) {
    const c = 0.04;
    let best = -1, bd = Infinity;
    for (let ring = 1; ring <= 6 && best < 0; ring++) {
      const cx = Math.floor(p.x / c), cy = Math.floor(p.y / c), cz = Math.floor(p.z / c);
      for (let x = cx - ring; x <= cx + ring; x++) for (let y = cy - ring; y <= cy + ring; y++) for (let z = cz - ring; z <= cz + ring; z++) {
        const list = this.grid.get(((x + 512) * 1024 + (y + 512)) * 1024 + (z + 512));
        if (!list) continue;
        for (const i of list) {
          const d = (this.pts[i * 3] - p.x) ** 2 + (this.pts[i * 3 + 1] - p.y) ** 2 + (this.pts[i * 3 + 2] - p.z) ** 2;
          if (d < bd) { bd = d; best = i; }
        }
      }
    }
    for (let k = 0; k < 4; k++) { idx.push(best < 0 ? 0 : this.sIdx[best * 4 + k]); w.push(best < 0 ? (k ? 0 : 1) : this.sW[best * 4 + k]); }
  }
}

function fillAndSmooth(a: Float32Array, w: number, h: number) {
  // Fill empty bins from their neighbours, then blur a little so gear follows the shape without every bump.
  for (let pass = 0; pass < 24; pass++) {
    let empty = 0;
    const src = a.slice();
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const k = y * w + x;
      if (src[k] > 0) continue;
      let s = 0, n = 0;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        const v = src[yy * w + ((x + dx + w) % w)];
        if (v > 0) { s += v; n++; }
      }
      if (n) a[k] = s / n; else empty++;
    }
    if (!empty) break;
  }
  const src = a.slice();
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let s = src[y * w + x] * 2, n = 2;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const yy = y + dy;
      if (yy < 0 || yy >= h) continue;
      s += src[yy * w + ((x + dx + w) % w)];
      n++;
    }
    a[y * w + x] = Math.max(src[y * w + x] * 0.985, s / n);
  }
}

function bilinear(a: Float32Array, w: number, h: number, x: number, y: number) {
  const x0 = Math.floor(x), y0 = THREE.MathUtils.clamp(Math.floor(y), 0, h - 1), y1 = Math.min(h - 1, y0 + 1);
  const fx = x - x0, fy = THREE.MathUtils.clamp(y - y0, 0, 1);
  const g = (xx: number, yy: number) => a[yy * w + (((xx % w) + w) % w)];
  return THREE.MathUtils.lerp(THREE.MathUtils.lerp(g(x0, y0), g(x0 + 1, y0), fx), THREE.MathUtils.lerp(g(x0, y1), g(x0 + 1, y1), fx), fy);
}
