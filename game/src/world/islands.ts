/** PLACEHOLDER (to be replaced by the islands work): open sea, no land. */
import type * as THREE from 'three/webgpu';
import type { IslandInfo, IslandsAPI } from '../core/types';

export class Islands implements IslandsAPI {
  readonly list: IslandInfo[] = [];
  groundHeight() { return -60; }
  groundNormal(_x: number, _z: number, out: THREE.Vector3) { return out.set(0, 1, 0); }
  islandAt() { return null; }
  depthAt() { return 60; }
  update() {}
}
