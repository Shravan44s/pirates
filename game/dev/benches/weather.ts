/**
 * Weather cycle: clear -> cloudy -> fog -> rain -> storm -> clear ..., with smooth transitions. Params:
 *   tod=<hour>          time of day (default 15); speed=<game hours per second> to run the clock
 *   start=<weather>     first state (default clear)
 *   hold=<s>            seconds each state is held (default 10)
 *   fade=<s>            transition seconds (default 6)
 *   cam=low|deck|high   camera height (default deck)
 *   post=0              plain render
 * Lightning strikes flash the post pipeline and are counted in the label (top right).
 */
import * as THREE from 'three/webgpu';
import type { Engine } from '@game/core/engine';
import type { Weather } from '@game/core/types';
import { Environment } from '@game/render/environment';
import { Ocean } from '@game/render/ocean';
import { Post } from '@game/render/post';

const CYCLE: Weather[] = ['clear', 'cloudy', 'fog', 'rain', 'storm'];

export default async function weatherBench(engine: Engine, params: URLSearchParams) {
  const env = engine.add(new Environment(engine.scene, engine));
  env.setTimeOfDay(Number(params.get('tod') ?? 15));
  env.timeScale = Number(params.get('speed') ?? 0);
  const start = (params.get('start') ?? 'clear') as Weather;
  let index = Math.max(0, CYCLE.indexOf(start));
  env.setWeather(CYCLE[index], 0);
  const ocean = engine.add(new Ocean(engine.scene, engine));
  ocean.waves.settle(Math.atan2(env.windDir.y, env.windDir.x), env.windSpeed, env.storminess);
  const post = params.get('post') === '0' ? null : engine.add(new Post(engine));

  const label = document.createElement('div');
  label.style.cssText = 'position:fixed;top:8px;right:10px;font:12px monospace;color:#fff;text-shadow:0 1px 2px #000;pointer-events:none';
  document.body.appendChild(label);
  let strikes = 0;
  env.onLightning = (distance) => {
    strikes++;
    post?.flash(new THREE.Color(0.75, 0.82, 1), Math.min(0.5, 120 / Math.max(distance, 60)));
  };

  // a few floating barrels give the swell a scale
  const mat = new THREE.MeshStandardNodeMaterial({ color: 0x6b4a2c, roughness: 0.85 });
  const geo = new THREE.CylinderGeometry(0.6, 0.6, 1.4, 14);
  const barrels: THREE.Mesh[] = [];
  for (let i = 0; i < 6; i++) {
    const b = new THREE.Mesh(geo, mat);
    b.castShadow = b.receiveShadow = true;
    b.position.set(-15 + i * 6, 0, -14 - (i % 3) * 6);
    engine.scene.add(b);
    barrels.push(b);
  }
  const sample = { height: 0, normal: new THREE.Vector3() };
  const up = new THREE.Vector3(0, 1, 0);
  engine.add({
    fixed: () => {
      for (const b of barrels) {
        ocean.sample(b.position.x, b.position.z, sample);
        b.position.y = sample.height + 0.2;
        b.quaternion.setFromUnitVectors(up, sample.normal);
      }
    },
  });

  const hold = Number(params.get('hold') ?? 10);
  const fade = Number(params.get('fade') ?? 6);
  const cam = params.get('cam') ?? 'deck';
  const height = cam === 'low' ? 1.6 : cam === 'high' ? 38 : 7;
  const dist = cam === 'high' ? 60 : 22;
  let t = 0, a = 1.2;
  engine.add({
    update: (dt) => {
      t += dt;
      if (t > hold + fade) {
        t = 0;
        index = (index + 1) % CYCLE.length;
        env.setWeather(CYCLE[index], fade);
      }
      a += dt * 0.025;
      const cx = Math.cos(a) * dist, cz = Math.sin(a) * dist;
      const h = cam === 'low' ? ocean.heightAt(cx, cz) + height : height;
      engine.camera.position.set(cx, h, cz);
      engine.camera.lookAt(0, h * 0.45, -20);
      label.textContent = `${CYCLE[index]}  wind ${env.windSpeed.toFixed(1)} m/s  storm ${env.storminess.toFixed(2)}  strikes ${strikes}`;
    },
  });
  return { env, ocean, post };
}
