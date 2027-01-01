/**
 * Builders for the big set pieces and clue landmarks: Fort Sovereign's fortress and shore batteries, towers and the
 * lighthouse, the broken statue, the skull rock, the jungle temple and its ruins, the stone ring, the sea arch,
 * steam vents and the lava lake. Each runs inside a PropBatch frame at the prop's ground point (local +Z = front).
 */
import * as THREE from 'three/webgpu';
import { Noise } from './noise';
import { barrel, hut, type BuildCtx } from './props-build';

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const MOSS: [number, number, number] = [0.78, 0.9, 0.7];

/** Crenellated wall from a to b (local), standing on the ground, `h` tall, `t` thick. */
function wall(c: BuildCtx, ax: number, az: number, bx: number, bz: number, h: number, t: number) {
  const { b } = c;
  const len = Math.hypot(bx - ax, bz - az), yaw = Math.atan2(bx - ax, bz - az);
  const mx = (ax + bx) / 2, mz = (az + bz) / 2;
  let lo = Infinity;
  for (let k = 0; k <= 8; k++) lo = Math.min(lo, c.groundAt(ax + ((bx - ax) * k) / 8, az + ((bz - az) * k) / 8));
  const base = lo - c.y0 - 1.5;
  b.at(mx, 0, mz, yaw, () => {
    b.box('stone', 0, (base + h) / 2, 0, t, h - base, len, { collide: true, uv: 1 });
    // Walkway lip and merlons along the outer edge.
    b.box('stone', 0, h + 0.15, 0, t + 0.5, 0.3, len + 0.2, { uv: 1 });
    for (let z = -len / 2 + 0.8; z < len / 2 - 0.5; z += 2.2) b.box('stone', t / 2 - 0.35, h + 1.0, z, 0.7, 1.4, 1.2, { uv: 1 });
  });
}

function roundTower(c: BuildCtx, x: number, z: number, r: number, h: number, ruined = false) {
  const { b } = c;
  const base = c.groundAt(x, z) - c.y0 - 2;
  b.cyl('stone', x, base, z, h - base, r * 1.08, r, 16, { collide: true, uv: 3 });
  if (ruined) return;
  b.cyl('stone', x, h, z, 0.5, r + 0.35, r + 0.35, 16, { uv: 3 });
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2;
    b.box('stone', x + Math.cos(a) * (r + 0.05), h + 1.2, z + Math.sin(a) * (r + 0.05), 0.7, 1.4, 1.3, { rotY: -a, uv: 1 });
  }
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + 0.4;
    c.b.tint([0.1, 0.09, 0.08], () => b.box('stone', x + Math.cos(a) * (r + 0.02), h * 0.6, z + Math.sin(a) * (r + 0.02), 0.25, 1.2, 0.5, { rotY: -a }));
  }
}

export function cannon(c: BuildCtx, x: number, y: number, z: number, yaw: number) {
  const { b } = c;
  b.at(x, y, z, yaw, () => {
    b.box('wood', 0, 0.35, 0, 1.0, 0.45, 1.8);
    for (const s of [-0.55, 0.55]) for (const zz of [-0.6, 0.6]) b.get('wood').tube([V(s - 0.06, 0.28, zz), V(s + 0.06, 0.28, zz)], [0.28, 0.28], 8, 1, 1, () => 0, true);
    b.get('metal').tube([V(0, 0.75, -0.9), V(0, 0.78, 0.2), V(0, 0.82, 1.6), V(0, 0.82, 1.75)], [0.3, 0.27, 0.18, 0.22], 10, 1, 1, () => 0, true);
  });
}

