// Character GLBs: a Quaternius base body plus every outfit part as its own skinned mesh on one shared skeleton.
// Also finds the body skin hidden under each part (so the runtime can drop it) and builds the shared outfit texture atlas.
import * as THREE from 'three';
import { Document } from '@gltf-transform/core';
import { MeshoptSimplifier } from 'meshoptimizer';
import { readGltf, readRig } from './io.mjs';
import { addFaceRig } from './face.mjs';

const V = THREE.Vector3;

/** Outfit parts in a fixed order: bit `i` of the body's `_COVER` attribute means "hidden under PARTS[i]". */
export const PARTS = [
  'Peasant_Arms', 'Peasant_Body', 'Peasant_Feet', 'Peasant_Legs',
  'Ranger_Arms', 'Ranger_Arms_Bracer', 'Ranger_Body', 'Ranger_Body_Belts', 'Ranger_Feet_Boots', 'Ranger_Feet_KneePads',
  'Ranger_Head_Hood', 'Ranger_Legs', 'Ranger_Acc_Pauldron',
];
/** Source file name differences between the male and female packs. */
const FILE = { female: { Ranger_Acc_Pauldron: 'Ranger_Acc_Pauldrons', Ranger_Feet_KneePads: 'Ranger_Feet_Kneepads' }, male: {} };
/** Parts with far more triangles than they need are simplified to this share of their triangles. */
const SIMPLIFY = { Ranger_Arms_Bracer: 0.3, Ranger_Feet_Boots: 0.32, Ranger_Body: 0.7, Ranger_Arms: 0.65, Ranger_Head_Hood: 0.7, Ranger_Body_Belts: 0.6, Ranger_Acc_Pauldron: 0.6, Peasant_Arms: 0.6, Peasant_Body: 0.75, Peasant_Feet: 0.6 };

/** Rounds weights to bytes that still add up to exactly one (from the owner's build-hero). */
function evenWeights(list) {
  const out = new Uint8Array(list.length);
  for (let i = 0; i < list.length; i += 4) {
    const w = [list[i], list[i + 1], list[i + 2], list[i + 3]], sum = w[0] + w[1] + w[2] + w[3] || 1;
    const b = w.map((k) => Math.round((k / sum) * 255)), top = b.indexOf(Math.max(...b));
    b[top] += 255 - b.reduce((s, k) => s + k, 0);
    out.set(b, i);
  }
  return out;
}

/** Reads one primitive into plain arrays, with joints remapped onto the body skin's joint order. */
function readPrim(g, meshIndex, jointMap) {
  const p = g.json.meshes[meshIndex].primitives[0], get = (k) => g.acc(p.attributes[k]).data;
  const skinJoints = g.json.skins[0].joints.map((j) => g.json.nodes[j].name);
  return {
    position: Float32Array.from(get('POSITION')),
    normal: Float32Array.from(get('NORMAL')),
    // The female eyelashes have no UVs: point them at a dark texel of the eyebrow strip.
    uv: p.attributes.TEXCOORD_0 != null ? Float32Array.from(get('TEXCOORD_0')) : new Float32Array((g.acc(p.attributes.POSITION).count) * 2).map((_, i) => (i % 2 ? 0.02 : 0.4)),
    joints: Uint8Array.from(get('JOINTS_0'), (j) => jointMap[skinJoints[j]]),
    weights: evenWeights(get('WEIGHTS_0')),
    index: Uint32Array.from(g.acc(p.indices).data),
  };
}

/** Lowers a mesh's triangle count with meshoptimizer, keeping UV seams and borders in place. */
function simplify(m, ratio) {
  const target = Math.floor((m.index.length * ratio) / 3) * 3;
  const [index] = MeshoptSimplifier.simplify(m.index, m.position, 3, target, 0.01, ['LockBorder']);
  return { ...m, index: Uint32Array.from(index) };
}

/** Joins meshes that share a material into one (hair + eyebrows + eyelashes). */
function join(list) {
  const out = { position: [], normal: [], uv: [], joints: [], weights: [], index: [] };
  let base = 0;
  for (const m of list) {
    for (const k of ['position', 'normal', 'uv', 'joints', 'weights']) out[k].push(...m[k]);
    out.index.push(...Array.from(m.index, (i) => i + base));
    base += m.position.length / 3;
  }
  return { position: Float32Array.from(out.position), normal: Float32Array.from(out.normal), uv: Float32Array.from(out.uv), joints: Uint8Array.from(out.joints), weights: Uint8Array.from(out.weights), index: Uint32Array.from(out.index) };
}

