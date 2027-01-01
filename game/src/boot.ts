/** Entry point the website calls. Builds the engine and the game; returns a cleanup function. */
import * as THREE from 'three/webgpu';
import { Engine } from './core/engine';
import { Environment } from './render/environment';
import { Ocean } from './render/ocean';

export async function boot(canvas: HTMLCanvasElement) {
  const engine = await Engine.create({ canvas });
  engine.add(new Environment(engine.scene));
  engine.add(new Ocean(engine.scene));
  const box = new THREE.Mesh(new THREE.BoxGeometry(4, 4, 4), new THREE.MeshStandardNodeMaterial({ color: 0xb08850 }));
  box.position.y = 2;
  engine.scene.add(box);
  engine.camera.position.set(12, 6, 14);
  engine.camera.lookAt(0, 2, 0);
  engine.start();
  return () => engine.dispose();
}
