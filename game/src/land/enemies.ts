/**
 * People on foot who are not the player: Armada marines and officers, rival pirates, and the player's own crew. No
 * navmesh: each walks straight for its goal, pushed apart from the others and steered around obstacles by three short
 * whisker rays; deep water counts as an obstacle.
 *
 * In a fight each one picks between the gun and the blade:
 *   gun    with a loaded gun and a clear line at range: aim (a glint at the muzzle before the shot), fire, then fall back
 *          to cover if there is some and load (powder, ball, ramrod, prime) before shooting again. Marines of a band
 *          fire together on the officer's word (see squad.ts).
 *   blade  at most two hold an "attack token" per target and close in; the rest circle. Every blow is telegraphed: a
 *          slow wind-up with a glint on the blade, gold for a cut you can parry, red for a heavy blow to dodge. Hits
 *          make them flinch and lose their turn; a finisher knocks them down.
 * Sides: the navy fights everyone, rivals fight the navy and the captain, the crew follow the captain and fight for him.
 */
import * as THREE from 'three/webgpu';
import type RAPIER from '@dimforge/rapier3d-simd-compat';
import { Rng, angleDiff, clamp, damp, dampAngle } from '../core/math';
import type { Engine } from '../core/engine';
import type { Character, GroundFn } from './character';
import { BladeSweep, hostile, type CombatWorld, type Fighter, type Hit, type HitResult, type Team } from './combat';
import { Loader, isLongGun, musketMuzzle, type GunKind } from './guns';
import { Life } from './life';
import type { Band, Squad } from './squad';

export type NpcKind = 'marine' | 'officer' | 'rival' | 'crew';

interface KindStats { hp: number; damage: number; block: number; speed: number; sight: number }
const STATS: Record<NpcKind, KindStats> = {
  marine: { hp: 80, damage: 9, block: 0.15, speed: 3.8, sight: 30 },
  officer: { hp: 170, damage: 13, block: 0.35, speed: 3.9, sight: 32 },
  rival: { hp: 60, damage: 9, block: 0.1, speed: 4.2, sight: 26 },
  crew: { hp: 110, damage: 14, block: 0.3, speed: 4.6, sight: 26 },
};
const OFFICER_NAMES = ['Lieutenant Harrow', 'Captain Vane', 'Lieutenant Crane', 'Major Ashby', 'Commander Rook'];
const RADIUS = 0.3, HALF = 0.6, REACH = 1.45;
/** Damage of a ball fired by someone other than the captain, as a fraction of the gun's own. */
const NPC_SHOT = 0.2;

/** Colliders of the captain's own crew: the captain's controller walks through them, so they never shove him about. */
export const FRIENDLY_COLLIDERS = new Set<number>();

/** Where the i-th crewman falls in behind the captain: [metres behind, metres to the side (+ = his left)]. */
export function followSlot(i: number): [number, number] {
  const r = Math.floor(i / 2), side = i % 2 ? 1 : -1;
  // First pair at his shoulders, later pairs out wide so none stands between the camera and him.
  return [1.3 + r * 1.5, (1.8 + r * 1.6) * side];
}

export type Mode = 'idle' | 'alert' | 'fight' | 'retreat' | 'follow' | 'down' | 'dead';
export type Act = 'none' | 'attack' | 'aim' | 'reload' | 'block' | 'stagger' | 'knocked';

const _v = new THREE.Vector3(), _a = new THREE.Vector3(), _d = new THREE.Vector3();

export interface SquadServices {
  engine: Engine;
  combat: CombatWorld;
  ground: GroundFn;
  water: (x: number, z: number) => number;
  /** Builds a dressed character for a kind (the caller owns assets and variants). */
  makeChar: (kind: NpcKind, seed: number) => Character;
}

/** How far each gun is worth firing from. */
const gunReach = (k: GunKind) => (k === 'musket' ? 42 : k === 'pistol' ? 18 : 10);

export const teamOf = (k: NpcKind): Team => (k === 'crew' ? 'crew' : k === 'rival' ? 'rival' : 'navy');

export class Npc implements Fighter {
  readonly pos = new THREE.Vector3();
  readonly prev = new THREE.Vector3();
  readonly radius = 0.36;
  readonly team: Team;
  readonly name: string;
  yaw = 0;
  hp: number;
  maxHp: number;
  mode: Mode;
  act: Act = 'none';
  target: Fighter | null = null;
  hasToken = false;
  readonly home = new THREE.Vector3();
  /** The gun this fighter carries (null: blade only). */
  readonly gun: Loader | null;
  /** The band this fighter fires volleys with, if any. */
  band: Band | null = null;
  /** The current telegraph: when it started (fixed-step seconds), and whether it is a heavy blow or a shot. */
  glint: { at: number; kind: 'light' | 'heavy' | 'shot' } | null = null;
  /** Seconds this fighter has existed (fixed steps). */
  time = 0;
  deadT = 0;
  /** Far from the camera: think less often, no shadows. */
  far = false;
  squad: Squad | null = null;
  /** When the volley (or own shot) goes off, fixed-step seconds. */
  fireAt = -1;
  /** Cover spot this fighter is heading for or using, if any. */
  cover: THREE.Vector3 | null = null;
  firedAt = -100;
  /** Who hurt this fighter last (to credit kills). */
  lastHitBy: Fighter | null = null;
  /** What this one does while nobody is fighting (land/life.ts). */
  readonly life: Life;

