/**
 * Cinematics bench: the whole world (as boot.ts builds it) plus the camera director.
 *   ?shot=intro|arrival|chest|sink|boss|victory|quest|ashore   plays that sequence (loops it with ?loop=1)
 *   &heading=0.9    the heading of the ship in the sea victory (the scene turns its cameras to the sun)
 *   ?island=<id>                                   for arrival (default ashfall)
 *   ?still=hero|sea|land|treasure|port|characters  stages a website still (cinema/media.ts)
 *   ?portrait=rook|mags|tamsin|isolde|hale         a 4:5 character portrait
 *   ?hero=1[&fps=30]                               the hero loop; __bench.capture.start() / step() drive it frame by frame
 *   ?clip=sea|land|treasure[&seconds=8]            a still's scene as a drifting video loop (same capture handle)
 *   ?cam=x,y,z&look=x,y,z&hour=&weather=&fov=      scout a camera position
 *   ?overlay=0                                     hides the preview letterbox, captions and subtitles
 */
import * as THREE from 'three/webgpu';
import type { Engine } from '@game/core/engine';
import type { Weather } from '@game/core/types';
import { Audio } from '@game/core/audio';
import { Environment } from '@game/render/environment';
import { Ocean } from '@game/render/ocean';
import { Post } from '@game/render/post';
import { Vfx } from '@game/render/vfx';
import { Islands } from '@game/world/islands';
import { Naval } from '@game/sea/naval';
import { Land } from '@game/land/land';
import { hudStore } from '@game/ui-bridge/store';
import type { Sequence } from '@game/cinema/director';
import { Cinema } from '@game/cinema/cinema';
import { deckAt, deckFigure, helmZ, stageShip } from '@game/cinema/world';
import { introSequence } from '@game/cinema/intro';
import { arrivalShot, bossIntro, chestShot, sinkShot, victoryShot } from '@game/cinema/moments';
import { loadCharacterAssets } from '@game/land/assets';
import { Chest } from '@game/land/chest';
import { createCrewFigure, type CrewFigure } from '@game/land/crew';
import type { Variant } from '@game/land/variants';
import { HERO_LOOP, MEDIA, STILLS, heroLoop, portrait } from '@game/cinema/media';

const vec = (s: string | null) => (s ? new THREE.Vector3(...s.split(',').map(Number)) : null);

