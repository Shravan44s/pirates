/**
 * Procedural plant and rock geometry (palms, jungle trees, mangroves, ferns, bushes, grass, rocks, driftwood,
 * seaweed) and their shared TSL materials. Leaves are alpha-tested cards from the painted atlas; every plant bends in
 * the wind (whole-plant bend by height + leaf flutter, weights baked in the `sway` attribute).
 */
import * as THREE from 'three/webgpu';
import {
  attribute, cameraPosition, dot, float, max, mix, normalize, positionGeometry, positionLocal, positionWorld, pow,
  sin, smoothstep, texture, time, uniform, vec3, vec4, abs, normalWorldGeometry, cameraViewMatrix, normalViewGeometry,
} from 'three/tsl';
import { Rng } from '../core/math';
import { ATLAS, makeFoliageAtlas, makePalmBark, makeTreeBark } from './foliage-textures';
import { GeoBuilder } from './geo-builder';
import { Noise } from './noise';
import { texSet, type TexName } from './textures';

type Rect = readonly [number, number, number, number];
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

// ---------------------------------------------------------------- materials

export interface PlantMaterials {
  leaf: THREE.MeshStandardNodeMaterial;
  palmBark: THREE.MeshStandardNodeMaterial;
  treeBark: THREE.MeshStandardNodeMaterial;
  rock: THREE.MeshStandardNodeMaterial;
  basalt: THREE.MeshStandardNodeMaterial;
  /** Wind, shared by every plant. Update from the environment each frame. */
  wind: { dir: THREE.UniformNode<'vec2', THREE.Vector2>; strength: THREE.UniformNode<'float', number> };
  sunDir: THREE.UniformNode<'vec3', THREE.Vector3>;
}

/** Wind displacement: bend by `sway.x` (whole plant) and flutter by `sway.y` (leaf tips). Runs after instancing. */
function windNode(dir: PlantMaterials['wind']['dir'], strength: PlantMaterials['wind']['strength']) {
  const sw = attribute<'vec2'>('sway', 'vec2');
  const p = positionLocal;
  const phase = p.x.mul(0.06).add(p.z.mul(0.045));
  const gust = sin(time.mul(0.8).add(phase)).mul(0.45).add(sin(time.mul(1.9).add(phase.mul(1.7))).mul(0.2)).add(0.75);
  const bend = dir.mul(strength.mul(sw.x).mul(gust).mul(0.32));
  const flutter = sin(time.mul(6.5).add(phase.mul(6)).add(positionGeometry.x.mul(2.3)).add(positionGeometry.z.mul(1.7)))
    .mul(sw.y).mul(strength).mul(0.07);
  return p.add(vec3(bend.x, flutter.sub(abs(bend.x).add(abs(bend.y)).mul(0.15)), bend.y));
}

function barkMaterial(map: THREE.Texture, rough: number, wind: PlantMaterials['wind']) {
  const m = new THREE.MeshStandardNodeMaterial({ roughness: rough, metalness: 0 });
  m.colorNode = vec4(texture(map).rgb.mul(1.35), 1);
  m.vertexColors = true;
  m.positionNode = windNode(wind.dir, wind.strength);
  return m;
}

