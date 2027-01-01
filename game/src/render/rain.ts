/**
 * Rain streaks around the camera, entirely on the GPU (no per-frame CPU work, works on WebGL2): every instance hashes
 * its index into a spot inside a box that wraps around the camera, falls with the wind and is drawn as a thin
 * camera-facing streak stretched along its velocity. One draw call; the instance count follows the rain amount.
 */
import * as THREE from 'three/webgpu';
import {
  Fn, cameraPosition, cameraWorldMatrix, cross, float, hash, instanceIndex, length, max, mod, normalize, positionGeometry,
  smoothstep, uniform, uv, vec3, vec4,
} from 'three/tsl';
import type { Node } from 'three/webgpu';
import { U, keepGBuffer } from './shared';

const BOX = 34;

export class Rain {
  readonly mesh: THREE.Mesh;
  /** 0..1 */
  readonly amount = uniform(0);
  private readonly max: number;
  private readonly geometry: THREE.InstancedBufferGeometry;

  constructor(maxDrops: number) {
    this.max = maxDrops;
    const base = new THREE.PlaneGeometry(1, 1);
    const g = new THREE.InstancedBufferGeometry();
    g.index = base.index;
    g.setAttribute('position', base.getAttribute('position'));
    g.setAttribute('uv', base.getAttribute('uv'));
    g.instanceCount = 0;
    this.geometry = g;

    const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide });
    m.mrtNode = keepGBuffer();
    m.name = 'rain';
    m.fog = false;
    const seed = vec3(hash(instanceIndex), hash(instanceIndex.add(7919)), hash(instanceIndex.add(15331)));
    const speed = seed.x.mul(2).add(8.5);
    const vel = vec3(U.windDir.x.mul(U.windSpeed).mul(0.55), speed.negate(), U.windDir.y.mul(U.windSpeed).mul(0.55));
    // centre the box a little ahead of the camera so most drops are in view
    const fwd = cameraWorldMatrix.mul(vec4(0, 0, -1, 0)).xyz;
    const center = cameraPosition.add(fwd.mul(BOX * 0.3));
    const origin = center.sub(BOX / 2);
    const world = seed.mul(BOX).add(vel.mul(U.time));
    const p = origin.add(mod(world.sub(origin), float(BOX))).toVar();
    const axis = normalize(vel);
    const toCam = normalize(cameraPosition.sub(p));
    const side = normalize(cross(axis, toCam));
    const len = length(vel).mul(0.03);
    m.positionNode = p.add(axis.mul(positionGeometry.y.mul(len))).add(side.mul(positionGeometry.x.mul(0.012)));
    m.colorNode = Fn(() => {
      const d = length(p.sub(cameraPosition));
      // fade near (too big and blurry) and far (inside the box edge)
      const fade = smoothstep(0.6, 2.5, d).mul(smoothstep(BOX * 0.62, BOX * 0.3, d));
      const across = float(1).sub(uv().x.sub(0.5).abs().mul(2));
      const along = smoothstep(0, 0.3, uv().y).mul(smoothstep(1, 0.6, uv().y));
      const lit = U.ambient.mul(0.9).add(U.sunColor.mul(0.08)).add(vec3(0.8, 0.85, 1).mul(U.lightning.mul(2)));
      return vec4(max(lit, vec3(0.02)).mul(1.4), across.mul(along).mul(fade).mul(0.32).mul(this.amount.mul(0.6).add(0.4)));
    })() as unknown as Node<'vec4'>;

    this.mesh = new THREE.Mesh(g, m);
    this.mesh.name = 'rain';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
    this.mesh.visible = false;
  }

  setAmount(a: number) {
    this.amount.value = a;
    const n = Math.floor(this.max * Math.min(1, a));
    this.geometry.instanceCount = n;
    this.mesh.visible = n > 16;
  }

  dispose() {
    this.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}
