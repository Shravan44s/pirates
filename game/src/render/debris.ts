/**
 * Solid flying bits (wood splinters, dirt clods, gold coins): a pooled InstancedMesh per material, CPU physics with
 * gravity, tumbling, and a bounce or float when they reach the floor height. Lit by the scene like everything else.
 */
import * as THREE from 'three/webgpu';

export interface DebrisSpawn {
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  life: number;
  sx: number; sy: number; sz: number;
  color: THREE.Color;
  /** Height where it lands (water 0 = floats and bobs; ground = bounces then rests). */
  floorY?: number;
  floats?: boolean;
}

export class DebrisLayer {
  readonly mesh: THREE.InstancedMesh;
  readonly capacity: number;
  count = 0;
  private readonly d: Float32Array; // per item: px py pz vx vy vz ax ay az wx wy wz age life sx sy sz floor floats
  private static readonly S = 19;
  private readonly dummy = new THREE.Object3D();

  constructor(geometry: THREE.BufferGeometry, material: THREE.Material, capacity: number) {
    this.capacity = capacity;
    this.d = new Float32Array(capacity * DebrisLayer.S);
    this.mesh = new THREE.InstancedMesh(geometry, material, capacity);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.setColorAt(0, new THREE.Color(1, 1, 1));
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = false;
    this.mesh.receiveShadow = true;
    this.mesh.visible = false;
  }

  spawn(s: DebrisSpawn, rnd: () => number) {
    if (this.count >= this.capacity) return;
    const i = this.count++;
    const o = i * DebrisLayer.S, d = this.d;
    d[o] = s.x; d[o + 1] = s.y; d[o + 2] = s.z;
    d[o + 3] = s.vx; d[o + 4] = s.vy; d[o + 5] = s.vz;
    d[o + 6] = rnd() * 6.3; d[o + 7] = rnd() * 6.3; d[o + 8] = rnd() * 6.3;
    d[o + 9] = (rnd() - 0.5) * 24; d[o + 10] = (rnd() - 0.5) * 24; d[o + 11] = (rnd() - 0.5) * 24;
    d[o + 12] = 0; d[o + 13] = s.life;
    d[o + 14] = s.sx; d[o + 15] = s.sy; d[o + 16] = s.sz;
    d[o + 17] = s.floorY ?? -1e9; d[o + 18] = s.floats ? 1 : 0;
    this.mesh.setColorAt(i, s.color);
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  update(dt: number, time: number) {
    const d = this.d, S = DebrisLayer.S;
    for (let i = 0; i < this.count; i++) {
      const o = i * S;
      d[o + 12] += dt;
      if (d[o + 12] >= d[o + 13]) {
        const j = --this.count;
        if (i !== j) {
          d.copyWithin(o, j * S, j * S + S);
          this.mesh.getColorAt(j, _c);
          this.mesh.setColorAt(i, _c);
        }
        i--;
        continue;
      }
      const floor = d[o + 17];
      const floats = d[o + 18] > 0;
      if (floats && d[o + 1] <= floor + 0.05) {
        // afloat: drift, bob, spin slowly
        d[o + 3] *= 0.97; d[o + 5] *= 0.97; d[o + 4] = 0;
        d[o + 1] = floor + Math.sin(time * 2 + i) * 0.04;
        d[o + 9] *= 0.95; d[o + 10] *= 0.95; d[o + 11] *= 0.95;
      } else {
        d[o + 4] -= 9.81 * dt;
        const drag = Math.exp(-0.4 * dt);
        d[o + 3] *= drag; d[o + 5] *= drag;
      }
      d[o] += d[o + 3] * dt; d[o + 1] += d[o + 4] * dt; d[o + 2] += d[o + 5] * dt;
      if (!floats && d[o + 1] < floor) {
        d[o + 1] = floor;
        d[o + 4] = Math.abs(d[o + 4]) * 0.3;
        d[o + 3] *= 0.5; d[o + 5] *= 0.5;
        d[o + 9] *= 0.5; d[o + 10] *= 0.5; d[o + 11] *= 0.5;
        if (d[o + 4] < 0.6) d[o + 4] = 0;
      }
      d[o + 6] += d[o + 9] * dt; d[o + 7] += d[o + 10] * dt; d[o + 8] += d[o + 11] * dt;
      // shrink away at the very end instead of popping
      const t = d[o + 12] / d[o + 13];
      const k = t > 0.85 ? (1 - t) / 0.15 : 1;
      const m = this.dummy;
      m.position.set(d[o], d[o + 1], d[o + 2]);
      m.rotation.set(d[o + 6], d[o + 7], d[o + 8]);
      m.scale.set(d[o + 14] * k, d[o + 15] * k, d[o + 16] * k);
      m.updateMatrix();
      this.mesh.setMatrixAt(i, m.matrix);
    }
    this.mesh.count = this.count;
    this.mesh.visible = this.count > 0;
    if (this.count) this.mesh.instanceMatrix.needsUpdate = true;
  }

  clear() {
    this.count = 0;
    this.mesh.count = 0;
    this.mesh.visible = false;
  }
}

const _c = new THREE.Color();

/** A splintered plank shard: a box with its ends pulled into points. */
export function shardGeometry() {
  const g = new THREE.BoxGeometry(1, 1, 1, 2, 1, 1);
  const p = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    if (Math.abs(x) > 0.4) { p.setY(i, p.getY(i) * 0.35); p.setZ(i, p.getZ(i) * (0.5 + 0.5 * Math.sin(i * 7.1))); }
  }
  g.computeVertexNormals();
  return g;
}