/** World-space triplanar rock for instanced boulders (no UVs, no stretching at any rotation or scale). */
function rockMaterial(name: TexName, tint: [number, number, number]) {
  const set = texSet(name);
  const m = new THREE.MeshStandardNodeMaterial({ metalness: 0 });
  const Ng = normalWorldGeometry;
  const bw0 = abs(Ng).pow(vec3(4));
  const bw = bw0.div(bw0.x.add(bw0.y).add(bw0.z));
  const s = 1 / 3.5;
  const wp = positionWorld;
  const sx = texture(set.d, wp.zy.mul(s)), sy = texture(set.d, wp.xz.mul(s)), sz = texture(set.d, wp.xy.mul(s));
  const nx = texture(set.n, wp.zy.mul(s)), ny = texture(set.n, wp.xz.mul(s)), nz = texture(set.n, wp.xy.mul(s));
  const col = sx.rgb.mul(bw.x).add(sy.rgb.mul(bw.y)).add(sz.rgb.mul(bw.z));
  // Moss / lichen creeping over the upward faces.
  const up = smoothstep(0.55, 0.9, Ng.y).mul(smoothstep(0.35, 0.6, sy.a));
  m.colorNode = vec4(mix(col.mul(vec3(...tint)), vec3(0.16, 0.2, 0.08), up.mul(0.55)), 1);
  m.roughnessNode = nx.a.mul(bw.x).add(ny.a.mul(bw.y)).add(nz.a.mul(bw.z));
  const t = (n: THREE.Node<'vec4'>) => n.xy.mul(2).sub(1);
  const bump = vec3(0, t(nx).y.negate(), t(nx).x).mul(bw.x)
    .add(vec3(t(ny).x, 0, t(ny).y.negate()).mul(bw.y))
    .add(vec3(t(nz).x, t(nz).y.negate(), 0).mul(bw.z));
  const nW = normalize(Ng.add(bump));
  m.normalNode = cameraViewMatrix.mul(vec4(nW, 0)).xyz;
  m.vertexColors = false;
  return m;
}

export function makePlantMaterials(): PlantMaterials {
  const wind = { dir: uniform(new THREE.Vector2(0.8, 0.6)), strength: uniform(0.8) };
  const sunDir = uniform(new THREE.Vector3(0.3, 0.8, 0.4).normalize());
  const atlas = makeFoliageAtlas();
  const leaf = new THREE.MeshStandardNodeMaterial({ roughness: 0.72, metalness: 0, side: THREE.DoubleSide });
  const tex = texture(atlas);
  // Cut-outs thin out as mip levels average the alpha; boost alpha with distance so far foliage stays full.
  const dist = positionWorld.sub(cameraPosition).length();
  const alpha = tex.a.mul(float(1).add(smoothstep(20, 160, dist).mul(0.9)));
  leaf.colorNode = vec4(tex.rgb, alpha);
  leaf.alphaTest = 0.5;
  // Cards are double sided; keep the authored (outward / upward) normal on both faces instead of flipping it, so a
  // card seen from behind is lit like its front (leaves are thin and let light through).
  leaf.normalNode = normalViewGeometry;
  leaf.positionNode = windNode(wind.dir, wind.strength);
  // Fake translucency: leaves between the camera and the sun glow.
  const view = normalize(positionWorld.sub(cameraPosition));
  const back = pow(max(dot(view, sunDir), 0), 4).mul(0.55);
  leaf.emissiveNode = tex.rgb.mul(vec3(1.0, 0.85, 0.45)).mul(back.add(0.04));
  const palmBark = barkMaterial(makePalmBark(), 0.85, wind);
  const treeBark = barkMaterial(makeTreeBark(), 0.9, wind);
  return { leaf, palmBark, treeBark, rock: rockMaterial('rock', [1, 0.97, 0.92]), basalt: rockMaterial('basalt', [1.6, 1.55, 1.5]), wind, sunDir };
}

// ---------------------------------------------------------------- helpers

/** A frond / leaf strip along a curve with a shallow V-fold. uv rect: u runs base to tip, v across. */
function strip(g: GeoBuilder, pts: THREE.Vector3[], side: THREE.Vector3[], width: number[], rect: Rect, fold: number, bendBase: number) {
  const n = pts.length;
  const base = g.count;
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1);
    const fwd = V().subVectors(pts[Math.min(n - 1, i + 1)], pts[Math.max(0, i - 1)]).normalize();
    const nrm = V().crossVectors(side[i], fwd).normalize();
    if (nrm.y < 0) nrm.negate();
    const w = width[i] / 2;
    const down = V(0, -fold * w, 0);
    const u = rect[0] + (rect[2] - rect[0]) * t;
    const vMid = (rect[1] + rect[3]) / 2;
    const flutter = t;
    const L = V().copy(pts[i]).addScaledVector(side[i], w).add(down);
    const R = V().copy(pts[i]).addScaledVector(side[i], -w).add(down);
    const nl = V().copy(nrm).addScaledVector(side[i], 0.35).normalize();
    const nr = V().copy(nrm).addScaledVector(side[i], -0.35).normalize();
    g.vert(L.x, L.y, L.z, nl.x, nl.y, nl.z, u, rect[1], bendBase, flutter);
    g.vert(pts[i].x, pts[i].y, pts[i].z, nrm.x, nrm.y, nrm.z, u, vMid, bendBase, flutter * 0.7);
    g.vert(R.x, R.y, R.z, nr.x, nr.y, nr.z, u, rect[3], bendBase, flutter);
  }
  for (let i = 0; i < n - 1; i++) {
    const a = base + i * 3;
    g.quad(a, a + 3, a + 4, a + 1);
    g.quad(a + 1, a + 4, a + 5, a + 2);
  }
}