/**
 * Which body vertices sit under a clothing part. A vertex is covered when a short ray from just inside the skin, along
 * its normal, meets the part within a few centimetres on a surface facing the same way (so the side of a shirt never
 * "covers" the inside of a bare arm next to it).
 */
function coverage(body, part, reach = 0.045, inset = 0.02) {
  const cell = 0.05, grid = new Map(), P = part.position, N = part.normal, I = part.index;
  const key = (x, y, z) => `${x},${y},${z}`;
  for (let t = 0; t < I.length; t += 3) {
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let k = 0; k < 3; k++) for (let c = 0; c < 3; c++) { const v = P[I[t + k] * 3 + c]; lo[c] = Math.min(lo[c], v); hi[c] = Math.max(hi[c], v); }
    const a = lo.map((v) => Math.floor((v - reach - inset) / cell)), b = hi.map((v) => Math.floor((v + reach + inset) / cell));
    for (let x = a[0]; x <= b[0]; x++) for (let y = a[1]; y <= b[1]; y++) for (let z = a[2]; z <= b[2]; z++) {
      const k = key(x, y, z);
      if (!grid.has(k)) grid.set(k, []);
      grid.get(k).push(t);
    }
  }
  const covered = new Uint8Array(body.position.length / 3);
  const o = new V(), d = new V(), v0 = new V(), v1 = new V(), v2 = new V(), e1 = new V(), e2 = new V(), pv = new V(), tv = new V(), qv = new V(), tn = new V();
  for (let i = 0; i < covered.length; i++) {
    d.fromArray(body.normal, i * 3).normalize();
    o.fromArray(body.position, i * 3).addScaledVector(d, -inset);
    const list = grid.get(key(...[0, 1, 2].map((c) => Math.floor(body.position[i * 3 + c] / cell))));
    if (!list) continue;
    for (const t of list) {
      v0.fromArray(P, I[t] * 3); v1.fromArray(P, I[t + 1] * 3); v2.fromArray(P, I[t + 2] * 3);
      e1.subVectors(v1, v0); e2.subVectors(v2, v0); pv.crossVectors(d, e2);
      const det = e1.dot(pv);
      if (Math.abs(det) < 1e-10) continue;
      const inv = 1 / det; tv.subVectors(o, v0);
      const u = tv.dot(pv) * inv;
      if (u < 0 || u > 1) continue;
      qv.crossVectors(tv, e1);
      const w = d.dot(qv) * inv;
      if (w < 0 || u + w > 1) continue;
      const dist = e2.dot(qv) * inv;
      if (dist < 0 || dist > reach + inset) continue;
      tn.fromArray(N, I[t] * 3).multiplyScalar(1 - u - w).addScaledVector(v1.fromArray(N, I[t + 1] * 3), u).addScaledVector(v2.fromArray(N, I[t + 2] * 3), w);
      if (Math.abs(tn.normalize().dot(d)) < 0.35) continue;
      covered[i] = 1;
      break;
    }
  }
  return covered;
}

