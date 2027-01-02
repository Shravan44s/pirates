/**
 * What people on foot do while nobody is fighting (enemies.ts hands its idle and following people over to this):
 *  - the crew, while the captain stands about: look round, stroll a few steps, kneel to look at the sand, call out,
 *    fold their arms, take a swig, chat in pairs (turned to each other, taking turns to talk), and cheer or dance when
 *    a fight is won; when he sets off again each goes back to his place a moment after the other;
 *  - people at a camp until they see someone: keep watch facing out, walk a beat between two points, kneel at some
 *    work, fold their arms, drink and chat.
 * Every pastime is an existing clip (full body or the upper-body layer), the face and the head look-at. Cheap: a
 * choice every few seconds and a few numbers per person.
 */
import * as THREE from 'three/webgpu';
import { Rng, angleDiff, dampAngle } from '../core/math';
import type { Character } from './character';
import type { ClipName } from './clips';

/** Someone the pastimes move about (an Npc). */
export interface Idler {
  readonly char: Character;
  readonly pos: THREE.Vector3;
  readonly team: string;
  yaw: number;
  readonly life: Life;
}

type Pastime = 'stand' | 'look' | 'stroll' | 'kneel' | 'call' | 'arms' | 'drink' | 'chat' | 'guard' | 'beat' | 'cheer' | 'dance';

/** How often each pastime is picked (relative weights). */
const CREW: readonly (readonly [Pastime, number])[] = [['look', 3], ['stroll', 2], ['kneel', 1], ['call', 1], ['arms', 2], ['drink', 1], ['chat', 3]];
const CAMP: readonly (readonly [Pastime, number])[] = [['look', 2], ['guard', 3], ['beat', 3], ['kneel', 2], ['arms', 2], ['drink', 1], ['chat', 3]];
/** Chatting: how far apart the two stand (m), and how far one goes to find the other. */
const CHAT_GAP = 1.3, CHAT_REACH = 7;

export class Life {
  what: Pastime = 'stand';
  /** Where to walk to while a pastime needs it. */
  readonly spot = new THREE.Vector3();
  /** Where the head looks, while `looking`. */
  readonly look = new THREE.Vector3();
  looking = false;
  /** Own walking pace (a little faster or slower than the others: no one walks in step). */
  readonly pace: number;
  /** Seconds the captain must stand before this one finds something to do, and before he reacts when he sets off. */
  readonly patience: number;
  private readonly react: number;
  /** Standing in the pastime loop with nothing to do: someone may come over for a chat. */
  private free = false;
  private mate: Idler | null = null;
  private leads = false;
  private speaking = false;
  private left = 0;
  private wait: number;
  /** A timer and a step within the pastime (walking there, doing it ...), and the timer of the next glance. */
  private t = 0;
  private stage = 0;
  private glanceT = 0;
  private faceYaw = NaN;
  private readonly from = new THREE.Vector3();
  private upper: ClipName | null = null;
  private clip: ClipName | null = null;
  /** Put the blade away for the pastime (back in hand when it ends). */
  private sheathed = false;
  private leaving = 0;
  private readonly rng: Rng;

  constructor(seed: number) {
    this.rng = new Rng(seed ^ 0x5bd1e995);
    this.pace = this.rng.range(0.92, 1.08);
    this.patience = this.rng.range(1.5, 4);
    this.react = this.rng.range(0.15, 0.7);
    this.wait = this.rng.range(0.5, 3);
  }

  get busy() { return this.what !== 'stand'; }

  /** The crew's pastimes while the captain stands about; `slot` is this man's place by him. Returns the speed wanted. */
  crew(dt: number, me: Idler, slot: THREE.Vector3, others: readonly Idler[]) {
    this.leaving = 0;
    return this.live(dt, me, slot, others, CREW, 3);
  }

  /** A camp's pastimes around its `home` until it is alerted. Returns the speed wanted. */
  camp(dt: number, me: Idler, home: THREE.Vector3, others: readonly Idler[]) {
    return this.live(dt, me, home, others, CAMP, 8);
  }

  /** The captain is on the move: ends the pastime after this one's own moment of reaction. True when free to follow. */
  leave(dt: number, me: Idler) {
    if (!this.busy) { this.free = false; return true; }
    this.leaving += dt;
    if (this.leaving < this.react) return false;
    this.stop(me);
    return true;
  }

  /** Out of the pastime loop (a fight, a job): drops whatever it was doing. */
  off(me: Idler) {
    this.free = false;
    if (this.busy) this.stop(me);
  }

  /** A fight was won: cheer (or dance a few steps) a moment later. */
  cheer(me: Idler) {
    this.stop(me);
    this.begin(me, 'cheer', me.pos, [], 0);
    this.what = this.rng.chance(0.2) ? 'dance' : 'cheer';
    this.stage = 0;
    this.t = this.rng.range(0.2, 1.3);
    this.left = 30;
  }

