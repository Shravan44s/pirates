/**
 * People on foot who are not the player: Armada marines and officers, rival pirates, and the player's own crew who
 * follow and fight. No navmesh: each walks straight for its goal, pushed apart from the others and steered around
 * obstacles by three short whisker rays; deep water counts as an obstacle.
 *
 * Behaviour: idle or patrol around the camp; alert on sight (cone + line of sight), on noise (shots, explosions) or when a
 * friend is hit; then fight. At most two foes hold an "attack token" per target and close in to swing; the rest circle
 * at a distance, shoot when they have a clear line, and take their turn. They block some swings, get staggered by a
 * parry, and back off when badly hurt.
 */
import * as THREE from 'three/webgpu';
import type RAPIER from '@dimforge/rapier3d-simd-compat';
import { Rng, angleDiff, clamp, damp, dampAngle } from '../core/math';
import type { Engine } from '../core/engine';
import type { Character, GroundFn } from './character';
import { BladeSweep, type CombatWorld, type Fighter, type Hit, type HitResult } from './combat';

export type NpcKind = 'marine' | 'officer' | 'rival' | 'crew';

interface KindStats { hp: number; damage: number; block: number; pistol: number; speed: number; sight: number }
const STATS: Record<NpcKind, KindStats> = {
  marine: { hp: 80, damage: 11, block: 0.2, pistol: 0.8, speed: 3.6, sight: 20 },
  officer: { hp: 170, damage: 17, block: 0.45, pistol: 1, speed: 3.8, sight: 22 },
  rival: { hp: 55, damage: 12, block: 0.12, pistol: 0.5, speed: 4.0, sight: 16 },
  crew: { hp: 90, damage: 14, block: 0.3, pistol: 0, speed: 4.2, sight: 18 },
};
const OFFICER_NAMES = ['Lieutenant Harrow', 'Captain Vane', 'Lieutenant Crane', 'Major Ashby', 'Commander Rook'];
const RADIUS = 0.3, HALF = 0.6, TOKENS = 2;

type Mode = 'idle' | 'alert' | 'fight' | 'retreat' | 'follow' | 'down' | 'dead';
type Act = 'none' | 'attack' | 'aim' | 'reload' | 'block' | 'stagger';

const _v = new THREE.Vector3(), _a = new THREE.Vector3(), _d = new THREE.Vector3();

export interface SquadServices {
  engine: Engine;
  combat: CombatWorld;
  ground: GroundFn;
  water: (x: number, z: number) => number;
  /** Builds a dressed character for a kind (the caller owns assets and variants). */
  makeChar: (kind: NpcKind, seed: number) => Character;
}

export class Npc implements Fighter {
  readonly pos = new THREE.Vector3();
  readonly prev = new THREE.Vector3();
  readonly radius = 0.36;
  readonly team: 'crew' | 'foe';
  readonly name: string;
  yaw = 0;
  hp: number;
  maxHp: number;
  mode: Mode;
  act: Act = 'none';
  target: Fighter | null = null;
  hasToken = false;
  readonly home = new THREE.Vector3();

  private vel = new THREE.Vector2();
  private goal = new THREE.Vector3();
  private avoid = new THREE.Vector2();
  private actT = 0;
  private thinkT: number;
  private coolT = 0;
  private shootT: number;
  private ammo = 1;
  private waitT = 0;
  /** The opponent's swing last looked at (clip and progress), to decide on a block once per swing. */
  private seenClip: string | null = null;
  private seenP = 0;
  private combo = 0;
  private heavy = false;
  private blade = new BladeSweep();
  private slot: number;
  private body: RAPIER.RigidBody;
  private rng: Rng;
  deadT = 0;
  squad: Squad | null = null;