/** Everything one body needs, read from the source packs. */
export function readCharacter(srcDir, sex) {
  const cap = sex === 'male' ? 'Male' : 'Female';
  const g = readGltf(`${srcDir}/ubc/${cap}.glb`), rig = readRig(g);
  const jointMap = Object.fromEntries(rig.joints.map((b, i) => [b.name, i]));
  const byName = (re) => g.json.meshes.findIndex((m) => re.test(m.name));
  const body = readPrim(g, byName(/_Body$/), jointMap);
  const hair = readPrim(g, byName(/^Hair_/), jointMap);
  const face = join([readPrim(g, byName(/Eyebrows/), jointMap), readPrim(g, byName(/Eyelashes/), jointMap)]);
  const eyes = readPrim(g, byName(/_Eyes/), jointMap);
  const parts = {};
  for (const name of PARTS) {
    const file = `${srcDir}/outfits/${cap}_${FILE[sex][name] ?? name}.gltf`;
    const pg = readGltf(file);
    let m = readPrim(pg, 0, jointMap);
    if (SIMPLIFY[name]) m = simplify(m, SIMPLIFY[name]);
    // Peasant parts use the left half of the outfit atlas, ranger parts the right half.
    const ranger = name.startsWith('Ranger');
    for (let i = 0; i < m.uv.length; i += 2) m.uv[i] = m.uv[i] * 0.5 + (ranger ? 0.5 : 0);
    parts[name] = m;
  }
  const cover = new Uint16Array(body.position.length / 3);
  PARTS.forEach((name, bit) => {
    const c = coverage(body, parts[name]);
    for (let i = 0; i < c.length; i++) if (c[i]) cover[i] |= 1 << bit;
  });
  const ibm = Float32Array.from(g.acc(g.json.skins[0].inverseBindMatrices).data);
  const image = (matName, slot) => {
    const mat = g.json.materials.find((m) => m.name === matName);
    const tex = slot === 'normal' ? mat.normalTexture : slot === 'rough' ? mat.pbrMetallicRoughness.metallicRoughnessTexture : mat.pbrMetallicRoughness.baseColorTexture;
    return g.image(g.json.textures[tex.index].source);
  };
  const skinMat = g.json.materials.find((m) => /Human/.test(m.name)).name, hairMat = g.json.materials.find((m) => /Hair/.test(m.name)).name;
  const images = {
    skin: image(skinMat, 'color'), skinNormal: image(skinMat, 'normal'), skinRough: image(skinMat, 'rough'),
    hair: image(hairMat, 'color'), hairNormal: image(hairMat, 'normal'), eye: image('MI_Eyes', 'color'),
  };
  const c = { rig, ibm, body: { ...body, cover }, hair, face, eyes, parts, images };
  const f = addFaceRig(c, sex);
  c.landmarks = { eyeL: f.eyeL.toArray(), eyeR: f.eyeR.toArray(), eyeRadius: f.rad, mouthY: f.mouthY, lipZ: f.lipZ, cornerX: f.cornerX };
  return c;
}

/** Writes one character into a glTF document. Textures for the body are embedded; outfit textures are shared files. */
export async function characterDocument(c, sharp, sex) {
  const doc = new Document(), buffer = doc.createBuffer();
  const nodes = {}, armature = doc.createNode('Armature');
  for (const b of c.rig.bones) {
    const n = doc.createNode(b.name).setTranslation(b.t.toArray()).setRotation(b.r.toArray());
    nodes[b.name] = n;
    (b.parent ? nodes[b.parent.name] : armature).addChild(n);
  }
  const skin = doc.createSkin('Armature').setInverseBindMatrices(doc.createAccessor().setType('MAT4').setBuffer(buffer).setArray(c.ibm));
  for (const b of c.rig.joints) skin.addJoint(nodes[b.name]);
  const scene = doc.createScene('Scene').addChild(armature);

  const webp = async (bytes, size, opts = {}) => sharp(bytes).resize(size, size).webp({ quality: opts.quality ?? 82, alphaQuality: 90, effort: 6 }).toBuffer();
  const tex = async (name, bytes, size, q) => doc.createTexture(name).setImage(await webp(bytes, size, { quality: q })).setMimeType('image/webp');
  const skinColor = await tex('skin', c.images.skin, 1024, 84), skinNormal = await tex('skinNormal', c.images.skinNormal, 1024, 80), skinRough = await tex('skinRough', c.images.skinRough, 512, 70);
  const hairColor = await tex('hair', c.images.hair, 1024, 80), hairNormal = await tex('hairNormal', c.images.hairNormal, 512, 75), eye = await tex('eye', c.images.eye, 256, 88);
  const mats = {
    skin: doc.createMaterial('skin').setBaseColorTexture(skinColor).setNormalTexture(skinNormal).setMetallicRoughnessTexture(skinRough).setMetallicFactor(0),
    hair: doc.createMaterial('hair').setBaseColorTexture(hairColor).setNormalTexture(hairNormal).setMetallicFactor(0).setRoughnessFactor(0.6).setDoubleSided(true),
    eyes: doc.createMaterial('eyes').setBaseColorTexture(eye).setMetallicFactor(0).setRoughnessFactor(0.15),
    outfit: doc.createMaterial('outfit').setMetallicFactor(0).setDoubleSided(true),
  };
  const addMesh = (name, m, material, extras = {}) => {
    const a = (type, array) => doc.createAccessor().setType(type).setBuffer(buffer).setArray(array);
    const prim = doc.createPrimitive().setMaterial(material)
      .setAttribute('POSITION', a('VEC3', m.position)).setAttribute('NORMAL', a('VEC3', m.normal)).setAttribute('TEXCOORD_0', a('VEC2', m.uv))
      .setAttribute('JOINTS_0', a('VEC4', m.joints)).setAttribute('WEIGHTS_0', a('VEC4', m.weights).setNormalized(true))
      .setIndices(a('SCALAR', m.position.length / 3 > 65535 ? m.index : Uint16Array.from(m.index)));
    if (m.cover) prim.setAttribute('_COVER', a('SCALAR', m.cover));
    const mesh = doc.createMesh(name).addPrimitive(prim).setExtras(extras);
    scene.addChild(doc.createNode(name).setMesh(mesh).setSkin(skin));
  };
  addMesh('body', c.body, mats.skin, { parts: PARTS });
  addMesh('hair', c.hair, mats.hair);
  addMesh('face', c.face, mats.hair);
  addMesh('eyes', c.eyes, mats.eyes);
  for (const name of PARTS) addMesh(name, c.parts[name], mats.outfit, { part: name });
  scene.setExtras({ sex, face: c.landmarks });
  return doc;
}