/** Crossed cards around `c` (a leaf clump); normals point away from `centre` for soft, volumetric shading. */
function clump(g: GeoBuilder, c: THREE.Vector3, size: number, rects: readonly Rect[], centre: THREE.Vector3, rng: Rng, cards: number, bend: number, flutter: number) {
  for (let k = 0; k < cards; k++) {
    const rect = rects[Math.floor(rng.next() * rects.length)];
    const a = rng.next() * Math.PI, tilt = rng.range(-0.6, 0.6);
    const ax = V(Math.cos(a), 0, Math.sin(a));
    const up = V(0, 1, 0).applyAxisAngle(ax, tilt);
    if (k === cards - 1) { up.set(Math.cos(a + 1), 0, Math.sin(a + 1)); ax.set(0, 0, 1).applyAxisAngle(V(0, 1, 0), a); }
    const h = size / 2;
    const p = [
      V().copy(c).addScaledVector(ax, -h).addScaledVector(up, -h),
      V().copy(c).addScaledVector(ax, h).addScaledVector(up, -h),
      V().copy(c).addScaledVector(ax, h).addScaledVector(up, h),
      V().copy(c).addScaledVector(ax, -h).addScaledVector(up, h),
    ];
    const b = g.count;
    const uvs: [number, number][] = [[rect[0], rect[3]], [rect[2], rect[3]], [rect[2], rect[1]], [rect[0], rect[1]]];
    for (let i = 0; i < 4; i++) {
      const n = V().subVectors(p[i], centre).normalize().lerp(V(0, 1, 0), 0.25).normalize();
      g.vert(p[i].x, p[i].y, p[i].z, n.x, n.y, n.z, uvs[i][0], uvs[i][1], bend, flutter);
    }
    g.quad(b, b + 1, b + 2, b + 3);
  }
}

// ---------------------------------------------------------------- plants