  constructor(readonly char: Character, readonly kind: NpcKind, readonly level: number, at: THREE.Vector3, private s: SquadServices, seed: number) {
    const st = STATS[kind];
    this.rng = new Rng(seed);
    this.team = kind === 'crew' ? 'crew' : 'foe';
    this.maxHp = this.hp = Math.round(st.hp * (1 + 0.25 * (level - 1)));
    this.mode = kind === 'crew' ? 'follow' : 'idle';
    this.name = kind === 'officer' ? this.rng.pick(OFFICER_NAMES) : kind;
    this.thinkT = this.rng.range(0, 0.3);
    this.shootT = this.rng.range(1, 4);
    this.slot = this.rng.range(0, Math.PI * 2);
    this.home.copy(at);
    this.pos.copy(at);
    this.prev.copy(at);
    this.goal.copy(at);
    this.yaw = this.rng.range(-Math.PI, Math.PI);
    const { world, R } = s.engine.physics;
    // A kinematic capsule so the player bumps into people instead of walking through them.
    this.body = world.createRigidBody(R.RigidBodyDesc.kinematicPositionBased().setTranslation(at.x, at.y + HALF + RADIUS, at.z));
    this.body.userData = 'fighter';
    world.createCollider(R.ColliderDesc.capsule(HALF, RADIUS), this.body);
    char.ground = s.ground;
    char.root.position.copy(at);
    char.root.rotation.y = this.yaw;
    char.march = kind === 'marine';
    this.holster();
  }

  get alive() { return this.mode !== 'dead' && this.mode !== 'down'; }
  private get stats() { return STATS[this.kind]; }

  private holster() {
    const c = this.char;
    c.setGear('swordHand', true);
    c.setGear('swordHip', false);
    c.setGear('pistolHand', false);
    c.setGear('pistolHip', c.template.outfit.gear.pistol === true);
  }

  // ---------------------------------------------------------------- rules

  fixed(dt: number, squad: Squad) {
    this.prev.copy(this.pos);
    const c = this.char;
    if (this.mode === 'dead') { this.deadT += dt; return; }
    if (this.mode === 'down') {
      // Crew are never lost for good: they get back up.
      this.deadT += dt;
      if (this.deadT > 9 && !c.isPlaying('getUp')) { this.hp = this.maxHp * 0.4; c.play('getUp', { speed: 1.1, fade: 0.2 }); this.body.setEnabled(true); this.mode = 'follow'; this.act = 'stagger'; this.actT = 0; }
      return;
    }
    this.actT += dt;
    this.coolT -= dt;
    this.shootT -= dt;
    this.thinkT -= dt;
    if (this.thinkT <= 0) { this.thinkT = 0.2; this.think(squad); }
    let speed = 0;
    switch (this.act) {
      case 'attack': this.attacking(); break;
      case 'aim': this.aiming(dt); break;
      case 'stagger': if (!c.isPlaying() && this.actT > 0.3) this.act = 'none'; break;
      case 'block': if (this.actT > 0.9) { this.act = 'none'; c.setUpper(null, { fade: 0.15 }); } break;
      default: break;
    }
    if (this.act === 'none' || this.act === 'reload' || this.act === 'block') speed = this.decide(dt, squad);
    this.steer(dt, speed, squad);
  }

  /** Slow decisions, a few times a second: perception and targets. */
  private think(squad: Squad) {
    const me = this.pos;
    if (this.mode === 'idle' || this.mode === 'follow') {
      const f = squad.spot(this);
      if (f) { this.target = f; this.alarm(squad); }
    }
    if (this.mode === 'fight' || this.mode === 'alert' || this.mode === 'retreat') {
      if (!this.target || !this.target.alive) {
        this.target = squad.nearestFoe(this, this.stats.sight * 1.5);
        if (!this.target) { squad.release(this); this.mode = this.team === 'crew' ? 'follow' : 'idle'; this.holster(); }
      }
      // A crewman breaks off if the captain wanders away.
      if (this.team === 'crew' && squad.leader && squad.leader.pos.distanceTo(me) > 22) { squad.release(this); this.target = null; this.mode = 'follow'; }
    }
    if (this.mode === 'fight' && this.target && this.team === 'foe') {
      const d = this.target.pos.distanceTo(me);
      if (!this.hasToken && d < 7) squad.request(this);
      if (this.hp < this.maxHp * 0.3 && this.kind !== 'officer' && this.rng.chance(0.08)) { this.mode = 'retreat'; this.waitT = 3; squad.release(this); }
    }
    if (this.team === 'crew' && this.mode === 'fight') this.hasToken = true;
  }

