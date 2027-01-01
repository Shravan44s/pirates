/**
 * Continuous beds mixed from the game state: setAmbience({ sea, wind, rain, jungle, ship, crowd }), each 0..1.
 *   sea    recorded surf + a synthesised deep open-water wash that swells and ebbs (two slow, unrelated LFOs)
 *   wind   synthesised: band-passed noise whose pitch and level follow the value, random gusts, and a whistle in the
 *          rigging once it blows hard
 *   rain, jungle, ship, crowd   recorded loops (mono, played twice half a loop apart and panned apart: wide stereo for free)
 *   + sprinkles: rope/timber creaks around a ship, gulls over the sea and the harbour
 * Layers that are silent for a few seconds stop their sources, so an empty bed costs no CPU.
 */
import type { AmbienceFile, SoundId } from './catalog';

export type AmbienceLevels = { sea: number; wind: number; rain: number; jungle: number; ship: number; crowd: number };

/** How loud each recorded bed is at value 1 (balanced by ear-equivalent RMS against the synthesised layers). */
const BED_GAIN: Record<AmbienceFile, number> = { sea_surf: 0.5, rain: 0.75, jungle: 1, ship: 0.6, crowd: 0.55 };
const SMOOTH = 0.6; // seconds (time constant) for level changes
const IDLE_STOP = 4; // seconds of silence before a layer's sources are stopped

interface Bed {
  file: AmbienceFile;
  gain: GainNode;
  sources: AudioBufferSourceNode[];
  level: number;
  silentFor: number;
}

export class Ambience {
  readonly levels: AmbienceLevels = { sea: 0, wind: 0, rain: 0, jungle: 0, ship: 0, crowd: 0 };
  private beds = new Map<AmbienceFile, Bed>();
  private noise: AudioBuffer;
  private washGain: GainNode;
  private washFilter: BiquadFilterNode;
  private windGain: GainNode;
  private windFilter: BiquadFilterNode;
  private whistleGain: GainNode;
  private whistleFilter: BiquadFilterNode;
  private synthSources: AudioScheduledSourceNode[] = [];
  private synthRunning = false;
  private synthSilentFor = 0;
  private gust = 1;
  private gustTimer = 0;
  private creakTimer = 2;
  private gullTimer = 6;

  constructor(
    private ctx: AudioContext,
    private out: AudioNode,
    private buffer: (f: AmbienceFile) => AudioBuffer | null,
    /** Play a catalog sound at a random spot around the listener. */
    private sprinkle: (name: SoundId, volume: number, distance: number) => void,
  ) {
    this.noise = makeNoise(ctx, 6);
    // Deep wash of open water: low-passed noise, its brightness and level breathing with the swell.
    this.washFilter = ctx.createBiquadFilter();
    this.washFilter.type = 'lowpass';
    this.washFilter.frequency.value = 380;
    this.washFilter.Q.value = 0.5;
    this.washGain = ctx.createGain();
    this.washGain.gain.value = 0;
    this.washFilter.connect(this.washGain).connect(out);
    // Wind body and rigging whistle.
    this.windFilter = ctx.createBiquadFilter();
    this.windFilter.type = 'bandpass';
    this.windFilter.Q.value = 0.9;
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0;
    this.windFilter.connect(this.windGain).connect(out);
    this.whistleFilter = ctx.createBiquadFilter();
    this.whistleFilter.type = 'bandpass';
    this.whistleFilter.Q.value = 16;
    this.whistleGain = ctx.createGain();
    this.whistleGain.gain.value = 0;
    this.whistleFilter.connect(this.whistleGain).connect(out);
  }

  set(a: Partial<AmbienceLevels>) {
    for (const k in a) {
      const key = k as keyof AmbienceLevels, v = a[key];
      if (typeof v === 'number' && Number.isFinite(v)) this.levels[key] = Math.min(1, Math.max(0, v));
    }
  }

