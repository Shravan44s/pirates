/**
 * A simple wavy sea for the ship benches only (the real ocean lives in render/ocean.ts). Four directional sine waves,
 * the same sum on the CPU (heightAt) and the GPU (vertex shader), so hulls float on what is drawn and really pitch and roll.
 */
import * as THREE from 'three/webgpu';
import type { Node } from 'three/webgpu';
import { Fn, cos, float, mix, normalLocal, normalize, positionLocal, sin, smoothstep, uniform, vec3 } from 'three/tsl';
import type { OceanAPI, OceanSample, Tickable } from '../core/types';

const WAVES = [
  { dx: 0.8, dz: 0.6, len: 46, amp: 0.55, speed: 1 },
  { dx: 0.2, dz: 0.98, len: 27, amp: 0.3, speed: 1 },
  { dx: -0.6, dz: 0.8, len: 15, amp: 0.14, speed: 1 },
  { dx: 0.95, dz: -0.3, len: 9, amp: 0.06, speed: 1 },
];

export class TestOcean implements OceanAPI, Tickable {
  readonly mesh: THREE.Mesh;
  /** Multiplies every wave (0 = flat calm). */
  readonly scale = uniform(1);
  private readonly t0 = performance.now() / 1000;
  private readonly tU = uniform(0);

  constructor(scene: THREE.Scene, size = 1600, amplitude = 1) {
    this.scale.value = amplitude;
    const g = new THREE.PlaneGeometry(size, size, 256, 256).rotateX(-Math.PI / 2);
    const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.12, metalness: 0 });
    const k = WAVES.map((w) => (Math.PI * 2) / w.len);
    const c = WAVES.map((w, i) => Math.sqrt(9.81 / k[i]) * w.speed);
    m.positionNode = Fn(() => {
      const p = positionLocal;
      let h: Node<'float'> = float(0), gx: Node<'float'> = float(0), gz: Node<'float'> = float(0);
      WAVES.forEach((w, i) => {
        const ph = p.x.mul(w.dx).add(p.z.mul(w.dz)).mul(k[i]).sub(this.tU.mul(k[i] * c[i]));
        h = h.add(sin(ph).mul(w.amp));
        const d = cos(ph).mul(w.amp * k[i]);
        gx = gx.add(d.mul(w.dx));
        gz = gz.add(d.mul(w.dz));
      });
      normalLocal.assign(normalize(vec3(gx.mul(this.scale).negate(), 1, gz.mul(this.scale).negate())));
      return vec3(p.x, h.mul(this.scale), p.z);
    })();
    const crest = Fn(() => smoothstep(0.35, 0.8, positionLocal.y.div(this.scale.max(0.01))))();
    m.colorNode = mix(vec3(0.02, 0.13, 0.18), vec3(0.08, 0.3, 0.33), crest);
    this.mesh = new THREE.Mesh(g, m);
    this.mesh.receiveShadow = true;
    scene.add(this.mesh);
  }

  /** The GPU and CPU read the same clock. */
  update() { this.tU.value = this.time(); }

  private time() { return performance.now() / 1000 - this.t0; }

  heightAt(x: number, z: number) {
    const t = this.time();
    let h = 0;
    for (const w of WAVES) {
      const k = (Math.PI * 2) / w.len, c = Math.sqrt(9.81 / k) * w.speed;
      h += Math.sin((x * w.dx + z * w.dz) * k - t * k * c) * w.amp;
    }
    return h * this.scale.value;
  }

  sample(x: number, z: number, out: OceanSample = { height: 0, normal: new THREE.Vector3() }) {
    const t = this.time();
    let h = 0, gx = 0, gz = 0;
    for (const w of WAVES) {
      const k = (Math.PI * 2) / w.len, c = Math.sqrt(9.81 / k) * w.speed;
      const ph = (x * w.dx + z * w.dz) * k - t * k * c;
      h += Math.sin(ph) * w.amp;
      const d = Math.cos(ph) * w.amp * k;
      gx += d * w.dx; gz += d * w.dz;
    }
    const s = this.scale.value;
    out.height = h * s;
    out.normal.set(-gx * s, 1, -gz * s).normalize();
    return out;
  }

  addWake() {}
  addImpact() {}
}