/** Palm with a curved, ringed trunk and drooping fronds. Groups: 0 = trunk (bark), 1 = fronds (leaf). */
export function palmGeometry(seed: number, lod: 0 | 1) {
  const rng = new Rng(seed);
  const H = rng.range(7.5, 10), lean = rng.range(0.8, 2.6);
  const bark = new GeoBuilder();
  const rings = lod === 0 ? 14 : 4, radial = lod === 0 ? 8 : 5;
  const pts: THREE.Vector3[] = [], radii: number[] = [];
  for (let i = 0; i <= rings; i++) {
    const t = i / rings;
    pts.push(V(lean * Math.pow(t, 1.7), H * t, 0));
    radii.push(0.19 - 0.06 * t + 0.16 * Math.pow(1 - t, 8));
  }
  pts[0].y -= 0.4;
  bark.color = [1, 1, 1];
  bark.tube(pts, radii, radial, 1, 0.9, (i) => Math.pow(i / rings, 2) * (H / 8));
  const top = pts[rings];
  if (lod === 0) {
    // Coconuts and the fibrous crown shaft.
    bark.color = [0.8, 0.66, 0.38];
    for (let k = 0; k < 5; k++) {
      const a = (k / 5) * Math.PI * 2 + rng.next();
      const cpos = V(top.x + Math.cos(a) * 0.28, top.y - 0.35 - rng.next() * 0.2, Math.sin(a) * 0.28);
      const ico = new THREE.IcosahedronGeometry(0.16, 0);
      const p = ico.attributes.position, n = ico.attributes.normal;
      const b = bark.count;
      for (let i = 0; i < p.count; i++) bark.vert(cpos.x + p.getX(i), cpos.y + p.getY(i), cpos.z + p.getZ(i), n.getX(i), n.getY(i), n.getZ(i), 0.5, 0.5, H / 8, 0);
      for (let i = 0; i < p.count; i += 3) bark.tri(b + i, b + i + 1, b + i + 2);
      ico.dispose();
    }
  }
  const leaves = new GeoBuilder();
  const fronds = lod === 0 ? 12 : 7, segs = lod === 0 ? 7 : 3;
  for (let f = 0; f < fronds; f++) {
    const a = (f / fronds) * Math.PI * 2 + rng.range(-0.2, 0.2);
    const young = f % 4 === 0;
    const len = rng.range(3.6, 4.8) * (young ? 0.8 : 1);
    const lift = young ? 1.1 : rng.range(0.25, 0.6);
    const dir = V(Math.cos(a), 0, Math.sin(a));
    const side = V(-dir.z, 0, dir.x);
    const p: THREE.Vector3[] = [], s: THREE.Vector3[] = [], w: number[] = [];
    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      const horiz = len * t * (young ? 0.6 : 1);
      const vert = len * (lift * t - (young ? 0.25 : 0.95) * t * t);
      p.push(V(top.x, top.y, top.z).addScaledVector(dir, horiz + 0.1).add(V(0, vert, 0)));
      // Leaflets twist a little along the frond.
      s.push(V().copy(side).applyAxisAngle(dir, t * 0.5 * (f % 2 ? 1 : -1)));
      w.push(1.45 * Math.sin(Math.PI * (0.1 + 0.85 * t)) + 0.15);
    }
    strip(leaves, p, s, w, ATLAS.palm, 0.28, H / 8);
  }
  return merge2(bark, leaves);
}