  /** Sighted a foe: shout, turn, and wake up nearby friends. */
  alarm(squad: Squad) {
    if (this.mode === 'fight' || this.mode === 'alert') return;
    this.mode = 'alert';
    this.waitT = this.team === 'crew' ? 0.1 : this.rng.range(0.4, 0.8);
    if (this.team === 'foe') this.char.flinch('railCall', { speed: 1.6 });
    for (const o of squad.npcs) if (o !== this && o.team === this.team && o.mode === 'idle' && o.pos.distanceTo(this.pos) < 16) { o.target = this.target; o.mode = 'alert'; o.waitT = this.rng.range(0.5, 1.2); }
  }

  /** What to do this step when not in the middle of an action; returns the wanted speed. */
  private decide(dt: number, squad: Squad): number {
    const st = this.stats, t = this.target, c = this.char;
    switch (this.mode) {
      case 'idle': {
        // Wander slowly around the camp.
        if (this.pos.distanceTo(this.goal) < 0.6 || this.waitT > 0) {
          this.waitT -= dt;
          if (this.waitT <= 0 && this.rng.chance(dt * 0.4)) {
            const a = this.rng.range(0, Math.PI * 2), r = this.rng.range(1.5, 7);
            this.goal.set(this.home.x + Math.cos(a) * r, 0, this.home.z + Math.sin(a) * r);
            this.waitT = 0;
          } else return 0;
        }
        return 1.4;
      }
      case 'follow': {
        const L = squad.leader;
        if (!L) return 0;
        // Fall in behind the captain, one to each side.
        const side = squad.npcs.filter((n) => n.team === 'crew').indexOf(this) % 2 ? 1 : -1;
        this.goal.set(L.pos.x - Math.sin(L.yaw) * 2.2 + Math.cos(L.yaw) * 1.4 * side, 0, L.pos.z - Math.cos(L.yaw) * 2.2 - Math.sin(L.yaw) * 1.4 * side);
        const d = Math.hypot(this.goal.x - this.pos.x, this.goal.z - this.pos.z);
        return d < 0.8 ? 0 : clamp(d * 1.2, 1.2, st.speed * 1.4);
      }
      case 'alert':
        this.waitT -= dt;
        if (t) this.faceTo(t.pos, dt, 6);
        if (this.waitT <= 0) { this.mode = 'fight'; c.setGear('swordHand', true); }
        return 0;
      case 'retreat': {
        this.waitT -= dt;
        if (!t || this.waitT <= 0) { this.mode = 'fight'; return 0; }
        _v.subVectors(this.pos, t.pos).setY(0).normalize();
        this.goal.copy(this.pos).addScaledVector(_v, 4);
        return 3.2;
      }
      case 'fight': {
        if (!t) return 0;
        const d = Math.hypot(t.pos.x - this.pos.x, t.pos.z - this.pos.z);
        this.maybeBlock(t, d);
        if (this.act === 'block') { this.faceTo(t.pos, dt, 10); return 0; }
        // Shoot from range when the line is clear and it is our turn to.
        if (this.ammo > 0 && this.shootT <= 0 && d > 4.5 && d < 16 && this.rng.chance(st.pistol) && this.act === 'none' && this.clearShot(t)) {
          this.startAim();
          return 0;
        }
        if (this.shootT <= 0) this.shootT = this.rng.range(2, 4);
        const reach = 1.45;
        if (this.hasToken) {
          this.goal.copy(t.pos).addScaledVector(_v.subVectors(this.pos, t.pos).setY(0).normalize(), reach);
          if (d < reach + 0.45 && this.coolT <= 0 && this.act === 'none') {
            this.faceTo(t.pos, dt, 12);
            if (Math.abs(angleDiff(this.yaw, Math.atan2(t.pos.x - this.pos.x, t.pos.z - this.pos.z))) < 0.5) this.startAttack(squad);
            return 0;
          }
          return d > reach + 0.3 ? Math.min(st.speed, (d - reach) * 2 + 1) : 0;
        }
        // Without a token: hold a loose ring around the target, drifting round it.
        this.slot += dt * 0.15;
        const ring = 3.6 + (this.slot % 1) * 0.8;
        const a = Math.atan2(this.pos.x - t.pos.x, this.pos.z - t.pos.z) * 0.85 + this.slot * 0.15;
        this.goal.set(t.pos.x + Math.sin(a) * ring, 0, t.pos.z + Math.cos(a) * ring);
        const gd = Math.hypot(this.goal.x - this.pos.x, this.goal.z - this.pos.z);
        if (gd < 0.7) { this.faceTo(t.pos, dt, 6); return 0; }
        return gd > 3 ? st.speed : 1.4;
      }
      default: return 0;
    }
  }

