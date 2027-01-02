/**
 * The captain comes ashore on Gull's Rest into a battle already raging: Armada marines and rival pirates trading volleys
 * behind cover, the crew at his side, and a treasure map in hand. Real island, sea, sky and post.
 *   WASD move, mouse look (click to lock), Shift sprint, Space jump, V dodge, LMB attack / fire, RMB block / aim,
 *   1 cutlass, 2 pistol, 3 powder bomb (RMB aims, LMB throws), 4 shovel (LMB digs), 5 musket / blunderbuss, Q next item,
 *   R reload, G quick bomb, E search / dig / open.
 *   ?marines=6 ?rivals=4 ?crew=3 ?level=1 ?own=0 (only cutlass and pistol) ?t=<hour> ?island=<id> ?traps=3 ?robot=1
 * window.__bench: state() (numbers for tests), robot() (plays it with key presses dispatched through the page).
 */
import type { Engine } from '@game/core/engine';
import { Environment } from '@game/render/environment';
import { Ocean } from '@game/render/ocean';
import { Post } from '@game/render/post';
import { Vfx } from '@game/render/vfx';
import { Audio } from '@game/core/audio';
import { Islands } from '@game/world/islands';
import { Land } from '@game/land/land';
import { hud, hudStore } from '@game/ui-bridge/store';