/** Fort Sovereign: curtain walls with a gatehouse on the front, round corner towers, keep, barracks, flag. */
export function fortress(c: BuildCtx) {
  const { b } = c;
  const S = 38, h = 9, t = 3;
  const gate = 4;
  wall(c, -S, S, -gate, S, h, t);
  wall(c, gate, S, S, S, h, t);
  wall(c, S, S, S, -S, h, t);
  wall(c, S, -S, -S, -S, h, t);
  wall(c, -S, -S, -S, S, h, t);
  for (const [x, z] of [[-S, -S], [S, -S], [-S, S], [S, S]]) roundTower(c, x, z, 5.5, 13);
  // Gatehouse: two towers and a lintel with a portcullis.
  for (const x of [-gate - 2.5, gate + 2.5]) roundTower(c, x, S + 1, 3.2, 12);
  b.box('stone', 0, 10, S + 1, gate * 2 + 4, 3, 4, { uv: 1 });
  b.tint([0.5, 0.5, 0.5], () => { for (let x = -gate + 0.5; x < gate; x += 0.8) b.box('metal', x, 7.5, S + 2.2, 0.12, 3.5, 0.12); });
  b.box('metal', 0, 9, S + 2.2, gate * 2, 0.12, 0.12);
  // Keep.
  const kz = -12;
  const kb = c.groundAt(0, kz) - c.y0 - 1;
  b.box('stone', 0, (kb + 15) / 2, kz, 20, 15 - kb, 16, { collide: true, uv: 1 });
  for (let x = -9; x <= 9; x += 2.25) { b.box('stone', x, 16, kz + 8, 1, 1.6, 0.8, { uv: 1 }); b.box('stone', x, 16, kz - 8, 1, 1.6, 0.8, { uv: 1 }); }
  for (let z = -7; z <= 7; z += 2.3) { b.box('stone', 10, 16, kz + z, 0.8, 1.6, 1, { uv: 1 }); b.box('stone', -10, 16, kz + z, 0.8, 1.6, 1, { uv: 1 }); }
  b.box('stone', 0, 15.2, kz, 20.4, 0.4, 16.4, { uv: 1 });
  for (const x of [-5, 0, 5]) for (const y of [5, 10]) b.tint([0.1, 0.09, 0.08], () => b.box('stone', x, y, kz + 8.05, 0.8, 1.6, 0.1));
  b.tint([0.2, 0.15, 0.1], () => b.box('wood', 0, c.groundAt(0, kz + 8) - c.y0 + 1.6, kz + 8.1, 2.4, 3.2, 0.2));
  // Flag of the Armada.
  b.cyl('wood', 0, 15, kz, 9, 0.12, 0.08, 6);
  b.tint([0.75, 0.1, 0.1], () => {
    const g = b.get('cloth');
    g.quad4([V(0, 20.5, kz), V(0, 20.5, kz + 4.5), V(0, 23.5, kz + 4.6), V(0, 23.5, kz)], V(1, 0, 0), [0, 0, 1, 1]);
  });
  // Barracks along the west wall, with tiled roofs.
  for (const z of [-24, 8]) {
    const bb = c.groundAt(-26, z) - c.y0;
    b.tint([0.95, 0.9, 0.82], () => b.box('plaster', -26, bb + 2, z, 14, 4.5, 9, { collide: true }));
    b.at(-26, bb + 4.2, z, Math.PI / 2, () => b.gable('tile', 0, 0, 0, 9, 14, 2.2, 0.4, 0.2));
  }
  // Wall-top cannons looking out over every face.
  for (const [x, z, yaw] of [[-18, S, 0], [18, S, 0], [S, 14, Math.PI / 2], [S, -14, Math.PI / 2], [-S, -14, -Math.PI / 2], [0, -S, Math.PI]] as const) {
    cannon(c, x * 0.97, h + 0.3, z * 0.97, yaw);
  }
  // Ramp / stairs up to the wall walk inside.
  for (let i = 0; i < 12; i++) b.box('stone', -S + 4, 0.75 * i - 0.2, S - 6 - i * 0.9, 3, 0.8, 1.2, { collide: true, uv: 1 });
  for (let i = 0; i < 6; i++) barrel(c, 10 + (i % 3) * 0.95, c.groundAt(10, 20) - c.y0, 20 + Math.floor(i / 3) * 0.95, false);
  b.clear(0, 0, S + 8);
}

/** Shore battery: a curved stone parapet with three guns looking out to sea (+Z). */
export function battery(c: BuildCtx) {
  const { b } = c;
  const R = 9;
  for (let i = -5; i <= 5; i++) {
    const a = (i / 5) * 0.9;
    const x = Math.sin(a) * R, z = Math.cos(a) * R - R + 4;
    const g = c.groundAt(x, z) - c.y0;
    b.box('stone', x, g + 0.6, z, 1.9, 2.2, 1.6, { rotY: a, collide: true, uv: 1 });
    if (i % 2 === 0) b.box('stone', x, g + 2.0, z, 1.0, 0.8, 1.6, { rotY: a, uv: 1 });
  }
  for (const a of [-0.55, 0, 0.55]) cannon(c, Math.sin(a) * (R - 3), c.groundAt(0, 0) - c.y0 + 0.1, Math.cos(a) * (R - 3) - R + 4 - 0.5, a);
  for (let i = 0; i < 4; i++) barrel(c, -3 + i * 1.0, c.groundAt(0, -4) - c.y0, -4, false);
  b.cyl('wood', 4, c.groundAt(4, -3) - c.y0, -3, 7, 0.09, 0.07, 6);
  b.tint([0.75, 0.1, 0.1], () => b.get('cloth').quad4([V(4, 5.2, -3), V(4, 5.2, -0.2), V(4, 6.9, -0.2), V(4, 6.9, -3)], V(1, 0, 0), [0, 0, 1, 1]));
  b.clear(0, 0, 9);
}