  private maybeBlock(t: Fighter, d: number) {
    const a = t.char.action;
    if (!a || !(a.clip === 'slashA' || a.clip === 'slashB' || a.clip === 'slashC' || a.clip === 'heavy') || a.progress > 0.4) { this.seenClip = null; return; }
    const fresh = a.clip !== this.seenClip || a.progress < this.seenP;
    this.seenClip = a.clip;
    this.seenP = a.progress;
    if (!fresh || d > 2.8 || this.act !== 'none') return;
    const facing = Math.abs(angleDiff(Math.atan2(t.pos.x - this.pos.x, t.pos.z - this.pos.z), this.yaw)) < 1;
    if (facing && this.rng.chance(this.stats.block + 0.05 * (this.level - 1))) {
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
    const hit = this.s.engine.physics.ray(_a.x, _a.y, _a.z, _d.x, _d.y, _d.z, len, (c) => !c.isSensor() && c.parent()?.userData !== 'fighter');
    return !hit;
  }

  private startAttack(squad: Squad) {
    const c = this.char;
    this.heavy = this.kind === 'officer' ? this.rng.chance(0.35) : this.rng.chance(0.12);
    this.combo = 0;
    this.act = 'attack';
    this.actT = 0;
    // Slower than the player's swings: a clear wind-up to read and parry.
    c.play(this.heavy ? 'heavy' : 'slashA', { speed: this.heavy ? 0.95 : 0.9 + 0.04 * this.level, fade: 0.12, blendOut: this.heavy ? 0.25 : 0.04 });
    this.blade.start(c);
    this.s.combat.s.audio.play('sword_swing', { pos: this.pos, rate: 0.85 + this.rng.range(0, 0.2) });
    squad.hold(this);
  }

  private attacking() {
    const c = this.char, a = c.action;
    if (!a || (a.clip !== 'slashA' && a.clip !== 'slashB' && a.clip !== 'heavy')) { this.endAttack(); return; }
    const dmg = this.stats.damage * (1 + 0.15 * (this.level - 1)) * (this.heavy ? 1.8 : 1);
    this.blade.step(this.s.combat, this, a.clip, a.progress, dmg, this.heavy ? 'heavy' : 'light');
    // Root motion, but never into the target.
    let step = c.takeRootMotion();
    if (this.target) step = Math.min(step, Math.max(0, Math.hypot(this.target.pos.x - this.pos.x, this.target.pos.z - this.pos.z) - 1.1));
    this.pos.x += Math.sin(this.yaw) * step;
    this.pos.z += Math.cos(this.yaw) * step;
    // A second cut now and then at higher levels.
    if (a.clip === 'slashA' && a.progress > 0.55 && this.combo === 0 && this.rng.chance(0.15 + 0.08 * this.level) && this.target && this.target.pos.distanceTo(this.pos) < 2.2) {
      this.combo = 1;
      c.play('slashB', { speed: 1.0, fade: 0.08, blendOut: 0.04 });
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
    this.coolT = this.rng.range(1.0, 2.4) - 0.1 * this.level;
    // Give someone else a turn.
    if (this.team === 'foe' && this.rng.chance(0.5)) this.squad?.release(this);
  }

  private startAim() {
    const c = this.char;
    this.act = 'aim';
    this.actT = 0;
    c.setGear('swordHand', false);
    c.setGear('swordHip', true);
    c.setGear('pistolHip', false);
    c.setGear('pistolHand', true);
    c.setUpper('pistolAim', { fade: 0.2 });
  }

  private aiming(dt: number) {
    const t = this.target, c = this.char;
    if (!t || !t.alive) { c.setUpper(null); this.act = 'none'; this.holster(); return; }
    this.faceTo(t.pos, dt, 8);
    const d = t.pos.distanceTo(this.pos);
    c.setAimPitch(clamp(Math.atan2(t.pos.y - this.pos.y, d) / 1.57, -1, 1));
    // A telegraphed aim (about a second) gives time to roll or take cover.
    if (this.actT > 1.05 && this.ammo > 0) {
      this.ammo = 0;
      c.muzzlePoint(_a);
      _d.set(t.pos.x, t.pos.y + 1.25, t.pos.z).sub(_a).normalize();
      const spread = Math.max(0.02, 0.12 - 0.02 * this.level) + d * 0.004;
      this.s.combat.shoot(this, _a, _d, 30, 20 * (1 + 0.15 * (this.level - 1)), spread);
      this.s.combat.s.audio.play('pistol_fire', { pos: _a });
      this.s.combat.s.vfx.emit('muzzle', _a.clone(), { dir: _d.clone(), scale: 0.35 });
      c.flinch('pistolShoot', { speed: 1.3 });
    }
    if (this.actT > 1.6) {
      c.setUpper(null, { fade: 0.2 });
      this.act = 'reload';
      this.s.combat.s.audio.play('pistol_reload', { pos: this.pos, volume: 0.6 });
      c.flinch('pistolReload', { speed: 0.7, onDone: () => { this.ammo = 1; this.act = 'none'; this.shootT = this.rng.range(4, 9); this.holster(); } });
    }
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
      if (o === this || !o.alive) continue;
      const ox = this.pos.x - o.pos.x, oz = this.pos.z - o.pos.z, od = Math.hypot(ox, oz);
      if (od < 1.1 && od > 1e-3) { const k = (1.1 - od) * 3; wx += (ox / od) * k; wz += (oz / od) * k; }
    }
    // Whiskers every few steps, when walking.
    if (speed > 0.5 && this.thinkT > 0.1 && this.thinkT <= 0.1 + dt) this.whiskers(wx, wz);
    this.avoid.multiplyScalar(Math.max(0, 1 - dt * 2));
    wx += this.avoid.x * speed;
    wz += this.avoid.y * speed;
    this.vel.x = damp(this.vel.x, wx, 8, dt);
    this.vel.y = damp(this.vel.y, wz, 8, dt);
    const nx = this.pos.x + this.vel.x * dt, nz = this.pos.z + this.vel.y * dt;
    // Never walk into deep water.
    if (this.s.water(nx, nz) - this.s.ground(nx, nz) < 0.7) { this.pos.x = nx; this.pos.z = nz; }
    else this.vel.set(0, 0);
    this.pos.y = this.s.ground(this.pos.x, this.pos.z);
    const h = this.vel.length();
    if (h > 0.6 && this.act !== 'attack' && this.act !== 'aim' && !(this.mode === 'fight' && this.act === 'block')) this.yaw = dampAngle(this.yaw, Math.atan2(this.vel.x, this.vel.y), 9, dt);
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
    const k = (1.6 - mid) / 1.6 * 1.5;
    this.avoid.set(Math.sin(base + side * 2.2) * k, Math.cos(base + side * 2.2) * k);
  }

  // ---------------------------------------------------------------- Fighter

  receive(hit: Hit): HitResult {
    if (!this.alive) return 'ignored';
    const c = this.char, melee = hit.kind === 'light' || hit.kind === 'heavy';
    if (this.act === 'block' && melee && hit.from && Math.abs(angleDiff(Math.atan2(hit.from.pos.x - this.pos.x, hit.from.pos.z - this.pos.z), this.yaw)) < 1.5) {
      if (hit.kind === 'heavy') { this.stagger(); return 'blocked'; }
      // A good block is followed by a quick counter.
      this.coolT = 0;
      return 'blocked';
    }
    this.hp -= hit.damage;
    c.look.flash = 1;
    if (hit.from && (this.mode === 'idle' || this.mode === 'follow' || this.mode === 'alert')) { this.target = hit.from; this.mode = 'fight'; if (this.squad) this.alarm(this.squad); }
    if (this.hp <= 0) { this.die(); return 'hit'; }
    const windup = this.act === 'attack' && (c.action?.progress ?? 1) < 0.3;
    if (hit.kind === 'heavy' || hit.kind === 'blast' || windup) this.stagger();
    else c.flinch(this.rng.chance(0.5) ? 'hitChest' : 'hitHead', { speed: 1.3 });
    return 'hit';
  }

  stagger() {
    if (!this.alive) return;
    this.act = 'stagger';
    this.actT = 0;
    this.char.setUpper(null, { fade: 0.1 });
    this.char.play('knockback', { speed: 1.25, fade: 0.08, blendOut: 0.3 });
    this.squad?.release(this);
  }

  private die() {
    this.hp = 0;
    this.deadT = 0;
    this.mode = this.team === 'crew' ? 'down' : 'dead';
    this.act = 'none';
    this.squad?.release(this);
    const c = this.char;
    c.setUpper(null, { fade: 0.1 });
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
    c.speed = this.mode === 'dead' || this.act === 'attack' ? 0 : this.vel.length();
    c.cameraDistance = camera.position.distanceTo(c.root.position);
    c.lookTarget = this.target && this.alive && this.mode !== 'idle' ? _v.copy(this.target.pos).setY(this.target.pos.y + 1.5).clone() : null;
    c.look.flash = damp(c.look.flash, 0, 10, dt);
    c.update(dt);
  }

  dispose() {
    this.s.engine.physics.world.removeRigidBody(this.body);
    this.char.dispose();
  }
}

/** Everyone on foot who is not the player, and who may attack whom. */
export class Squad {
  readonly npcs: Npc[] = [];
  /** npcs plus the player (for separation). */
  readonly everyone: Fighter[] = [];
  leader: Fighter | null = null;
  onKilled: (n: Npc) => void = () => {};
  private tokens = new Map<Fighter, Set<Npc>>();
  private seed = 1;

