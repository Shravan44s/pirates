// Reading glTF / GLB source files as plain numbers, and their skeletons. Used by build-characters.mjs.
// (Adapted from the owner's Shift-back build-hero-io.mjs.)
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';

const ARRAYS = { 5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array };
const GETTERS = { 5120: 'getInt8', 5121: 'getUint8', 5122: 'getInt16', 5123: 'getUint16', 5125: 'getUint32', 5126: 'getFloat32' };
const LIMITS = { 5120: 127, 5121: 255, 5122: 32767, 5123: 65535 };
const SIZES = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };

/** Loads a .gltf (external buffers) or .glb. `acc(i)` returns an accessor as plain numbers; `image(i)` an image's bytes. */
export function readGltf(file) {
  let json, bins;
  if (file.endsWith('.glb')) {
    const buf = fs.readFileSync(file), len = buf.readUInt32LE(12);
    json = JSON.parse(buf.subarray(20, 20 + len).toString('utf8'));
    const binStart = 20 + len + 8;
    bins = [buf.subarray(binStart, binStart + buf.readUInt32LE(20 + len))];
  } else {
    json = JSON.parse(fs.readFileSync(file, 'utf8'));
    bins = json.buffers.map((b) => fs.readFileSync(path.join(path.dirname(file), decodeURIComponent(b.uri))));
  }
  const acc = (i) => {
    const a = json.accessors[i], n = SIZES[a.type], size = ARRAYS[a.componentType].BYTES_PER_ELEMENT;
    const view = json.bufferViews[a.bufferView], bin = bins[view.buffer], stride = view.byteStride || size * n;
    const dv = new DataView(bin.buffer, bin.byteOffset + (view.byteOffset || 0) + (a.byteOffset || 0));
    const get = GETTERS[a.componentType], k = a.normalized ? LIMITS[a.componentType] : 1, data = new Float64Array(a.count * n);
    for (let e = 0; e < a.count; e++) for (let c = 0; c < n; c++) data[e * n + c] = dv[get](e * stride + c * size, true) / k;
    return { data, n, count: a.count };
  };
  const image = (i) => {
    const im = json.images[i];
    if (im.uri) return fs.readFileSync(path.join(path.dirname(file), decodeURIComponent(im.uri)));
    const v = json.bufferViews[im.bufferView];
    return bins[v.buffer].subarray(v.byteOffset || 0, (v.byteOffset || 0) + v.byteLength);
  };
  return { json, acc, image, file };
}

/** The skeleton of the first skin, parents first, with rest transforms in world space (`p`, `q`) and local space (`t`, `r`). */
export function readRig(g) {
  const { nodes, skins } = g.json, parentOf = {};
  nodes.forEach((n, i) => (n.children ?? []).forEach((c) => (parentOf[c] = i)));
  const skin = new Set(skins[0].joints), order = [], byNode = {};
  const visit = (i) => {
    if (byNode[i]) return byNode[i];
    const parent = skin.has(parentOf[i]) ? visit(parentOf[i]) : null, n = nodes[i];
    const b = { name: n.name, node: i, parent, t: new THREE.Vector3(...(n.translation ?? [0, 0, 0])), r: new THREE.Quaternion(...(n.rotation ?? [0, 0, 0, 1])) };
    b.q = parent ? parent.q.clone().multiply(b.r) : b.r.clone();
    b.p = parent ? b.t.clone().applyQuaternion(parent.q).add(parent.p) : b.t.clone();
    order.push(b);
    return (byNode[i] = b);
  };
  skins[0].joints.forEach(visit);
  return { bones: order, by: Object.fromEntries(order.map((b) => [b.name, b])), joints: skins[0].joints.map((j) => byNode[j]) };
}
