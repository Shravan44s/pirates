/**
 * Sound for the whole game (Web Audio). One instance per page: `const audio = engine.add(new Audio(engine.camera))`
 * (it must be added to the engine: its update() moves the listener with the camera and runs music and ambience).
 *
 * Buses: master > { music, ambience } (ducked together under big blasts), sfx (+ shared outdoor reverb), ui.
 * setVolume(bus, 0..1) (perceptual: gain = v^2). Settings are saved elsewhere.
 * Sound starts on the first tap/click/key (browsers require it): `unlocked` turns true then. Hidden tab = suspended.
 *
 * play(name, { pos, volume, rate, loop }) -> handle { stop(fade?), setPosition(v), setVolume(v), setRate(r), playing }
 *   or null when the sound is dropped (too far away, cooling down, not unlocked yet for one-shots, unknown name).
 *   With `pos` (world space) the sound is 3D: HRTF on laptops, equal-power on phones; distance rolloff and air
 *   absorption by range class (see audio/catalog.ts); cannons, explosions and gunshots arrive later with distance
 *   (343 m/s), and a cannon beyond ~380 m plays the muffled `cannon_distant` instead. Moving loops: call setPosition.
 *
 * SOUND CATALOG (exact names):
 *   naval     cannon_fire cannon_distant cannonball_whistle splash_small splash_big hull_hit wood_crack mast_break
 *             explosion fire_loop(loop) sail_flap rope_creak anchor_drop ship_bell
 *   combat    sword_swing sword_clash sword_hit parry pistol_fire pistol_reload musket_fire
 *   movement  footstep_sand footstep_wood footstep_grass water_wade swim
 *   treasure  dig_shovel sand_toss sand_thud chest_open coins gem_sparkle
 *   voices    grunt_hurt death crowd_cheer
 *   world     thunder gull drum_alert bomb_fuse(loop)
 *   interface ui_click ui_hover ui_buy ui_toast
 *
 * music(mood): title calm sail tension battle victory port none. Streams tracks, cross-fades (battle in fast, out slow).
 * setAmbience({ sea, wind, rain, jungle, ship, crowd }) each 0..1, merged with the last call; mixed continuously.
 */
import * as THREE from 'three/webgpu';
import { Ambience } from './audio/ambience';
import { Bank } from './audio/bank';
import { RANGES, SOUNDS, SOUND_NAMES, type Bus, type Mood, type SoundDef, type SoundId } from './audio/catalog';
import { Music } from './audio/music';
import { isTouchDevice } from './quality';
import type { AudioAPI, QualityTier } from './types';

export type { Bus, Mood, SoundId };
export { SOUND_NAMES };

export interface PlayOptions { pos?: THREE.Vector3; volume?: number; rate?: number; loop?: boolean }

export interface SoundHandle {
  /** Stop, with an optional fade (s). */
  stop(fade?: number): void;
  /** Move a positional sound (a burning ship, a fuse in a hand). */
  setPosition(p: THREE.Vector3): void;
  setVolume(v: number): void;
  setRate(r: number): void;
  readonly playing: boolean;
}

const SPEED_OF_SOUND = 343;
const _pos = new THREE.Vector3();
const _fwd = new THREE.Vector3();
const _up = new THREE.Vector3();
const _q = new THREE.Quaternion();

class Voice implements SoundHandle {
  src: AudioBufferSourceNode | null = null;
  ended = false;
  /** Fading out: no longer counts as a voice to steal. */
  stopping = false;
  startedAt = 0;
  readonly pos = new THREE.Vector3();

  constructor(
    private audio: Audio,
    readonly name: SoundId,
    readonly def: SoundDef,
    readonly gain: GainNode,
    readonly panner: PannerNode | null,
    readonly air: BiquadFilterNode | null,
    readonly send: GainNode | null,
    readonly loop: boolean,
    private baseGain: number,
    private rate: number,
  ) {}

  get playing() { return !this.ended; }

  begin(buf: AudioBuffer, offset: number, when: number) {
    if (this.ended) return;
    const ctx = this.gain.context;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = this.loop;
    src.playbackRate.value = this.rate;
    src.connect(this.gain);
    src.onended = () => this.finish();
    src.start(when, this.loop ? Math.random() * buf.duration : offset);
    this.src = src;
    this.startedAt = when;
  }