  private vel = new THREE.Vector2();
  private goal = new THREE.Vector3();
  private avoid = new THREE.Vector2();
  private friendly = -1;
  /**
   * Carrying the captain's chest to the boat with a mate: the lead heads for `to`, the other keeps to his right.
   * Porters ignore fights (the captain guards them) and put the chest down if either goes down.
   */
  porter: { to: THREE.Vector3; lead: Npc | null; mate: Npc | null } | null = null;
  private actT = 0;
  private thinkT: number;
  private coolT = 0;
  private shootT: number;
  private waitT = 0;
  private hurtAt = -100;
  private seenClip: string | null = null;
  private seenP = 0;
  private combo = 0;
  private heavy = false;
  private struck = false;
  private blade = new BladeSweep();
  private slot: number;
  private body: RAPIER.RigidBody;
  private rng: Rng;
  private lastYaw = 0;
  private readonly lookAt = new THREE.Vector3();
  /** Drew steel on an alarm: the guard pose comes off when the fight starts. */
  private drawn = false;

  constructor(readonly char: Character, readonly kind: NpcKind, readonly level: number, at: THREE.Vector3, private s: SquadServices, seed: number) {
    const st = STATS[kind];
    this.rng = new Rng(seed);
    this.life = new Life(seed);
    this.team = teamOf(kind);
    this.maxHp = this.hp = Math.round(st.hp * (1 + 0.2 * (level - 1)));
    this.mode = kind === 'crew' ? 'follow' : 'idle';
    this.name = kind === 'officer' ? this.rng.pick(OFFICER_NAMES) : kind;
    this.thinkT = this.rng.range(0, 0.3);
    this.shootT = this.rng.range(0.5, 2.5);
    this.slot = this.rng.range(0, Math.PI * 2);
    // Marines carry muskets, officers pistols; pirates and the crew whatever they could get.
    const r = this.rng.next();
    const gun: GunKind | null = kind === 'marine' ? 'musket' : kind === 'officer' ? 'pistol'
      : kind === 'rival' ? (r < 0.4 ? 'pistol' : r < 0.6 ? 'musket' : r < 0.8 ? 'blunderbuss' : null) : r < 0.45 ? 'pistol' : r < 0.8 ? 'musket' : null;
    this.gun = gun ? new Loader(gun, s.combat.s.audio, level) : null;
    this.home.copy(at);
    this.pos.copy(at);
    this.prev.copy(at);
    this.goal.copy(at);
    this.yaw = this.lastYaw = this.rng.range(-Math.PI, Math.PI);
    const { world, R } = s.engine.physics;
    // A kinematic capsule so the player bumps into people instead of walking through them.
    this.body = world.createRigidBody(R.RigidBodyDesc.kinematicPositionBased().setTranslation(at.x, at.y + HALF + RADIUS, at.z));
    this.body.userData = 'fighter';
    const col = world.createCollider(R.ColliderDesc.capsule(HALF, RADIUS), this.body);
    if (kind === 'crew') { FRIENDLY_COLLIDERS.add(col.handle); this.friendly = col.handle; }
    char.ground = s.ground;
    char.root.position.copy(at);
    char.root.rotation.y = this.yaw;
    char.march = kind === 'marine';
    this.holster();
  }

  get alive() { return this.mode !== 'dead' && this.mode !== 'down'; }
  get hurtAgo() { return this.time - this.hurtAt; }
  get stats() { return STATS[this.kind]; }
  /** Winding up a blow right now (the telegraph), and whether it is heavy. */
  get windingUp() { return this.act === 'attack' && (this.char.action?.progress ?? 1) < (this.heavy ? 0.36 : 0.27); }
  get heavyBlow() { return this.heavy; }
  get aimT() { return this.act === 'aim' ? this.actT : 0; }

  /** Sword in hand, pistol at the hip (the musket, if any, is drawn on the back by the props). */
  private holster() {
    const c = this.char;
    c.setGear('swordHand', true);
    c.setGear('swordHip', false);
    c.setGear('pistolHand', false);
    c.setGear('pistolHip', c.template.outfit.gear.pistol === true);
  }

  /** Puts this fighter straight into a fight with `t` (a battle already raging). */
  engage(t: Fighter) {
    this.target = t;
    this.mode = 'fight';
    this.waitT = 0;
  }

  // ---------------------------------------------------------------- rules