  constructor(private s: SquadServices) {}

  spawn(center: THREE.Vector3, count: number, kind: NpcKind, level: number) {
    const out: Npc[] = [];
    for (let i = 0; i < count; i++) {
      const a = (i / Math.max(1, count)) * Math.PI * 2 + 0.4, r = count === 1 ? 0 : 1.6 + (i % 3) * 0.9;
      const p = new THREE.Vector3(center.x + Math.cos(a) * r, 0, center.z + Math.sin(a) * r);
      if (kind === 'crew' && this.leader) p.set(this.leader.pos.x - 1.5 + i * 3, 0, this.leader.pos.z - 2);
      p.y = this.s.ground(p.x, p.z);
      const seed = this.seed++ * 7919 + Math.floor(center.x * 13 + center.z);
      const n = new Npc(this.s.makeChar(kind, seed), kind, level, p, this.s, seed);
      n.squad = this;
      this.s.engine.scene.add(n.char.root);
      this.s.combat.add(n);
      this.npcs.push(n);
      this.everyone.push(n);
      out.push(n);
    }
    return out;
  }

  /** Removes foes (or everyone). */
  clear(all = false) {
    for (let i = this.npcs.length - 1; i >= 0; i--) {
      const n = this.npcs[i];
      if (!all && n.team === 'crew') continue;
      this.release(n);
      this.s.combat.remove(n);
      n.char.root.removeFromParent();
      n.dispose();
      this.npcs.splice(i, 1);
      this.everyone.splice(this.everyone.indexOf(n), 1);
    }
  }

