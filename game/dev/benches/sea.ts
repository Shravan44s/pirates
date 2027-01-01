/**
 * Sea and sky. Params:
 *   tod=<hour>            time of day (default 17.2, golden hour); speed=<game hours per second> to run the clock
 *   weather=clear|cloudy|fog|rain|storm
 *   wind=<m/s>            hold the wind near this speed
 *   cam=low|deck|high     camera height (default deck)
 *   shallow=1             a test island with shallows and shore foam (at 80,-140)
 *   at=<x>,<z>            look at this point instead of towards the sun (e.g. at=80,-140 for the island)
 *   post=0                plain render (no post-processing)
 * Floating crates use ocean.sample() (CPU) to show they ride the drawn waves; a "hull" circles, leaving a wake.
 */
import * as THREE from 'three/webgpu';
import type { Engine } from '@game/core/engine';
import type { Weather } from '@game/core/types';
import { Environment } from '@game/render/environment';
import { Ocean } from '@game/render/ocean';
import { makeTestSeabed } from '@game/render/oceanTextures';
import { Post } from '@game/render/post';
import { U } from '@game/render/shared';

export default async function sea(engine: Engine, params: URLSearchParams) {
  const env = engine.add(new Environment(engine.scene, engine));
  env.setTimeOfDay(Number(params.get('tod') ?? 17.2));
  env.timeScale = Number(params.get('speed') ?? 0);
  const w = (params.get('weather') ?? 'clear') as Weather;
  env.setWeather(w, 0);
  const ocean = engine.add(new Ocean(engine.scene, engine));
  const wind = params.get('wind');
  if (wind) {
    env.update(0);
    // pin the wind: override what the weather asked for every frame
    engine.add({ update: () => { env.windSpeed = Number(wind); U.windSpeed.value = Number(wind); } });
  }
  ocean.waves.settle(Math.atan2(env.windDir.y, env.windDir.x), wind ? Number(wind) : env.windSpeed, env.storminess);
  const post = params.get('post') === '0' ? null : engine.add(new Post(engine));

  if (params.get('shallow') === '1') {
    const size = 600;
    ocean.setSeabed(makeTestSeabed(256, size, 60), 80 - size / 2, -140 - size / 2, size);
    const sand = new THREE.Mesh(
      new THREE.CircleGeometry(74, 64).rotateX(-Math.PI / 2),
      new THREE.MeshStandardNodeMaterial({ color: 0xd8c8a0, roughness: 0.95 }),
    );
    sand.position.set(80, 1.2, -140);
    sand.scale.set(1, 1, 1);
    engine.scene.add(sand);
  }

  // floating crates: ride the CPU wave surface
  const crateMat = new THREE.MeshStandardNodeMaterial({ color: 0x8a6238, roughness: 0.8 });
  const crates: THREE.Mesh[] = [];
  for (let i = 0; i < 5; i++) {
    const c = new THREE.Mesh(new THREE.BoxGeometry(1.6, 1.2, 1.6), crateMat);
    c.castShadow = c.receiveShadow = true;
    c.position.set(-12 + i * 6, 0, -8 - (i % 2) * 7);
    engine.scene.add(c);
    crates.push(c);
  }
  const hull = new THREE.Mesh(new THREE.BoxGeometry(5, 3, 16), new THREE.MeshStandardNodeMaterial({ color: 0x4a3322, roughness: 0.7 }));
  hull.castShadow = hull.receiveShadow = true;
  engine.scene.add(hull);
  const sample = { height: 0, normal: new THREE.Vector3() };
  const up = new THREE.Vector3(0, 1, 0);
  const q = new THREE.Quaternion();
  let hullA = 0;
  engine.add({
    fixed: (dt) => {
      hullA += dt * 0.09;
      const R = 70;
      const x = Math.cos(hullA) * R, z = Math.sin(hullA) * R - 40;
      const dx = -Math.sin(hullA), dz = Math.cos(hullA);
      ocean.sample(x, z, sample);
      hull.position.set(x, sample.height + 0.4, z);
      hull.rotation.set(0, Math.atan2(dx, dz), 0);
      ocean.addWake(x - dx * 7, z - dz * 7, dx, dz, R * 0.09, 5);
      for (const c of crates) {
        ocean.sample(c.position.x, c.position.z, sample);
        c.position.y = sample.height + 0.15;
        c.quaternion.setFromUnitVectors(up, sample.normal).multiply(q.setFromAxisAngle(up, c.position.x));
      }
    },
  });

  const cam = params.get('cam') ?? 'deck';
  const height = cam === 'low' ? 1.6 : cam === 'high' ? 38 : 7;
  const dist = cam === 'high' ? 70 : 26;
  const at = params.get('at')?.split(',').map(Number) ?? null;
  let a = 0.4;
  engine.add({
    update: (dt) => {
      a += dt * 0.03;
      const cx = Math.cos(a) * dist, cz = Math.sin(a) * dist;
      const h = cam === 'low' ? ocean.heightAt(cx, cz) + height : height;
      engine.camera.position.set(cx, h, cz);
      // look across the water towards the sun side so the glitter and sky are in frame
      const s = env.sunDir;
      if (at) engine.camera.lookAt(at[0], 0, at[1]);
      else engine.camera.lookAt(cx + s.x * 100 - cx * 0.6, h * 0.55 + (cam === 'high' ? -8 : 2), cz + s.z * 100 - cz * 0.6);
    },
  });
  return { env, ocean, post };
}