  stop(fade = 0.04) {
    if (this.ended || this.stopping) return;
    this.stopping = true;
    const t = this.gain.context.currentTime;
    if (!this.src) { this.finish(); return; }
    this.gain.gain.cancelScheduledValues(t);
    this.gain.gain.setValueAtTime(this.gain.gain.value, t);
    this.gain.gain.linearRampToValueAtTime(0, t + Math.max(0.01, fade));
    try { this.src.stop(t + Math.max(0.01, fade) + 0.02); } catch { this.finish(); }
  }

  setPosition(p: THREE.Vector3) {
    this.pos.copy(p);
    if (!this.panner) return;
    const t = this.gain.context.currentTime;
    this.panner.positionX.setTargetAtTime(p.x, t, 0.03);
    this.panner.positionY.setTargetAtTime(p.y, t, 0.03);
    this.panner.positionZ.setTargetAtTime(p.z, t, 0.03);
    if (this.air) this.air.frequency.setTargetAtTime(this.audio.airCutoff(this.audio.distanceTo(p)), t, 0.1);
  }

  setVolume(v: number) {
    this.gain.gain.setTargetAtTime(this.baseGain * Math.max(0, v), this.gain.context.currentTime, 0.03);
  }

  setRate(r: number) {
    this.rate = r;
    this.src?.playbackRate.setTargetAtTime(r, this.gain.context.currentTime, 0.03);
  }

  finish() {
    if (this.ended) return;
    this.ended = true;
    this.gain.disconnect();
    this.panner?.disconnect();
    this.air?.disconnect();
    this.send?.disconnect();
    this.audio.release(this);
  }
}

export class Audio implements AudioAPI {
  unlocked = false;
  readonly ctx: AudioContext | null;
  readonly bank: Bank | null = null;
  private music_: Music | null = null;
  private ambience_: Ambience | null = null;
  private buses = {} as Record<Bus, GainNode>;
  private volumes: Record<Bus, number> = { master: 1, music: 0.8, sfx: 1, ambience: 0.8, ui: 0.8 };
  private duckNode: GainNode | null = null;
  private duckUntil = 0;
  private duckDepth = 0;
  private reverbIn: GainNode | null = null;
  private voices: Voice[] = [];
  private byName = new Map<SoundId, Voice[]>();
  private lastStart = new Map<SoundId, number>();
  private lastVariant = new Map<SoundId, number>();
  private hrtf: boolean;
  private maxVoices: number;
  private listenerPos = new THREE.Vector3();
  private pendingMood: Mood | null = null;
  private limiter: DynamicsCompressorNode | null = null;
  private meter: AnalyserNode | null = null;

  constructor(private camera: THREE.Camera, opts: { tier?: QualityTier } = {}) {
    const Ctx = typeof window !== 'undefined' ? (window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext) : undefined;
    const phone = isTouchDevice();
    this.hrtf = opts.tier ? opts.tier === 'high' || opts.tier === 'ultra' : !phone;
    this.maxVoices = phone ? 24 : 48;
    if (!Ctx) { this.ctx = null; return; }
    const ctx = (this.ctx = new Ctx({ latencyHint: 'interactive' }));
    // Safari: play through the silent switch like a game, not like a notification.
    const session = (navigator as Navigator & { audioSession?: { type: string } }).audioSession;
    if (session) session.type = 'playback';

    // Master: a gentle compressor/limiter so a full broadside never clips.
    const limiter = (this.limiter = ctx.createDynamicsCompressor());
    limiter.threshold.value = -8; limiter.knee.value = 6; limiter.ratio.value = 8;
    limiter.attack.value = 0.003; limiter.release.value = 0.25;
    limiter.connect(ctx.destination);
    for (const b of ['master', 'music', 'sfx', 'ambience', 'ui'] as Bus[]) this.buses[b] = ctx.createGain();
    this.buses.master.connect(limiter);
    this.duckNode = ctx.createGain();
    this.duckNode.connect(this.buses.master);
    this.buses.music.connect(this.duckNode);
    this.buses.ambience.connect(this.duckNode);
    this.buses.sfx.connect(this.buses.master);
    this.buses.ui.connect(this.buses.master);
    for (const b of Object.keys(this.volumes) as Bus[]) this.buses[b].gain.value = this.volumes[b] ** 2;

    // Shared outdoor reverb: a synthesised impulse (diffuse, darkening tail), fed by per-voice sends.
    const conv = ctx.createConvolver();
    conv.buffer = makeImpulse(ctx, phone ? 1.6 : 2.4);
    this.reverbIn = ctx.createGain();
    this.reverbIn.gain.value = 0.5;
    this.reverbIn.connect(conv).connect(this.buses.sfx);

    this.bank = new Bank(ctx);
    this.bank.loadAll();
    this.music_ = new Music(ctx, this.buses.music);
    this.ambience_ = new Ambience(ctx, this.buses.ambience, (f) => this.bank!.ambience(f), (name, vol, dist) => this.playAround(name, vol, dist));

    for (const ev of ['pointerdown', 'touchend', 'keydown', 'click'] as const) window.addEventListener(ev, this.unlock, { capture: true, passive: true });
    document.addEventListener('visibilitychange', this.onVisibility);
  }