/** Broadleaf jungle tree: buttressed trunk, a few limbs, leaf clumps. Groups: 0 = bark, 1 = leaves. */
export function jungleTreeGeometry(seed: number, lod: 0 | 1, kind: 'tall' | 'round' | 'mangrove') {
  const rng = new Rng(seed);
  const H = kind === 'tall' ? rng.range(14, 19) : kind === 'round' ? rng.range(8, 11) : rng.range(5, 7);
  const bark = new GeoBuilder();
  const leaves = new GeoBuilder();
  const radial = lod === 0 ? 7 : 4;
  const r0 = kind === 'tall' ? 0.5 : kind === 'round' ? 0.33 : 0.18;
  const trunk: THREE.Vector3[] = [], rad: number[] = [];
  const rings = lod === 0 ? 8 : 3;
  const wob = rng.range(-1, 1);
  const startY = kind === 'mangrove' ? 1.4 : -0.5;
  for (let i = 0; i <= rings; i++) {
    const t = i / rings;
    trunk.push(V(Math.sin(t * 2.5 + wob) * 0.5 * t, startY + (H * 0.72 - startY) * t, Math.cos(t * 2 + wob) * 0.4 * t));
    rad.push(r0 * (1 - 0.55 * t) + (kind === 'mangrove' ? 0 : r0 * 1.4 * Math.pow(1 - t, 6)));
  }
  bark.tube(trunk, rad, radial, 1, 0.5, (i) => Math.pow(i / rings, 2) * 0.35);
  const crownC = V().copy(trunk[rings]).add(V(0, H * 0.12, 0));
  if (kind === 'mangrove') {
    // Arching prop roots.
    const roots = lod === 0 ? 7 : 4;
    for (let k = 0; k < roots; k++) {
      const a = (k / roots) * Math.PI * 2 + rng.next() * 0.5;
      const reach = rng.range(1.2, 2.2);
      const rp: THREE.Vector3[] = [];
      for (let i = 0; i <= 4; i++) {
        const t = i / 4;
        rp.push(V(Math.cos(a) * reach * t, startY + 0.4 - 1.9 * t * t + 0.6 * Math.sin(Math.PI * t), Math.sin(a) * reach * t));
      }
      bark.tube(rp, [0.09, 0.08, 0.07, 0.06, 0.06], 4, 1, 0.5, () => 0);
    }
  }
  const limbs = lod === 0 ? (kind === 'tall' ? 4 : 3) : 0;
  const clumpAt: THREE.Vector3[] = [crownC];
  for (let k = 0; k < limbs; k++) {
    const a = (k / limbs) * Math.PI * 2 + rng.next();
    const from = trunk[Math.floor(rings * rng.range(0.6, 0.85))];
    const reach = kind === 'tall' ? rng.range(3, 5) : rng.range(2, 3.2);
    const to = V(from.x + Math.cos(a) * reach, from.y + rng.range(1.5, 3), from.z + Math.sin(a) * reach);
    const mid = V().lerpVectors(from, to, 0.5).add(V(0, 0.6, 0));
    bark.tube([from, mid, to], [r0 * 0.35, r0 * 0.25, r0 * 0.15], 4, 1, 0.5, () => 0.3);
    clumpAt.push(to);
  }
  const spread = kind === 'tall' ? 6 : kind === 'round' ? 4.2 : 2.8;
  const clumps = lod === 0 ? (kind === 'tall' ? 26 : 20) : 7;
  const rects = kind === 'mangrove' ? ATLAS.smallLeaf : ATLAS.broadleaf;
  for (let k = 0; k < clumps; k++) {
    const base = clumpAt[k % clumpAt.length];
    const a = rng.next() * Math.PI * 2, d = Math.sqrt(rng.next()) * spread * 0.6;
    const c = V(base.x + Math.cos(a) * d, base.y + rng.range(-0.8, 1.8) - d * (kind === 'tall' ? 0.25 : 0.15), base.z + Math.sin(a) * d);
    const size = (kind === 'tall' ? 3.6 : kind === 'round' ? 3.0 : 2.4) * rng.range(0.8, 1.2) * (lod === 1 ? 1.7 : 1);
    clump(leaves, c, size, rects, crownC, rng, lod === 0 ? 3 : 2, 0.35, 0.5);
  }
  return merge2(bark, leaves);
}

/** Fern: arching fronds from a central crown. Leaf material only. */
export function fernGeometry(seed: number) {
  const rng = new Rng(seed);
  const g = new GeoBuilder();
  const fronds = 9;
  for (let f = 0; f < fronds; f++) {
    const a = (f / fronds) * Math.PI * 2 + rng.range(-0.2, 0.2);
    const len = rng.range(1.1, 1.7), lift = rng.range(0.9, 1.5);
    const dir = V(Math.cos(a), 0, Math.sin(a)), side = V(-dir.z, 0, dir.x);
    const p: THREE.Vector3[] = [], s: THREE.Vector3[] = [], w: number[] = [];
    for (let i = 0; i <= 4; i++) {
      const t = i / 4;
      p.push(V().addScaledVector(dir, len * t * 0.85).add(V(0, len * (lift * t - 1.1 * t * t) + 0.05, 0)));
      s.push(side);
      w.push(0.75 * Math.sin(Math.PI * (0.15 + 0.8 * t)) + 0.05);
    }
    strip(g, p, s, w, ATLAS.fern, 0.2, 0.15);
  }
  return g.build({ sway: true });
}

/** Round leafy bush (some carry blossoms from the atlas). */
export function bushGeometry(seed: number) {
  const rng = new Rng(seed);
  const g = new GeoBuilder();
  const centre = V(0, 0.55, 0);
  for (let k = 0; k < 8; k++) {
    const a = rng.next() * Math.PI * 2, d = rng.range(0, 0.55);
    clump(g, V(Math.cos(a) * d, rng.range(0.4, 1.0), Math.sin(a) * d), rng.range(0.9, 1.4), ATLAS.bush, centre, rng, 2, 0.12, 0.35);
  }
  return g.build({ sway: true });
}