  fixed(dt: number, squad: Squad) {
    this.prev.copy(this.pos);
    this.time += dt;
    const c = this.char;
    if (this.mode === 'dead') { this.deadT += dt; c.combatState = 'dead'; return; }
    if (this.mode === 'down') {
      // Crew are never lost for good: they get back up.
      this.deadT += dt;
      c.combatState = 'down';
      if (this.deadT > 8 && !c.isPlaying('getUp')) { this.hp = this.maxHp * 0.5; c.play('getUp', { speed: 1.1, fade: 0.2 }); this.body.setEnabled(true); this.mode = 'follow'; this.act = 'stagger'; this.actT = 0; }
      return;
    }
    this.actT += dt;
    this.coolT -= dt;
    this.shootT -= dt;
    this.thinkT -= dt;
    if ((this.mode !== 'idle' && this.mode !== 'follow') || this.porter || this.act !== 'none') this.life.off(this);
    if (this.drawn && this.mode !== 'alert') { this.drawn = false; c.setUpper(null, { fade: 0.3 }); }
    if (this.thinkT <= 0) { this.thinkT = this.far ? 0.5 : 0.2; this.think(squad); }
    switch (this.act) {
      case 'attack': this.attacking(); break;
      case 'aim': this.aiming(dt, squad); break;
      case 'stagger': if (!c.isPlaying() && this.actT > 0.3) this.act = 'none'; break;
      case 'knocked':
        // Down on the sand, then up again.
        if (this.actT > 1.35 && !c.isPlaying('getUp')) c.play('getUp', { speed: 1.5, fade: 0.15 });
        if (this.actT > 1.4 && !c.isPlaying()) { this.act = 'none'; this.coolT = 0.6; }
        break;
      case 'block': if (this.actT > 0.9) { this.act = 'none'; c.setUpper(null, { fade: 0.15 }); } break;
      default: break;
    }
    let speed = 0;
    if (this.act === 'none' || this.act === 'reload' || this.act === 'block') speed = this.decide(dt, squad);
    if (this.act === 'reload') speed = this.reloading(dt);
    this.steer(dt, speed, squad);
    c.turnRate = angleDiff(this.lastYaw, this.yaw) / dt;
    this.lastYaw = this.yaw;
    c.combatState = this.act === 'attack' ? 'attack' : this.act === 'aim' ? (this.time - this.firedAt < 0.3 ? 'fire' : 'aim') : this.act === 'reload' ? 'reload'
      : this.act === 'block' ? 'block' : this.act === 'stagger' ? 'hit' : this.act === 'knocked' ? 'down' : this.mode === 'fight' || this.mode === 'alert' ? 'alert' : 'idle';
  }

  /** Slow decisions, a few times a second: perception and targets. */
  private think(squad: Squad) {
    const me = this.pos;
    if (this.porter) return;
    if (this.mode === 'idle' || this.mode === 'follow') {
      const f = squad.spot(this);
      if (f) { this.target = f; this.alarm(squad); }
    }
    if (this.mode === 'fight' || this.mode === 'alert' || this.mode === 'retreat') {
      // Switch to someone much closer than the current target (battles shift), or find a new one.
      const near = squad.nearestFoe(this, this.stats.sight * 1.5);
      if (!this.target || !this.target.alive) this.target = near;
      else if (near && near !== this.target && near.pos.distanceTo(me) + 4 < this.target.pos.distanceTo(me) && this.act === 'none') { squad.release(this); this.target = near; }
      if (!this.target) {
        squad.release(this);
        this.mode = this.team === 'crew' ? 'follow' : 'idle';
        this.holster();
        // The crew cheer a fight won (no one left standing against them anywhere near).
        if (this.team === 'crew' && !squad.nearestFoe(this, 45)) this.life.cheer(this);
      }
      // A crewman breaks off if the captain wanders away.
      if (this.team === 'crew' && squad.leader && squad.leader.pos.distanceTo(me) > 26) { squad.release(this); this.target = null; this.mode = 'follow'; }
    }
    if (this.mode === 'fight' && this.target) {
      const d = this.target.pos.distanceTo(me);
      if (!this.hasToken && d < 8) squad.request(this);
      if (this.team !== 'crew' && this.hp < this.maxHp * 0.25 && this.kind !== 'officer' && this.rng.chance(0.05)) { this.mode = 'retreat'; this.waitT = 2.5; squad.release(this); }
    }
  }

  /** Sighted a foe: shout, turn, and wake up nearby friends. */
  alarm(squad: Squad) {
    if (this.mode === 'fight' || this.mode === 'alert') return;
    this.mode = 'alert';
    this.waitT = this.team === 'crew' ? 0.1 : this.rng.range(0.3, 0.6);
    this.life.off(this);
    // The one who saw them shouts and calls the others; they turn, scowl and take up their blades.
    if (this.team !== 'crew') { this.char.flinch('railCall', { speed: 1.6 }); this.char.face.express('shout', 1.2); this.char.face.say(0.9); }
    for (const o of squad.npcs) {
      if (o === this || o.team !== this.team || o.mode !== 'idle' || o.pos.distanceTo(this.pos) >= 18) continue;
      o.target = this.target; o.mode = 'alert'; o.waitT = this.rng.range(0.4, 1.0);
      o.life.off(o);
      o.char.face.express('angry', 2);
      o.char.setUpper('swordIdle', { fade: 0.25 });
      o.drawn = true;
    }
  }

