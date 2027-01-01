/**
 * Playable land fight: the captain on a test dune with two crewmen, three Armada marines at a camp up the slope (an
 * officer with ?officer=1), a dig site close by and a pool deep enough to swim in.
 *   WASD move, mouse look (click to lock), Shift sprint, Space jump, V roll, LMB cutlass (hold = heavy), RMB block / aim,
 *   2 flintlock, 1 cutlass, R reload, G bomb, E dig / open / pick up.
 *   ?n=<marines> ?level=1..5 ?crew=0..2 ?rival=1 (rival pirates instead) ?t=<hour> ?q=<tier>
 * The bench handle (window.__bench) drives it headless: move(x, y), hold(action, on), press(action), look(dx, dy), state().
 */
import * as THREE from 'three/webgpu';
import type { Engine } from '@game/core/engine';
import type { Action } from '@game/core/input';
import type { IslandInfo, IslandsAPI } from '@game/core/types';
import { Environment } from '@game/render/environment';
import { Vfx } from '@game/render/vfx';
import { Audio } from '@game/core/audio';
import { Land } from '@game/land/land';
import { Post } from '@game/render/post';
import { testTerrain } from '@game/land/dev/benchGround';
import { hud, hudStore } from '@game/ui-bridge/store';

export default async function landfight(engine: Engine, params: URLSearchParams) {
  const env = engine.add(new Environment(engine.scene, engine));
  env.setTimeOfDay(Number(params.get('t') ?? 15.5));
  const terrain = testTerrain(engine.physics);
  engine.scene.add(terrain.mesh);
  // Still water at sea level (the real ocean is world/ocean.ts): the pool south-west is deep enough to swim.
  const water = new THREE.Mesh(new THREE.PlaneGeometry(80, 80).rotateX(-Math.PI / 2), new THREE.MeshStandardNodeMaterial({ color: 0x1f5f6e, roughness: 0.08, transparent: true, opacity: 0.8 }));
  engine.scene.add(water);
  // A few rocks to walk around and take cover behind (with colliders).
  const rockMat = new THREE.MeshStandardNodeMaterial({ color: 0x6f665c, roughness: 0.9 });
  const rocks: [number, number, number][] = [[4, 7, 1.1], [-3, 9, 0.8], [7, 1, 0.7], [-6, 3, 1.3]];
  for (const [x, z, r] of rocks) {
    const y = terrain.height(x, z);
    const m = new THREE.Mesh(new THREE.DodecahedronGeometry(r, 1), rockMat);
    m.position.set(x, y + r * 0.35, z);
    m.scale.set(1.2, 0.8, 1);
    m.castShadow = m.receiveShadow = true;
    engine.scene.add(m);
    const body = engine.physics.world.createRigidBody(engine.physics.R.RigidBodyDesc.fixed().setTranslation(x, y + r * 0.35, z));
    engine.physics.world.createCollider(engine.physics.R.ColliderDesc.ball(r * 0.85), body);
  }
  const site = { id: 'bench-site', pos: new THREE.Vector3(2.5, 0, -3), clue: 'Under the lone rock' };
  site.pos.y = terrain.height(site.pos.x, site.pos.z);
  const island: IslandInfo = {
    id: 'bench', name: 'Test Dune', biome: 'tropical', center: new THREE.Vector3(), radius: 40,
    landings: [{ pos: new THREE.Vector3(0, 0, -6), inland: new THREE.Vector3(0, 0, 1) }], digSites: [site],
    camps: [new THREE.Vector3(0, 0, 14)], anchorages: [], danger: 1,
  };
  const islands: IslandsAPI = {
    list: [island],
    groundHeight: (x, z) => (Math.abs(x) < 40 && Math.abs(z) < 40 ? terrain.height(x, z) : -20),
    groundNormal: (_x, _z, out) => out.set(0, 1, 0),
    islandAt: () => island,
    depthAt: (x, z) => -terrain.height(x, z),
    update: () => {},
  };
  const land = engine.add(new Land({ engine, env, vfx: engine.add(new Vfx(engine.scene, engine.camera, engine.quality)), audio: engine.add(new Audio(engine.camera, { tier: engine.quality.tier })), islands }));
  if (params.get('post') !== '0') engine.add(new Post(engine));
  await land.load();
  const start = new THREE.Vector3(0, 0, -6);
  const player = land.spawnPlayer(start, 0);
  land.spawnCrew(Number(params.get('crew') ?? 2));
  const level = Number(params.get('level') ?? 1);
  const kind = params.get('rival') === '1' ? 'rival' : 'marine';
  land.spawnEnemies(island.camps[0], Number(params.get('n') ?? 3), kind, level);
  if (params.get('officer') === '1') land.spawnEnemies(new THREE.Vector3(2, 0, 17), 1, 'officer', level);
  land.dig.begin(site);
  let kills = 0, chests = 0, deaths = 0;
  land.onEnemyKilled = () => kills++;
  land.onChestOpened = () => chests++;
  land.onPlayerDeath = () => { deaths++; setTimeout(() => land.player?.revive(start), 2500); };

  // A small text HUD (the real one is the site's React overlay).
  const box = document.createElement('div');
  box.style.cssText = 'position:fixed;left:12px;bottom:12px;color:#fff;font:13px/1.4 monospace;text-shadow:0 1px 2px #000;white-space:pre;pointer-events:none';
  document.body.appendChild(box);
  const draw = () => {
    const h = hud.get(), p = h.player;
    box.textContent = `hp ${p.hp}/${p.maxHp}  stamina ${Math.round(p.stamina * 100)}  ${p.weapon}${p.weapon === 'pistol' ? ` ${p.ammo}/1${p.reloading ? ' reloading' : ''}` : ''}${p.carrying ? '  carrying' : ''}` +
      (h.prompt ? `\n[E] ${h.prompt.text}${h.prompt.hold ? ` ${Math.round((h.prompt.progress ?? 0) * 100)}%` : ''}` : '') +
      (h.boss ? `\n${h.boss.name} ${h.boss.hp}/${h.boss.maxHp}` : '') + `\nkills ${kills}  chests ${chests}`;
  };
  hudStore.subscribe(draw);
  draw();

  // Heightfield orientation check: the collider must agree with the height function.
  const probe = (x: number, z: number) => {
    const r = engine.physics.ray(x, 50, z, 0, -1, 0, 100);
    return r ? +(50 - r.toi - terrain.height(x, z)).toFixed(3) : null;
  };
  const input = engine.input;
  return {
    land,
    heightCheck: () => [probe(12, 20), probe(-14, -10), probe(25, -30), probe(-30, 18)],
    move: (x: number, y: number) => input.setVirtualMove(x, y),
    hold: (a: Action, on: boolean) => input.setVirtual(a, on),
    press: (a: Action) => input.pressVirtual(a),
    look: (dx: number, dy: number) => input.addLook(dx, dy),
    teleport: (x: number, z: number, yaw = 0) => player.teleport(new THREE.Vector3(x, terrain.height(x, z), z), yaw),
    state: () => ({
      pos: player.pos.toArray().map((v) => +v.toFixed(2)), hp: player.hp, stamina: +player.stamina.toFixed(2), carrying: player.carrying,
      dig: land.dig.phase, progress: +land.dig.progress.toFixed(2), kills, chests, deaths,
      enemies: land.enemies.map((e) => ({ mode: e.mode, act: e.act, hp: Math.round(e.hp), token: e.hasToken, d: +e.pos.distanceTo(player.pos).toFixed(1) })),
    }),
  };
}
