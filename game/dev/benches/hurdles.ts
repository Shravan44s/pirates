/**
 * Hurdles at sea: the player's sloop runs in towards Gull's Rest from the north. Shoals fringe the island (the lookout
 * calls them), a fort battery guards the north shore, and a rival captain comes hunting from the east.
 * Same controls as the naval bench.   ?boss=0  ?fort=0  ?approach=reef (run in over the widest shoals)  plus the seaWorld options
 */
import * as THREE from 'three/webgpu';
import type { Engine } from '@game/core/engine';
import { hud } from '@game/ui-bridge/store';
import { seaWorld } from '../seaWorld';

export default async function hurdles(engine: Engine, params: URLSearchParams) {
  if (!params.has('isles')) params.set('isles', '1');
  const w = seaWorld(engine, params);
  const { naval, islands } = w;
  const isl = islands.list[0];
  // The north shore: walk out from the centre until the ground drops to the beach.
  let shore = new THREE.Vector3(isl.center.x, 0, isl.center.z);
  for (let r = 0; r < 600; r += 4) {
    const x = isl.center.x, z = isl.center.z + r;
    if (islands.groundHeight(x, z) < 2.5) { shore = new THREE.Vector3(x, 0, z - 14); break; }
  }
  let start = new THREE.Vector3(shore.x + 60, 0, shore.z + 480);
  let heading = Math.PI;
  if (params.get('approach') === 'reef') {
    // Run in where the shoals are widest: the bearing with the longest stretch of water under 6 m.
    let best = -1;
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * Math.PI * 2;
      let band = 0;
      for (let r = 100; r < 900; r += 10) {
        const d = islands.depthAt(isl.center.x + Math.sin(a) * r, isl.center.z + Math.cos(a) * r);
        if (d > 0 && d < 6) band += 10;
        if (d > 25) {
          if (band > best) { best = band; start = new THREE.Vector3(isl.center.x + Math.sin(a) * (r + 380), 0, isl.center.z + Math.cos(a) * (r + 380)); heading = a + Math.PI; }
          break;
        }
      }
    }
  }
  const player = naval.spawnPlayer('sloop', start, heading);
  player.sailLevel = 2;
  const fort = params.get('fort') === '0' ? null : naval.spawnFort(shore, 5, 2);
  if (fort) fort.name = 'Gull Point battery';
  const boss = params.get('boss') === '0' ? null : naval.spawnBoss('brigantine', new THREE.Vector3(start.x + 650, 0, start.z + 150), 'Isolde Ravenscar', 4);

  const log: string[] = [];
  const at = () => engine.elapsed.toFixed(1);
  naval.onHazard = (kind, text) => {
    log.push(`hazard ${kind}: ${text} at ${at()}s`);
    hud.set({ hazard: { kind, text } });
    setTimeout(() => { if (hud.get().hazard?.text === text) hud.set({ hazard: null }); }, 3000);
  };
  naval.onFortDestroyed = (f, by) => log.push(`fort destroyed ${f.name} at ${at()}s${by ? ' (player)' : ''}`);
  naval.onBossDefeated = (s) => log.push(`boss defeated ${s.name} at ${at()}s`);
  naval.onSinking = (s, by) => log.push(`sinking ${s.name} at ${at()}s${by ? ' (player)' : ''}`);
  naval.onPlayerSunk = () => log.push(`player sunk at ${at()}s`);

  return {
    ...w, player, fort, boss, shore, log, enemies: boss ? [boss] : [],
    status() {
      const p = naval.player;
      return {
        t: +engine.elapsed.toFixed(1),
        player: p ? { hull: Math.round(p.hull), speed: +p.speed.toFixed(1), aground: p.aground, depthAhead: +islands.depthAt(p.position.x + Math.sin(p.heading) * 40, p.position.z + Math.cos(p.heading) * 40).toFixed(1), pos: [Math.round(p.position.x), Math.round(p.position.z)] } : null,
        fort: fort ? { hull: Math.round(fort.hull), max: fort.maxHull, alive: fort.alive, dist: p ? Math.round(fort.position.distanceTo(p.position)) : 0, y: +fort.position.y.toFixed(1) } : null,
        boss: boss ? { hull: Math.round(boss.hull), max: boss.maxHull, ai: naval.aiState(boss), dist: p ? Math.round(boss.position.distanceTo(p.position)) : 0, sinking: boss.sinking, struck: boss.surrendered } : null,
        lock: naval.lock?.name ?? null, log,
      };
    },
  };
}