/** Grass tuft: three crossed blades cards. */
export function grassGeometry(seed: number) {
  const rng = new Rng(seed);
  const g = new GeoBuilder();
  const r = ATLAS.grass;
  for (let k = 0; k < 3; k++) {
    const a = (k / 3) * Math.PI + rng.range(-0.2, 0.2);
    const dx = Math.cos(a) * 0.5, dz = Math.sin(a) * 0.5, h = rng.range(0.45, 0.7);
    const n = V(0, 1, 0);
    g.quad4([V(-dx, -0.02, -dz), V(dx, -0.02, dz), V(dx, h, dz), V(-dx, h, -dz)], n, [r[0], r[3], r[2], r[1]], [[0, 0], [0, 0], [0.25, 1], [0.25, 1]]);
  }
  return g.build({ sway: true });
}

/** Seaweed: wavy ribbons standing in the shallows. */
export function seaweedGeometry(seed: number) {
  const rng = new Rng(seed);
  const g = new GeoBuilder();
  const r = ATLAS.seaweed;
  for (let k = 0; k < 3; k++) {
    const a = (k / 3) * Math.PI + rng.next();
    const dx = Math.cos(a) * 0.4, dz = Math.sin(a) * 0.4, h = rng.range(0.6, 1.1);
    g.quad4([V(-dx, -0.05, -dz), V(dx, -0.05, dz), V(dx, h, dz), V(-dx, h, -dz)], V(0, 1, 0), [r[0], r[3], r[2], r[1]], [[0, 0], [0, 0], [0.3, 1.5], [0.3, 1.5]]);
  }
  return g.build({ sway: true });
}

/** Boulder: a lumpy, flattened icosphere. */
export function rockGeometry(seed: number, lod: 0 | 1, flat = false) {
  const geo = new THREE.IcosahedronGeometry(1, lod === 0 ? 3 : 1);
  const n = new Noise(seed);
  const p = geo.attributes.position;
  const v = V();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const d = 1 + 0.28 * n.fbm(v.x * 1.3 + 3, v.z * 1.3 + v.y * 0.7, 3) + 0.08 * n.n(v.x * 5, v.y * 5 + v.z * 3);
    v.multiplyScalar(d);
    v.y *= flat ? 0.45 : 0.72;
    if (v.y < -0.25) v.y = -0.25 + (v.y + 0.25) * 0.3;
    p.setXYZ(i, v.x, v.y, v.z);
  }
  // Polyhedron geometry is unindexed, so recomputed normals are per face: faceted, like fractured stone.
  geo.computeVertexNormals();
  geo.deleteAttribute('uv');
  return geo;
}

/** Bleached driftwood log with a couple of snapped branches. Bark material. */
export function driftwoodGeometry(seed: number) {
  const rng = new Rng(seed);
  const g = new GeoBuilder();
  g.color = [1.9, 1.8, 1.65];
  const L = rng.range(2.5, 4.5);
  const pts = [V(-L / 2, 0.15, 0), V(-L / 6, 0.22, 0.15), V(L / 6, 0.2, -0.1), V(L / 2, 0.12, 0.05)];
  g.tube(pts, [0.2, 0.17, 0.14, 0.08], 6, 1, 0.6, () => 0, true);
  for (let k = 0; k < 2; k++) {
    const x = rng.range(-L / 3, L / 3);
    g.tube([V(x, 0.2, 0), V(x + rng.range(-0.4, 0.4), 0.55, rng.range(0.3, 0.6))], [0.07, 0.04], 4, 1, 0.6, () => 0, true);
  }
  return g.build({ sway: true, color: true });
}

function merge2(bark: GeoBuilder, leaves: GeoBuilder) {
  const g = new GeoBuilder();
  g.append(bark);
  const split = g.idx.length;
  g.append(leaves);
  const geo = g.build({ sway: true, color: true });
  geo.addGroup(0, split, 0);
  geo.addGroup(split, g.idx.length - split, 1);
  return geo;
}