/**
 * The outfit atlas shared by every character: peasant textures on the left half, ranger on the right, each 1024 px.
 * color: albedo with the baked occlusion multiplied in. orm: R = tint mask (cloth that takes the per-character colour),
 * G = roughness, B = metalness. normal: tangent-space normals.
 */
export async function outfitAtlas(sharp, srcDir) {
  const S = 1024, load = (set, kind) => sharp(`${srcDir}/outfits/T_${set}_${kind}.png`).resize(S, S).removeAlpha().raw().toBuffer();
  const out = { color: Buffer.alloc(S * 2 * S * 3), orm: Buffer.alloc(S * 2 * S * 3), normal: Buffer.alloc(S * 2 * S * 3) };
  for (const [half, set] of [[0, 'Peasant'], [1, 'Ranger']]) {
    const [col, orm, nrm] = await Promise.all([load(set, 'BaseColor'), load(set, 'ORM'), load(set, 'Normal')]);
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const i = (y * S + x) * 3, o = (y * S * 2 + x + half * S) * 3;
      const ao = 0.35 + 0.65 * (orm[i] / 255);
      const r = col[i] / 255, g = col[i + 1] / 255, b = col[i + 2] / 255;
      out.color[o] = Math.round(r * ao * 255); out.color[o + 1] = Math.round(g * ao * 255); out.color[o + 2] = Math.round(b * ao * 255);
      out.orm[o] = Math.round(tintMask(set, r, g, b) * 255); out.orm[o + 1] = orm[i + 1]; out.orm[o + 2] = orm[i + 2];
      out.normal[o] = nrm[i]; out.normal[o + 1] = nrm[i + 1]; out.normal[o + 2] = nrm[i + 2];
    }
  }
  const enc = (buf, q) => sharp(buf, { raw: { width: S * 2, height: S, channels: 3 } }).webp({ quality: q, effort: 6 }).toBuffer();
  return { color: await enc(out.color, 84), orm: await enc(out.orm, 85), normal: await enc(out.normal, 82) };
}

/** 0..1: how much a texel is dyed cloth (takes the character's tint) rather than leather, metal or trim. */
function tintMask(set, r, g, b) {
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, s = max === min ? 0 : (max - min) / (1 - Math.abs(2 * l - 1));
  let h = 0;
  if (max !== min) h = max === r ? ((g - b) / (max - min) + 6) % 6 : max === g ? (b - r) / (max - min) + 2 : (r - g) / (max - min) + 4;
  h *= 60;
  const band = (v, a, b2, soft) => Math.min(1, Math.max(0, Math.min((v - a) / soft + 1, (b2 - v) / soft + 1)));
  if (set === 'Ranger') return band(h, 75, 165, 20) * band(s, 0.22, 1, 0.1);
  // Peasant cloth: the pale linen and the muted greys; the saturated browns are leather.
  return Math.max(band(s, 0, 0.18, 0.08) * band(l, 0.32, 1, 0.08), band(h, 200, 300, 25) * band(s, 0.05, 1, 0.05));
}
