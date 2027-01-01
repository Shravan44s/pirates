/**
 * Storm lightning: random strikes (more often the stormier it is), each a short flicker of 2-4 pulses that lights the
 * sky and the scene, plus a jagged glowing bolt ribbon somewhere out at sea. Calls back with the distance for thunder.
 */
import * as THREE from 'three/webgpu';
import { Fn, float, uniform, uv, vec3, vec4 } from 'three/tsl';
import type { Node } from 'three/webgpu';
import { Rng } from '../core/math';
import { keepGBuffer } from './shared';

const SEGMENTS = 48;
const MAX_VERTS = SEGMENTS * 2 * 3; // main bolt + two forks

export class Lightning {
  readonly mesh: THREE.Mesh;
  private readonly glow = uniform(0);
  private readonly pos = new Float32Array(MAX_VERTS * 3);
  private readonly geo = new THREE.BufferGeometry();
  private readonly rng = new Rng(99);
  private wait = 6;
  private age = 99;
  private pulses: [number, number][] = [];
  private count = 0;

  constructor() {
    const uvs = new Float32Array(MAX_VERTS * 2);
    for (let i = 0; i < MAX_VERTS; i++) uvs[i * 2] = i % 2;
    const idx: number[] = [];
    for (let b = 0; b < 3; b++) {
      const o = b * SEGMENTS * 2;
      for (let s = 0; s < SEGMENTS - 1; s++) {
        const a = o + s * 2;
        idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    this.geo.setIndex(idx);
    const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
    m.mrtNode = keepGBuffer();
    m.fog = false;
    m.colorNode = Fn(() => {
      const across = float(1).sub(uv().x.sub(0.5).abs().mul(2));
      return vec4(vec3(2.2, 2.5, 4.0).mul(this.glow).mul(across.mul(across)), 1);
    })() as unknown as Node<'vec4'>;
    this.mesh = new THREE.Mesh(this.geo, m);
    this.mesh.name = 'lightning';
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.mesh.renderOrder = -5;
  }

  /** Returns the flash brightness 0..1 for this frame. */
  update(dt: number, storm: number, camera: THREE.Camera | null, onStrike?: (distance: number) => void) {
    this.age += dt;
    if (storm > 0.55) {
      this.wait -= dt * (storm - 0.45) * 2;
      if (this.wait <= 0) {
        this.wait = this.rng.range(3, 11);
        this.strike(camera, onStrike);
      }
    }
    let flash = 0;
    for (const [at, amp] of this.pulses) {
      const t = this.age - at;
      if (t >= 0 && t < 0.5) flash = Math.max(flash, amp * Math.exp(-t * 14) * Math.min(1, t * 60));
    }
    this.glow.value = flash * 3;
    this.mesh.visible = this.count > 0 && this.age < 0.6;
    return flash;
  }

  /** Force a strike (cutscenes, tests). */
  strike(camera: THREE.Camera | null, onStrike?: (distance: number) => void) {
    const r = this.rng;
    this.age = 0;
    const n = r.int(2, 4);
    this.pulses.length = 0;
    let at = 0;
    for (let i = 0; i < n; i++) { this.pulses.push([at, r.range(0.5, 1)]); at += r.range(0.05, 0.16); }
    const cam = camera ? camera.position : _zero;
    const ang = r.range(0, Math.PI * 2);
    const dist = r.range(700, 2600);
    const bx = cam.x + Math.cos(ang) * dist, bz = cam.z + Math.sin(ang) * dist;
    this.count = 0;
    this.bolt(0, bx, 520, bz, 0, cam, 14);
    const forkAt = r.int(12, 28);
    const fp = this.pos;
    const o = forkAt * 2 * 3;
    this.bolt(1, (fp[o] + fp[o + 3]) / 2, fp[o + 1], (fp[o + 2] + fp[o + 5]) / 2, fp[o + 1] * r.range(0.2, 0.5), cam, 8);
    const o2 = r.int(6, 20) * 2 * 3;
    this.bolt(2, (fp[o2] + fp[o2 + 3]) / 2, fp[o2 + 1], (fp[o2 + 2] + fp[o2 + 5]) / 2, fp[o2 + 1] * r.range(0.4, 0.7), cam, 6);
    this.geo.attributes.position.needsUpdate = true;
    onStrike?.(dist);
  }

  /** A jagged ribbon from (x, y, z) down to height `bottom`, facing the camera. */
  private bolt(branch: number, x: number, y: number, z: number, bottom: number, cam: THREE.Vector3, width: number) {
    const r = this.rng;
    const step = (y - bottom) / (SEGMENTS - 1);
    let px = x, pz = z;
    const drift = r.range(-0.6, 0.6);
    for (let s = 0; s < SEGMENTS; s++) {
      const py = y - step * s;
      if (s > 0) { px += r.range(-1, 1) * step * 0.9 + drift * step; pz += r.range(-1, 1) * step * 0.9; }
      // side vector: horizontal, perpendicular to the view
      const dx = px - cam.x, dz = pz - cam.z;
      const l = Math.hypot(dx, dz) || 1;
      const w = width * (1 - (s / SEGMENTS) * 0.5);
      const sx = (-dz / l) * w * 0.5, sz = (dx / l) * w * 0.5;
      const o = (branch * SEGMENTS + s) * 2 * 3;
      this.pos[o] = px - sx; this.pos[o + 1] = py; this.pos[o + 2] = pz - sz;
      this.pos[o + 3] = px + sx; this.pos[o + 4] = py; this.pos[o + 5] = pz + sz;
    }
    this.count++;
  }

  dispose() {
    this.geo.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}

const _zero = new THREE.Vector3();
