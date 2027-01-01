/** PLACEHOLDER (to be replaced): logs effects so callers can be written now. */
import type * as THREE from 'three/webgpu';
import type { VfxAPI, VfxHandle, VfxKind, VfxOptions } from '../core/types';

export class Vfx implements VfxAPI {
  emit(_kind: VfxKind, _pos: THREE.Vector3, _opts?: VfxOptions) {}
  attach(): VfxHandle { return { stop() {}, alive: false }; }
  shake() {}
}
