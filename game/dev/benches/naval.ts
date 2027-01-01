/**
 * Naval battle on the real ocean. The player's sloop (arcade handling) against Armada ships and a merchant.
 * Keyboard: A/D rudder, hold W/S for sail, Q/E port/starboard broadside (auto-laid on the locked enemy), click fires
 * the side the enemy is on, F or middle mouse bow chasers (or board a struck ship), hold right mouse for the arc,
 * T skip/toggle the cinematic camera, Space anchor, R ammo. Click for mouse look, wheel to zoom.
 *   ?scene=duel    one navy brig 180 m off the port beam
 *   ?scene=meet    one navy brig 450 m off, coming down on you (the one-minute fight test)
 *   ?scene=fleet   (default) a brig, a frigate and a merchant
 *   plus the seaWorld options (?hour ?wind ?cine=0 ?hud=0 ?isles=1)
 * Player-style tests drive it with real key presses (game/dev/seaplay.mjs).
 */
import type { Engine } from '@game/core/engine';
import type { Ship } from '@game/sea/ship';
import { OPEN_SEA, offset, seaWorld } from '../seaWorld';

export default async function naval(engine: Engine, params: URLSearchParams) {
  const w = seaWorld(engine, params);
  const navy = w.naval;
  const h = 0.3;
  const player = navy.spawnPlayer('sloop', OPEN_SEA.clone(), h);
  player.sailLevel = 2;
  const scene = params.get('scene') ?? 'fleet';
  const enemies: Ship[] = [];
  if (scene === 'meet') {
    // A navy brig 450 m off, coming down on the player.
    const b = navy.spawn('brigantine', 'navy', offset(OPEN_SEA, h, 420, 150), h + Math.PI - 0.3, 2);
    navy.alarm(b);
    enemies.push(b);
  } else if (scene === 'duel') {
    const b = navy.spawn('brigantine', 'navy', offset(OPEN_SEA, h, 30, 180), h + 0.2, 2);
    navy.alarm(b);
    enemies.push(b);
  } else {
    enemies.push(
      navy.spawn('brigantine', 'navy', offset(OPEN_SEA, h, 330, 160), h + Math.PI + 0.4, 2),
      navy.spawn('frigate', 'navy', offset(OPEN_SEA, h, 420, -260), h + Math.PI - 0.3, 2),
      navy.spawn('brigantine', 'merchant', offset(OPEN_SEA, h, -60, 330), h + 1.4, 1),
    );
  }

  const log: string[] = [];
  const at = () => engine.elapsed.toFixed(1);
  navy.onSinking = (s, by) => log.push(`sinking ${s.faction} ${s.cls} at ${at()}s${by ? ' (player)' : ''}`);
  navy.onSurrender = (s) => log.push(`struck ${s.faction} ${s.cls} at ${at()}s`);
  navy.onSunk = (s) => log.push(`sunk ${s.faction} ${s.cls} at ${at()}s`);
  navy.onLoot = (k, a) => log.push(`loot ${k} x${a}`);
  navy.onBoardable = (s) => log.push(`boardable ${s.cls} at ${at()}s`);
  navy.onBoarded = (s, info) => log.push(`boarded ${s.cls} at ${at()}s crew ${info.crew} deck ${info.deck.toArray().map((v) => v.toFixed(1)).join(',')}`);
  navy.onPlayerSunk = () => log.push(`player sunk at ${at()}s`);

  return {
    ...w, player, enemies, log,
    /** A summary for tests (read-only). */
    status() {
      const p = navy.player;
      return {
        t: +engine.elapsed.toFixed(1),
        player: p ? { hull: Math.round(p.hull), speed: +p.speed.toFixed(1), throttle: +p.throttle.toFixed(2), heading: +p.heading.toFixed(3), roll: +p.roll.toFixed(3), reload: { ...p.reload } } : null,
        lock: navy.lock ? navy.lock.name : null,
        ships: navy.ships.filter((s) => s !== p).map((s) => ({ cls: s.cls, faction: s.faction, hull: Math.round(s.hull), max: s.maxHull, crew: Math.round(s.crew), speed: +s.speed.toFixed(1), sinking: s.sinking, surrendered: s.surrendered, boarded: s.boarded, ai: navy.aiState(s), dist: p ? Math.round(s.position.distanceTo(p.position)) : 0, fires: s.fires.length })),
        balls: navy.gunnery.inFlight, shot: navy.camera.inShot, log,
      };
    },
  };
}
