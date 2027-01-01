/** PLACEHOLDER (to be replaced by the sea & sky work): a flat blue sea that honours OceanAPI. */
import * as THREE from 'three/webgpu';
import type { OceanAPI, OceanSample, Tickable } from '../core/types';

export class Ocean implements OceanAPI, Tickable {
  readonly mesh: THREE.Mesh;
  constructor(scene: THREE.Scene) {
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(8000, 8000).rotateX(-Math.PI / 2), new THREE.MeshStandardNodeMaterial({ color: 0x0b4a63, roughness: 0.15 }));
    scene.add(this.mesh);
  }
  heightAt() { return 0; }
  sample(_x: number, _z: number, out: OceanSample = { height: 0, normal: new THREE.Vector3() }) {
    out.height = 0;
    out.normal.set(0, 1, 0);
    return out;
  }
  addWake() {}
  update() {}
}
