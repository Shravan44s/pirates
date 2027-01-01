/**
 * Naval battle: the player's sloop against two Iron Armada ships and a merchant, on a wavy test sea.
 * Keyboard: A/D rudder, W/S sail level, hold Q / E to aim port / starboard (look up/down to range), release to fire,
 * Space anchor, R ammo, F board. Click for mouse look, wheel to zoom.
 *   ?hour=16  ?waves=0.7  ?wind=9
 * Robot test: --eval "__bench.robot()" lays a navy brig alongside and fires broadsides until it sinks (within ~30 s).
 */
import * as THREE from 'three/webgpu';
import type { Engine } from '@game/core/engine';
import { Audio } from '@game/core/audio';
import { Environment } from '@game/render/environment';
import { Vfx } from '@game/render/vfx';
import { Islands } from '@game/world/islands';
import { Naval } from '@game/sea/naval';
import type { Ship } from '@game/sea/ship';
import { Ocean } from '@game/render/ocean';
import { Post } from '@game/render/post';
import { TestOcean } from '@game/sea/testOcean';

export default async function naval(engine: Engine, params: URLSearchParams) {
  const env = engine.add(new Environment(engine.scene, engine));
  env.setTimeOfDay(Number(params.get('hour') ?? 16.3));
  if (params.get('wind')) env.windSpeed = Number(params.get('wind'));
  // ?testsea=1 uses the ships agent's simple wave sea instead of the real ocean.
  const ocean = params.get('testsea')
    ? engine.add(new TestOcean(engine.scene, 3000, Number(params.get('waves') ?? 0.7)))
    : engine.add(new Ocean(engine.scene, engine));
  const vfx = engine.add(new Vfx(engine.scene, engine.camera, engine.quality));
  vfx.ocean = ocean;
  if (params.get('post') !== '0') engine.add(new Post(engine));
  const audio = engine.add(new Audio(engine.camera, { tier: engine.quality.tier }));
  const islands = new Islands(engine.scene, engine.physics, engine.quality, env, engine.camera);
  const navy = engine.add(new Naval({ engine, env, ocean, vfx, audio, islands }));
  const player = navy.spawnPlayer('sloop', new THREE.Vector3(0, 0, 0), 0.3);
  player.sailLevel = 2;
  const enemies: Ship[] = [
    navy.spawn('brigantine', 'navy', new THREE.Vector3(160, 0, 330), Math.PI + 0.4, 2),
    navy.spawn('frigate', 'navy', new THREE.Vector3(-260, 0, 420), Math.PI - 0.3, 2),
    navy.spawn('brigantine', 'merchant', new THREE.Vector3(330, 0, -60), 1.4, 1),
  ];
  engine.canvas.addEventListener('click', () => engine.input.requestPointerLock());

  const log: string[] = [];
  navy.onSunk = (s) => log.push(`sunk ${s.faction} ${s.cls} at ${engine.elapsed.toFixed(1)}s`);
  navy.onLoot = (k, a) => log.push(`loot ${k} x${a}`);
  navy.onBoardable = (s) => log.push(`boardable ${s.cls}`);
  navy.onBoarded = (s) => log.push(`boarded ${s.cls}`);
  navy.onPlayerSunk = () => log.push('player sunk');

  // Robot: a navy brig alongside to port; the sloop fires its port broadside every 1.2 s (fast reload) until it sinks.
  let robot: Ship | null = null;
  let robotView: 'wide' | 'target' = 'wide';
  const camPos = new THREE.Vector3(), camLook = new THREE.Vector3();
  engine.add({
    fixed: () => {
      if (!robot) return;
      const p = navy.player;
      if (!p || robot.sunk) return;
      p.hull = p.maxHull;
      if (p.reload.left === 0 && robot.alive) {
        const d = Math.hypot(robot.position.x - p.position.x, robot.position.z - p.position.z);
        navy.fire(p, 'left', navy.gunnery.elevationFor(d, 1) ?? 0.05);
        p.reload.left = 1.2;
      }
    },
    update: (dt) => {
      if (!robot || !navy.player) return;
      const p = navy.player.position, t = robot.sunk ? camLook : robot.position;
      // Cinematic robot camera: over the player's starboard quarter, looking past the sloop at the target.
      camLook.lerp(t, robot.sunk ? 0 : 1 - Math.exp(-dt * 3));
      const dx = t.x - p.x, dz = t.z - p.z, d = Math.hypot(dx, dz) || 1;
      if (robotView === 'target') camPos.set(t.x - (dx / d) * 30 + (dz / d) * 16, 9, t.z - (dz / d) * 30 - (dx / d) * 16);
      else camPos.set(p.x - (dx / d) * 30 - (dz / d) * 22, 16, p.z - (dz / d) * 30 + (dx / d) * 22);
      engine.camera.position.copy(camPos);
      engine.camera.lookAt(camLook.x, 4, camLook.z);
    },
  });

  return {
    env, ocean, naval: navy, player, enemies, log,
    /** Start the robot broadside test. `view`: 'wide' (over the sloop) or 'target' (close on the brig's hull). */
    robot(view: 'wide' | 'target' = 'wide') {
      robotView = view;
      const p = navy.player!;
      const target = enemies[0];
      const h = p.heading;
      const port = new THREE.Vector3(Math.cos(h), 0, -Math.sin(h));
      const pos = p.position.clone().addScaledVector(port, 85);
      target.body.setTranslation({ x: pos.x, y: 0, z: pos.z }, true);
      const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), h);
      target.body.setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }, true);
      target.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
      p.sailLevel = 1;
      target.sailLevel = 1;
      robot = target;
      camLook.copy(pos);
      navy.camera.disable();
      navy.setControlsEnabled(false);
      return 'robot on';
    },
    /** A summary for robot tests. */
    status() {
      return {
        t: +engine.elapsed.toFixed(1),
        ships: navy.ships.map((s) => ({ cls: s.cls, faction: s.faction, hull: Math.round(s.hull), sails: +s.sails.toFixed(2), crew: Math.round(s.crew), speed: +s.speed.toFixed(1), sinking: s.sinking, surrendered: s.surrendered, ai: navy.aiState(s), y: +s.position.y.toFixed(2), pos: [Math.round(s.position.x), Math.round(s.position.z)] })),
        loot: navy.loot.count, balls: navy.gunnery.inFlight, log,
      };
    },
  };
}
