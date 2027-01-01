/**
 * Building blocks for props. A PropBatch collects every prop of an island into one GeoBuilder per material (so a whole
 * harbour town is a handful of draw calls), tracks a transform stack, and records box / cylinder colliders and
 * vegetation exclusions as it goes. Materials are shared by all islands.
 */
import * as THREE from 'three/webgpu';
import {
  bumpMap, float, mix, normalWorldGeometry, positionWorld, sin, smoothstep, texture, time, uniform, vec2,
  vec3, vec4, abs, vertexColor, uv,
} from 'three/tsl';
import { GeoBuilder } from './geo-builder';
import { keepGBuffer } from '../render/shared';
import { noiseTexture, texSet, type TexName } from './textures';

export type PropMat = 'wood' | 'stone' | 'plaster' | 'tile' | 'thatch' | 'metal' | 'cloth' | 'rock' | 'glow' | 'ember' | 'lava' | 'steam' | 'fire';

export interface BoxCollider { x: number; y: number; z: number; hx: number; hy: number; hz: number; yaw: number }

const _v = new THREE.Vector3();

export class PropBatch {
  readonly g = new Map<PropMat, GeoBuilder>();
  readonly colliders: BoxCollider[] = [];
  readonly exclusions: { x: number; z: number; r: number }[] = [];
  private mat = new THREE.Matrix4();
  private yaw = 0;
  private readonly stack: { m: THREE.Matrix4; yaw: number }[] = [];
  /** The local transform of every open frame, so a builder created mid-way can replay them. */
  private readonly locals: THREE.Matrix4[] = [];
  color: [number, number, number] = [1, 1, 1];

  get(m: PropMat) {
    let b = this.g.get(m);
    if (!b) {
      b = new GeoBuilder();
      // Bring a late-created builder up to the current transform, frame by frame, so its pops line up.
      for (const l of this.locals) b.push(l);
      this.g.set(m, b);
    }
    b.color = this.color;
    return b;
  }

  /** Run `fn` in a frame at (x, y, z) turned by `yaw` (radians, three.js convention). */
  at(x: number, y: number, z: number, yaw: number, fn: () => void) {
    this.stack.push({ m: this.mat.clone(), yaw: this.yaw });
    const local = new THREE.Matrix4().makeRotationY(yaw).setPosition(x, y, z);
    this.mat.multiply(local);
    this.yaw += yaw;
    this.locals.push(local);
    for (const b of this.g.values()) b.push(local);
    fn();
    for (const b of this.g.values()) b.pop();
    this.locals.pop();
    const s = this.stack.pop()!;
    this.mat = s.m;
    this.yaw = s.yaw;
  }

  /** World position of a local point in the current frame. */
  world(x: number, y: number, z: number, out = new THREE.Vector3()) {
    return out.set(x, y, z).applyMatrix4(this.mat);
  }

  tint(c: [number, number, number], fn: () => void) {
    const save = this.color;
    this.color = c;
    fn();
    this.color = save;
  }

  box(m: PropMat, cx: number, cy: number, cz: number, sx: number, sy: number, sz: number, opt: { rotY?: number; uv?: number; collide?: boolean } = {}) {
    this.get(m).box(cx, cy, cz, sx, sy, sz, opt.uv ?? 0.5, opt.rotY ?? 0);
    if (opt.collide) {
      const p = this.world(cx, cy, cz, _v);
      this.colliders.push({ x: p.x, y: p.y, z: p.z, hx: sx / 2, hy: sy / 2, hz: sz / 2, yaw: this.yaw + (opt.rotY ?? 0) });
    }
  }

  /** An invisible box collider in the current frame. */
  collider(cx: number, cy: number, cz: number, sx: number, sy: number, sz: number, rotY = 0) {
    const p = this.world(cx, cy, cz, _v);
    this.colliders.push({ x: p.x, y: p.y, z: p.z, hx: sx / 2, hy: sy / 2, hz: sz / 2, yaw: this.yaw + rotY });
  }

