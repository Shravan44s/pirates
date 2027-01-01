/**
 * Co-op test bench: two (or more) tabs of this page play together. On foot by default (the captain on the test dune,
 * Armada marines at a camp up the slope); ?sea=1 puts each captain on a sloop with two navy brigs (host AI) instead.
 *   ?net=local (BroadcastChannel between tabs of this browser, the default) | supabase (&sbUrl=...&sbKey=<publishable key>)
 *   ?auto=host          create a room at once (the code shows top left and in __bench.state().code)
 *   ?auto=join&code=XX  join that room
 *   ?name=Anne  ?n=<marines> ?level=1..5
 * The handle (window.__bench) has create(), join(code), ready(), start(), state(), and move/hold/press for robots.
 * Keys as in the landfight bench (WASD, mouse, LMB cutlass ...) or the naval bench at sea (A/D, W/S, Q/E).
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
import { Naval } from '@game/sea/naval';
import { Ocean } from '@game/render/ocean';
import { Islands } from '@game/world/islands';
import { testTerrain } from '@game/land/dev/benchGround';
import { hud, hudStore } from '@game/ui-bridge/store';
import { Coop } from '@game/net/coop';
import { LocalTransport, SupabaseTransport, type Transport } from '@game/net/transport';
import { createClient } from '@supabase/supabase-js';

const seaHome = new THREE.Vector3();

/** The nearest point to (x, z) with at least 40 m of water under it (the real archipelago has shoals everywhere). */
function deep(islands: IslandsAPI, x: number, z: number) {
  for (let r = 0; r < 3000; r += 60) {
    for (let a = 0; a < Math.PI * 2; a += r ? 30 / r : 7) {
      const px = x + Math.cos(a) * r, pz = z + Math.sin(a) * r;
      if (islands.depthAt(px, pz) > 40 && islands.depthAt(px + 60, pz) > 30 && islands.depthAt(px - 60, pz) > 30 && islands.depthAt(px, pz + 60) > 30 && islands.depthAt(px, pz - 60) > 30) return new THREE.Vector3(px, 0, pz);
    }
  }
  return new THREE.Vector3(x, 0, z);
}

