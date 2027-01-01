/**
 * Cinematics bench: the whole world (as boot.ts builds it) plus the camera director.
 *   ?shot=intro|arrival|chest|sink|boss|victory   plays that sequence (loops it with ?loop=1)
 *   ?island=<id>                                   for arrival (default ashfall)
 *   ?still=<name>                                  stages a website still (see cinema/media.ts)
 *   ?hero=1                                        the hero loop (see cinema/media.ts); __bench.capture drives it frame by frame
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
import { Director } from '@game/cinema/director';
import { floorOf, syncSky, type CinemaWorld } from '@game/cinema/world';
import { introSequence } from '@game/cinema/intro';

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
  const director = engine.add(new Director({ engine, post, floor: floorOf(ocean, islands), afterCamera: syncSky(env, engine.camera) }));
  const w: CinemaWorld = { engine, env, ocean, islands, naval, vfx, audio, land, director };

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
  const sloop = naval.spawnPlayer('sloop', a.clone(), Math.atan2(a.x - gulls.center.x, a.z - gulls.center.z));
  sloop.anchored = true;
  naval.camera.disable();
  naval.setControlsEnabled(false);

  const shot = params.get('shot');
  const log: string[] = [];
  const play = async (name: string) => {
    const seq = name === 'intro' ? introSequence(w, { ship: sloop, hint: { text: 'Sail close to the beach and go ashore', actions: ['board'] } }) : null;
    if (!seq) throw new Error(`no shot ${name}`);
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
  return { w, play, log, director, sloop, current: () => director.current, intro: () => introSequence(w, { ship: sloop }) };
}

/** A stand-in for the website's letterbox, title card and subtitles, so shots can be reviewed in the bench. */
function overlay() {
  const el = document.createElement('div');
  el.innerHTML = `<style>
    .cz-bar{position:fixed;left:0;right:0;height:0;background:#000;transition:height 1.1s cubic-bezier(.2,.7,.2,1);z-index:5}
    .cz-cap{position:fixed;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;color:#f3e6c4;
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
