/**
 * One island up close. ?id=<island id> (default gulls-rest), cam=beach|orbit|high|lm, tod=<hour> (golden hour by
 * default), ang=<deg> (orbit/high bearing), spin=0 stops the orbit, land=<index> picks the landing for cam=beach,
 * cam=lm&lm=<landmark name>&dist=<m>&up=<m> frames a landmark.
 * Uses the real sky, ocean (with the islands' seabed for the shallows) and post; ?post=0 turns post off.
 */
import * as THREE from 'three/webgpu';
import type { Engine } from '@game/core/engine';
import { Environment } from '@game/render/environment';
import { Ocean } from '@game/render/ocean';
import { Post } from '@game/render/post';
import { Islands } from '@game/world/islands';

export default async function island(engine: Engine, params: URLSearchParams) {
  const id = params.get('id') ?? 'gulls-rest';
  const camMode = params.get('cam') ?? 'beach';
  const env = engine.add(new Environment(engine.scene, engine));
  env.setTimeOfDay(Number(params.get('tod') ?? 17.2));
  const ocean = engine.add(new Ocean(engine.scene, engine));
  const islands = new Islands(engine.scene, engine.physics, engine.quality, env, engine.camera);
  const sb = islands.seabed;
  if (sb && ocean.setSeabed) ocean.setSeabed(sb.texture, sb.minX, sb.minZ, sb.size);
  if (params.get('post') !== '0') engine.add(new Post(engine));
  const info = islands.list.find((i) => i.id === id) ?? islands.list[0];
  const c = info.center;
  const cam = engine.camera;
  const target = new THREE.Vector3();
  const ang0 = (Number(params.get('ang') ?? 200) * Math.PI) / 180;
  const spin = params.get('spin') !== '0';
  const landing = info.landings[Math.min(info.landings.length - 1, Number(params.get('land') ?? 0))];

  const place = (t: number) => {
    if (camMode === 'lm') {
      // Look at a named landmark from outside it: ?cam=lm&lm=skull%20rock&dist=30&up=8
      const lm = info.landmarks?.find((l) => l.name === (params.get('lm') ?? 'skull rock')) ?? info.landmarks![0];
      const a = ang0 + (spin ? t * 0.05 : 0);
      const dist = Number(params.get('dist') ?? 30);
      cam.position.set(lm.pos.x + Math.sin(a) * dist, 0, lm.pos.z - Math.cos(a) * dist);
      cam.position.y = Math.max(islands.groundHeight(cam.position.x, cam.position.z), 0) + Number(params.get('up') ?? 8);
      target.copy(lm.pos).add(new THREE.Vector3(0, 3, 0));
    } else if (camMode === 'beach') {
      const p = landing.pos, inl = landing.inland;
      const side = new THREE.Vector3(-inl.z, 0, inl.x);
      cam.position.copy(p).addScaledVector(inl, 6).addScaledVector(side, -4);
      cam.position.y = islands.groundHeight(cam.position.x, cam.position.z) + 1.7;
      target.copy(p).addScaledVector(side, 40).addScaledVector(inl, 14);
      target.y = cam.position.y + 1.5;
    } else {
      const a = ang0 + (spin ? t * 0.04 : 0);
      const dist = camMode === 'high' ? info.radius * 2.1 : info.radius * 1.55;
      const h = camMode === 'high' ? info.radius * 1.1 : 45;
      cam.position.set(c.x + Math.sin(a) * dist, h, c.z - Math.cos(a) * dist);
      target.set(c.x, camMode === 'high' ? 0 : 12, c.z);
    }
    cam.lookAt(target);
  };
  place(0);
  islands.warm(cam.position.x, cam.position.z);
  let t = 0;
  engine.add({
    update: (dt) => {
      t += dt;
      if (camMode !== 'beach' && spin) place(t);
      islands.update(cam.position);
    },
  });
  return { islands, env, info };
}