  // ------------------------------------------------------------------ public API

  play(name: SoundId | string, opts: PlayOptions = {}): SoundHandle | null {
    const ctx = this.ctx;
    const def = (SOUNDS as Record<string, SoundDef>)[name];
    if (!ctx || !this.bank || !def) {
      if (ctx && !def) console.warn(`audio: unknown sound "${name}"`);
      return null;
    }
    const id = name as SoundId;
    const loop = opts.loop ?? !!def.loop;
    // One-shots before the first gesture would all burst out at once on unlock: drop them.
    if (!loop && (!this.unlocked || ctx.state !== 'running')) return null;

    const range = def.range ? RANGES[def.range] : null;
    const spatial = !!(opts.pos && range);
    const dist = opts.pos ? this.distanceTo(opts.pos) : 0;
    if (spatial && def.distant && dist > def.distant.beyond) return this.play(def.distant.name, opts);
    if (spatial && !loop && dist > range!.max) return null;

    const now = ctx.currentTime;
    if (!loop && def.cooldown && now - (this.lastStart.get(id) ?? -1) < def.cooldown) return null;
    const bufs = this.bank.get(id);
    if (!bufs?.length && !loop) return null;

    // Voice limits: cut the oldest copy of this sound, then the oldest one-shot overall.
    const list = this.byName.get(id) ?? [];
    const live = list.filter((v) => !v.stopping);
    if (live.length >= (def.voices ?? 8)) live[0].stop(0.03);
    if (this.voices.length >= this.maxVoices) this.voices.find((v) => !v.loop && !v.stopping)?.stop(0.03);

    const vary = (spread = 0) => 1 + (Math.random() * 2 - 1) * spread;
    const base = def.gain * (opts.volume ?? 1) * vary(def.vol);
    const rate = (opts.rate ?? 1) * vary(def.pitch);
    const bus = this.buses[def.bus ?? 'sfx'];
    const gain = ctx.createGain();
    gain.gain.value = base;
    let panner: PannerNode | null = null, air: BiquadFilterNode | null = null, send: GainNode | null = null;
    let tail: AudioNode = gain;
    if (spatial) {
      air = ctx.createBiquadFilter();
      air.type = 'lowpass';
      air.frequency.value = this.airCutoff(dist);
      panner = ctx.createPanner();
      panner.panningModel = this.hrtf ? 'HRTF' : 'equalpower';
      panner.distanceModel = 'inverse';
      panner.refDistance = range!.ref;
      panner.maxDistance = range!.max;
      panner.rolloffFactor = range!.roll;
      panner.positionX.value = opts.pos!.x; panner.positionY.value = opts.pos!.y; panner.positionZ.value = opts.pos!.z;
      gain.connect(air).connect(panner);
      tail = panner;
    }
    tail.connect(bus);
    if (def.reverb && this.reverbIn && def.bus !== 'ui') {
      send = ctx.createGain();
      // Far sounds are proportionally more reverberant (less direct sound reaches you).
      send.gain.value = def.reverb * (spatial ? Math.min(2, 1 + dist / (range!.ref * 20)) : 1);
      tail.connect(send).connect(this.reverbIn);
    }

    const voice = new Voice(this, id, def, gain, panner, air, send, loop, base, rate);
    if (opts.pos) voice.pos.copy(opts.pos);
    const delay = def.travel && spatial && dist > 30 ? Math.min(3, dist / SPEED_OF_SOUND) : 0;
    const when = now + delay;
    this.voices.push(voice);
    list.push(voice);
    this.byName.set(id, list);
    this.lastStart.set(id, now);

    const startWith = (all: AudioBuffer[]) => {
      let i = Math.floor(Math.random() * all.length);
      if (all.length > 1 && i === this.lastVariant.get(id)) i = (i + 1) % all.length;
      this.lastVariant.set(id, i);
      voice.begin(all[i], this.bank!.offsets.get(all[i]) ?? 0, Math.max(when, ctx.currentTime));
    };
    if (bufs?.length) startWith(bufs);
    else {
      // A loop asked for before its file arrived: start it as soon as it does.
      const poll = () => {
        if (voice.ended) return;
        const b = this.bank!.get(id);
        if (b?.length) startWith(b); else setTimeout(poll, 100);
      };
      poll();
    }

    if (def.duck) {
      const near = spatial ? Math.min(1, (range!.ref * 4) / Math.max(dist, 1)) : 1;
      this.duck(def.duck * near, delay);
    }
    return voice;
  }