  /** The first opponent `n` can see (cone, range, line of sight) or hear close by. */
  spot(n: Npc): Fighter | null {
    const st = STATS[n.kind];
    for (const f of this.s.combat.fighters) {
      if (f.team === n.team || !f.alive) continue;
      const dx = f.pos.x - n.pos.x, dz = f.pos.z - n.pos.z, d = Math.hypot(dx, dz);
      if (d > st.sight) continue;
      if (n.team === 'crew') {
        // The crew join a fight that has started, or defend the captain; they do not charge a camp on their own.
        const fighting = f instanceof Npc && (f.mode === 'fight' || f.mode === 'alert');
        if (fighting || (this.leader && this.leader.pos.distanceTo(f.pos) < 8)) return f;
        continue;
      }
      const inCone = Math.abs(angleDiff(Math.atan2(dx, dz), n.yaw)) < 1.0;
      if (d < 4 || (inCone && this.sees(n, f))) return f;
    }
    return null;
  }

  private sees(n: Npc, f: Fighter) {
    _a.set(n.pos.x, n.pos.y + 1.6, n.pos.z);
    _d.set(f.pos.x - _a.x, f.pos.y + 1.4 - _a.y, f.pos.z - _a.z);
    const len = _d.length();
    _d.divideScalar(len);
    return !this.s.engine.physics.ray(_a.x, _a.y, _a.z, _d.x, _d.y, _d.z, len, (c) => !c.isSensor() && c.parent()?.userData !== 'fighter');
  }