  /** What to do this step when not in the middle of an action; returns the wanted speed. */
  private decide(dt: number, squad: Squad): number {
    if (this.porter) return this.porterStep(dt);
    const st = this.stats, t = this.target;
    switch (this.mode) {
      case 'idle': {
        // A camp at rest: watch, a beat, work, a chat (land/life.ts), until someone is seen.
        const v = this.life.camp(dt, this, this.home, squad.npcs);
        if (v > 0) this.goal.copy(this.life.spot);
        return v;
      }
      case 'follow': {
        const L = squad.leader;
        if (!L) return 0;
        // Fall in behind the captain in a chevron that widens with each row, leaving the camera's line clear.
        let i = 0;
        for (const n of squad.npcs) { if (n === this) break; if (n.team === 'crew') i++; }
        const [row, lat] = followSlot(i), life = this.life;
        _v.set(L.pos.x - Math.sin(L.yaw) * row + Math.cos(L.yaw) * lat, 0, L.pos.z - Math.cos(L.yaw) * row - Math.sin(L.yaw) * lat);
        const d = Math.hypot(_v.x - this.pos.x, _v.z - this.pos.z);
        // The captain stands about: each finds something to do; when he sets off, each comes back a moment after the other.
        if (squad.leaderSpeed < 0.8 && d < (life.busy ? 14 : 7) && (life.busy || (squad.leaderStill > life.patience && d < 1.5))) {
          const v = life.crew(dt, this, _v, squad.npcs);
          if (v > 0) this.goal.copy(life.spot);
          return v;
        }
        if (!life.leave(dt, this)) return 0;
        this.goal.copy(_v);
        if (d < 0.8 && squad.leaderSpeed < 0.5) {
          // In place: keep watch outward, each man to his own side.
          _d.subVectors(this.pos, L.pos).setY(0);
          if (_d.lengthSq() > 0.01) this.faceTo(_a.copy(this.pos).add(_d), dt, 2.5);
          return 0;
        }
        // The captain's pace, a little faster the further behind, each man at his own (no stop-and-go, no lockstep).
        return clamp(squad.leaderSpeed * life.pace + (d - 0.6) * 1.1, 0, st.speed * 1.6 * life.pace);
      }
      case 'alert':
        this.waitT -= dt;
        if (t) this.faceTo(t.pos, dt, 6);
        if (this.waitT <= 0) this.mode = 'fight';
        return 0;
      case 'retreat': {
        this.waitT -= dt;
        if (!t || this.waitT <= 0) { this.mode = 'fight'; return 0; }
        _v.subVectors(this.pos, t.pos).setY(0).normalize();
        this.goal.copy(this.pos).addScaledVector(_v, 4);
        return 3.4;
      }
      case 'fight': return this.fight(dt, squad);
      default: return 0;
    }
  }

  private fight(dt: number, squad: Squad) {
    const st = this.stats, t = this.target;
    if (!t) return 0;
    const d = Math.hypot(t.pos.x - this.pos.x, t.pos.z - this.pos.z);
    if (this.act === 'reload') return 0;
    this.maybeBlock(t, d);
    if (this.act === 'block') { this.faceTo(t.pos, dt, 10); return 0; }
    const g = this.gun;
    if (g && this.act === 'none') {
      const range = gunReach(g.kind);
      // Shoot from range: with the band's volley when there is one, else when it is our turn.
      const volley = this.band?.volleyAt ?? -1;
      const inRange = d > 4.5 && d < range;
      if (g.loaded && inRange && (!this.hasToken || d > 7)) {
        if (volley > this.time && this.clearShot(t)) { this.startAim(volley + this.rng.range(0, 0.18)); return 0; }
        if (!this.band && this.shootT <= 0 && this.clearShot(t)) { this.startAim(this.time + g.stats.aimTime * (1.15 - 0.05 * this.level)); return 0; }
      }
      if (this.shootT <= 0) this.shootT = this.rng.range(1.5, 3.5);
      // Empty with the enemy still some way off: fall back (to cover if any) and load.
      if (!g.loaded && d > 6) { this.startReload(squad); return 0; }
      // Loaded and out of reach: hold at musket range rather than charging (the band's line), unless it is our turn to close in.
      if (g.loaded && !this.hasToken && d > 9 && this.band) return this.holdLine(t, dt, range);
    }
    if (this.hasToken) {
      this.goal.copy(t.pos).addScaledVector(_v.subVectors(this.pos, t.pos).setY(0).normalize(), REACH);
      if (d < REACH + 0.5 && this.coolT <= 0 && this.act === 'none') {
        this.faceTo(t.pos, dt, 12);
        if (Math.abs(angleDiff(this.yaw, Math.atan2(t.pos.x - this.pos.x, t.pos.z - this.pos.z))) < 0.5) this.startAttack(squad);
        return 0;
      }
      if (d < REACH + 0.5) { this.faceTo(t.pos, dt, 8); return 0; }
      return Math.min(st.speed * (d > 8 ? 1.25 : 1), (d - REACH) * 2 + 1);
    }
    // Without a token: a loose ring around the target, drifting round it.
    this.slot += dt * 0.15;
    const ring = 3.8 + (this.slot % 1) * 0.9;
    const a = Math.atan2(this.pos.x - t.pos.x, this.pos.z - t.pos.z) * 0.85 + this.slot * 0.15;
    this.goal.set(t.pos.x + Math.sin(a) * ring, 0, t.pos.z + Math.cos(a) * ring);
    const gd = Math.hypot(this.goal.x - this.pos.x, this.goal.z - this.pos.z);
    if (gd < 0.7) { this.faceTo(t.pos, dt, 6); return 0; }
    return gd > 3 ? st.speed : 1.4;
  }