export default async function landbattle(engine: Engine, params: URLSearchParams) {
  const env = engine.add(new Environment(engine.scene, engine));
  env.setTimeOfDay(Number(params.get('t') ?? 16.3));
  const ocean = engine.add(new Ocean(engine.scene, engine));
  const islands = new Islands(engine.scene, engine.physics, engine.quality, env, engine.camera);
  const sb = islands.seabed;
  if (sb && ocean.setSeabed) ocean.setSeabed(sb.texture, sb.minX, sb.minZ, sb.size);
  const info = islands.list.find((i) => i.id === (params.get('island') ?? 'gulls-rest')) ?? islands.list[0];
  const landing = info.landings[0];
  const start = landing.pos.clone().addScaledVector(landing.inland, 9);
  islands.warm(start.x, start.z);
  engine.add({ update: () => islands.update(engine.camera.position) });
  const vfx = engine.add(new Vfx(engine.scene, engine.camera, engine.quality));
  const audio = engine.add(new Audio(engine.camera, { tier: engine.quality.tier }));
  const land = engine.add(new Land({ engine, env, vfx, audio, islands, ocean }));
  if (params.get('post') !== '0') engine.add(new Post(engine));
  await land.load();

  const own = params.get('own') !== '0';
  land.spawnPlayer(start, Math.atan2(landing.inland.x, landing.inland.z), {
    upgrades: own ? { blade: 1, pistol: 1, vitality: 0, musket: 1, blunderbuss: 1, grenades: 1 } : {},
  });
  // The battle: at the camp nearest the landing (not too close), else up the beach.
  const camps = [...info.camps].sort((a, b) => a.distanceTo(start) - b.distanceTo(start));
  const camp = camps.find((c) => c.distanceTo(start) > 25 && c.distanceTo(start) < 90) ?? start.clone().addScaledVector(landing.inland, 32);
  const battle = land.startSkirmish(camp, {
    marines: Number(params.get('marines') ?? 6), rivals: Number(params.get('rivals') ?? 4), crew: Number(params.get('crew') ?? 3), level: Number(params.get('level') ?? 1),
  });
  let kills = 0, myKills = 0, cleared = false, chests = 0, deaths = 0;
  battle.onFighterKilled = (_k, byPlayer) => { kills++; if (byPlayer) myKills++; };
  battle.onCleared = () => { cleared = true; hud.toast('The beach is yours!', 'story', 4000); };
  // The treasure: the dig site nearest the landing.
  const site = [...info.digSites].sort((a, b) => a.pos.distanceTo(start) - b.pos.distanceTo(start))[0];
  land.hunt.start({ site, island: info, title: `The hoard of ${info.name}` });
  land.hunt.onFound = () => chests++;
  const traps = Number(params.get('traps') ?? 3);
  const placed = traps > 0 ? land.placeTraps(info, 'bench', traps) : [];
  land.onHazard = (h) => { hud.set({ hazard: { kind: 'trap', text: h.text } }); setTimeout(() => hud.set({ hazard: null }), 2500); };
  land.onPlayerDeath = () => { deaths++; setTimeout(() => land.player?.revive(start), 2500); };

  // A small text HUD and the treasure map (the real ones are the site's React overlay).
  const box = document.createElement('div');
  box.style.cssText = 'position:fixed;left:12px;bottom:12px;color:#fff;font:13px/1.45 monospace;text-shadow:0 1px 2px #000;white-space:pre;pointer-events:none';
  const cue = document.createElement('div');
  cue.style.cssText = 'position:fixed;left:50%;top:58%;transform:translateX(-50%);color:#ffd24a;font:bold 30px sans-serif;text-shadow:0 2px 6px #000;pointer-events:none';
  const reticle = document.createElement('div');
  reticle.style.cssText = 'position:fixed;left:50%;top:50%;width:18px;height:18px;margin:-9px;border:2px solid #fff;border-radius:50%;opacity:.85;display:none;pointer-events:none';
  const toasts = document.createElement('div');
  toasts.style.cssText = 'position:fixed;left:50%;top:18%;transform:translateX(-50%);color:#fff;font:16px sans-serif;text-align:center;text-shadow:0 1px 3px #000;pointer-events:none';
  const map = document.createElement('canvas');
  map.width = map.height = 190;
  map.style.cssText = 'position:fixed;right:12px;top:12px;width:190px;height:190px;border-radius:8px;pointer-events:none';
  document.body.append(box, cue, reticle, toasts, map);
  const draw = () => {
    const h = hud.get(), p = h.player;
    const gun = p.weapon !== 'cutlass';
    box.textContent = `hp ${p.hp}/${p.maxHp}  stamina ${Math.round(p.stamina * 100)}  ${p.weapon}${gun ? ` ${p.ammo}/1${p.reloading ? `  loading: ${p.reloadStage} ${Math.round((p.reload ?? 0) * 100)}%` : ''}` : ''}` +
      `  [${(p.weapons ?? []).join(' ')}]${p.grenade !== undefined ? `  grenade ${p.grenade >= 1 ? 'ready' : Math.round(p.grenade * 100) + '%'}` : ''}` +
      (h.prompt ? `\n[E] ${h.prompt.text}${h.prompt.hold ? ` ${Math.round((h.prompt.progress ?? 0) * 100)}%` : ''}` : '') +
      (h.hunt ? `\nTreasure: ${h.hunt.label} (${Math.round(h.hunt.heat * 100)}%)` : '') +
      (h.battle ? `\nArmada ${h.battle.navy}  Pirates ${h.battle.rival}  Crew ${h.battle.crew}` : '') +
      (h.boss ? `\n${h.boss.name} ${h.boss.hp}/${h.boss.maxHp}` : '') + (h.hazard ? `\n!! ${h.hazard.text}` : '') + `\nkills ${kills} (yours ${myKills})  chests ${chests}`;
    cue.textContent = h.cue ? `${h.cue.text}  [${h.cue.action === 'dodge' ? 'V' : 'RMB'}]` : '';
    reticle.style.display = h.aiming ? 'block' : 'none';
    toasts.textContent = h.toasts.map((t) => t.text).join('\n');
  };
  hudStore.subscribe(draw);
  draw();
  const ctx = map.getContext('2d')!;
  const drawMap = () => {
    const m = hud.get().treasureMap, pl = land.player;
    ctx.clearRect(0, 0, 190, 190);
    if (!m || !pl) return;
    ctx.fillStyle = 'rgba(232,214,170,0.92)';
    ctx.fillRect(0, 0, 190, 190);
    const c = info.center, s = 80 / (info.radius * 1.2);
    const X = (x: number) => 95 + (x - c.x) * s, Y = (z: number) => 95 + (z - c.z) * s;
    if (m.outline) { ctx.beginPath(); m.outline.forEach((q, i) => (i ? ctx.lineTo(X(q.x), Y(q.z)) : ctx.moveTo(X(q.x), Y(q.z)))); ctx.closePath(); ctx.fillStyle = '#c9a86a'; ctx.fill(); ctx.strokeStyle = '#6b4a22'; ctx.stroke(); }
    ctx.fillStyle = '#3a2410'; ctx.font = '9px serif';
    for (const l of m.landmarks) { ctx.fillRect(X(l.x) - 1.5, Y(l.z) - 1.5, 3, 3); ctx.fillText(l.name, X(l.x) + 3, Y(l.z) - 2); }
    ctx.strokeStyle = m.found ? '#2a7a2a' : '#a01010'; ctx.lineWidth = 2; ctx.setLineDash([4, 3]);
    ctx.beginPath(); ctx.arc(X(m.x), Y(m.z), m.radius * s, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]); ctx.lineWidth = 1;
    ctx.fillStyle = '#0050c0'; ctx.beginPath(); ctx.arc(X(pl.pos.x), Y(pl.pos.z), 3, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#3a2410'; ctx.fillText(m.title, 6, 12);
  };
  setInterval(drawMap, 250);

  // ---- Robot: plays with key and mouse events dispatched through the page (the same path as a real keyboard).
  const canvas = engine.canvas;
  const held = new Set<string>();
  const key = (code: string, on: boolean) => {
    if (on === held.has(code)) return;
    if (on) held.add(code); else held.delete(code);
    window.dispatchEvent(new KeyboardEvent(on ? 'keydown' : 'keyup', { code, bubbles: true }));
  };
  const tap = (code: string) => { key(code, true); setTimeout(() => key(code, false), 60); };
  const mouse = (button: number, on: boolean) => {
    const code = `Mouse${button}`;
    if (on === held.has(code)) return;
    if (on) held.add(code); else held.delete(code);
    (on ? canvas : window).dispatchEvent(new MouseEvent(on ? 'mousedown' : 'mouseup', { button, bubbles: true }));
  };
  let robotOn = false;
  const robot = () => {
    if (robotOn) return;
    robotOn = true;
    let t = 0;
    setInterval(() => {
      const p = land.player;
      if (!p || !p.alive) { for (const k of [...held]) if (k.startsWith('Key')) key(k, false); return; }
      t += 0.1;
      const foes = land.enemies.filter((e) => e.alive);
      let best = foes[0], bd = Infinity;
      for (const f of foes) { const d = f.pos.distanceTo(p.pos); if (d < bd) { bd = d; best = f; } }
      const goal = best ? best.pos : site.pos;
      const h = hud.get();
      // Keep the camera behind the captain the way a touch drag would.
      const want = Math.atan2(goal.x - p.pos.x, goal.z - p.pos.z);
      const camFwd = p.camera.yaw + Math.PI;
      const dy = Math.atan2(Math.sin(want - camFwd), Math.cos(want - camFwd));
      engine.input.addLook(-dy * 0.35, 0);
      if (h.cue?.action === 'dodge') tap('KeyV');
      const gunRange = best && bd > 10 && bd < 35;
      if (gunRange && p.owned.includes('musket') && p.weapon !== 'musket' && p.guns.musket.loaded) tap('Digit5');
      if (!gunRange && p.weapon !== 'cutlass' && bd < 7) tap('Digit1');
      const d = best ? bd : Math.hypot(goal.x - p.pos.x, goal.z - p.pos.z);
      const walk = best ? (p.weapon === 'cutlass' ? d > 2.2 : d > 14) : d > 2;
      key('KeyW', walk && Math.abs(dy) < 1.2);
      key('KeyA', walk && dy > 0.35);
      key('KeyD', walk && dy < -0.35);
      key('ShiftLeft', walk && d > 12);
      if (best && p.gun) {
        mouse(2, p.gun.loaded && Math.abs(dy) < 0.3);
        if (p.aiming && (t * 10) % 8 < 1) { mouse(0, true); setTimeout(() => mouse(0, false), 50); }
      } else mouse(2, false);
      if (best && p.weapon === 'cutlass' && d < 6 && (t * 10) % 3 < 1) { mouse(0, true); setTimeout(() => mouse(0, false), 50); }
      if (best && d < 12 && p.grenadeCharge >= 1 && foes.length > 2 && (t * 10) % 50 < 1) tap('KeyG');
      if (!best) key('KeyE', Math.hypot(site.pos.x - p.pos.x, site.pos.z - p.pos.z) < 3);
    }, 100);
  };
  if (params.get('robot') === '1') setTimeout(robot, 500);

  return {
    land, info, site, battle, camp, traps: placed,
    robot,
    map: () => hud.get().treasureMap,
    state: () => {
      const p = land.player!;
      const f = p.focus;
      const scr = p.char.root.position.clone().setY(p.pos.y + 1).project(engine.camera);
      const foe = land.enemies.filter((e) => e.alive).sort((a, b) => a.pos.distanceTo(p.pos) - b.pos.distanceTo(p.pos))[0];
      return {
        scr: [+scr.x.toFixed(3), +scr.y.toFixed(3)], camDist: +engine.camera.position.distanceTo(p.pos).toFixed(2),
        camFwd: (() => { const v = engine.camera.getWorldDirection(p.pos.clone()); return [+v.x.toFixed(3), +v.z.toFixed(3)]; })(),
        nearest: foe ? { x: +foe.pos.x.toFixed(2), z: +foe.pos.z.toFixed(2), hp: Math.round(foe.hp), d: +foe.pos.distanceTo(p.pos).toFixed(2), kind: foe.kind } : null,
        pos: p.pos.toArray().map((v) => +v.toFixed(2)), yaw: +p.yaw.toFixed(3), camYaw: +p.camera.yaw.toFixed(3), camPitch: +p.camera.pitch.toFixed(3),
        camPos: engine.camera.position.toArray().map((v) => +v.toFixed(2)), hp: Math.round(p.hp), action: p.action, combo: p.comboStep, weapon: p.weapon,
        aiming: p.aiming, guarding: p.guarding, tally: { ...p.tally }, loaded: p.gun?.loaded ?? null, reload: p.gun?.t ?? null, stage: p.gun?.stage ?? null,
        focus: f ? +f.pos.distanceTo(p.pos).toFixed(2) : null, kills, myKills, cleared, chests, deaths, hunt: hud.get().hunt, dig: land.dig.phase,
        searches: land.hunt.searches, verdict: land.hunt.lastVerdict, siteD: +Math.hypot(site.pos.x - p.pos.x, site.pos.z - p.pos.z).toFixed(1),
        battle: hud.get().battle, cue: hud.get().cue?.text ?? null,
        foes: land.enemies.filter((e) => e.alive).map((e) => ({ k: e.kind, act: e.act, mode: e.mode, hp: Math.round(e.hp), d: +e.pos.distanceTo(p.pos).toFixed(1) })),
        stats: { ...engine.stats },
      };
    },
  };
}