export default async function cinema(engine: Engine, params: URLSearchParams) {
  const env = engine.add(new Environment(engine.scene, engine));
  const ocean = engine.add(new Ocean(engine.scene, engine));
  const vfx = engine.add(new Vfx(engine.scene, engine.camera, engine.quality));
  vfx.ocean = ocean;
  const audio = engine.add(new Audio(engine.camera, { tier: engine.quality.tier }));
  const islands = new Islands(engine.scene, engine.physics, engine.quality, env, engine.camera);
  const sb = islands.seabed;
  if (sb && ocean.setSeabed) ocean.setSeabed(sb.texture, sb.minX, sb.minZ, sb.size);
  const naval = engine.add(new Naval({ engine, env, ocean, vfx, audio, islands }));
  const land = engine.add(new Land({ engine, env, vfx, audio, islands, ocean }));
  await land.load();
  const post = engine.add(new Post(engine));
  naval.setControlsEnabled(false);
  naval.camera.disable();
  land.setCameraActive(false);
  engine.add({ update: () => islands.update(engine.camera.position) });
  const cinema = new Cinema({ engine, env, ocean, islands, naval, vfx, audio, land, post });
  const { director, world: w } = cinema;

  env.setTimeOfDay(Number(params.get('hour') ?? 17));
  if (params.get('weather')) env.setWeather(params.get('weather') as Weather, 0);
  if (params.get('overlay') !== '0') overlay();

  const cam = vec(params.get('cam'));
  if (cam) {
    const look = vec(params.get('look')) ?? new THREE.Vector3();
    engine.camera.position.copy(cam);
    engine.camera.lookAt(look);
    engine.camera.fov = Number(params.get('fov') ?? 50);
    engine.camera.updateProjectionMatrix();
    islands.warm(cam.x, cam.z);
    return { w, islands: islands.list.map((i) => ({ id: i.id, c: i.center.toArray().map(Math.round), r: i.radius, land: i.landings.map((l) => l.pos.toArray().map(Math.round)), anch: i.anchorages.map((a) => a.toArray().map(Math.round)) })) };
  }
  // The player's sloop at anchor off Gull's Rest, where a new game starts.
  const gulls = islands.list.find((i) => i.id === 'gulls-rest')!;
  const a = gulls.anchorages[0];
  let sloop = naval.spawnPlayer('sloop', a.clone(), Math.atan2(a.x - gulls.center.x, a.z - gulls.center.z));
  sloop.anchored = true;
  naval.camera.disable();
  naval.setControlsEnabled(false);
  const island = islands.list.find((i) => i.id === (params.get('island') ?? 'ashfall')) ?? islands.list[0];

  /** Puts the player's sloop under sail at `pos`, heading `h`, already moving. */
  const sail = (pos: THREE.Vector3, h: number, speed = 6) => {
    sloop = naval.spawnPlayer('sloop', pos, h);
    naval.camera.disable();
    naval.setControlsEnabled(false);
    sloop.sailLevel = 2;
    sloop.body.setLinvel({ x: Math.sin(h) * speed, y: 0, z: Math.cos(h) * speed }, true);
    islands.warm(pos.x, pos.z);
    return sloop;
  };
  /** Somewhere in open water, with the camera already there so the sea and sky are ready. */
  const OPEN = new THREE.Vector3(-400, 0, -600);
  const park = (p: THREE.Vector3) => { engine.camera.position.set(p.x - 40, 12, p.z - 40); engine.camera.lookAt(p); };
  const wait = (s: number) => new Promise((r) => setTimeout(r, s * 1000));

  const stage: Record<string, () => Promise<Sequence>> = {
    intro: async () => introSequence(w, { ship: sloop, hint: { text: 'Sail close to the beach and go ashore', actions: ['board'] } }),
    arrival: async () => {
      const d = island.center.clone().setY(0);
      const dir = new THREE.Vector3(1, 0, 0.35).normalize();
      const start = d.clone().addScaledVector(dir, -(island.radius + 700));
      const s = sail(start, Math.atan2(dir.x, dir.z), 7);
      park(start);
      await wait(1);
      return arrivalShot(w, island, s);
    },
    chest: async () => {
      // The captain over a chest on the beach of Gull's Rest, two of the crew watching.
      const l = gulls.landings[0];
      const c = l.pos.clone().addScaledVector(l.inland, 14);
      c.y = islands.groundHeight(c.x, c.z);
      const assets = await loadCharacterAssets();
      const chest = new Chest(assets.prop);
      chest.root.position.copy(c);
      chest.root.rotation.y = Math.atan2(-l.inland.x, -l.inland.z);
      engine.scene.add(chest.root);
      engine.add({ update: (dt) => chest.update(dt, engine.elapsed) });
      const front = new THREE.Vector3(Math.sin(chest.root.rotation.y), 0, Math.cos(chest.root.rotation.y));
      const at = c.clone().addScaledVector(front, 0.75);
      const yaw = Math.atan2(-front.x, -front.z);
      const ground = (x: number, z: number) => islands.groundHeight(x, z);
      const cap = await createCrewFigure('captain', 'idle', { seed: 'captain', camera: engine.camera, ground });
      cap.root.position.copy(at).setY(ground(at.x, at.z));
      cap.root.rotation.y = yaw;
      engine.scene.add(cap.root);
      engine.add(cap);
      const crew: { char: CrewFigure['char'] }[] = [];
      for (const [k, v, pose] of [[1, 'crew', 'idle'], [-1, 'crewF', 'foldArms']] as const) {
        const side = new THREE.Vector3(-front.z, 0, front.x).multiplyScalar(k * 1.8).addScaledVector(front, 2.2).add(c);
        const f = await createCrewFigure(v, pose, { seed: `watch-${k}`, camera: engine.camera, ground });
        f.root.position.copy(side).setY(ground(side.x, side.z));
        f.root.rotation.y = Math.atan2(c.x - side.x, c.z - side.z);
        engine.scene.add(f.root);
        engine.add(f);
        crew.push(f);
      }
      park(c);
      await wait(1);
      // As in the dig: the captain takes the lid, it comes up at 0.85 s, and closes 2.6 s later as the chest is lifted.
      cap.setPose('chestOpen');
      setTimeout(() => chest.setOpen(1), 850);
      setTimeout(() => { chest.setOpen(0); cap.setPose('carry'); }, 3450);
      return chestShot(w, c, at, {
        hero: cap.char, crew: () => crew, opened: () => chest.isOpen,
        title: 'Treasure!', sub: () => 'Doubloons x3: 1,200 gold, 2 jewels',
      });
    },
    sink: async () => {
      const s = sail(OPEN.clone(), 0.6, 5);
      const foe = stageShip(w, 'brigantine', 'navy', OPEN.clone().add(new THREE.Vector3(90, 0, 60)), 0.6 + Math.PI * 0.5, 1, 3);
      park(foe.position);
      void s;
      await wait(1.5);
      foe.hull = 0;
      return sinkShot(w, foe);
    },
    boss: async () => {
      const s = sail(OPEN.clone(), 0.4, 5);
      const boss = stageShip(w, 'manowar', 'navy', OPEN.clone().add(new THREE.Vector3(120, 0, 380)), Math.PI + 0.4, 2, 6, 5);
      park(boss.position);
      void s;
      await wait(1);
      return bossIntro(w, boss, 'Iron Sovereign');
    },
    victory: async () => {
      // As Cinema.victory stages it: the captain at the wheel and two hands on deck, hidden until the scene starts.
      // (In the game, characters have been on screen long before: here they stand in view while the camera waits.)
      const s = sail(OPEN.clone(), Number(params.get('heading') ?? 0.9), 6);
      park(s.position);
      const z = helmZ(s) - 0.55, at = (x: number, zz: number) => new THREE.Vector3(x, deckAt(s, zz), zz);
      const cast = await Promise.all([
        deckFigure(w, s, 'captain', 'helm', at(0, z), 0, 'captain'),
        deckFigure(w, s, 'crew', 'idle', at(1.1, -1.6), 0.3, 'rook'),
        deckFigure(w, s, 'crewF', 'idle', at(-1, -0.6), -0.3, 'mags'),
      ]);
      engine.camera.position.copy(s.position).add(new THREE.Vector3(12, 6, 12));
      engine.camera.lookAt(s.position);
      await wait(1);
      for (const a of cast) a.fig.root.visible = false;
      return victoryShot(w, { ship: s, title: 'Chapter 1 complete', sub: 'Marooned', deck: { captain: cast[0], crew: cast.slice(1) } });
    },
    quest: async () => {
      const s = sail(OPEN.clone(), 0.9, 6);
      park(s.position);
      await wait(1);
      return victoryShot(w, { ship: s, short: true, title: 'A Port in the Storm', sub: 'Complete! 400 gold' });
    },
    ashore: async () => {
      // The captain and two hands on the beach of Gull's Rest: the victory ashore.
      const l = gulls.landings[0];
      const c = l.pos.clone().addScaledVector(l.inland, 12);
      const ground = (x: number, z: number) => islands.groundHeight(x, z);
      c.y = ground(c.x, c.z);
      const yaw = Math.atan2(-l.inland.x, -l.inland.z);
      const fig = async (v: Variant, x: number, zz: number, seed: string) => {
        const p = c.clone().add(new THREE.Vector3(x, 0, zz).applyAxisAngle(new THREE.Vector3(0, 1, 0), yaw));
        const f = await createCrewFigure(v, 'idle', { seed, camera: engine.camera, ground });
        f.root.position.copy(p).setY(ground(p.x, p.z));
        f.root.rotation.y = yaw;
        engine.scene.add(f.root);
        engine.add(f);
        return f;
      };
      const cap = await fig('captain', 0, 0, 'captain');
      const crew = [await fig('crew', 1.6, -1.8, 'rook'), await fig('crewF', -1.7, -1.4, 'mags')];
      park(c);
      await wait(1);
      return victoryShot(w, { hero: cap.root, captain: cap.char, crew: () => crew, title: 'Chapter 1 complete', sub: 'Marooned' });
    },
  };

  // Website media: a staged still, or the hero loop with a frame-by-frame capture handle for tools/render-media.mjs.
  const clip = params.get('clip');
  if (clip) MEDIA.loop = true;
  if (params.get('seconds')) MEDIA.seconds = Number(params.get('seconds'));
  const stillName = params.get('still') ?? clip;
  if (params.get('portrait')) await portrait(w, params.get('portrait')!);
  if (stillName) {
    const make = STILLS[stillName];
    if (!make) throw new Error(`no still ${stillName}; have ${Object.keys(STILLS).join(', ')}`);
    await make(w);
  }
  let capture: { fps: number; seconds: number; tail: number; start(): void; step(): void } | null = null;
  if (params.get('hero') === '1' || clip) {
    if (!clip) await heroLoop(w);
    const fps = Number(params.get('fps') ?? 30);
    capture = {
      fps, ...HERO_LOOP,
      /** Stop the real-time loop: from here on the page only moves when step() is called. */
      start: () => engine.stop(),
      /** One video frame: fixed steps at 60 Hz with a visual update after each, then one render. */
      step: () => {
        const n = Math.round(60 / fps);
        for (let i = 0; i < n; i++) engine.simulate(1 / 60);
        engine.renderFn();
      },
    };
  }

  const shot = params.get('shot');
  // As the game does when play starts: every effect's shaders compiled long before the first scene needs them.
  if (shot) cinema.prewarm();
  const log: string[] = [];
  const play = async (name: string) => {
    const make = stage[name];
    if (!make) throw new Error(`no shot ${name}; have ${Object.keys(stage).join(', ')}`);
    const seq = await make();
    seq.keepCamera = true;
    // ?from=<shot name> starts part-way through, for reviewing one shot.
    const from = seq.shots.findIndex((x) => x.name === params.get('from'));
    if (from > 0) { seq.shots = seq.shots.slice(from); seq.shots[0].fadeIn = false; }
    const t0 = engine.elapsed;
    await director.play(seq);
    log.push(`${name} done in ${(engine.elapsed - t0).toFixed(1)}s`);
  };
  if (shot) {
    const go = async () => { do await play(shot); while (params.get('loop') === '1'); };
    void go();
  }
  return { w, cinema, capture, play, log, director, sloop: () => sloop, current: () => director.current, intro: () => introSequence(w, { ship: sloop }) };
}