  /** Drops the pastime and frees the chat partner, if any. */
  stop(me: Idler) {
    const c = me.char;
    if (this.upper) c.setUpper(null, { fade: 0.3 });
    if (this.clip && c.isPlaying(this.clip)) c.stop(0.35);
    this.upper = this.clip = null;
    if (this.sheathed) { c.setGear('swordHip', false); c.setGear('swordHand', true); this.sheathed = false; }
    const m = this.mate;
    this.mate = null;
    if (m && m.life.mate === me) m.life.stop(m);
    this.what = 'stand';
    this.looking = this.speaking = this.leads = false;
    this.faceYaw = NaN;
    this.wait = this.rng.range(1.5, 5);
  }

  private live(dt: number, me: Idler, anchor: THREE.Vector3, others: readonly Idler[], table: typeof CREW, roam: number): number {
    this.left -= dt;
    this.t -= dt;
    this.glanceT -= dt;
    if (this.what === 'stand') {
      this.free = true;
      this.wait -= dt;
      if (this.wait > 0) return 0;
      this.free = false;
      this.begin(me, this.pick(table), anchor, others, roam);
    }
    let speed = 0;
    const c = me.char;
    switch (this.what) {
      case 'look':
        this.glance(me, 1.6);
        break;
      case 'stroll':
        if (this.stage === 0) speed = this.walk(me, 1.05);
        if (!speed) { this.stage = 1; this.glance(me, 1.2); }
        break;
      case 'kneel':
        // Turn to the spot, then down on one knee (checking the sand, working at something).
        if (this.stage === 0 && Math.abs(angleDiff(me.yaw, this.faceYaw)) < 0.25) { this.act(c, 'fix', 0.45); this.stage = 1; }
        break;
      case 'call':
        if (this.stage === 0) { this.hold(c, 'railCall'); c.face.say(1.4); this.stage = 1; this.t = this.rng.range(1.2, 2); }
        else if (this.stage === 1 && this.t <= 0) { c.face.say(1.1); this.stage = 2; }
        break;
      case 'arms':
        if (this.stage === 0) { this.hold(c, 'foldArms'); this.stage = 1; }
        this.glance(me, 0.9);
        break;
      case 'drink':
        if (this.stage === 0) { c.flinch('drink'); this.stage = 1; }
        break;
      case 'guard':
        if (this.stage === 0) { if (this.rng.chance(0.5)) this.hold(c, 'foldArms'); this.stage = 1; }
        this.glance(me, 0.8);
        break;
      case 'beat':
        // Walk a beat: out to one end, a look round, over to the other end, a look round.
        if (this.stage === 0 || this.stage === 2) {
          speed = this.walk(me, 1.3);
          if (!speed) { this.stage++; this.t = this.rng.range(2, 4); this.faceYaw = Math.atan2(me.pos.x - anchor.x, me.pos.z - anchor.z); }
        } else {
          this.glance(me, 1.2);
          if (this.t <= 0 && this.stage === 1) { this.stage = 2; this.looking = false; this.spot.copy(this.from); }
          else if (this.t <= 0) this.left = 0;
        }
        break;
      case 'chat':
        speed = this.chat(me);
        break;
      case 'cheer':
      case 'dance':
        if (this.stage === 0 && this.t <= 0) {
          this.act(c, this.what, 0.15);
          c.face.express('grin', this.what === 'dance' ? 5 : 2.5);
          c.face.say(this.what === 'dance' ? 2.5 : 1.2);
          this.stage = 1;
          this.left = this.what === 'dance' ? this.rng.range(3.5, 5.5) : 30;
        } else if (this.stage === 1 && this.what === 'cheer' && !c.isPlaying('cheer')) this.left = 0;
        break;
      default:
        break;
    }
    if (!speed && !Number.isNaN(this.faceYaw)) me.yaw = dampAngle(me.yaw, this.faceYaw, 4, dt);
    if (this.left <= 0 && (!this.mate || this.leads)) this.stop(me);
    return speed;
  }

  private pick(table: typeof CREW): Pastime {
    let sum = 0;
    for (const [, w] of table) sum += w;
    let r = this.rng.range(0, sum);
    for (const [p, w] of table) if ((r -= w) <= 0) return p;
    return table[0][0];
  }