  /** Musketeers keep their distance and their line: step up to within range, then stand. */
  private holdLine(t: Fighter, dt: number, range: number) {
    const d = Math.hypot(t.pos.x - this.pos.x, t.pos.z - this.pos.z);
    this.faceTo(t.pos, dt, 6);
    if (d < range * 0.8) return 0;
    this.goal.copy(t.pos).addScaledVector(_v.subVectors(this.pos, t.pos).setY(0).normalize(), range * 0.6);
    return this.stats.speed * 0.8;
  }

  private maybeBlock(t: Fighter, d: number) {
    const a = t.char.action;
    if (!a || !(a.clip === 'slashA' || a.clip === 'slashB' || a.clip === 'slashC' || a.clip === 'heavy') || a.progress > 0.4) { this.seenClip = null; return; }
    const fresh = a.clip !== this.seenClip || a.progress < this.seenP;
    this.seenClip = a.clip;
    this.seenP = a.progress;
    if (!fresh || d > 2.8 || this.act !== 'none') return;
    // Hard to block the captain's cuts: fighting should be won by pressing the button.
    const chance = (this.stats.block + 0.05 * (this.level - 1)) * (t === this.squad?.leader ? 0.5 : 1);
    const facing = Math.abs(angleDiff(Math.atan2(t.pos.x - this.pos.x, t.pos.z - this.pos.z), this.yaw)) < 1;
    if (facing && this.rng.chance(chance)) {
      this.act = 'block';
      this.actT = 0;
      this.char.setUpper('block', { at: 0.32, fade: 0.06 });
    }
  }

  private clearShot(t: Fighter) {
    _a.set(this.pos.x, this.pos.y + 1.45, this.pos.z);
    _d.set(t.pos.x - _a.x, t.pos.y + 1.2 - _a.y, t.pos.z - _a.z);
    const len = _d.length();
    _d.divideScalar(len);
    return !this.s.engine.physics.ray(_a.x, _a.y, _a.z, _d.x, _d.y, _d.z, len, (c) => !c.isSensor() && c.parent()?.userData !== 'fighter');
  }

  // ---------------------------------------------------------------- blade

  private startAttack(squad: Squad) {
    const c = this.char;
    this.heavy = this.kind === 'officer' ? this.rng.chance(0.4) : this.rng.chance(0.18);
    this.combo = 0;
    this.act = 'attack';
    this.actT = 0;
    // A slow, readable wind-up, then the cut at full speed (see attacking()).
    c.play(this.heavy ? 'heavy' : 'slashA', { speed: this.heavy ? 0.55 : 0.35, fade: 0.12, blendOut: this.heavy ? 0.25 : 0.04 });
    this.glint = { at: this.time, kind: this.heavy ? 'heavy' : 'light' };
    this.struck = false;
    this.blade.start(c);
    squad.hold(this);
  }

  private attacking() {
    const c = this.char, a = c.action;
    if (!a || (a.clip !== 'slashA' && a.clip !== 'slashB' && a.clip !== 'heavy')) { this.endAttack(); return; }
    // Wind-up slow, then the cut at full speed with its whoosh.
    const windEnd = a.clip === 'heavy' ? 0.36 : a.clip === 'slashA' && this.combo === 0 ? 0.27 : 0;
    if (!this.struck && a.progress >= windEnd) {
      this.struck = true;
      c.setActionSpeed(a.clip === 'heavy' ? 1.15 : 0.95 + 0.04 * this.level);
      this.s.combat.s.audio.play('sword_swing', { pos: this.pos, rate: 0.8 + this.rng.range(0, 0.2) });
    }
    const dmg = this.stats.damage * (1 + 0.12 * (this.level - 1)) * (this.heavy ? 1.9 : 1);
    this.blade.step(this.s.combat, this, a.clip, a.progress, dmg, this.heavy ? 'heavy' : 'light');
    // Root motion, but never into the target.
    let step = c.takeRootMotion();
    if (this.target) step = Math.min(step, Math.max(0, Math.hypot(this.target.pos.x - this.pos.x, this.target.pos.z - this.pos.z) - 1.1));
    this.pos.x += Math.sin(this.yaw) * step;
    this.pos.z += Math.cos(this.yaw) * step;
    // A second cut now and then at higher levels.
    if (a.clip === 'slashA' && a.progress > 0.55 && this.combo === 0 && this.rng.chance(0.08 + 0.07 * this.level) && this.target && this.target.pos.distanceTo(this.pos) < 2.2) {
      this.combo = 1;
      c.play('slashB', { speed: 0.9, fade: 0.08, blendOut: 0.04 });
      this.glint = { at: this.time, kind: 'light' };
      this.struck = false;
      this.blade.start(c);
      return;
    }
    if (a.progress > 0.95) {
      if (a.clip !== 'heavy') c.play(a.clip === 'slashA' ? 'slashARec' : 'slashBRec', { speed: 1.5, fade: 0.08, blendOut: 0.3 });
      this.endAttack();
    }
  }

  private endAttack() {
    this.act = 'none';
    this.glint = null;
    this.coolT = this.rng.range(1.3, 2.6) - 0.12 * this.level;
    if (this.team !== 'crew' && this.rng.chance(0.5)) this.squad?.release(this);
  }

  // ---------------------------------------------------------------- gun