/** Towers: v1 wooden lookout on stilts, v2 square stone watchtower, v3 ruined stone tower. */
export function tower(c: BuildCtx) {
  const { b } = c;
  if (c.v === 1) {
    const H = 11, s = 2.2;
    for (const [x, z] of [[-s, -s], [s, -s], [-s, s], [s, s]]) {
      const g = c.groundAt(x, z) - c.y0;
      b.beam('wood', V(x, g - 0.5, z), V(x * 0.7, H + 1.6, z * 0.7), 0.16, 6);
    }
    for (let y = 2; y < H; y += 3) {
      const k = 1 - (y / H) * 0.3;
      b.beam('wood', V(-s * k, y, -s * k), V(s * k, y + 2.5, -s * k), 0.07, 4);
      b.beam('wood', V(s * k, y, s * k), V(-s * k, y + 2.5, s * k), 0.07, 4);
      b.beam('wood', V(-s * k, y, s * k), V(-s * k, y + 2.5, -s * k), 0.07, 4);
      b.beam('wood', V(s * k, y, -s * k), V(s * k, y + 2.5, s * k), 0.07, 4);
    }
    b.box('wood', 0, H, 0, 4.4, 0.2, 4.4);
    for (const [x, z, r] of [[0, 2.1, 0], [0, -2.1, 0], [2.1, 0, Math.PI / 2], [-2.1, 0, Math.PI / 2]] as const) b.box('wood', x, H + 0.55, z, 4.2, 0.9, 0.1, { rotY: r });
    b.at(0, H + 2.6, 0, 0, () => b.gable('thatch', 0, 0, 0, 4.6, 4.6, 1.6, 0.4, 0.25));
    for (let y = 0.5; y < H; y += 0.5) b.box('wood', 0, y, 2.6, 0.7, 0.05, 0.08);
    b.collider(0, H / 2, 0, 4.5, H, 4.5);
    b.clear(0, 0, 4);
    return;
  }
  const ruined = c.v === 3;
  const W = 4.2, H = ruined ? 9 : 15;
  const base = Math.min(c.groundAt(-W, -W), c.groundAt(W, W), c.groundAt(-W, W), c.groundAt(W, -W)) - c.y0 - 1.2;
  b.tint(ruined ? MOSS : [1, 1, 1], () => {
    if (ruined) {
      b.box('stone', 0, (base + H) / 2, -W + 0.6, W * 2, H - base, 1.2, { collide: true, uv: 1 });
      b.box('stone', -W + 0.6, (base + H * 0.75) / 2, 0, 1.2, H * 0.75 - base, W * 2, { collide: true, uv: 1 });
      b.box('stone', W - 0.6, (base + H * 0.5) / 2, 0, 1.2, H * 0.5 - base, W * 2, { collide: true, uv: 1 });
      b.box('stone', 0, (base + 3) / 2, W - 0.6, W * 2, 3 - base, 1.2, { collide: true, uv: 1 });
      for (let i = 0; i < 9; i++) b.box('stone', c.rng.range(-6, 6), 0.3, c.rng.range(3, 8), c.rng.range(0.6, 1.4), 0.6, c.rng.range(0.6, 1.2), { rotY: c.rng.next() * 3 });
    } else {
      b.box('stone', 0, (base + H) / 2, 0, W * 2, H - base, W * 2, { collide: true, uv: 1 });
      b.box('stone', 0, H + 0.2, 0, W * 2 + 0.8, 0.4, W * 2 + 0.8, { uv: 1 });
      for (let i = -3; i <= 3; i += 2) for (const s of [-1, 1]) {
        b.box('stone', i * 1.2, H + 1.1, s * (W + 0.2), 1, 1.4, 0.6, { uv: 1 });
        b.box('stone', s * (W + 0.2), H + 1.1, i * 1.2, 0.6, 1.4, 1, { uv: 1 });
      }
      for (const y of [4, 8, 12]) b.tint([0.1, 0.09, 0.08], () => b.box('stone', 0, y, W + 0.02, 0.5, 1.4, 0.1));
      b.tint([0.2, 0.15, 0.1], () => b.box('wood', 0, c.groundAt(0, W) - c.y0 + 1.3, W + 0.05, 1.6, 2.6, 0.15));
      b.tint([1, 0.8, 0.5], () => b.box('glow', 0, H + 0.7, 0, 0.8, 0.8, 0.8));
    }
  });
  b.clear(0, 0, W + 3);
}

