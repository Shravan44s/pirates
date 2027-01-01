/**
 * Audio bench: http://127.0.0.1:5190/dev/?m=audio
 * A lantern (the sound source) on a deck; the camera (the listener) orbits it. Click anywhere to unlock sound.
 * Panel: a button per catalog sound (played at the lantern, 3D), moods, ambience and bus sliders.
 * Keys: 1-8 moods, Space = broadside, O = orbit on/off, L = looping fuse on the lantern, +/- orbit radius.
 * window.__bench: { audio, unlock, play, mood, ambience, orbit, check, levels, mixTest, musicTest }.
 */
import * as THREE from 'three/webgpu';
import type { Engine } from '@game/core/engine';
import { Audio, SOUND_NAMES, type SoundHandle, type SoundId } from '@game/core/audio';
import { MOODS, SOUNDS, RANGES, type Mood, type SoundDef } from '@game/core/audio/catalog';

const MOOD_LIST: Mood[] = ['title', 'calm', 'sail', 'tension', 'battle', 'victory', 'port', 'none'];
const AMB = ['sea', 'wind', 'rain', 'jungle', 'ship', 'crowd'] as const;

const db = (v: number) => +(20 * Math.log10(Math.max(v, 1e-9))).toFixed(1);

export default async function audioBench(engine: Engine, params: URLSearchParams) {
  const { scene, camera } = engine;
  scene.background = new THREE.Color(0x0c1a24);
  scene.add(new THREE.HemisphereLight(0xbfd8ff, 0x3a2a1a, 1.4));
  const sun = new THREE.DirectionalLight(0xffe2b0, 2.2);
  sun.position.set(20, 30, 10);
  scene.add(sun);
  const deck = new THREE.Mesh(new THREE.CylinderGeometry(14, 14, 0.5, 48), new THREE.MeshStandardNodeMaterial({ color: 0x6b4a2b, roughness: 0.85 }));
  deck.position.y = -0.25;
  scene.add(deck);
  const lantern = new THREE.Mesh(new THREE.SphereGeometry(0.5, 24, 16), new THREE.MeshStandardNodeMaterial({ color: 0xffb347, emissive: new THREE.Color(0xff8c1a), emissiveIntensity: 2 }));
  lantern.position.set(0, 1.2, 0);
  scene.add(lantern);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(1, 0.03, 8, 64), new THREE.MeshBasicNodeMaterial({ color: 0xffd27a }));
  ring.rotation.x = Math.PI / 2;
  ring.position.copy(lantern.position);
  scene.add(ring);

  const audio = engine.add(new Audio(camera, { tier: engine.quality.tier }));
  audio.setAmbience({ sea: 0.7, wind: 0.35, ship: 0.5 });

  let orbit = params.get('orbit') !== '0';
  let radius = Number(params.get('r') ?? 8);
  let angle = 0;
  let fuse: SoundHandle | null = null;
  const src = lantern.position;

  engine.add({
    update: (dt) => {
      if (orbit) angle += dt * 0.5;
      camera.position.set(Math.sin(angle) * radius, 2.2, Math.cos(angle) * radius);
      camera.lookAt(src);
      ring.scale.setScalar(1 + 0.15 * Math.sin(engine.elapsed * 6));
    },
  });

  const play = (name: SoundId, opts: { pos?: THREE.Vector3; volume?: number; rate?: number; loop?: boolean; d?: number } = {}) => {
    const def: SoundDef = SOUNDS[name];
    // 3D sounds at the lantern, pushed out along +X by `d` metres; UI sounds 2D.
    const pos = opts.pos ?? (def.bus === 'ui' ? undefined : src.clone().add(new THREE.Vector3(opts.d ?? 0, 0, 0)));
    return audio.play(name, { ...opts, pos });
  };
  const broadside = (d = 60) => {
    for (let i = 0; i < 8; i++) setTimeout(() => play('cannon_fire', { d: d + i * 3 }), i * 140 + Math.random() * 60);
  };

  const unlock = async () => {
    window.dispatchEvent(new Event('pointerdown'));
    await audio.ctx?.resume();
    for (let i = 0; i < 50 && !audio.unlocked; i++) await new Promise((r) => setTimeout(r, 20));
    return audio.unlocked;
  };

  // ------------------------------------------------------------------ panel
  if (params.get('hud') !== '0') buildPanel(audio, play, broadside, () => {
    fuse ? (fuse.stop(0.2), (fuse = null)) : (fuse = play('bomb_fuse', { loop: true }));
  });
  addEventListener('keydown', (e) => {
    const n = Number(e.key);
    if (n >= 1 && n <= 8) audio.music(MOOD_LIST[n - 1]);
    if (e.key === ' ') broadside();
    if (e.key === 'o') orbit = !orbit;
    if (e.key === 'l') fuse ? (fuse.stop(0.2), (fuse = null)) : (fuse = play('bomb_fuse', { loop: true }));
    if (e.key === '+') radius = Math.min(400, radius * 1.5);
    if (e.key === '-') radius = Math.max(2, radius / 1.5);
  });

  // ------------------------------------------------------------------ automated checks
  /** Peak, loudest-50ms RMS and clipped samples of every buffer; effective level = RMS x catalog gain. */
  const levels = async () => {
    await Promise.race([audio.bank!.ready, new Promise((r) => setTimeout(r, 20000))]);
    const out: Record<string, { variants: number; want: number; durations: number[]; peakDb: number; rmsDb: number; effDb: number; clipped: number }> = {};
    const summary = audio.bank!.summary();
    for (const name of SOUND_NAMES) {
      const bufs = audio.bank!.buffers(name);
      let peak = 0, rms = 0, clipped = 0;
      const durations: number[] = [];
      for (const b of bufs) {
        durations.push(+b.duration.toFixed(2));
        const d = b.getChannelData(0), win = Math.min(d.length, Math.floor(b.sampleRate / 20));
        for (let i = 0; i < d.length; i++) { const a = Math.abs(d[i]); if (a > peak) peak = a; if (a >= 0.999) clipped++; }
        let loud = 0;
        for (let i = 0; i + win <= d.length; i += win) { let s = 0; for (let j = 0; j < win; j++) s += d[i + j] * d[i + j]; loud = Math.max(loud, Math.sqrt(s / win)); }
        rms += loud / bufs.length;
      }
      out[name] = { variants: bufs.length, want: summary[name].want, durations, peakDb: db(peak), rmsDb: db(rms), effDb: db(rms * SOUNDS[name].gain), clipped };
    }
    return out;
  };

  /** Plays a loud battle moment live and reads the final output: peak must stay below 0 dBFS. */
  const mixTest = async (seconds = 4) => {
    await unlock();
    const meter = audio.outputMeter()!;
    audio.music('battle');
    audio.setAmbience({ sea: 1, wind: 1, rain: 1, ship: 1 });
    const buf = new Float32Array(meter.fftSize);
    let peak = 0, sum = 0, n = 0, duckMin = 1;
    broadside(20);
    setTimeout(() => play('explosion', { d: 15 }), 600);
    setTimeout(() => play('thunder'), 1200);
    setTimeout(() => { for (let i = 0; i < 6; i++) play('musket_fire', { d: 10 + i }); }, 1500);
    const t0 = performance.now();
    while (performance.now() - t0 < seconds * 1000) {
      await new Promise((r) => setTimeout(r, 30));
      meter.getFloatTimeDomainData(buf);
      for (const v of buf) { peak = Math.max(peak, Math.abs(v)); sum += v * v; n++; }
      duckMin = Math.min(duckMin, audio.debug().duck);
    }
    audio.setAmbience({ sea: 0.7, wind: 0.35, rain: 0, ship: 0.5 });
    return { peakDb: db(peak), rmsDb: db(Math.sqrt(sum / Math.max(1, n))), duckMin, voicesAfter: audio.debug().voices, state: audio.ctx?.state };
  };

  /** Starts each mood in turn and reports whether its deck is streaming (time advancing, gain rising). */
  const musicTest = async (perMood = 2.5) => {
    await unlock();
    const res: Record<string, unknown> = {};
    for (const m of MOOD_LIST) {
      audio.music(m);
      await new Promise((r) => setTimeout(r, perMood * 1000));
      const decks = audio.debug().music.decks;
      const live = decks.filter((d) => d.mood === m && !d.fading);
      res[m] = { decks: decks.length, live: live.map((d) => ({ track: d.track, t: d.time, dur: d.duration, gain: d.gain, paused: d.paused })) };
    }
    return res;
  };

  /** The whole suite, as JSON. */
  const check = async () => {
    const lv = await levels();
    const missing = Object.entries(lv).filter(([, v]) => v.variants !== v.want).map(([k, v]) => `${k} ${v.variants}/${v.want}`);
    const clipped = Object.entries(lv).filter(([, v]) => v.clipped > 0).map(([k, v]) => `${k}:${v.clipped}`);
    const byCat = (f: (n: string) => boolean) => {
      const xs = Object.entries(lv).filter(([k]) => f(k)).map(([, v]) => v.effDb);
      return +(xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length)).toFixed(1);
    };
    const categories = {
      naval: byCat((k) => /cannon|splash|hull|wood|mast|explosion/.test(k)),
      combat: byCat((k) => /sword|parry|pistol|musket/.test(k)),
      steps: byCat((k) => /footstep|wade|swim/.test(k)),
      treasure: byCat((k) => /dig|chest|coins|gem/.test(k)),
      voices: byCat((k) => /grunt|death|cheer/.test(k)),
      ui: byCat((k) => k.startsWith('ui_')),
    };
    const dbg = audio.debug();
    return {
      context: { state: dbg.state, unlocked: dbg.unlocked, sampleRate: dbg.sampleRate, hrtf: dbg.hrtf },
      files: dbg.files,
      ambienceLoaded: audio.bank!.ambienceLoaded(),
      sounds: SOUND_NAMES.length,
      missing, clipped, categories,
      ranges: RANGES,
      moods: Object.keys(MOODS),
      levels: lv,
    };
  };

  return { audio, unlock, play, broadside, mood: (m: Mood) => audio.music(m), ambience: audio.setAmbience.bind(audio), orbit: (on: boolean, r?: number) => { orbit = on; if (r) radius = r; }, check, levels, mixTest, musicTest };
}