  private startAim(at: number) {
    const c = this.char, g = this.gun!;
    this.act = 'aim';
    this.actT = 0;
    this.fireAt = at;
    this.squad?.release(this);
    if (g.kind === 'pistol') {
      c.setGear('swordHand', false);
      c.setGear('swordHip', true);
      c.setGear('pistolHip', false);
      c.setGear('pistolHand', true);
    } else c.setGear('swordHand', false);
    c.setUpper('pistolAim', { fade: 0.2 });
  }

  private aiming(dt: number, squad: Squad) {
    const t = this.target, c = this.char, g = this.gun!;
    if (!t || !t.alive) { this.stopAim(); return; }
    this.faceTo(t.pos, dt, 8);
    const d = t.pos.distanceTo(this.pos);
    c.setAimPitch(clamp(Math.atan2(t.pos.y - this.pos.y, d) / 1.57, -1, 1));
    // The muzzle glints in the last moment before the shot: time to roll or duck.
    if (!this.glint && this.time > this.fireAt - 0.45 && g.loaded) this.glint = { at: this.time, kind: 'shot' };
    if (this.time >= this.fireAt && g.loaded) {
      g.fired();
      this.firedAt = this.time;
      this.glint = null;
      _d.set(t.pos.x, t.pos.y + 1.2, t.pos.z);
      const muzzle = this.muzzle(_a, _d);
      _d.sub(muzzle).normalize();
      const st = g.stats;
      // Steady at close range and against people; the captain is harder to hit (and only so often).
      const atHero = t === this.s.combat.hero;
      const miss = atHero && !squad.permitShot();
      const spread = (miss ? 0.2 : 0.015) + Math.max(0, 0.05 - 0.008 * this.level) + d * (atHero ? 0.0035 : 0.0015);
      const pellets = st.pellets, dmg = (st.damage * NPC_SHOT) / (pellets > 1 ? 2 : 1);
      for (let i = 0; i < pellets; i++) this.s.combat.shoot(this, muzzle, _d, st.range, dmg, pellets > 1 ? st.spread + spread : spread);
      const fx = this.s.combat.s;
      fx.audio.play(st.sound, { pos: muzzle, rate: st.rate * (0.92 + this.rng.range(0, 0.16)) });
      fx.vfx.emit('muzzle', muzzle.clone(), { dir: _d.clone(), scale: st.smoke * 0.85 });
      fx.vfx.emit('cannonSmoke', muzzle.clone().addScaledVector(_d, 0.7), { dir: _d.clone(), scale: st.smoke * 0.15, count: 4 });
      c.flinch('pistolShoot', { speed: 1.2 });
      c.recoil(g.kind);
    }
    if (!g.loaded && this.time - this.firedAt > 0.45) { this.stopAim(); this.startReload(squad); }
    // Aimed too long (target hid): give up.
    if (this.actT > 4) this.stopAim();
  }

  private muzzle(out: THREE.Vector3, at: THREE.Vector3) {
    const k = this.gun?.kind;
    if (isLongGun(k)) {
      this.char.bones.hand_r.getWorldPosition(out);
      _v.subVectors(at, out).normalize();
      return musketMuzzle(this.char, _v, out, k);
    }
    return this.char.muzzlePoint(out);
  }

  private stopAim() {
    this.char.setUpper(null, { fade: 0.2 });
    this.glint = null;
    this.act = 'none';
    this.holster();
  }

  /** Falls back to cover (if there is any close by), then loads. */
  private startReload(squad: Squad) {
    const g = this.gun;
    if (!g || g.loaded) return;
    this.act = 'reload';
    this.actT = 0;
    this.holster();
    if (isLongGun(this.gun?.kind)) this.char.setGear('swordHand', false);
    this.cover = this.target ? squad.takeCover(this, this.target.pos) : null;
  }

  /** While loading: walk to cover first, then stand and work the ramrod. Returns the wanted speed. */
  private reloading(dt: number) {
    const g = this.gun!, c = this.char;
    if (this.cover) {
      this.goal.copy(this.cover);
      const d = Math.hypot(this.cover.x - this.pos.x, this.cover.z - this.pos.z);
      if (d > 0.5 && this.actT < 4) return this.stats.speed;
    }
    if (!g.reloading && !g.loaded) {
      g.start();
      const clip = c.template.body.clips.get('pistolReload');
      c.flinch('pistolReload', { speed: (clip?.duration ?? 1.67) / g.stats.reload });
    }
    if (this.target) this.faceTo(this.target.pos, dt, 4);
    // Loading is slower in a scrap than on the practice ground.
    if (g.step(dt, this.pos, 0.85 + 0.05 * this.level)) {
      this.act = 'none';
      this.shootT = this.rng.range(0.3, 1.5);
      this.squad?.leaveCover(this);
      this.holster();
    }
    return 0;
  }