/** Lighthouse on the point: tapering white-washed stone tower, gallery, lantern room. */
export function lighthouse(c: BuildCtx) {
  const { b } = c;
  const H = 20;
  const base = c.groundAt(0, 0) - c.y0 - 2;
  b.tint([1.25, 1.22, 1.15], () => b.get('plaster').tube([V(0, base, 0), V(0, H * 0.5, 0), V(0, H, 0)], [3.6, 3.0, 2.4], 16, 6, 0.3, () => 0, false));
  b.colliders.push({ ...b.world(0, H / 2, 0), hx: 3.2, hy: H / 2, hz: 3.2, yaw: 0 });
  for (let i = 0; i < 3; i++) b.tint([0.7, 0.15, 0.12], () => b.get('plaster').tube([V(0, 5 + i * 5, 0), V(0, 6.2 + i * 5, 0)], [3.2 - i * 0.28, 3.1 - i * 0.28], 16, 6, 0.3, () => 0, false));
  b.cyl('stone', 0, H, 0, 0.4, 3.4, 3.4, 16, { uv: 3 });
  for (let i = 0; i < 16; i++) { const a = (i / 16) * Math.PI * 2; b.cyl('metal', Math.cos(a) * 3.2, H + 0.4, Math.sin(a) * 3.2, 1.1, 0.04, 0.04, 4, { cap: false }); }
  b.get('metal').tube([V(0, H + 1.5, 0), V(0, H + 1.55, 0)], [3.25, 3.25], 16, 1, 1, () => 0, false);
  b.tint([1, 0.9, 0.6], () => b.cyl('glow', 0, H + 0.4, 0, 2.6, 1.6, 1.6, 10));
  b.cyl('metal', 0, H + 3, 0, 1.6, 1.9, 0.2, 10);
  b.tint([0.2, 0.15, 0.1], () => b.box('wood', 0, c.groundAt(0, 3.5) - c.y0 + 1.2, 3.45, 1.4, 2.4, 0.2));
  // Keeper's cottage.
  b.at(6, 0, -5, 0.3, () => hut({ ...c }, 0.4));
  b.clear(0, 0, 8);
}