  private begin(me: Idler, p: Pastime, anchor: THREE.Vector3, others: readonly Idler[], roam: number) {
    const rng = this.rng, c = me.char;
    // Nobody chats, kneels or drinks with a drawn blade; a guard or a man walking his beat keeps it.
    if (p !== 'guard' && p !== 'beat' && c.hasGear('swordHand')) { c.setGear('swordHand', false); c.setGear('swordHip', true); this.sheathed = true; }
    this.what = p;
    this.stage = 0;
    this.t = 0;
    this.faceYaw = NaN;
    this.left = rng.range(5, 10);
    const a = rng.range(-Math.PI, Math.PI);
    switch (p) {
      case 'stroll':
        this.spot.set(anchor.x + Math.sin(a) * rng.range(1.2, roam), 0, anchor.z + Math.cos(a) * rng.range(1.2, roam));
        this.left = rng.range(7, 12);
        break;
      case 'kneel':
        this.faceYaw = me.yaw + rng.range(-1.2, 1.2);
        this.left = rng.range(5, 9);
        break;
      case 'call':
        // Out, away from the others.
        this.faceYaw = Math.atan2(me.pos.x - anchor.x, me.pos.z - anchor.z) + rng.range(-0.6, 0.6);
        this.left = rng.range(3, 4.5);
        break;
      case 'arms':
        this.left = rng.range(6, 14);
        break;
      case 'drink':
        this.left = 3;
        break;
      case 'guard':
        // Facing out from the camp.
        this.faceYaw = Math.hypot(me.pos.x - anchor.x, me.pos.z - anchor.z) > 0.5 ? Math.atan2(me.pos.x - anchor.x, me.pos.z - anchor.z) : a;
        this.left = rng.range(10, 20);
        break;
      case 'beat': {
        const r = rng.range(4, roam);
        this.spot.set(anchor.x + Math.sin(a) * r, 0, anchor.z + Math.cos(a) * r);
        this.from.set(anchor.x - Math.sin(a) * r * 0.8, 0, anchor.z - Math.cos(a) * r * 0.8);
        this.left = 60;
        break;
      }
      case 'chat': {
        // Someone free close by comes over; with nobody about, a look round instead.
        let best: Idler | null = null, bd = CHAT_REACH;
        for (const o of others) {
          if (o === me || o.team !== me.team || !o.life.free) continue;
          const d = Math.hypot(o.pos.x - me.pos.x, o.pos.z - me.pos.z);
          if (d < bd) { bd = d; best = o; }
        }
        if (!best) { this.what = 'look'; break; }
        this.left = rng.range(9, 18);
        this.leads = true;
        this.meet(me, best);
        break;
      }
      default:
        break;
    }
  }

  /** Pairs up with `o` for a chat: both walk to stand CHAT_GAP apart about the middle, turned to each other. */
  private meet(me: Idler, o: Idler) {
    const L = o.life;
    L.stop(o);
    L.begin(o, 'look', o.pos, [], 0);
    L.what = 'chat';
    L.stage = this.stage = 0;
    L.left = 1e6;
    L.free = false;
    L.mate = me;
    this.mate = o;
    const mx = (me.pos.x + o.pos.x) / 2, mz = (me.pos.z + o.pos.z) / 2;
    let dx = me.pos.x - o.pos.x, dz = me.pos.z - o.pos.z;
    const d = Math.hypot(dx, dz) || 1;
    dx /= d; dz /= d;
    this.spot.set(mx + dx * CHAT_GAP / 2, 0, mz + dz * CHAT_GAP / 2);
    L.spot.set(mx - dx * CHAT_GAP / 2, 0, mz - dz * CHAT_GAP / 2);
    this.speaking = true;
    this.t = this.rng.range(1.5, 3);
  }

  private chat(me: Idler) {
    const m = this.mate;
    if (!m || m.life.mate !== me) { this.left = 0; this.mate = null; return 0; }
    if (this.stage === 0) {
      const v = this.walk(me, 1.0);
      if (v) return v;
      this.stage = 1;
    }
    this.faceYaw = Math.atan2(m.pos.x - me.pos.x, m.pos.z - me.pos.z);
    this.looking = true;
    this.look.set(m.pos.x, m.pos.y + m.char.eyeHeight, m.pos.z);
    // The one who started it keeps the turns: one talks (hands and jaw), the other listens, then the other way round.
    if (this.leads && this.t <= 0 && m.life.stage === 1) {
      this.speaking = !this.speaking;
      m.life.speaking = !this.speaking;
      this.t = this.rng.range(1.6, 3.8);
    }
    const c = me.char;
    const talking = this.stage === 1 && this.speaking && m.life.stage === 1;
    if (talking && this.upper !== 'talk') { this.hold(c, 'talk'); c.face.say(Math.max(0.8, (this.leads ? this.t : m.life.t) - 0.3)); }
    else if (!talking && this.upper === 'talk') { c.setUpper(null, { fade: 0.35 }); this.upper = null; }
    return 0;
  }

  /** Walks to `spot` at this one's pace; 0 once there. */
  private walk(me: Idler, speed: number) {
    const d = Math.hypot(this.spot.x - me.pos.x, this.spot.z - me.pos.z);
    if (d < 0.35) return 0;
    return speed * this.pace * Math.min(1, 0.45 + d * 0.5);
  }

  /** Now and then a look somewhere else, within `spread` of the way the body faces (turning round for far glances). */
  private glance(me: Idler, spread: number) {
    if (this.glanceT > 0) return;
    const a = me.yaw + this.rng.range(-spread, spread), r = this.rng.range(8, 30);
    this.look.set(me.pos.x + Math.sin(a) * r, me.pos.y + this.rng.range(0.4, 2.6), me.pos.z + Math.cos(a) * r);
    this.looking = true;
    if (Math.abs(angleDiff(me.yaw, a)) > 1.1) this.faceYaw = a;
    this.glanceT = this.rng.range(1.4, 3.2);
  }

  private hold(c: Character, clip: ClipName) {
    c.setUpper(clip, { fade: 0.4 });
    this.upper = clip;
  }

  private act(c: Character, clip: ClipName, fade: number) {
    c.play(clip, { fade, blendOut: 0.4 });
    this.clip = clip;
  }
}
