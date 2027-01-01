/**
 * Ship models: one ship of each class in a row (or ?class=<id>&faction=<f>), golden hour, sails full, slow orbit.
 *   ?class=frigate&faction=navy   one ship
 *   ?faction=pirate               every class in that livery
 *   ?cam=<x>,<y>,<z>&look=<x>,<y>,<z>  fixed camera; ?orbit=0 stops the orbit; ?calm=1 flat sea; ?hour=17.2
 */
import * as THREE from 'three/webgpu';
import type { Engine } from '@game/core/engine';
import type { Faction } from '@game/core/types';
import { Environment } from '@game/render/environment';
import { SHIPS, type ShipClass } from '@game/story/data';
import { ShipModel } from '@game/sea/shipModel';
import { updateShipLighting } from '@game/sea/materials';
import { TestOcean } from '@game/sea/testOcean';

export default async function ship(engine: Engine, params: URLSearchParams) {
  const env = engine.add(new Environment(engine.scene, engine));
  env.setTimeOfDay(Number(params.get('hour') ?? 17.4));
  const ocean = engine.add(new TestOcean(engine.scene, 2000, params.get('calm') ? 0 : 0.8));
  const faction = (params.get('faction') ?? 'player') as Faction;
  const only = params.get('class') as ShipClass | null;
  const classes: ShipClass[] = only ? [only] : (Object.keys(SHIPS) as ShipClass[]);
  const models: ShipModel[] = [];
  let x = 0;
  const gap = 18;
  const widths = classes.map((c) => SHIPS[c].length * 0.3);
  const total = widths.reduce((a, b) => a + b, 0) + gap * (classes.length - 1);
  x = -total / 2;
  classes.forEach((c, i) => {
    const m = new ShipModel(c, only ? faction : (params.get('faction') as Faction) ?? (['player', 'navy', 'pirate', 'merchant', 'navy'] as Faction[])[i]);
    x += widths[i] / 2;
    m.root.position.set(x, 0, 0);
    x += widths[i] / 2 + gap;
    engine.scene.add(m.root);
    models.push(m);
  });
  const sun = new THREE.Color();
  const center = new THREE.Vector3(0, only ? SHIPS[only].length * 0.45 : 14, 0);
  const radius = only ? SHIPS[only].length * 1.9 : total * 0.75;
  let ang = Number(params.get('ang') ?? 4);
  const orbit = params.get('orbit') !== '0';
  const cam = params.get('cam')?.split(',').map(Number);
  const look = params.get('look')?.split(',').map(Number);
  const q = new THREE.Quaternion(), e = new THREE.Euler();
  engine.add({
    update: (dt) => {
      if (orbit) ang += dt * 0.08;
      if (cam) engine.camera.position.set(cam[0], cam[1], cam[2]);
      else engine.camera.position.set(Math.sin(ang) * radius, center.y * 0.7 + 4, Math.cos(ang) * radius);
      if (look) engine.camera.lookAt(look[0], look[1], look[2]);
      else engine.camera.lookAt(center);
      sun.copy(env.sun.color).multiplyScalar(env.sun.intensity / 3);
      updateShipLighting(env.sunDir, sun, env.daylight);
      const t = performance.now() / 1000;
      for (const m of models) {
        const p = m.root.position;
        const s = ocean.sample(p.x, p.z);
        p.y = s.height * 0.6 - 0.1;
        e.set(Math.sin(t * 0.7 + p.x) * 0.02 + s.normal.z * 0.4, 0, -s.normal.x * 0.4 + Math.sin(t * 0.5) * 0.02);
        m.root.quaternion.copy(q.setFromEuler(e));
        m.pose.sailSet = 3;
      }
    },
  });
  return { env, ocean, models };
}