/** A stand-in for the website's letterbox, title card and subtitles, so shots can be reviewed in the bench. */
function overlay() {
  const el = document.createElement('div');
  el.innerHTML = `<style>
    .cz-bar{position:fixed;left:0;right:0;height:0;background:#000;transition:height 1.1s cubic-bezier(.2,.7,.2,1);z-index:5}
    .cz-cap{position:fixed;left:0;right:0;top:17vh;display:flex;flex-direction:column;align-items:center;justify-content:center;color:#f3e6c4;
      font-family:'Iowan Old Style','Palatino',Georgia,serif;text-align:center;opacity:0;transition:opacity 1.2s;z-index:6;text-shadow:0 2px 18px #000}
    .cz-cap b{font-size:7.2vh;letter-spacing:.14em;font-weight:500;text-transform:uppercase}
    .cz-cap i{font-size:2.3vh;letter-spacing:.32em;text-transform:uppercase;font-style:normal;margin-top:1.6vh;opacity:.85}
    .cz-sub{position:fixed;left:0;right:0;bottom:13.5vh;text-align:center;color:#fff;font:500 2.4vh/1.4 system-ui,sans-serif;
      text-shadow:0 1px 6px #000;z-index:6;opacity:0;transition:opacity .4s}
    .cz-sub span{color:#e9c27a;font-weight:700;margin-right:.6em;text-transform:uppercase;font-size:.8em;letter-spacing:.12em}
  </style><div class="cz-bar" style="top:0"></div><div class="cz-bar" style="bottom:0"></div>
  <div class="cz-cap"><b></b><i></i></div><div class="cz-sub"></div>`;
  document.body.appendChild(el);
  const bars = el.querySelectorAll<HTMLElement>('.cz-bar');
  const cap = el.querySelector<HTMLElement>('.cz-cap')!;
  const sub = el.querySelector<HTMLElement>('.cz-sub')!;
  const draw = () => {
    const s = hudStore.getState();
    bars.forEach((b) => (b.style.height = s.cinematic ? '11vh' : '0'));
    if (s.caption) { cap.querySelector('b')!.textContent = s.caption.title; cap.querySelector('i')!.textContent = s.caption.sub ?? ''; }
    cap.style.opacity = s.caption ? '1' : '0';
    if (s.subtitle) sub.innerHTML = `<span>${s.subtitle.speaker}</span>${s.subtitle.line}`;
    sub.style.opacity = s.subtitle ? '1' : '0';
  };
  hudStore.subscribe(draw);
  draw();
}
