/**
 * A fleet action: the player's sloop with two allied ships (following in formation) against an Armada squadron of
 * three coming down from ahead, while rival pirates and another Armada pair fight it out off the port bow.
 * Same controls as the naval bench. Lock on with the nearest enemy, Q/E to fire, F chasers, T skips a cinematic.
 *   ?level=2  ?allies=2  ?squadron=3  plus the seaWorld options (?hour ?wind ?cine=0 ?hud=0 ?isles=1)
 */
import type { Engine } from '@game/core/engine';
import type { Ship } from '@game/sea/ship';
import type { ShipClass } from '@game/story/data';
import { OPEN_SEA, offset, seaWorld } from '../seaWorld';

export default async function seabattle(engine: Engine, params: URLSearchParams) {
  const w = seaWorld(engine, params);
  const naval = w.naval;
  const lvl = Number(params.get('level') ?? 2);
  const h = Math.PI / 2; // sailing east along the open strip
  const base = OPEN_SEA.clone().setX(OPEN_SEA.x - 900);
  const player = naval.spawnPlayer('sloop', base, h);
  player.sailLevel = 2;
  const allyCls: ShipClass[] = ['brigantine', 'sloop', 'frigate'];
  const allies = Array.from({ length: Number(params.get('allies') ?? 2) }, (_, i) => naval.spawnAlly(allyCls[i % 3], undefined, lvl));
  for (const a of allies) a.sailLevel = 2;
  const sqCls: ShipClass[] = ['brigantine', 'frigate', 'brigantine', 'sloop'];
  const squadron: Ship[] = [];
  const n = Number(params.get('squadron') ?? 3);
  for (let i = 0; i < n; i++) {
    const s = naval.spawn(sqCls[i % sqCls.length], 'navy', offset(base, h, 620 + i * 60, (i - (n - 1) / 2) * 110), h + Math.PI, lvl);
    s.sailLevel = 3;
    naval.alarm(s, 700);
    squadron.push(s);
  }
  // Rival pirates and the Armada already at it, off the port bow.
  const battle = naval.spawnBattle(offset(base, h, 900, 450), { navy: 2, pirates: 2, level: lvl });

  const log: string[] = [];
  const at = () => engine.elapsed.toFixed(1);
  naval.onSinking = (s, by) => log.push(`sinking ${s.faction} ${s.cls} at ${at()}s${by ? ' (player)' : ''}`);
  naval.onSurrender = (s) => log.push(`struck ${s.faction} ${s.cls} at ${at()}s`);
  naval.onBoarded = (s) => log.push(`boarded ${s.cls} at ${at()}s`);
  naval.onPlayerSunk = () => log.push(`player sunk at ${at()}s`);
  battle.on((e) => log.push(`battle ${e.type}${e.type === 'end' ? ' ' + e.winner : ''} at ${at()}s`));

  return {
    ...w, player, allies, squadron, battle, log,
    status() {
      const p = naval.player;
      return {
        t: +engine.elapsed.toFixed(1),
        player: p ? { hull: Math.round(p.hull), speed: +p.speed.toFixed(1) } : null,
        lock: naval.lock?.name ?? null,
        ships: naval.ships.filter((s) => s !== p).map((s) => ({ cls: s.cls, f: s.faction, hull: Math.round(s.hull), max: s.maxHull, ai: naval.aiState(s), sink: s.sinking, str: s.surrendered, d: p ? Math.round(s.position.distanceTo(p.position)) : 0, fires: s.fires.length })),
        battle: { over: battle.over, winner: battle.winner, joined: battle.joined },
        shot: naval.camera.inShot, log,
      };
    },
  };
}
