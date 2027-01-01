/**
 * The shared set-up for the sea benches: sky, the real ocean (or ?testsea=1), vfx, post, audio, islands (as shoals and
 * scenery) and the naval system, placed in a stretch of deep open water north of the islands.
 *   ?hour=16  ?wind=9  ?post=0  ?hud=0  ?cine=0 (no cinematic shots)  ?isles=1 (stream the nearby islands as scenery)
 */
import * as THREE from 'three/webgpu';
import type { Engine } from '@game/core/engine';
import { Audio } from '@game/core/audio';
import { Environment } from '@game/render/environment';
import { Vfx } from '@game/render/vfx';
import { Islands } from '@game/world/islands';
import { Naval } from '@game/sea/naval';
import { Ocean } from '@game/render/ocean';
import { Post } from '@game/render/post';
import { TestOcean } from '@game/sea/testOcean';
import { seaHud } from './seaHud';

/** Deep water for kilometres round here (the islands' map is clear from x -3000..1000, z 2000..3000). */
export const OPEN_SEA = new THREE.Vector3(-1000, 0, 2600);

export function seaWorld(engine: Engine, params: URLSearchParams) {
  const env = engine.add(new Environment(engine.scene, engine));
  env.setTimeOfDay(Number(params.get('hour') ?? 16.3));
  if (params.get('wind')) env.windSpeed = Number(params.get('wind'));
  const ocean = params.get('testsea')
    ? engine.add(new TestOcean(engine.scene, 3000, Number(params.get('waves') ?? 0.7)))
    : engine.add(new Ocean(engine.scene, engine));
  const vfx = engine.add(new Vfx(engine.scene, engine.camera, engine.quality));
  vfx.ocean = ocean;
  const post = params.get('post') !== '0' ? engine.add(new Post(engine)) : null;
  const audio = engine.add(new Audio(engine.camera, { tier: engine.quality.tier }));
  const islands = new Islands(engine.scene, engine.physics, engine.quality, env, engine.camera);
  if (params.get('isles')) engine.add({ update: () => islands.update(engine.camera.position) });
  const naval = engine.add(new Naval({ engine, env, ocean, vfx, audio, islands }));
  naval.post = post;
  if (params.get('cine') === '0') naval.camera.cinematic = false;
  if (params.get('hud') !== '0') seaHud();
  engine.canvas.addEventListener('click', () => engine.input.requestPointerLock());
  return { env, ocean, vfx, post, audio, islands, naval };
}

/** A point `fwd` m ahead and `port` m to port of a spot with heading `h`. */
export function offset(base: THREE.Vector3, h: number, fwd: number, port: number) {
  return new THREE.Vector3(base.x + Math.sin(h) * fwd + Math.cos(h) * port, 0, base.z + Math.cos(h) * fwd - Math.sin(h) * port);
}