  music(mood: Mood) {
    if (!this.music_) return;
    if (!this.unlocked) { this.pendingMood = mood; return; }
    this.music_.set(mood);
  }

  setAmbience(a: Partial<{ sea: number; wind: number; rain: number; jungle: number; ship: number; crowd: number }>) {
    this.ambience_?.set(a);
  }

  /** 0..1 per bus (perceptual). */
  setVolume(bus: Bus, v: number) {
    const c = Math.min(1, Math.max(0, v));
    this.volumes[bus] = c;
    if (this.ctx) this.buses[bus].gain.setTargetAtTime(c * c, this.ctx.currentTime, 0.05);
  }

  getVolume(bus: Bus) { return this.volumes[bus]; }

  /** Phones: equal-power panning and fewer voices; laptops: HRTF. */
  setQuality(tier: QualityTier) {
    this.hrtf = tier === 'high' || tier === 'ultra';
    this.maxVoices = tier === 'low' ? 20 : tier === 'medium' ? 28 : 48;
  }

  /** Pull music and ambience down (0..1) for a moment; used by big blasts automatically. */
  duck(amount: number, delay = 0) {
    if (!this.ctx || !this.duckNode || amount <= 0.01) return;
    const t = this.ctx.currentTime + delay, g = this.duckNode.gain;
    const depth = Math.min(0.75, amount);
    // Deeper than the current duck, or the current one is over: dip now, recover over ~1.5 s after a short hold.
    if (depth < this.duckDepth && t < this.duckUntil) return;
    this.duckDepth = depth;
    this.duckUntil = t + 0.35;
    g.cancelScheduledValues(t);
    g.setTargetAtTime(1 - depth, t, 0.03);
    g.setTargetAtTime(1, t + 0.35, 0.6);
  }

  update(dt: number) {
    if (!this.ctx) return;
    this.camera.updateWorldMatrix(true, false);
    this.camera.matrixWorld.decompose(_pos, _q, _up);
    _fwd.set(0, 0, -1).applyQuaternion(_q);
    _up.set(0, 1, 0).applyQuaternion(_q);
    this.listenerPos.copy(_pos);
    const l = this.ctx.listener;
    if (l.positionX) {
      l.positionX.value = _pos.x; l.positionY.value = _pos.y; l.positionZ.value = _pos.z;
      l.forwardX.value = _fwd.x; l.forwardY.value = _fwd.y; l.forwardZ.value = _fwd.z;
      l.upX.value = _up.x; l.upY.value = _up.y; l.upZ.value = _up.z;
    } else {
      l.setPosition(_pos.x, _pos.y, _pos.z);
      l.setOrientation(_fwd.x, _fwd.y, _fwd.z, _up.x, _up.y, _up.z);
    }
    if (this.ctx.currentTime > this.duckUntil) this.duckDepth = 0;
    // Real time, not game time: music and wind keep going while the game is paused.
    const real = dt > 0 ? dt : 1 / 60;
    this.music_?.update();
    this.ambience_?.update(real);
  }