  cyl(m: PropMat, x: number, y0: number, z: number, h: number, r0: number, r1: number, radial = 8, opt: { collide?: boolean; cap?: boolean; uv?: number } = {}) {
    this.get(m).cylinder(x, y0, z, h, r0, r1, radial, opt.uv ?? Math.max(1, Math.round(r0 * 4)), opt.cap ?? true);
    if (opt.collide) {
      const p = this.world(x, y0 + h / 2, z, _v);
      const r = Math.max(r0, r1) * 0.9;
      this.colliders.push({ x: p.x, y: p.y, z: p.z, hx: r, hy: h / 2, hz: r, yaw: this.yaw });
    }
  }

  /** A log / beam between two local points. */
  beam(m: PropMat, a: THREE.Vector3, b: THREE.Vector3, r: number, radial = 6) {
    this.get(m).tube([a, b], [r, r], radial, 1, 0.5, () => 0, false);
  }

  /** Gable roof over a w x d footprint at height y, ridge along local X, overhang `o`. */
  gable(m: PropMat, cx: number, y: number, cz: number, w: number, d: number, rise: number, o = 0.5, thick = 0.18) {
    const half = d / 2 + o;
    const slope = Math.hypot(half, rise);
    const ang = Math.atan2(rise, half);
    const b = this.get(m);
    for (const s of [-1, 1]) {
      const rot = new THREE.Matrix4().makeRotationX(s * ang).setPosition(cx, y + rise / 2, cz + (s * half) / 2);
      b.push(rot);
      b.box(0, 0, 0, w + o * 2, thick, slope, 0.5);
      b.pop();
    }
    // Gable ends.
    const gb = this.get(m === 'thatch' ? 'wood' : 'plaster');
    for (const s of [-1, 1]) {
      const base = gb.count;
      const x = cx + (s * w) / 2;
      gb.vert(x, y, cz - d / 2, s, 0, 0, 0, 0);
      gb.vert(x, y, cz + d / 2, s, 0, 0, d * 0.5, 0);
      gb.vert(x, y + rise, cz, s, 0, 0, d * 0.25, rise * 0.5);
      if (s > 0) gb.tri(base, base + 2, base + 1); else gb.tri(base, base + 1, base + 2);
    }
  }

  /** Records a circle plants must keep out of (world frame). */
  clear(x: number, z: number, r: number) {
    const p = this.world(x, 0, z, _v);
    this.exclusions.push({ x: p.x, z: p.z, r });
  }

  /** The current frame's world yaw. */
  get heading() { return this.yaw; }

  build() {
    const out = new Map<PropMat, THREE.BufferGeometry>();
    for (const [m, b] of this.g) if (b.count) out.set(m, b.build({ color: true, sway: false }));
    return out;
  }
}

/**
 * Lofted hull (wrecks, boats, the shipyard skeleton's planking). Sections along local Z (bow at +Z); `holes` in 0..1
 * drops that share of planks. Returns nothing: writes into the batch under the current transform.
 */