/** Broken statue: a pointing figure on a plinth, head fallen. v2/v3 are the mossy jungle idols. */
export function statue(c: BuildCtx) {
  const { b } = c;
  const mossy = c.v >= 2;
  const k = c.v === 3 ? 0.8 : 1;
  const col: [number, number, number] = mossy ? [0.75, 0.85, 0.65] : [1.25, 1.2, 1.1];
  const base = c.groundAt(0, 0) - c.y0 - 0.8;
  b.tint(col, () => {
    b.box('rock', 0, base + 1.4, 0, 3.4 * k, 2.8 + 0.8, 3.4 * k, { collide: true });
    b.box('rock', 0, base + 3.0, 0, 3.8 * k, 0.4, 3.8 * k);
    const g = b.get('rock'), y = base + 3.2;
    const s = 1.6 * k;
    g.tube([V(-0.45 * s, y, 0), V(-0.5 * s, y + 1.2 * s, 0.05 * s), V(-0.42 * s, y + 2.4 * s, 0)], [0.32 * s, 0.3 * s, 0.34 * s], 8, 1, 0.5, () => 0, false);
    g.tube([V(0.45 * s, y, 0.2 * s), V(0.5 * s, y + 1.2 * s, 0.1 * s), V(0.42 * s, y + 2.4 * s, 0)], [0.32 * s, 0.3 * s, 0.34 * s], 8, 1, 0.5, () => 0, false);
    g.tube([V(0, y + 2.3 * s, 0), V(0, y + 3.2 * s, 0.05 * s), V(0, y + 4.0 * s, 0)], [0.75 * s, 0.68 * s, 0.82 * s], 10, 1, 0.5, () => 0, true);
    // The pointing arm (the clue: "where the statue points") and the stump of the other.
    g.tube([V(0.8 * s, y + 3.8 * s, 0), V(1.3 * s, y + 4.3 * s, 0.9 * s), V(1.5 * s, y + 4.7 * s, 2.0 * s)], [0.24 * s, 0.2 * s, 0.16 * s], 7, 1, 0.5, () => 0, true);
    g.tube([V(-0.8 * s, y + 3.8 * s, 0), V(-1.1 * s, y + 3.3 * s, 0.1 * s)], [0.24 * s, 0.21 * s], 7, 1, 0.5, () => 0, true);
    g.tube([V(0, y + 4.0 * s, 0), V(0, y + 4.35 * s, 0)], [0.25 * s, 0.22 * s], 7, 1, 0.5, () => 0, true);
    // Fallen head, on its side in front of the plinth.
    const head = new THREE.SphereGeometry(0.55 * s, 12, 8);
    const p = head.attributes.position, n = head.attributes.normal, hb = g.count;
    for (let i = 0; i < p.count; i++) g.vert(2.6 * k + p.getX(i) * 0.9, c.groundAt(2.6 * k, 1.5) - c.y0 + 0.4 * s + p.getY(i) * 1.1, 1.5 + p.getZ(i), n.getX(i), n.getY(i), n.getZ(i), 0, 0);
    const idx = head.index!;
    for (let i = 0; i < idx.count; i += 3) g.tri(hb + idx.getX(i), hb + idx.getX(i + 1), hb + idx.getX(i + 2));
    head.dispose();
  });
  b.clear(0, 0, 4);
}

/** The skull rock: a weathered boulder with eye sockets, a nose hole and a row of teeth, facing +Z. */
export function skullRock(c: BuildCtx) {
  const { b } = c;
  const S = c.v === 1 ? 5.5 : 4.5;
  const col: [number, number, number] = c.v === 1 ? [0.55, 0.52, 0.5] : [1.2, 1.15, 1.05];
  const geo = new THREE.SphereGeometry(1, 56, 40);
  const p = geo.attributes.position;
  const nz = new Noise(77);
  const eyes = [V(-0.38, 0.12, 0.92).normalize(), V(0.38, 0.12, 0.92).normalize()];
  const nose = V(0, -0.22, 1).normalize();
  const dark = new Float32Array(p.count);
  const v = V(0, 0, 0);
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const d0 = v.clone();
    let r = 1 + 0.06 * nz.fbm(v.x * 2 + 3, v.y * 2 + v.z * 1.5, 3);
    // Cranium wide and tall at the back, narrower jaw at the front-bottom.
    const sx = 1.0 - Math.max(0, -v.y) * 0.25 * Math.max(0, v.z), sy = v.y > 0 ? 1.05 : 0.85;
    for (const e of eyes) {
      const a = Math.acos(Math.min(1, d0.dot(e)));
      const k = Math.exp(-(a * a) / 0.028);
      r -= 0.32 * k;
      dark[i] = Math.max(dark[i], k);
    }
    const an = Math.acos(Math.min(1, d0.dot(nose)));
    const kn = Math.exp(-(an * an) / 0.008);
    r -= 0.2 * kn;
    dark[i] = Math.max(dark[i], kn);
    // Teeth: a ridge of bumps across the mouth line, dark gaps between.
    if (v.z > 0.55 && v.y < -0.35 && v.y > -0.62) {
      const tooth = Math.cos(v.x * 30) * 0.5 + 0.5;
      r += 0.05 * tooth - 0.03;
      dark[i] = Math.max(dark[i], (1 - tooth) * 0.7);
    }
    if (v.y < -0.75) r *= 0.9;
    p.setXYZ(i, v.x * r * sx * S, v.y * r * sy * S * 0.95 + S * 0.55, v.z * r * S * 1.05);
  }
  geo.computeVertexNormals();
  const g = b.get('rock'), n = geo.attributes.normal, base = g.count;
  for (let i = 0; i < p.count; i++) {
    const k = 1 - dark[i] * 0.85;
    g.color = [col[0] * k, col[1] * k, col[2] * k];
    g.vert(p.getX(i), p.getY(i) - S * 0.35, p.getZ(i), n.getX(i), n.getY(i), n.getZ(i), 0, 0);
  }
  const idx = geo.index!;
  for (let i = 0; i < idx.count; i += 3) g.tri(base + idx.getX(i), base + idx.getX(i + 1), base + idx.getX(i + 2));
  geo.dispose();
  b.colliders.push({ ...b.world(0, S * 0.5, 0), hx: S * 0.8, hy: S * 0.8, hz: S * 0.8, yaw: b.heading });
  b.clear(0, 0, S + 2);
}