  /** Porter: run the chest to the boat side by side (see `porter`). */
  private porterStep(dt: number): number {
    const P = this.porter!;
    if (!P.lead) {
      this.goal.copy(P.to);
      const d = Math.hypot(P.to.x - this.pos.x, P.to.z - this.pos.z);
      if (d < 0.4) return 0;
      // Slow down if the mate has fallen behind; otherwise a good trot (the captain runs at 4.6, sprints at 7).
      const gap = P.mate ? P.mate.pos.distanceTo(this.pos) : 0;
      return gap > 2.4 ? 1.2 : Math.min(4.2, d * 1.5);
    }
    const L = P.lead, fx = Math.sin(L.yaw), fz = Math.cos(L.yaw);
    this.goal.set(L.pos.x - fz * 1.0, 0, L.pos.z + fx * 1.0);
    this.faceTo(_v.set(this.pos.x + fx, 0, this.pos.z + fz), dt, 10);
    const d = Math.hypot(this.goal.x - this.pos.x, this.goal.z - this.pos.z);
    return d < 0.12 ? 0 : clamp(d * 5, 0.6, 5.6);
  }

  /** Hands on a chest (or off it). */
  setPorter(p: Npc['porter']) {
    this.porter = p;
    this.char.carrying = !!p;
    if (p) { this.target = null; this.mode = 'follow'; this.act = 'none'; this.squad?.release(this); this.holster(); }
  }

  private faceTo(p: THREE.Vector3, dt: number, rate: number) {
    this.yaw = dampAngle(this.yaw, Math.atan2(p.x - this.pos.x, p.z - this.pos.z), rate, dt);
  }

  /** Moves toward `goal` at `speed`, pushed apart from other people and steered around obstacles. */
  private steer(dt: number, speed: number, squad: Squad) {
    let dx = this.goal.x - this.pos.x, dz = this.goal.z - this.pos.z;
    const d = Math.hypot(dx, dz);
    if (d > 1e-3) { dx /= d; dz /= d; }
    let wx = speed > 0 ? dx * speed : 0, wz = speed > 0 ? dz * speed : 0;
    // Separation.
    for (const o of squad.everyone) {
      if (o === this || !o.alive || (this.porter && (o === this.porter.lead || o === this.porter.mate))) continue;
      const ox = this.pos.x - o.pos.x, oz = this.pos.z - o.pos.z;
      // The captain gets more room from his own crew, so they walk round him instead of into him.
      const room = this.team === 'crew' && o === squad.leader ? 1.8 : 1.1;
      if (Math.abs(ox) > room || Math.abs(oz) > room) continue;
      const od = Math.hypot(ox, oz);
      if (od < room && od > 1e-3) {
        const k = (room - od) * (room > 1.1 ? 5 : 3);
        wx += (ox / od) * k; wz += (oz / od) * k;
        // Going past him: step round to the side rather than pushing straight through.
        if (room > 1.1 && dx * -ox + dz * -oz > 0) { wx += (-oz / od) * k; wz += (ox / od) * k; }
      }
    }
    // Whiskers every few steps, when walking (not for far figures).
    if (!this.far && speed > 0.5 && this.thinkT > 0.1 && this.thinkT <= 0.1 + dt) this.whiskers(wx, wz);
    this.avoid.multiplyScalar(Math.max(0, 1 - dt * 2));
    wx += this.avoid.x * speed;
    wz += this.avoid.y * speed;
    this.vel.x = damp(this.vel.x, wx, 8, dt);
    this.vel.y = damp(this.vel.y, wz, 8, dt);
    // Standing: a real stop (a damped speed never quite reaches zero, and the figure would creep).
    if (wx * wx + wz * wz < 0.0025 && this.vel.lengthSq() < 0.0025) this.vel.set(0, 0);
    const nx = this.pos.x + this.vel.x * dt, nz = this.pos.z + this.vel.y * dt;
    // Never walk into deep water.
    if (this.s.water(nx, nz) - this.s.ground(nx, nz) < 0.7) { this.pos.x = nx; this.pos.z = nz; }
    else this.vel.set(0, 0);
    this.pos.y = this.s.ground(this.pos.x, this.pos.z);
    const h = this.vel.length();
    if (h > 0.6 && this.act !== 'attack' && this.act !== 'aim' && this.act !== 'reload' && !(this.mode === 'fight' && this.act === 'block')) this.yaw = dampAngle(this.yaw, Math.atan2(this.vel.x, this.vel.y), 9, dt);
    this.body.setNextKinematicTranslation({ x: this.pos.x, y: this.pos.y + HALF + RADIUS, z: this.pos.z });
  }

  private whiskers(wx: number, wz: number) {
    const h = Math.hypot(wx, wz);
    if (h < 0.1) return;
    const base = Math.atan2(wx, wz), phys = this.s.engine.physics;
    const y = this.pos.y + 0.5;
    const free = (a: number) => {
      const r = phys.ray(this.pos.x, y, this.pos.z, Math.sin(a), 0, Math.cos(a), 1.6, (c) => !c.isSensor() && c.parent()?.userData !== 'fighter');
      return r ? r.toi : 1.6;
    };
    const mid = free(base);
    if (mid >= 1.6) return;
    const l = free(base + 0.6), r = free(base - 0.6);
    const side = l > r ? 0.6 : -0.6;
    const k = ((1.6 - mid) / 1.6) * 1.5;
    this.avoid.set(Math.sin(base + side * 2.2) * k, Math.cos(base + side * 2.2) * k);
  }

  // ---------------------------------------------------------------- Fighter