export function hull(b: PropBatch, len: number, beam: number, depth: number, opt: { holes?: number; seed?: number; sheer?: number; ribs?: boolean } = {}) {
  const g = b.get('wood');
  const ns = 14, nr = 7;
  let s = opt.seed ?? 1;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const pt = (i: number, j: number, out: THREE.Vector3) => {
    const t = i / ns, z = (t - 0.5) * len;
    // Beam shrinks to the bow and a little to the stern; keel rises at both ends.
    const w = beam / 2 * Math.pow(Math.sin(Math.PI * Math.min(1, 0.08 + t * 0.98)), 0.6) * (t > 0.5 ? 1 : 0.85 + 0.15 * t * 2);
    const a = (j / nr) * Math.PI; // 0 = port gunwale, PI = starboard gunwale through the keel
    const sheer = (opt.sheer ?? 0.12) * depth * (Math.pow(2 * t - 1, 2) * 3);
    const keel = depth * (1 - 0.35 * Math.pow(2 * t - 1, 4));
    return out.set(-Math.cos(a) * w, sheer - Math.sin(a) * keel, z);
  };
  const p = new THREE.Vector3(), q = new THREE.Vector3(), r = new THREE.Vector3(), u = new THREE.Vector3();
  const n = new THREE.Vector3();
  const T = Math.max(0.06, beam * 0.012);
  for (let i = 0; i < ns; i++) {
    for (let j = 0; j < nr; j++) {
      if (opt.holes && rnd() < opt.holes && j > 0 && j < nr - 1) continue;
      pt(i, j, p); pt(i + 1, j, q); pt(i + 1, j + 1, r); pt(i, j + 1, u);
      n.subVectors(q, p).cross(new THREE.Vector3().subVectors(u, p)).normalize();
      const base = g.count;
      // Both faces so broken hulls show their insides.
      for (const [v, uu, vv] of [[p, 0, 0], [q, 1, 0], [r, 1, 1], [u, 0, 1]] as const) g.vert(v.x, v.y, v.z, n.x, n.y, n.z, (uu + i) * 0.5, (vv + j) * 0.5);
      g.quad(base, base + 1, base + 2, base + 3);
      // The inside skin sits a plank's thickness in, so the two faces never shadow each other.
      for (const [v, uu, vv] of [[p, 0, 0], [q, 1, 0], [r, 1, 1], [u, 0, 1]] as const) g.vert(v.x - n.x * T, v.y - n.y * T, v.z - n.z * T, -n.x, -n.y, -n.z, (uu + i) * 0.5, (vv + j) * 0.5);
      g.quad(base + 4, base + 7, base + 6, base + 5);
    }
  }
  if (opt.ribs) {
    for (let i = 1; i < ns; i += 1) {
      const pts: THREE.Vector3[] = [];
      for (let j = 0; j <= nr; j++) pts.push(pt(i, j, new THREE.Vector3()).multiplyScalar(0.97));
      g.tube(pts, pts.map(() => 0.09), 4, 1, 0.5, () => 0, false);
    }
  }
}

// ---------------------------------------------------------------- materials

export interface PropMaterials {
  mats: Record<PropMat, THREE.Material>;
  /** 0 by day .. 1 at night: lamps and windows brighten. */
  night: THREE.UniformNode<'float', number>;
}

function textured(name: TexName, scale: number, rough = 1, bump = 0.6, gain = 1) {
  const set = texSet(name);
  const m = new THREE.MeshStandardNodeMaterial({ metalness: 0 });
  const t = uv().mul(scale);
  const d = texture(set.d, t), n = texture(set.n, t);
  m.colorNode = vec4(d.rgb.mul(vertexColor().rgb).mul(gain), 1);
  m.roughnessNode = n.a.mul(rough);
  m.normalNode = bumpMap(d.a, float(bump));
  return m;
}

/** Triplanar world-space rock with a vertex-colour multiplier (skull rock, arches, statue stone). */
function rockTri() {
  const set = texSet('rock');
  const m = new THREE.MeshStandardNodeMaterial({ metalness: 0 });
  const Ng = normalWorldGeometry;
  const bw0 = abs(Ng).pow(vec3(4));
  const bw = bw0.div(bw0.x.add(bw0.y).add(bw0.z));
  const wp = positionWorld.mul(1 / 4);
  const c = texture(set.d, wp.zy).rgb.mul(bw.x).add(texture(set.d, wp.xz).rgb.mul(bw.y)).add(texture(set.d, wp.xy).rgb.mul(bw.z));
  const h = texture(set.d, wp.zy).a.mul(bw.x).add(texture(set.d, wp.xz).a.mul(bw.y)).add(texture(set.d, wp.xy).a.mul(bw.z));
  m.colorNode = vec4(c.mul(vertexColor().rgb), 1);
  m.roughnessNode = float(0.85);
  m.normalNode = bumpMap(h, float(1.2));
  return m;
}