export default async function coopBench(engine: Engine, params: URLSearchParams) {
  const sea = params.get('sea') === '1';
  const name = params.get('name') ?? (params.get('auto') === 'join' ? 'Bonny' : 'Anne');
  const env = engine.add(new Environment(engine.scene, engine));
  env.setTimeOfDay(Number(params.get('t') ?? 15.5));
  const vfx = engine.add(new Vfx(engine.scene, engine.camera, engine.quality));
  const audio = engine.add(new Audio(engine.camera, { tier: engine.quality.tier }));
  if (params.get('post') !== '0') engine.add(new Post(engine));

  let land: Land | undefined;
  let deaths = 0, minHp = 100;
  setInterval(() => { if (land?.player) minHp = Math.min(minHp, Math.round(land.player.hp)); }, 50);
  let naval: Naval | undefined;
  let islands: IslandsAPI;
  const camp = new THREE.Vector3(0, 0, 14);
  const start = new THREE.Vector3(0, 0, -6);

  if (!sea) {
    const terrain = testTerrain(engine.physics);
    engine.scene.add(terrain.mesh);
    const water = new THREE.Mesh(new THREE.PlaneGeometry(80, 80).rotateX(-Math.PI / 2), new THREE.MeshStandardNodeMaterial({ color: 0x1f5f6e, roughness: 0.08, transparent: true, opacity: 0.8 }));
    engine.scene.add(water);
    const island: IslandInfo = {
      id: 'bench', name: 'Test Dune', biome: 'tropical', center: new THREE.Vector3(), radius: 40,
      landings: [{ pos: start.clone(), inland: new THREE.Vector3(0, 0, 1) }], digSites: [], camps: [camp], anchorages: [], danger: 1,
    };
    islands = {
      list: [island],
      groundHeight: (x, z) => (Math.abs(x) < 40 && Math.abs(z) < 40 ? terrain.height(x, z) : -20),
      groundNormal: (_x, _z, out) => out.set(0, 1, 0),
      islandAt: () => island,
      depthAt: (x, z) => -terrain.height(x, z),
      update: () => {},
    };
    land = engine.add(new Land({ engine, env, vfx, audio, islands }));
    await land.load();
    land.spawnPlayer(start, 0, { seed: name });
    land.onPlayerDeath = () => { deaths++; setTimeout(() => land?.player?.revive(start), 2500); };
    hud.set({ mode: 'land' });
  } else {
    const ocean = engine.add(new Ocean(engine.scene, engine));
    vfx.ocean = ocean;
    const isl = new Islands(engine.scene, engine.physics, engine.quality, env, engine.camera);
    islands = isl;
    naval = engine.add(new Naval({ engine, env, ocean, vfx, audio, islands: isl }));
    seaHome.copy(deep(isl, 0, 0));
    const s = naval.spawnPlayer('sloop', seaHome.clone(), 0.3);
    s.sailLevel = 1;
    hud.set({ mode: 'sea' });
  }

  // After naval and land: co-op steers partners' ships after the naval step.
  const sbUrl = params.get('sbUrl'), sbKey = params.get('sbKey');
  const supa = params.get('net') === 'supabase' && sbUrl && sbKey ? createClient(sbUrl, sbKey) : null;
  const transport = (): Transport => (supa ? new SupabaseTransport(supa) : new LocalTransport());
  const coop = engine.add(new Coop({ transport, name: () => name }));
  coop.attach({ engine, islands, land, naval });
  let started = 0;
  coop.onStart = (spot, slot) => {
    started++;
    if (land?.player) {
      const p = new THREE.Vector3(spot.x + slot * 2.5, 0, spot.z);
      p.y = islands.groundHeight(p.x, p.z);
      land.player.teleport(p, 0);
    }
    if (naval?.player && slot > 0) {
      // A guest's sloop appears abeam of the host's, in deep water.
      const s = naval.spawnPlayer('sloop', deep(islands, spot.x + 45 * slot, spot.z - 20 * slot), 0.3);
      s.sailLevel = target ? 0 : 1;
      s.anchored = target;
    }
    if (coop.canSpawnWorld()) spawnWorld(spot);
  };
  coop.onHostChanged = (host) => { if (host) log.push('became host'); };
  let kills = 0, killsMine = 0;
  coop.onEnemyKilled = (_k, byMe) => { kills++; if (byMe) killsMine++; };
  if (land) land.onEnemyKilled = () => { kills++; };
  const log: string[] = [];

  // ?target=1: a captain-less brig lies 90 m off the first guest's port side (a sure target for the robot test).
  const target = params.get('target') === '1';
  function spawnWorld(spot: { x: number; z: number }) {
    if (naval && target) {
      const g = deep(islands, spot.x + 45, spot.z - 20);
      const h = 0.3;
      naval.spawn('brigantine', 'navy', new THREE.Vector3(g.x + Math.cos(h) * 90, 0, g.z - Math.sin(h) * 90), h, 1, { ai: false });
      return;
    }
    if (land) {
      land.spawnEnemies(camp, Number(params.get('n') ?? 3), 'marine', Number(params.get('level') ?? 1));
    }
    if (naval) {
      naval.spawn('brigantine', 'navy', deep(islands, seaHome.x + 160, seaHome.z + 330), Math.PI + 0.4, 1);
      naval.spawn('brigantine', 'navy', deep(islands, seaHome.x - 260, seaHome.z + 420), Math.PI - 0.3, 1);
    }
  }

  // Text HUD (the site uses the React lobby and party list in components/lobby).
  const box = document.createElement('div');
  box.style.cssText = 'position:fixed;left:12px;top:64px;color:#fff;font:14px/1.45 monospace;text-shadow:0 1px 2px #000;white-space:pre;pointer-events:none;background:rgba(0,0,0,.35);padding:8px 10px;border-radius:8px';
  document.body.appendChild(box);
  const draw = () => {
    const c = hud.get().coop;
    if (!c) return;
    const lines = [
      `CO-OP ${c.phase.toUpperCase()}  ${c.code ?? ''}  ${c.transport ?? ''}${c.host ? '  (host)' : ''}${c.ping !== null ? `  ping ${c.ping} ms` : ''}`,
      ...c.players.map((p) => `${p.me ? '>' : ' '} ${p.name.padEnd(8)} ${p.host ? 'host ' : '     '}${p.ready ? 'ready ' : '      '}${p.where.padEnd(5)} ${p.maxHp ? `${p.hp}/${p.maxHp}` : ''}${p.ping !== null ? `  ${p.ping} ms` : ''}`),
      c.error ? `! ${c.error}` : '',
      coop.stats ? `sent ${coop.stats.sentPerSec}/s  recv ${coop.stats.recvPerSec}/s  ${coop.stats.bytesPerSec} B/s` : '',
    ];
    box.textContent = lines.filter(Boolean).join('\n');
  };
  hudStore.subscribe(draw);

  if (params.get('auto') === 'host') void coop.create(name);
  if (params.get('auto') === 'join' && params.get('code')) void coop.join(params.get('code')!, name);

  const input = engine.input;
  return {
    coop,
    land,
    naval,
    create: () => coop.create(name),
    join: (code: string) => coop.join(code, name),
    ready: () => coop.setReady(true),
    start: () => coop.start(),
    /** Turns the camera to look at a point (for screenshots). */
    face: (x: number, z: number) => {
      const pl = land?.player;
      if (pl) pl.camera.yaw = Math.atan2(-(x - pl.pos.x), -(z - pl.pos.z));
    },
    move: (x: number, y: number) => input.setVirtualMove(x, y),
    hold: (a: Action, on: boolean) => input.setVirtual(a, on),
    press: (a: Action) => input.pressVirtual(a),
    state: () => {
      const c = hud.get().coop;
      const me = land?.player;
      const lnet = (coop as unknown as { landNet: { captains: Map<string, { pos: THREE.Vector3; onLand: boolean }>; puppets: Map<number, { hp: number; dead: boolean; pos: THREE.Vector3 }> } | null }).landNet;
      const r = (v: THREE.Vector3) => [+v.x.toFixed(2), +v.z.toFixed(2)];
      return {
        code: c?.code ?? null, phase: c?.phase, host: c?.host, error: c?.error, started, kills, killsMine, log,
        players: c?.players.map((p) => ({ name: p.name, where: p.where, hp: p.hp, ping: p.ping, host: p.host, ready: p.ready })),
        me: me ? { pos: r(me.pos), hp: Math.round(me.hp), camYaw: +me.camera.yaw.toFixed(3), deaths, minHp } : null,
        ship: naval?.player ? { pos: r(naval.player.position), hull: Math.round(naval.player.hull), fires: naval.player.fires.length, aground: naval.player.aground, speed: +naval.player.speed.toFixed(1), sail: naval.player.sailLevel, anchored: naval.player.anchored } : null,
        remotes: lnet ? [...lnet.captains.values()].filter((x) => x.onLand).map((x) => r(x.pos)) : [],
        remoteShips: naval ? naval.ships.filter((s) => s.faction === 'player' && s !== naval!.player).map((s) => ({ pos: r(s.position), hull: Math.round(s.hull) })) : [],
        enemies: land ? land.enemies.map((e) => ({ hp: Math.round(e.hp), mode: e.mode, pos: r(e.pos) })) : [],
        puppets: lnet ? [...lnet.puppets.entries()].map(([id, p]) => ({ id, hp: Math.round(p.hp), dead: p.dead, pos: r(p.pos) })) : [],
        ships: naval ? naval.ships.filter((s) => s.faction !== 'player').map((s) => ({ id: s.id, cls: s.cls, hull: Math.round(s.hull), maxHull: s.maxHull, sinking: s.sinking, pos: r(s.position) })) : [],
        stats: coop.stats ? { ...coop.stats } : null,
        counters: JSON.parse(JSON.stringify(coop.counters)),
      };
    },
  };
}
