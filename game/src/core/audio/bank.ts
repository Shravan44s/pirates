/**
 * Loads and keeps every sound buffer: recorded variants (fetched and decoded in the background, six at a time),
 * procedural variants (rendered in small slices so the page never stutters, or at once when first needed), and the
 * ambience loops. Everything is loudness-matched so the catalog gains are the whole mix.
 */
import { AMBIENCE_FILES, SOUNDS, SOUND_NAMES, type AmbienceFile, type SoundDef, type SoundId } from './catalog';
import { synthesize } from './procedural';

const SFX_DIR = '/assets/audio/sfx/';
const AMB_DIR = '/assets/audio/amb/';
const CONCURRENCY = 6;

/** Same rule the offline build used for the files: loudest 50 ms window at -12 dBFS RMS, peaks below -1 dBFS. */
export function normalizeLoudness(x: Float32Array, sr: number, target = 0.25, cap = 0.89) {
  const win = Math.max(1, Math.floor(sr / 20));
  let loud = 1e-9, peak = 1e-9;
  for (let i = 0; i + win <= x.length; i += win) {
    let s = 0;
    for (let j = 0; j < win; j++) { const v = x[i + j]; s += v * v; peak = Math.max(peak, Math.abs(v)); }
    loud = Math.max(loud, Math.sqrt(s / win));
  }
  const g = Math.min(target / loud, cap / peak);
  for (let i = 0; i < x.length; i++) x[i] *= g;
  return x;
}

export class Bank {
  private sounds = new Map<SoundId, AudioBuffer[]>();
  private amb = new Map<AmbienceFile, AudioBuffer>();
  /** Where the audio really starts in each buffer (MP3 encoders pad the front with silence). */
  readonly offsets = new WeakMap<AudioBuffer, number>();
  private synthDone = new Map<SoundId, number>();
  private queue: (() => Promise<void>)[] = [];
  private active = 0;
  readonly failed: string[] = [];
  filesTotal = 0;
  filesLoaded = 0;
  private doneResolve!: () => void;
  /** Resolves when every file and every procedural variant is ready. */
  readonly ready = new Promise<void>((r) => (this.doneResolve = r));
  private pending = 0;

  constructor(private ctx: BaseAudioContext) {}

  loadAll() {
    // Interface and footsteps first: they are what the player hears in the first seconds.
    const order = [...SOUND_NAMES].sort((a, b) => prio(b) - prio(a));
    for (const name of order) {
      const def: SoundDef = SOUNDS[name];
      for (let i = 1; i <= (def.files ?? 0); i++) this.enqueue(`${SFX_DIR}${name}_${i}.mp3`, (buf) => this.add(name, buf, !!def.loop));
    }
    for (const f of AMBIENCE_FILES) this.enqueue(`${AMB_DIR}${f}.mp3`, (buf) => this.amb.set(f, this.trimmedLoop(buf)));
    // Procedural variants: one per slice of idle time.
    const jobs: [SoundId, number][] = [];
    for (const name of SOUND_NAMES) {
      const def: SoundDef = SOUNDS[name];
      if (def.synth) for (let v = 0; v < def.synth[1]; v++) jobs.push([name, v]);
    }
    this.pending += jobs.length;
    const step = () => {
      const job = jobs.shift();
      if (!job) return;
      const [name, v] = job;
      if ((this.synthDone.get(name) ?? 0) <= v) this.renderSynth(name, v);
      this.finishOne();
      setTimeout(step, 8);
    };
    setTimeout(step, 50);
    if (this.pending === 0) this.doneResolve();
  }

  /** Variants available now. Procedural sounds render their first variant on the spot if needed (~5 ms). */
  get(name: SoundId): AudioBuffer[] | undefined {
    const def: SoundDef = SOUNDS[name];
    if (def.synth && !this.synthDone.get(name)) this.renderSynth(name, 0);
    return this.sounds.get(name);
  }

  ambience(f: AmbienceFile) { return this.amb.get(f) ?? null; }

  /** Counts for tests: how many variants each sound has loaded vs. expects. */
  summary() {
    const out: Record<string, { have: number; want: number }> = {};
    for (const name of SOUND_NAMES) {
      const def: SoundDef = SOUNDS[name];
      out[name] = { have: this.sounds.get(name)?.length ?? 0, want: (def.files ?? 0) + (def.synth?.[1] ?? 0) };
    }
    return out;
  }

  ambienceLoaded() { return [...this.amb.keys()]; }

  /** Every buffer (tests measure levels on them). */
  buffers(name: SoundId) { return this.sounds.get(name) ?? []; }

  private renderSynth(name: SoundId, variant: number) {
    const def: SoundDef = SOUNDS[name];
    if (!def.synth) return;
    const sr = this.ctx.sampleRate;
    const data = normalizeLoudness(synthesize(def.synth[0], variant, sr), sr);
    const buf = this.ctx.createBuffer(1, data.length, sr);
    buf.copyToChannel(data as Float32Array<ArrayBuffer>, 0);
    this.add(name, buf, !!def.loop, false);
    this.synthDone.set(name, (this.synthDone.get(name) ?? 0) + 1);
  }

  private add(name: SoundId, buf: AudioBuffer, loop: boolean, trim = true) {
    const b = loop && trim ? this.trimmedLoop(buf) : buf;
    if (!loop && trim) this.offsets.set(b, leadingSilence(b));
    const list = this.sounds.get(name);
    if (list) list.push(b); else this.sounds.set(name, [b]);
  }

  /** Loops must not carry encoder padding at either end, or they click and gap at the seam. */
  private trimmedLoop(buf: AudioBuffer) {
    const d = buf.getChannelData(0);
    let a = 0, b = d.length - 1;
    while (a < b && Math.abs(d[a]) < 1e-5) a++;
    while (b > a && Math.abs(d[b]) < 1e-5) b--;
    if (a === 0 && b === d.length - 1) return buf;
    const out = this.ctx.createBuffer(buf.numberOfChannels, b - a + 1, buf.sampleRate);
    for (let c = 0; c < buf.numberOfChannels; c++) out.copyToChannel(buf.getChannelData(c).subarray(a, b + 1), c);
    return out;
  }

  private enqueue(url: string, done: (b: AudioBuffer) => void) {
    this.filesTotal++;
    this.pending++;
    this.queue.push(async () => {
      try {
        const res = await fetch(url);
        if (!res.ok) throw new Error(`${res.status}`);
        done(await this.ctx.decodeAudioData(await res.arrayBuffer()));
        this.filesLoaded++;
      } catch (e) {
        this.failed.push(`${url}: ${(e as Error).message}`);
      }
      this.finishOne();
    });
    this.pump();
  }

  private pump() {
    while (this.active < CONCURRENCY && this.queue.length) {
      const job = this.queue.shift()!;
      this.active++;
      job().finally(() => { this.active--; this.pump(); });
    }
  }

  private finishOne() {
    if (--this.pending === 0) this.doneResolve();
  }
}

function prio(name: SoundId) {
  if (name.startsWith('ui_')) return 3;
  if (name.startsWith('footstep') || name.startsWith('sword') || name === 'cannon_fire') return 2;
  return 1;
}

function leadingSilence(buf: AudioBuffer) {
  const d = buf.getChannelData(0), max = Math.min(d.length, Math.floor(buf.sampleRate * 0.1));
  let i = 0;
  while (i < max && Math.abs(d[i]) < 3e-4) i++;
  return i >= max ? 0 : i / buf.sampleRate;
}
