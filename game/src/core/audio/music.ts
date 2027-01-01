/**
 * The score. Tracks are streamed (HTMLAudioElement -> MediaElementAudioSourceNode), never decoded whole, so a 2-minute
 * track costs a few hundred KB of memory instead of 40 MB. Three "decks" let the current track cross-fade into the next
 * one of the same mood, and one mood cross-fade into another (battle enters in under a second and leaves over seven).
 */
import { MOODS, type Mood, type MoodDef } from './catalog';

const MUSIC_DIR = '/assets/audio/music/';
/** Seconds of overlap when one track of a mood rolls into the next (or loops back to itself). */
const TRACK_XFADE = 4;

interface Deck {
  el: HTMLAudioElement;
  gain: GainNode;
  mood: Mood | null;
  track: string | null;
  /** True once the next track has been queued for this deck's ending. */
  handedOff: boolean;
  /** Time (ctx) the deck's fade-out ends; it is stopped then. */
  stopAt: number;
  /** Is it the intro (fanfare) of its mood? Intros never loop. */
  intro: boolean;
}

export class Music {
  readonly decks: Deck[] = [];
  mood: Mood = 'none';
  private index = new Map<Mood, number>();
  private pausedByHide: Deck[] = [];

  constructor(private ctx: AudioContext, out: AudioNode, deckCount = 3) {
    for (let i = 0; i < deckCount; i++) {
      const el = document.createElement('audio');
      el.preload = 'none';
      el.crossOrigin = 'anonymous';
      el.setAttribute('playsinline', '');
      const gain = ctx.createGain();
      gain.gain.value = 0;
      ctx.createMediaElementSource(el).connect(gain);
      gain.connect(out);
      this.decks.push({ el, gain, mood: null, track: null, handedOff: false, stopAt: 0, intro: false });
    }
  }

  /** iOS only lets a media element play from script after it has played once inside a user gesture. */
  prime() {
    for (const d of this.decks) {
      if (d.track) continue;
      d.el.muted = true;
      d.el.src = `${MUSIC_DIR}${MOODS.victory.intro}.m4a`;
      d.el.play().then(() => { if (!d.track) { d.el.pause(); d.el.removeAttribute('src'); d.el.load(); } d.el.muted = false; }, () => { d.el.muted = false; });
    }
  }

  set(mood: Mood) {
    if (mood === this.mood) return;
    const prev = this.mood;
    this.mood = mood;
    const now = this.ctx.currentTime;
    // Leaving battle is slow; entering battle (or victory) cuts the old music quickly.
    const out = prev === 'none' ? 0 : mood === 'battle' || mood === 'victory' ? 1.2 : MOODS[prev].fadeOut;
    for (const d of this.decks) if (d.track && d.stopAt === 0) this.fadeOut(d, out, now);
    if (mood === 'none') return;
    const def = MOODS[mood];
    if (def.intro) this.start(def.intro, mood, def, def.fadeIn, true);
    else this.start(this.nextTrack(mood), mood, def, def.fadeIn, false);
  }

  /** Called every frame: hands each ending track over to the next, and stops decks whose fade-out is done. */
  update() {
    const now = this.ctx.currentTime;
    for (const d of this.decks) {
      if (!d.track) continue;
      if (d.stopAt > 0 && now >= d.stopAt) { this.stop(d); continue; }
      if (d.stopAt > 0 || d.handedOff || d.mood !== this.mood || this.mood === 'none') continue;
      const left = d.el.duration - d.el.currentTime;
      if (!Number.isFinite(left)) continue;
      const def = MOODS[this.mood];
      if (d.intro ? left < 0.35 : left < TRACK_XFADE) {
        d.handedOff = true;
        const xf = d.intro ? 0.35 : TRACK_XFADE;
        this.start(this.nextTrack(this.mood), this.mood, def, d.intro ? 0.05 : xf, false);
        this.fadeOut(d, Math.max(0.05, Math.min(xf, left)), now);
      }
    }
  }

  /** The tab was hidden/shown: media elements keep playing even when the AudioContext is suspended, so pause them. */
  pauseAll(paused: boolean) {
    if (paused) {
      this.pausedByHide = this.decks.filter((d) => d.track && !d.el.paused);
      for (const d of this.pausedByHide) d.el.pause();
    } else {
      for (const d of this.pausedByHide) if (d.track) d.el.play().catch(() => {});
      this.pausedByHide = [];
    }
  }

  /** What is audible now (for tests and the bench). */
  state() {
    return this.decks.filter((d) => d.track).map((d) => ({ track: d.track, mood: d.mood, gain: +d.gain.gain.value.toFixed(3), time: +d.el.currentTime.toFixed(2), duration: +(d.el.duration || 0).toFixed(2), paused: d.el.paused, fading: d.stopAt > 0 }));
  }

  private nextTrack(mood: Exclude<Mood, 'none'>) {
    const list = MOODS[mood].tracks;
    const i = this.index.get(mood) ?? Math.floor(Math.random() * list.length);
    this.index.set(mood, (i + 1) % list.length);
    return list[i % list.length];
  }

  private start(track: string, mood: Mood, def: MoodDef, fadeIn: number, intro: boolean) {
    const d = this.freeDeck();
    d.track = track; d.mood = mood; d.handedOff = false; d.stopAt = 0; d.intro = intro;
    d.el.loop = false;
    d.el.src = `${MUSIC_DIR}${track}.m4a`;
    const g = d.gain.gain;
    g.cancelScheduledValues(this.ctx.currentTime);
    g.setValueAtTime(0, this.ctx.currentTime);
    // Start the fade only once audio actually flows, so a slow network does not eat the fade-in.
    const begin = () => {
      if (d.track !== track || d.stopAt > 0) return;
      const t = this.ctx.currentTime;
      g.cancelScheduledValues(t);
      g.setValueAtTime(g.value, t);
      g.linearRampToValueAtTime(def.gain, t + Math.max(0.02, fadeIn));
    };
    d.el.addEventListener('playing', begin, { once: true });
    d.el.play().catch(() => { /* locked until the first gesture; prime() + set() retry */ });
  }

  private fadeOut(d: Deck, seconds: number, now: number) {
    const g = d.gain.gain;
    g.cancelScheduledValues(now);
    g.setValueAtTime(g.value, now);
    g.linearRampToValueAtTime(0, now + seconds);
    d.stopAt = now + seconds + 0.05;
  }

  private stop(d: Deck) {
    d.el.pause();
    d.el.removeAttribute('src');
    d.el.load();
    d.gain.gain.cancelScheduledValues(this.ctx.currentTime);
    d.gain.gain.value = 0;
    d.track = null; d.mood = null; d.stopAt = 0; d.handedOff = false;
  }

  /** An idle deck, or else the one closest to silent (a rapid mood change can need more decks than exist). */
  private freeDeck() {
    const idle = this.decks.find((d) => !d.track);
    if (idle) return idle;
    let best = this.decks[0];
    for (const d of this.decks) if (d.stopAt > 0 && (best.stopAt === 0 || d.stopAt < best.stopAt)) best = d;
    this.stop(best);
    return best;
  }

  /** Restart the current mood's music (after the context was locked when set() was first called). */
  retry() {
    for (const d of this.decks) if (d.track && d.el.paused && d.stopAt === 0) d.el.play().catch(() => {});
  }
}