  receive(hit: Hit): HitResult {
    if (!this.alive) return 'ignored';
    const c = this.char, melee = hit.kind === 'light' || hit.kind === 'heavy';
    if (this.act === 'block' && melee && hit.from && Math.abs(angleDiff(Math.atan2(hit.from.pos.x - this.pos.x, hit.from.pos.z - this.pos.z), this.yaw)) < 1.5) {
      if (hit.kind === 'heavy' || hit.knock) { this.stagger(); return 'blocked'; }
      this.coolT = 0;
      return 'blocked';
    }
    this.hp -= hit.damage;
    this.hurtAt = this.time;
    this.lastHitBy = hit.from;
    c.look.flash = 1;
    if (hit.from && hostile(hit.from.team, this.team) && (this.mode === 'idle' || this.mode === 'follow' || this.mode === 'alert' || this.target !== hit.from)) {
      // Whoever hurts you becomes the one you fight (the captain especially).
      if (this.mode !== 'fight' || hit.from === this.s.combat.hero || !this.target?.alive) { this.squad?.release(this); this.target = hit.from; }
      if (this.mode !== 'fight') { if (this.squad) this.alarm(this.squad); this.mode = 'fight'; }
    }
    if (this.hp <= 0) { this.die(); return 'hit'; }
    if (hit.knock) { this.knockDown(); return 'hit'; }
    // A blow during the wind-up breaks the attack; any blow costs the next turn (so pressing attack wins fights).
    const windup = this.act === 'attack' && (c.action?.progress ?? 1) < 0.4;
    this.coolT = Math.max(this.coolT, 0.7);
    if (hit.kind === 'heavy' || hit.kind === 'blast' || windup) this.stagger();
    else if (this.act === 'reload') c.flinch(this.rng.chance(0.5) ? 'hitChest' : 'hitHead', { speed: 1.3, onDone: () => this.resumeReload() });
    else { if (this.act === 'aim') this.stopAim(); c.flinch(this.rng.chance(0.5) ? 'hitChest' : 'hitHead', { speed: 1.3 }); }
    return 'hit';
  }

  /** A flinch cut the reload clip short: pick the clip up again (the loading progress itself was kept). */
  private resumeReload() {
    const g = this.gun;
    if (this.act !== 'reload' || !g?.reloading) return;
    const clip = this.char.template.body.clips.get('pistolReload');
    this.char.flinch('pistolReload', { speed: (clip?.duration ?? 1.67) / g.stats.reload });
  }

  stagger() {
    if (!this.alive) return;
    if (this.act === 'reload') this.gun?.cancel();
    this.act = 'stagger';
    this.actT = 0;
    this.glint = null;
    this.char.setUpper(null, { fade: 0.1 });
    this.char.play('knockback', { speed: 1.2, fade: 0.08, blendOut: 0.3 });
    this.squad?.release(this);
  }

  /** Knocked off the feet: down for a moment, then up again. */
  private knockDown() {
    if (this.act === 'reload') this.gun?.cancel();
    this.act = 'knocked';
    this.actT = 0;
    this.glint = null;
    this.char.setUpper(null, { fade: 0.1 });
    this.char.cancelFlinch();
    this.char.play('death', { speed: 2.2, fade: 0.06, hold: true });
    this.squad?.release(this);
  }

  private die() {
    this.hp = 0;
    this.deadT = 0;
    this.mode = this.team === 'crew' ? 'down' : 'dead';
    this.act = 'none';
    this.glint = null;
    this.gun?.cancel();
    this.squad?.release(this);
    this.squad?.leaveCover(this);
    const c = this.char;
    c.setUpper(null, { fade: 0.1 });
    c.cancelFlinch();
    c.play('death', { hold: true, fade: 0.1, speed: this.rng.range(0.9, 1.1) });
    // The body no longer blocks the way.
    this.body.setEnabled(false);
    if (this.mode === 'dead') this.squad?.onKilled(this);
  }

  // ---------------------------------------------------------------- visuals

  update(dt: number, alpha: number, camera: THREE.Camera) {
    const c = this.char;
    c.root.position.lerpVectors(this.prev, this.pos, alpha);
    c.root.rotation.y = dampAngle(c.root.rotation.y, this.yaw, 14, dt);
    c.speed = this.mode === 'dead' || this.act === 'attack' || this.act === 'knocked' ? 0 : this.vel.length();
    // Aiming, loading or guarding keep the chest on the target; the porter beside the chest faces the way it goes: the
    // legs step sideways or backwards under them.
    c.strafe = this.act === 'aim' || this.act === 'reload' || this.act === 'block' || !!this.porter?.lead;
    c.cameraDistance = camera.position.distanceTo(c.root.position);
    this.far = c.cameraDistance > 45;
    c.setShadows(c.cameraDistance < 40);
    const t = this.target, life = this.life;
    c.lookTarget = t && this.alive && this.mode !== 'idle' ? this.lookAt.set(t.pos.x, t.pos.y + 1.5, t.pos.z) : life.looking ? life.look : null;
    c.look.flash = damp(c.look.flash, 0, 10, dt);
    c.update(dt);
  }

  dispose() {
    if (this.friendly >= 0) FRIENDLY_COLLIDERS.delete(this.friendly);
    this.s.engine.physics.world.removeRigidBody(this.body);
    this.char.dispose();
  }
}