export function makePropMaterials(): PropMaterials {
  const night = uniform(0);
  const noise = noiseTexture();
  const glow = new THREE.MeshStandardNodeMaterial({ roughness: 0.5 });
  glow.colorNode = vec4(vertexColor().rgb.mul(0.4), 1);
  // Lamps and windows: a warm flicker, much stronger at night.
  const flick = sin(time.mul(9).add(positionWorld.x.mul(3.1))).mul(0.08).add(sin(time.mul(23).add(positionWorld.z)).mul(0.05)).add(0.9);
  glow.emissiveNode = vertexColor().rgb.mul(vec3(3.2, 1.7, 0.6)).mul(flick).mul(night.mul(2.6).add(0.35));

  const ember = new THREE.MeshStandardNodeMaterial({ roughness: 0.9 });
  const en = texture(noise, positionWorld.xz.mul(0.9).add(vec2(time.mul(0.05), 0)));
  ember.colorNode = vec4(0.05, 0.03, 0.02, 1);
  ember.emissiveNode = vec3(5.5, 1.5, 0.25).mul(smoothstep(0.45, 0.75, en.r).mul(sin(time.mul(3).add(en.g.mul(12))).mul(0.3).add(0.7)));

  const lava = new THREE.MeshStandardNodeMaterial({ roughness: 0.6 });
  const flow = positionWorld.xz.mul(0.035);
  const l1 = texture(noise, flow.add(vec2(time.mul(0.012), time.mul(0.007))));
  const l2 = texture(noise, flow.mul(2.7).sub(vec2(time.mul(0.02), 0)));
  const crust = smoothstep(0.42, 0.62, l1.g.mul(0.6).add(l2.r.mul(0.4)));
  lava.colorNode = vec4(mix(vec3(0.9, 0.25, 0.05), vec3(0.04, 0.03, 0.03), crust), 1);
  lava.emissiveNode = mix(vec3(9, 2.6, 0.35), vec3(0.6, 0.08, 0.0), crust).mul(sin(time.mul(0.7).add(l1.b.mul(6))).mul(0.15).add(1));

  const steam = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide });
  steam.mrtNode = keepGBuffer();
  const su = uv();
  const sn = texture(noise, vec2(su.x.mul(0.6).add(positionWorld.x.mul(0.01)), su.y.mul(0.5).sub(time.mul(0.12))));
  const fade = smoothstep(0.0, 0.15, su.y).mul(smoothstep(1.0, 0.45, su.y)).mul(smoothstep(0.5, 0.2, abs(su.x.sub(0.5))));
  steam.colorNode = vec4(vec3(0.92, 0.92, 0.9), sn.g.mul(fade).mul(0.55));

  const fire = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending });
  fire.mrtNode = keepGBuffer();
  const fn = texture(noise, vec2(su.x.mul(0.8).add(positionWorld.x.mul(0.1)), su.y.mul(0.7).sub(time.mul(0.9))));
  const shape = smoothstep(0.5, 0.05, abs(su.x.sub(0.5)).add(su.y.mul(0.35))).mul(smoothstep(0.0, 0.1, su.y));
  const f = shape.mul(fn.r.mul(1.4));
  fire.colorNode = vec4(mix(vec3(3.5, 0.9, 0.15), vec3(4, 2.6, 0.9), f).mul(f), 1);

  const metal = new THREE.MeshStandardNodeMaterial({ roughness: 0.45, metalness: 0.75 });
  metal.colorNode = vec4(vertexColor().rgb.mul(vec3(0.16, 0.16, 0.17)), 1);
  const cloth = new THREE.MeshStandardNodeMaterial({ roughness: 0.9, side: THREE.DoubleSide });
  const cn = texture(noise, uv().mul(3));
  cloth.colorNode = vec4(vertexColor().rgb.mul(cn.r.mul(0.25).add(0.8)), 1);

  return {
    night,
    mats: {
      wood: textured('planks', 0.5, 1, 0.8, 1.9), stone: textured('stonewall', 0.28, 1, 1.2), plaster: textured('plaster', 0.3, 1, 0.5, 1.35),
      tile: textured('rooftiles', 0.35, 1, 1, 1.3), thatch: textured('thatch', 0.4, 1, 1.2), metal, cloth, rock: rockTri(),
      glow, ember, lava, steam, fire,
    },
  };
}