/** Overgrown step temple: five tiers, a stair up the front, a shrine with columns on top. */
export function temple(c: BuildCtx) {
  const { b } = c;
  const base = c.groundAt(0, 0) - c.y0 - 1.5;
  const top = 4 + 4 * 3.2;
  b.tint(MOSS, () => {
    let y = base;
    for (let i = 0; i < 5; i++) {
      const w = 30 - i * 5, h = i === 0 ? 4 - base : 3.2;
      b.box('stone', 0, y + h / 2, 0, w, h, w, { collide: true, uv: 1 });
      y += h;
    }
    for (let i = 0; i < 26; i++) b.box('stone', 0, base + (i + 0.5) * ((top - base) / 26), 15 - i * 0.5, 5, (top - base) / 26, 0.55, { collide: true, uv: 1 });
    // Shrine.
    for (const [x, z] of [[-3, -3], [3, -3], [-3, 3], [3, 3], [-3, 0], [3, 0]]) b.cyl('stone', x, top, z, 4, 0.45, 0.4, 10, { collide: true, uv: 2 });
    b.box('stone', 0, top + 4.4, 0, 8.4, 0.9, 8.4, { uv: 1 });
    b.box('stone', 0, top + 5.2, 0, 6.5, 0.7, 6.5, { uv: 1 });
    b.box('stone', 0, top + 1.0, -2, 2.2, 2.0, 1.2, { uv: 1 });
  });
  b.tint([1, 0.7, 0.35], () => b.box('glow', 0, top + 2.1, -1.35, 0.5, 0.3, 0.1));
  b.clear(0, 0, 20);
}

export function ruinWall(c: BuildCtx) {
  const { b, rng } = c;
  b.tint(MOSS, () => {
    for (let i = 0; i < 6; i++) {
      const h = rng.range(1.2, 4.5);
      const g = c.groundAt(i * 2.2 - 6, 0) - c.y0 - 0.5;
      b.box('stone', i * 2.2 - 6, g + h / 2, 0, 2.2, h, 1.2, { collide: true, uv: 1 });
    }
    for (let i = 0; i < 5; i++) b.box('stone', rng.range(-6, 6), c.groundAt(0, 2) - c.y0 + 0.25, rng.range(1.2, 3), 0.9, 0.5, 0.7, { rotY: rng.next() * 3 });
  });
  b.clear(0, 0, 7);
}

/** Ring of standing stones with a few lintels and a flat altar stone. */
export function stoneRing(c: BuildCtx) {
  const { b, rng } = c;
  const R = 11;
  b.tint([0.8, 0.8, 0.78], () => {
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const x = Math.cos(a) * R, z = Math.sin(a) * R, g = c.groundAt(x, z) - c.y0 - 0.6;
      const h = rng.range(3.4, 4.6);
      b.box('rock', x, g + h / 2, z, 1.4, h, 0.9, { rotY: -a + Math.PI / 2 + rng.range(-0.1, 0.1), collide: true });
      if (i % 3 === 0) {
        const a2 = ((i + 1) / 12) * Math.PI * 2, mx = (Math.cos(a) + Math.cos(a2)) / 2 * R, mz = (Math.sin(a) + Math.sin(a2)) / 2 * R;
        b.box('rock', mx, g + h + 0.35, mz, 1.0, 0.7, R * 0.6, { rotY: -(a + a2) / 2 });
      }
    }
    b.box('rock', 0, c.groundAt(0, 0) - c.y0 + 0.4, 0, 3.0, 0.8, 1.8, { collide: true });
  });
  b.clear(0, 0, R + 2);
}

