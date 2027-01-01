/** Smallest possible scene: sky, sea, a lit box. Proves the renderer, loop and stats work. */
import * as THREE from 'three/webgpu';
import type { Engine } from '@game/core/engine';
import { Environment } from '@game/render/environment';
import { Ocean } from '@game/render/ocean';

export default async function sandbox(engine: Engine) {
  const env = engine.add(new Environment(engine.scene));
  const ocean = engine.add(new Ocean(engine.scene));
  const box = new THREE.Mesh(new THREE.BoxGeometry(4, 4, 4), new THREE.MeshStandardNodeMaterial({ color: 0xb08850, roughness: 0.7 }));
  box.position.set(0, 2, 0);
  box.castShadow = true;
  engine.scene.add(box);
  engine.camera.position.set(12, 6, 14);
  engine.camera.lookAt(0, 2, 0);
  engine.add({ update: (dt) => { box.rotation.y += dt * 0.5; } });
  return { env, ocean };
}
