/**
 * Floating loot crates and barrels left by a sunk ship. They bob on the waves and drift; sail through one to collect
 * it. Instanced (one draw call for all of them).
 */
import * as THREE from 'three/webgpu';
import { Rng } from '../core/math';
import type { OceanAPI } from '../core/types';
import type { LootKind } from '../story/data';
import { Parts } from './geo';
import { woodMaterial } from './materials';

interface Crate { alive: boolean; pos: THREE.Vector3; vel: THREE.Vector3; spin: number; phase: number; kind: LootKind; amount: number; life: number }

const MAX = 48;
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _s = new THREE.Vector3(1, 1, 1);
const _p = new THREE.Vector3();

export class LootField {
  private crates: Crate[] = [];
  private readonly mesh: THREE.InstancedMesh;
  private readonly rng = new Rng('loot');
  private t = 0;

  constructor(scene: THREE.Scene, private ocean: OceanAPI) {
    const P = new Parts();
    const wood = { color: 0x8a6440, rough: 0.8, grain: 1 };
    const band = { color: 0x2a2624, rough: 0.5, metal: 0.6, grain: 0 };
    P.box(0, 0, 0, 0.9, 0.7, 0.7, wood);
    P.box(0, 0.36, 0, 0.92, 0.06, 0.72, band);
    P.box(0.32, 0, 0, 0.06, 0.72, 0.72, band);
    P.box(-0.32, 0, 0, 0.06, 0.72, 0.72, band);
    P.box(0, 0.4, 0, 0.2, 0.06, 0.2, { color: 0xc9a23a, rough: 0.3, metal: 1, grain: 0 });
    this.mesh = new THREE.InstancedMesh(P.build(), woodMaterial('merchant'), MAX);
    this.mesh.count = 0;
    this.mesh.castShadow = true;
    this.mesh.frustumCulled = false;
    this.mesh.userData = { brace: 0, boom: 0, fall: new THREE.Vector3() };
    for (let i = 0; i < MAX; i++) this.crates.push({ alive: false, pos: new THREE.Vector3(), vel: new THREE.Vector3(), spin: 0, phase: 0, kind: 'coins', amount: 0, life: 0 });
    scene.add(this.mesh);
  }

  /** Scatter `count` crates around a point. */
  spill(at: THREE.Vector3, count: number, level: number) {
    const kinds: [LootKind, number][] = [['coins', 0.5], ['goldbar', 0.2], ['jewelry', 0.14], ['gem', 0.1], ['diamond', 0.04 + level * 0.01], ['relic', 0.01]];
    for (let i = 0; i < count; i++) {
      const c = this.crates.find((k) => !k.alive);
      if (!c) return;
      let r = this.rng.next(), kind: LootKind = 'coins';
      for (const [k, w] of kinds) { if (r < w) { kind = k; break; } r -= w; }
      const a = this.rng.next() * Math.PI * 2, d = 3 + this.rng.next() * 12;
      c.alive = true;
      c.pos.set(at.x + Math.sin(a) * d, 0, at.z + Math.cos(a) * d);
      c.vel.set(Math.sin(a) * 0.6, 0, Math.cos(a) * 0.6);
      c.spin = this.rng.range(-0.3, 0.3);
      c.phase = this.rng.next() * 10;
      c.kind = kind;
      c.amount = kind === 'coins' ? this.rng.int(1, 3) + level : 1;
      c.life = 150;
    }
  }

  /** Collect crates within `radius` of a point; returns what was picked up. */
  collect(at: THREE.Vector3, radius: number, out: { kind: LootKind; amount: number; pos: THREE.Vector3 }[]) {
    const r2 = radius * radius;
    for (const c of this.crates) {
      if (!c.alive) continue;
      const dx = c.pos.x - at.x, dz = c.pos.z - at.z;
      if (dx * dx + dz * dz < r2) { c.alive = false; out.push({ kind: c.kind, amount: c.amount, pos: c.pos.clone() }); }
    }
    return out;
  }

  fixed(dt: number) {
    for (const c of this.crates) {
      if (!c.alive) continue;
      c.life -= dt;
      if (c.life <= 0) { c.alive = false; continue; }
      c.vel.multiplyScalar(1 - dt * 0.3);
      c.pos.addScaledVector(c.vel, dt);
    }
  }

  update(dt: number) {
    this.t += dt;
    let n = 0;
    for (const c of this.crates) {
      if (!c.alive) continue;
      const s = this.ocean.sample(c.pos.x, c.pos.z);
      _p.set(c.pos.x, s.height + 0.05 + Math.sin(this.t * 1.7 + c.phase) * 0.06, c.pos.z);
      _e.set(s.normal.z * 0.8 + Math.sin(this.t + c.phase) * 0.1, c.phase + this.t * c.spin, -s.normal.x * 0.8);
      _m.compose(_p, _q.setFromEuler(_e), _s);
      this.mesh.setMatrixAt(n++, _m);
    }
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  get count() { return this.crates.reduce((a, c) => a + (c.alive ? 1 : 0), 0); }

  dispose() { this.mesh.removeFromParent(); this.mesh.dispose(); }
}