/** A sea arch: two rock legs standing in the water with a span across. */
export function rockArch(c: BuildCtx) {
  const { b } = c;
  const g = b.get('rock');
  const nz = new Noise(5);
  const part = (pts: THREE.Vector3[], r: number) => {
    const geo = new THREE.IcosahedronGeometry(1, 3);
    const p = geo.attributes.position;
    const v = V(0, 0, 0);
    for (let s = 0; s < pts.length; s++) {
      const base = g.count;
      for (let i = 0; i < p.count; i++) {
        v.fromBufferAttribute(p, i);
        const k = r * (1 + 0.25 * nz.fbm(v.x * 2 + s, v.y * 2 + v.z, 3));
        g.vert(pts[s].x + v.x * k, pts[s].y + v.y * k * 1.2, pts[s].z + v.z * k, v.x, v.y, v.z, 0, 0);
      }
      for (let i = 0; i < p.count; i += 3) g.tri(base + i, base + i + 1, base + i + 2);
    }
    geo.dispose();
  };
  b.tint([0.85, 0.82, 0.78], () => {
    part([V(-9, -6, 0), V(-9, 0, 0), V(-8.5, 6, 0), V(-6, 10, 0)], 4.2);
    part([V(9, -6, 0), V(9, 0, 0), V(8.5, 6, 0), V(6, 10, 0)], 4.2);
    part([V(-3, 12, 0), V(0, 12.5, 0), V(3, 12, 0)], 3.4);
  });
  for (const x of [-9, 9]) b.colliders.push({ ...b.world(x, 2, 0), hx: 4, hy: 10, hz: 4, yaw: b.heading });
}

/** Steam vent: a crusted mound with a glowing crack and a rising plume. */
export function steamVent(c: BuildCtx) {
  const { b } = c;
  b.tint([0.55, 0.5, 0.45], () => {
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2;
      b.box('rock', Math.cos(a) * 1.3, 0.2, Math.sin(a) * 1.3, 1.2, 0.8, 0.9, { rotY: a });
    }
  });
  b.box('ember', 0, 0.05, 0, 1.3, 0.15, 1.3);
  const g = b.get('steam');
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI;
    const dx = Math.cos(a) * 2.2, dz = Math.sin(a) * 2.2;
    g.quad4([V(-dx, 0.2, -dz), V(dx, 0.2, dz), V(dx * 2.2, 14, dz * 2.2), V(-dx * 2.2, 14, -dz * 2.2)], V(0, 1, 0), [0, 0, 1, 1]);
  }
  b.clear(0, 0, 3);
}

/** Lava lake filling the crater floor (a disc a little above the lowest ground). */
export function lavaPool(c: BuildCtx) {
  const g = c.b.get('lava');
  const R = c.size, seg = 40;
  let lo = Infinity;
  for (let i = 0; i < seg; i++) lo = Math.min(lo, c.groundAt(Math.cos((i / seg) * 6.28) * R * 0.35, Math.sin((i / seg) * 6.28) * R * 0.35));
  const y = lo - c.y0 + 1.2;
  const centre = g.vert(0, y, 0, 0, 1, 0, 0.5, 0.5);
  for (let i = 0; i <= seg; i++) {
    const a = (i / seg) * Math.PI * 2;
    g.vert(Math.cos(a) * R, y, Math.sin(a) * R, 0, 1, 0, 0.5 + Math.cos(a) * 0.5, 0.5 + Math.sin(a) * 0.5);
  }
  for (let i = 0; i < seg; i++) g.tri(centre, centre + 2 + i, centre + 1 + i);
  const s = c.b.get('steam');
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI;
    const dx = Math.cos(a) * R * 0.6, dz = Math.sin(a) * R * 0.6;
    s.quad4([V(-dx, y, -dz), V(dx, y, dz), V(dx * 1.5, y + 45, dz * 1.5), V(-dx * 1.5, y + 45, -dz * 1.5)], V(0, 1, 0), [0, 0, 1, 1]);
  }
}

/** House on piles over the water's edge with a plank walkway to the shore (-Z). */
export function stiltHouse(c: BuildCtx) {
  hut(c, Math.max(2.2, 2.4 - (c.groundAt(0, 0) - c.y0)));
  const { b } = c;
  for (let z = -8; z < -2; z += 0.5) b.box('wood', 0, 2.1, z, 1.4, 0.08, 0.4);
  for (let z = -8; z < -2; z += 2.5) for (const x of [-0.7, 0.7]) b.cyl('wood', x, c.groundAt(x, z) - c.y0 - 0.5, z, 2.6 - (c.groundAt(x, z) - c.y0) + 0.5, 0.08, 0.08, 5);
  b.box('wood', 0, 2.05, -5, 1.4, 0.1, 6, { collide: true });
}
