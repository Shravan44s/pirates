/**
 * The whole Reach from above. ?cam=high (default: every island in one view) | sail (a low pass across the sea that
 * streams islands in and out as it goes; speed=<m/s>, default 60), tod=<hour> (golden hour by default),
 * ang=<deg> bearing of the high view.
 * Uses the placeholder sky and sea (render/environment.ts, render/ocean.ts).
 */
import * as THREE from 'three/webgpu';
import type { Engine } from '@game/core/engine';
import { Environment } from '@game/render/environment';
import { Ocean } from '@game/render/ocean';
import { Islands } from '@game/world/islands';

export default async function archipelago(engine: Engine, params: URLSearchParams) {
  const camMode = params.get('cam') ?? 'high';
  const env = engine.add(new Environment(engine.scene));
  env.setTimeOfDay(Number(params.get('tod') ?? 17.2));
  const ocean = engine.add(new Ocean(engine.scene));
  // The placeholder sea is a fixed 8 km plane; stretch it so its edge stays out of sight.
  ocean.mesh.scale.setScalar(8);
  const sun = env.sun;
  sun.shadow.mapSize.set(engine.quality.shadowMapSize, engine.quality.shadowMapSize);
  const sc = sun.shadow.camera as THREE.OrthographicCamera;
  const ext = Math.min(140, engine.quality.shadowDistance);
  sc.left = -ext; sc.right = ext; sc.top = ext; sc.bottom = -ext; sc.near = 1; sc.far = 900;
  sc.updateProjectionMatrix();
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.6;

  const islands = new Islands(engine.scene, engine.physics, engine.quality, env, engine.camera);
  // Bounds of every island, to frame them all.
  const box = new THREE.Box3();
  for (const i of islands.list) {
    box.expandByPoint(new THREE.Vector3(i.center.x - i.radius, 0, i.center.z - i.radius));
    box.expandByPoint(new THREE.Vector3(i.center.x + i.radius, 0, i.center.z + i.radius));
  }
  const mid = box.getCenter(new THREE.Vector3());
  const span = Math.max(box.max.x - box.min.x, box.max.z - box.min.z);
  const cam = engine.camera;
  const target = new THREE.Vector3();

  if (camMode === 'high') {
    const a = (Number(params.get('ang') ?? 180) * Math.PI) / 180;
    // A far view needs a deeper depth range (and a near plane to match) and a sea that reaches the horizon.
    cam.near = 4;
    cam.far = span * 4;
    cam.updateProjectionMatrix();
    engine.scene.fog = new THREE.Fog(0xbfd3dc, span * 0.8, span * 3.6);
    cam.position.set(mid.x + Math.sin(a) * span * 0.75, span * 0.32, mid.z - Math.cos(a) * span * 0.75);
    target.copy(mid);
    cam.lookAt(target);
  } else {
    engine.scene.fog = new THREE.Fog(0xbfd3dc, 400, engine.quality.viewDistance * 0.9);
  }

  // The sail route: a loop through the Reach that passes close to every island.
  const route = islands.list.map((i) => {
    const out = new THREE.Vector3(i.center.x - mid.x, 0, i.center.z - mid.z).normalize();
    return new THREE.Vector3(i.center.x, 14, i.center.z).addScaledVector(out, -(i.radius + 260));
  });
  route.sort((p, q) => Math.atan2(p.z - mid.z, p.x - mid.x) - Math.atan2(q.z - mid.z, q.x - mid.x));
  const curve = new THREE.CatmullRomCurve3(route, true, 'centripetal');
  const length = curve.getLength();
  const speed = Number(params.get('speed') ?? 60);
  let s = 0;

  const sail = (dt: number) => {
    if (Number.isFinite(dt)) s = (((s + speed * Math.min(dt, 0.1)) % length) + length) % length;
    const u = s / length;
    curve.getPointAt(u, cam.position);
    curve.getPointAt((u + 0.004) % 1, target);
    // Look a little towards the nearest island so it is in view as we pass.
    let best = islands.list[0], bd = Infinity;
    for (const i of islands.list) {
      const d = Math.hypot(i.center.x - cam.position.x, i.center.z - cam.position.z);
      if (d < bd) { bd = d; best = i; }
    }
    target.lerp(new THREE.Vector3(best.center.x, 10, best.center.z), 0.5);
    target.y = 8;
    cam.lookAt(target);
  };
  if (camMode !== 'high') sail(0);
  islands.warm(cam.position.x, cam.position.z);

  engine.add({
    update: (dt) => {
      if (camMode !== 'high') sail(dt);
      islands.update(cam.position);
      const fx = target.x - cam.position.x, fz = target.z - cam.position.z, fl = Math.hypot(fx, fz) || 1;
      const sx = cam.position.x + (fx / fl) * ext * 0.6, sz = cam.position.z + (fz / fl) * ext * 0.6;
      sun.target.position.set(sx, 0, sz);
      sun.position.set(sx, 0, sz).addScaledVector(env.sunDir, 400);
    },
  });
  return { islands, env };
}