  /** Numbers for tests and the bench. */
  debug() {
    return {
      state: this.ctx?.state ?? 'none',
      unlocked: this.unlocked,
      sampleRate: this.ctx?.sampleRate ?? 0,
      hrtf: this.hrtf,
      voices: this.voices.length,
      byName: Object.fromEntries([...this.byName].filter(([, v]) => v.length).map(([k, v]) => [k, v.length])),
      duck: +(this.duckNode?.gain.value ?? 1).toFixed(3),
      volumes: { ...this.volumes },
      files: { loaded: this.bank?.filesLoaded ?? 0, total: this.bank?.filesTotal ?? 0, failed: this.bank?.failed ?? [] },
      music: { mood: this.music_?.mood ?? 'none', decks: this.music_?.state() ?? [] },
      ambience: this.ambience_?.state() ?? null,
    };
  }

  /** An analyser on the final output (after the limiter), for level checks in tests. */
  outputMeter() {
    if (!this.ctx || !this.limiter) return null;
    if (!this.meter) { this.meter = this.ctx.createAnalyser(); this.meter.fftSize = 2048; this.limiter.connect(this.meter); }
    return this.meter;
  }

  dispose() {
    for (const ev of ['pointerdown', 'touchend', 'keydown', 'click'] as const) window.removeEventListener(ev, this.unlock, { capture: true });
    document.removeEventListener('visibilitychange', this.onVisibility);
    for (const v of [...this.voices]) v.stop(0.01);
    this.music_?.set('none');
    this.ambience_?.dispose();
    void this.ctx?.close();
  }

  // ------------------------------------------------------------------ internals (used by Voice / Ambience)

  distanceTo(p: THREE.Vector3) { return this.listenerPos.distanceTo(p); }

  /** Air absorbs highs over distance: a broadside 1 km away is a dull thud, not a crack. */
  airCutoff(dist: number) { return Math.max(700, Math.min(20000, 22000 / (1 + dist / 110))); }

  release(v: Voice) {
    const i = this.voices.indexOf(v);
    if (i >= 0) this.voices.splice(i, 1);
    const list = this.byName.get(v.name);
    if (list) { const j = list.indexOf(v); if (j >= 0) list.splice(j, 1); }
  }

  private playAround(name: SoundId, volume: number, distance: number) {
    const a = Math.random() * Math.PI * 2;
    _pos.set(this.listenerPos.x + Math.cos(a) * distance, this.listenerPos.y + (name === 'gull' ? 8 + Math.random() * 12 : Math.random() * 3 - 1), this.listenerPos.z + Math.sin(a) * distance);
    this.play(name, { pos: _pos, volume });
  }

  private unlock = () => {
    const ctx = this.ctx;
    if (!ctx || this.unlocked) return;
    // A one-sample silent buffer played inside the gesture wakes older iOS Safari.
    const b = ctx.createBufferSource();
    b.buffer = ctx.createBuffer(1, 1, ctx.sampleRate);
    b.connect(ctx.destination);
    b.start();
    this.music_?.prime();
    ctx.resume().then(() => {
      if (ctx.state !== 'running' || this.unlocked) return;
      this.unlocked = true;
      for (const ev of ['pointerdown', 'touchend', 'keydown', 'click'] as const) window.removeEventListener(ev, this.unlock, { capture: true });
      if (this.pendingMood) { this.music_?.set(this.pendingMood); this.pendingMood = null; }
      this.music_?.retry();
    }, () => {});
  };

  private onVisibility = () => {
    if (!this.ctx) return;
    if (document.hidden) { void this.ctx.suspend(); this.music_?.pauseAll(true); }
    else if (this.unlocked) { void this.ctx.resume(); this.music_?.pauseAll(false); }
  };
}

/** Stereo impulse response for an open-air space: dense early noise, then a darkening exponential tail. */
function makeImpulse(ctx: BaseAudioContext, seconds: number) {
  const sr = ctx.sampleRate, n = Math.floor(sr * seconds), buf = ctx.createBuffer(2, n, sr);
  for (let c = 0; c < 2; c++) {
    const d = buf.getChannelData(c);
    let lp = 0;
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      // The low-pass closes as the tail decays: highs die first, like sound rolling over water and hills.
      const k = Math.min(0.95, 0.15 + t * 0.5);
      lp = lp * k + (Math.random() * 2 - 1) * (1 - k);
      d[i] = lp * Math.exp(-t * (6.9 / seconds)) * (t < 0.008 ? t / 0.008 : 1) * 2.2;
    }
  }
  return buf;
}