  nearestFoe(n: Npc, max: number) { return this.s.combat.nearestFoe(n, max); }

  /** A shot or an explosion: everyone within `radius` comes to look. */
  noise(pos: THREE.Vector3, radius: number, from: Fighter | null) {
    for (const n of this.npcs) {
      if (n.mode !== 'idle' || n.pos.distanceTo(pos) > radius || (from && from.team === n.team)) continue;
      n.target = from;
      n.alarm(this);
    }
  }

  /** Asks for one of the (few) turns to close in on the target. */
  request(n: Npc) {
    if (!n.target) return;
    let set = this.tokens.get(n.target);
    if (!set) this.tokens.set(n.target, (set = new Set()));
    if (set.size < TOKENS) { set.add(n); n.hasToken = true; }
  }

  /** Keeps the token while swinging. */
  hold(n: Npc) { if (n.team === 'foe' && n.target && !n.hasToken) this.request(n); }

  release(n: Npc) {
    for (const s of this.tokens.values()) s.delete(n);
    if (n.team === 'foe') n.hasToken = false;
  }

  fixed(dt: number) {
    for (const n of this.npcs) n.fixed(dt, this);
    // The dead sink into the sand after a while.
    for (let i = this.npcs.length - 1; i >= 0; i--) {
      const n = this.npcs[i];
      if (n.mode === 'dead' && n.deadT > 12) {
        n.char.root.position.y -= dt * 0.25;
        if (n.deadT > 16) { this.s.combat.remove(n); n.char.root.removeFromParent(); n.dispose(); this.npcs.splice(i, 1); this.everyone.splice(this.everyone.indexOf(n), 1); }
      }
    }
  }

  update(dt: number, alpha: number) {
    const cam = this.s.engine.camera;
    for (const n of this.npcs) {
      if (n.mode === 'dead' && n.deadT > 12) { n.char.update(dt); continue; }
      n.update(dt, alpha, cam);
    }
  }

  /** The officer leading the fight against the player, for the boss bar. */
  boss(): Npc | null {
    let best: Npc | null = null, bd = 30;
    for (const n of this.npcs) {
      if (n.kind !== 'officer' || n.mode !== 'fight' || !n.alive || !this.leader) continue;
      const d = n.pos.distanceTo(this.leader.pos);
      if (d < bd) { bd = d; best = n; }
    }
    return best;
  }
}