  update(dt: number) {
    const t = this.ctx.currentTime, L = this.levels;
    this.bed('sea_surf', L.sea, dt);
    this.bed('rain', L.rain, dt);
    this.bed('jungle', L.jungle, dt);
    this.bed('ship', L.ship, dt);
    this.bed('crowd', L.crowd, dt);

    // Synthesised sea + wind share one set of sources (they run while either is audible).
    const needSynth = L.sea > 0.001 || L.wind > 0.001;
    if (needSynth) { this.synthSilentFor = 0; if (!this.synthRunning) this.startSynth(); }
    else if (this.synthRunning && (this.synthSilentFor += dt) > IDLE_STOP) this.stopSynth();

    if (this.synthRunning) {
      // Gusts: every 0.6-3 s the wind picks a new strength, reached smoothly.
      this.gustTimer -= dt;
      if (this.gustTimer <= 0) {
        this.gustTimer = 0.6 + Math.random() * 2.4;
        this.gust = 0.55 + Math.random() * (0.6 + L.wind * 0.6);
      }
      const w = L.wind, g = this.gust;
      this.windGain.gain.setTargetAtTime(0.55 * Math.pow(w, 1.3) * g, t, 0.9);
      this.windFilter.frequency.setTargetAtTime(260 + 900 * w * g, t, 0.9);
      const whistle = Math.max(0, w - 0.45) / 0.55;
      this.whistleGain.gain.setTargetAtTime(0.3 * whistle * whistle * Math.max(0, g - 0.7), t, 0.7);
      this.whistleFilter.frequency.setTargetAtTime(650 + 1100 * w * g, t, 1.2);
      // Open-water swell: two slow unrelated waves (about 9 and 14 s periods) so it never repeats exactly.
      const swell = 0.6 + 0.25 * Math.sin(t * 0.69) + 0.15 * Math.sin(t * 0.45 + 1.3);
      this.washGain.gain.setTargetAtTime(0.5 * L.sea * swell, t, 0.4);
      this.washFilter.frequency.setTargetAtTime(220 + 420 * swell * (0.5 + 0.5 * L.sea), t, 0.4);
    }

    // Sprinkles: timber and rope creaks around the listener aboard ship; gulls over sea and harbour.
    if (L.ship > 0.05 && (this.creakTimer -= dt) <= 0) {
      this.creakTimer = (1.2 + Math.random() * 3.5) / (0.4 + L.ship);
      this.sprinkle('rope_creak', 0.35 + 0.5 * L.ship, 3 + Math.random() * 7);
    }
    const gulls = Math.max(L.crowd, L.sea * 0.5) * (1 - L.rain) * (1 - L.wind * 0.6);
    if (gulls > 0.05 && (this.gullTimer -= dt) <= 0) {
      this.gullTimer = (5 + Math.random() * 12) / (0.3 + gulls);
      this.sprinkle('gull', 0.4 + 0.5 * gulls, 15 + Math.random() * 45);
    }
  }

  /** Levels and which layers are running (tests, bench). */
  state() {
    return {
      levels: { ...this.levels },
      beds: [...this.beds.values()].map((b) => ({ file: b.file, running: b.sources.length > 0, gain: +b.gain.gain.value.toFixed(3) })),
      synth: this.synthRunning,
      wind: +this.windGain.gain.value.toFixed(3),
      wash: +this.washGain.gain.value.toFixed(3),
    };
  }

  private bed(file: AmbienceFile, value: number, dt: number) {
    let b = this.beds.get(file);
    if (!b) {
      if (value <= 0.001) return;
      const gain = this.ctx.createGain();
      gain.gain.value = 0;
      gain.connect(this.out);
      b = { file, gain, sources: [], level: 0, silentFor: 0 };
      this.beds.set(file, b);
    }
    const level = value * BED_GAIN[file];
    if (level !== b.level) { b.gain.gain.setTargetAtTime(level, this.ctx.currentTime, SMOOTH); b.level = level; }
    if (level > 0.001) {
      b.silentFor = 0;
      if (b.sources.length === 0) this.startBed(b);
    } else if (b.sources.length && (b.silentFor += dt) > IDLE_STOP) {
      for (const s of b.sources) s.stop();
      b.sources = [];
    }
  }

  private startBed(b: Bed) {
    const buf = this.buffer(b.file);
    if (!buf) return; // still loading: tried again next frame
    const half = buf.duration / 2, offset = Math.random() * buf.duration;
    for (const [pan, off] of [[-0.55, offset], [0.55, offset + half]] as const) {
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      const p = this.ctx.createStereoPanner();
      p.pan.value = pan;
      src.connect(p).connect(b.gain);
      src.start(0, off % buf.duration);
      b.sources.push(src);
    }
  }

  private startSynth() {
    const wash = this.ctx.createBufferSource();
    wash.buffer = this.noise; wash.loop = true;
    wash.connect(this.washFilter);
    const wind = this.ctx.createBufferSource();
    wind.buffer = this.noise; wind.loop = true; wind.playbackRate.value = 0.93;
    wind.connect(this.windFilter);
    wind.connect(this.whistleFilter);
    const off = Math.random() * this.noise.duration;
    wash.start(0, off);
    wind.start(0, (off + this.noise.duration / 2) % this.noise.duration);
    this.synthSources = [wash, wind];
    this.synthRunning = true;
  }

  private stopSynth() {
    for (const s of this.synthSources) s.stop();
    this.synthSources = [];
    this.synthRunning = false;
  }

  dispose() {
    this.stopSynth();
    for (const b of this.beds.values()) { for (const s of b.sources) s.stop(); b.gain.disconnect(); }
    this.beds.clear();
  }
}

/** Stereo pink-ish noise (independent channels, so synthesised beds are wide). */
function makeNoise(ctx: BaseAudioContext, seconds: number) {
  const n = Math.floor(ctx.sampleRate * seconds), x = Math.floor(ctx.sampleRate * 0.05);
  const buf = ctx.createBuffer(2, n, ctx.sampleRate), tmp = new Float32Array(n + x);
  for (let c = 0; c < 2; c++) {
    let b0 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < tmp.length; i++) {
      const w = Math.random() * 2 - 1;
      b0 = 0.99765 * b0 + w * 0.099046; b1 = 0.963 * b1 + w * 0.2965164; b2 = 0.57 * b2 + w * 1.0526913;
      tmp[i] = (b0 + b1 + b2 + w * 0.1848) * 0.2;
    }
    // Render a little extra and fold it over the start: the sample after the last one is then the first one.
    const d = buf.getChannelData(c);
    d.set(tmp.subarray(0, n));
    for (let i = 0; i < x; i++) { const t = i / x; d[i] = tmp[i] * t + tmp[n + i] * (1 - t); }
  }
  return buf;
}