function buildPanel(audio: Audio, play: (n: SoundId) => unknown, broadside: () => void, toggleFuse: () => void) {
  const el = document.createElement('div');
  el.style.cssText = 'position:fixed;right:8px;top:8px;bottom:8px;width:330px;overflow:auto;background:#0b1620e6;color:#e8dcc0;font:12px system-ui;padding:8px;border-radius:8px;z-index:10';
  const btn = (label: string, fn: () => void, color = '#2a3d4d') => {
    const b = document.createElement('button');
    b.textContent = label;
    b.style.cssText = `margin:2px;padding:4px 6px;background:${color};color:#f3e6c8;border:1px solid #4d6478;border-radius:4px;cursor:pointer;font:11px system-ui`;
    b.onclick = (e) => { e.stopPropagation(); fn(); };
    return b;
  };
  const section = (title: string) => { const h = document.createElement('div'); h.textContent = title; h.style.cssText = 'margin:8px 0 2px;font-weight:600;color:#ffcf7a'; el.appendChild(h); };
  const status = document.createElement('div');
  el.appendChild(status);
  setInterval(() => { const d = audio.debug(); status.textContent = `${d.state} ${d.unlocked ? 'unlocked' : 'click to unlock'} | voices ${d.voices} | files ${d.files.loaded}/${d.files.total} | mood ${d.music.mood} | duck ${d.duck}`; }, 250);
  section('Music');
  for (const m of MOOD_LIST) el.appendChild(btn(m, () => audio.music(m), '#3b2f4d'));
  section('Sounds (at the lantern)');
  for (const n of SOUND_NAMES) el.appendChild(btn(n, () => play(n)));
  el.appendChild(btn('BROADSIDE', broadside, '#6b2a1f'));
  el.appendChild(btn('fuse loop on/off', toggleFuse, '#6b4a1f'));
  section('Ambience');
  for (const k of AMB) el.appendChild(slider(k, k === 'sea' ? 0.7 : k === 'wind' ? 0.35 : k === 'ship' ? 0.5 : 0, (v) => audio.setAmbience({ [k]: v })));
  section('Volume');
  for (const b of ['master', 'music', 'sfx', 'ambience', 'ui'] as const) el.appendChild(slider(b, audio.getVolume(b), (v) => audio.setVolume(b, v)));
  document.body.appendChild(el);
}

function slider(label: string, value: number, set: (v: number) => void) {
  const row = document.createElement('label');
  row.style.cssText = 'display:flex;align-items:center;gap:6px;margin:2px 0';
  row.textContent = label;
  const s = document.createElement('input');
  s.type = 'range'; s.min = '0'; s.max = '1'; s.step = '0.01'; s.value = String(value);
  s.style.flex = '1';
  s.oninput = () => set(Number(s.value));
  row.appendChild(s);
  return row;
}
