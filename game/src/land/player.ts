/**
 * The player on foot: a Rapier kinematic character controller (capsule; climbs 40 degree slopes and steps, snaps to the
 * ground), movement relative to the camera, sprint and roll on stamina, jumping, swimming in deep water, carrying a
 * chest, and the weapons: cutlass (light combo, heavy on hold, block with a perfect-parry window and riposte), flintlock
 * (aim, one shot, slow reload) and powder bombs.
 */
import * as THREE from 'three/webgpu';
import type RAPIER from '@dimforge/rapier3d-simd-compat';
import { angleDiff, clamp, damp, dampAngle } from '../core/math';
import type { Engine } from '../core/engine';
import { hud } from '../ui-bridge/store';
import { ThirdPersonCamera } from './camera';
import type { Character, GroundFn } from './character';
import type { ClipName } from './clips';
import { BladeSweep, type CombatWorld, type Fighter, type Hit, type HitResult } from './combat';

const RADIUS = 0.32, HALF = 0.55, GRAVITY = 18, JUMP = 5.6;
const WALK = 1.6, RUN = 4.0, SPRINT = 6.6, CARRY = 1.25, SWIM = 2.2;
/** Light combo: clip, playback speed, where the next press may chain (progress), damage. */
const COMBO: { clip: ClipName; speed: number; chain: number; damage: number }[] = [
  { clip: 'slashA', speed: 1.2, chain: 0.45, damage: 18 },
  { clip: 'slashB', speed: 1.2, chain: 0.45, damage: 20 },
  { clip: 'slashC', speed: 1.55, chain: 2, damage: 30 },
];

type State = 'free' | 'attack' | 'heavy' | 'roll' | 'busy' | 'dead' | 'stagger';
export type PlayerWeapon = 'cutlass' | 'pistol';

const _v = new THREE.Vector3(), _f = new THREE.Vector3(), _o = new THREE.Vector3(), _d = new THREE.Vector3();

export interface PlayerHooks {
  water: (x: number, z: number) => number;
  onDeath: () => void;
  /** A loud noise at the player (a shot): nearby enemies hear it. */
  onShot: () => void;
}

export class Player implements Fighter {
  readonly team = 'crew' as const;
  readonly radius = 0.35;
  readonly pos = new THREE.Vector3();
  private prev = new THREE.Vector3();
  yaw = 0;
  hp = 100;
  maxHp = 100;
  stamina = 1;
  weapon: PlayerWeapon = 'cutlass';
  ammo = 1;
  bombs = 3;
  reloading = false;
  carrying = false;
  /** While true (digging, opening a chest, cutscenes) movement and weapons are off. */
  locked = false;
  readonly camera: ThirdPersonCamera;

  private body: RAPIER.RigidBody;
  private collider: RAPIER.Collider;
  private kcc: RAPIER.KinematicCharacterController;
  private vel = new THREE.Vector3();
  private grounded = true;
  private swimming = false;
  private state: State = 'free';
  private combo = -1;
  private queued = false;
  private blade = new BladeSweep();
  private fireHeld = 0;
  private charging = false;
  private blocking = false;
  private blockAt = -10;
  private riposte = 0;
  private staminaWait = 0;
  private rollDir = new THREE.Vector3();
  private rollT = 0;
  private throwT = -1;
  private hudT = 0;
  private time = 0;
  private lockTarget: Fighter | null = null;
  private slide: THREE.Vector3 | null = null;
  /** Damage multipliers from upgrades. */
  private bladePower = 1;
  private pistolPower = 1;

  constructor(readonly char: Character, private engine: Engine, private combat: CombatWorld, private ground: GroundFn, private hooks: PlayerHooks, at: THREE.Vector3, yaw: number) {
    const { world, R } = engine.physics;
    this.body = world.createRigidBody(R.RigidBodyDesc.kinematicPositionBased().setTranslation(at.x, at.y + HALF + RADIUS + 0.02, at.z));
    this.body.userData = 'fighter';
    this.collider = world.createCollider(R.ColliderDesc.capsule(HALF, RADIUS).setFriction(0), this.body);
    this.kcc = world.createCharacterController(0.03);
    this.kcc.setUp({ x: 0, y: 1, z: 0 });
    this.kcc.setSlideEnabled(true);
    this.kcc.setMaxSlopeClimbAngle((40 * Math.PI) / 180);
    this.kcc.setMinSlopeSlideAngle((48 * Math.PI) / 180);
    this.kcc.enableAutostep(0.4, 0.15, false);
    this.kcc.enableSnapToGround(0.35);
    this.pos.copy(at);
    this.prev.copy(at);
    this.yaw = yaw;
    this.char.root.position.copy(at);
    this.char.root.rotation.y = yaw;
    this.char.ground = ground;
    this.camera = new ThirdPersonCamera(engine, ground);
    this.camera.ignore = this.collider.handle;
    this.camera.reset(at, yaw);
    this.setWeapon('cutlass');
  }

  get alive() { return this.state !== 'dead'; }
  get isSwimming() { return this.swimming; }

  setWeapon(w: PlayerWeapon) {
    if (this.carrying) return;
    this.weapon = w;
    const c = this.char;
    c.setGear('swordHand', w === 'cutlass');
    c.setGear('swordHip', w !== 'cutlass');
    c.setGear('pistolHand', w === 'pistol');
    c.setGear('pistolHip', w !== 'pistol');
    if (w !== 'pistol') { this.camera.aiming = false; c.setUpper(null); }
  }

  /** Hands are full: slow walk, no weapons, no jumping or rolling. */
  setCarrying(on: boolean) {
    this.carrying = on;
    this.char.carrying = on;
    const c = this.char;
    if (on) {
      this.blocking = false;
      this.camera.aiming = false;
      for (const s of ['swordHand', 'pistolHand', 'bombHand'] as const) c.setGear(s, false);
      c.setGear('swordHip', true);
      c.setGear('pistolHip', true);
      c.setUpper(null);
    } else this.setWeapon(this.weapon);
  }

  /** Moves the capsule (and the camera) without interpolation. */
  teleport(p: THREE.Vector3, yaw = this.yaw) {
    this.body.setTranslation({ x: p.x, y: p.y + HALF + RADIUS + 0.02, z: p.z }, true);
    this.pos.copy(p);
    this.prev.copy(p);
    this.yaw = yaw;
    this.vel.set(0, 0, 0);
    this.camera.reset(p, yaw);
  }

  /** Upgrade levels (0..5) from the shipyard: cutlass and flintlock damage, captain's health. */
  setUpgrades(u: { blade?: number; pistol?: number; vitality?: number }) {
    this.bladePower = 1 + 0.18 * (u.blade ?? 0);
    this.pistolPower = 1 + 0.2 * (u.pistol ?? 0);
    const k = this.hp / this.maxHp;
    this.maxHp = 100 + 25 * (u.vitality ?? 0);
    this.hp = Math.round(this.maxHp * k);
  }

  /** Walks a short way on its own (lined up in front of the chest before opening it). */
  slideTo(p: THREE.Vector3) { this.slide = p.clone(); }

  /** Turns to face a point (used when digging or opening a chest). */
  face(p: THREE.Vector3) { this.yaw = Math.atan2(p.x - this.pos.x, p.z - this.pos.z); }

  // ---------------------------------------------------------------- rules (60 Hz)

  fixed(dt: number) {
    const input = this.engine.input;
    this.time += dt;
    this.prev.copy(this.pos);
    const c = this.char;
    if (this.state === 'dead') { this.moveBody(dt, 0, 0); return; }

    // Stamina: spent by sprinting, rolling, heavy swings and blocked hits; comes back after a short breather.
    this.staminaWait -= dt;
    if (this.staminaWait <= 0) this.stamina = Math.min(1, this.stamina + dt * 0.28);
    this.riposte = Math.max(0, this.riposte - dt);

    const free = !this.locked && (this.state === 'free' || this.state === 'attack' || this.state === 'heavy');
    // Weapon switching and actions.
    if (!this.locked && !this.carrying && !this.swimming && !this.reloading) {
      if (input.consume('weapon1')) this.setWeapon('cutlass');
      if (input.consume('weapon2')) this.setWeapon(this.weapon === 'pistol' ? 'cutlass' : 'pistol');
    } else { input.consume('weapon1'); input.consume('weapon2'); }
    const armed = !this.locked && !this.carrying && !this.swimming && this.state !== 'roll' && this.state !== 'stagger';
    const guard = armed && this.weapon === 'cutlass' && input.down('aim') && this.state === 'free';
    // The perfect-parry window opens when the guard goes up, so parrying is about timing, not holding.
    if (guard && !this.blocking) this.blockAt = this.time;
    this.blocking = guard;
    const aimingPistol = armed && this.weapon === 'pistol' && input.down('aim');
    this.camera.aiming = aimingPistol;
    if (this.weapon === 'cutlass') c.setUpper(this.blocking ? 'block' : null, { at: 0.32, fade: 0.08 });
    else if (!this.reloading) c.setUpper(aimingPistol ? 'pistolAim' : null, { fade: 0.12 });

    if (armed) this.weaponInput(dt, aimingPistol);
    else { this.charging = false; input.consume('fire'); }

    // Dodge roll.
    if (input.consume('dodge') && free && !this.carrying && !this.swimming && this.grounded && this.stamina > 0.2) this.startRoll();
    // Throw a bomb.
    if (input.consume('throw') && armed && this.state === 'free' && this.bombs > 0 && this.throwT < 0 && !c.upperBusy) {
      this.throwT = 0;
      c.setGear('bombHand', true);
      c.flinch('throw', { speed: 1.2 });
    }
    if (this.throwT >= 0) this.updateThrow(dt);

    // Movement intent relative to the camera.
    const m = input.axis.move;
    this.camera.forward(_f);
    const rx = -_f.z, rz = _f.x;
    const mx = _f.x * m.y + rx * m.x, mz = _f.z * m.y + rz * m.x;
    const amount = Math.min(1, Math.hypot(m.x, m.y));
    let speed = 0;
    if (this.state === 'roll') {
      this.rollT += dt;
      const p = this.rollT / (c.action?.duration ?? 1) * 1.25;
      speed = p < 0.75 ? 5.2 : Math.max(0, 5.2 * (1 - (p - 0.75) / 0.25));
      this.vel.x = this.rollDir.x * speed;
      this.vel.z = this.rollDir.z * speed;
      if (!c.isPlaying('roll')) this.state = 'free';
    } else if (this.state === 'attack' || this.state === 'heavy') {
      this.updateAttack();
      // The swing carries the body forward (root motion), stopping short of the target.
      let step = c.takeRootMotion();
      if (this.lockTarget && this.lockTarget.alive) {
        const d = Math.hypot(this.lockTarget.pos.x - this.pos.x, this.lockTarget.pos.z - this.pos.z);
        step = Math.min(step, Math.max(0, d - 1.1));
        this.yaw = dampAngle(this.yaw, Math.atan2(this.lockTarget.pos.x - this.pos.x, this.lockTarget.pos.z - this.pos.z), 10, dt);
      }
      this.vel.x = (Math.sin(this.yaw) * step) / dt;
      this.vel.z = (Math.cos(this.yaw) * step) / dt;
    } else if (this.state === 'stagger' || this.state === 'busy' || this.locked) {
      const sx = this.slide ? this.slide.x - this.pos.x : 0, sz = this.slide ? this.slide.z - this.pos.z : 0;
      const sd = Math.hypot(sx, sz);
      if (this.slide && sd < 0.05) this.slide = null;
      const sv = this.slide ? Math.min(1.6, sd * 8) / sd : 0;
      this.vel.x = damp(this.vel.x, sx * sv, 12, dt);
      this.vel.z = damp(this.vel.z, sz * sv, 12, dt);
      if (this.state === 'stagger' && !c.isPlaying()) this.state = 'free';
      if (this.state === 'busy' && !c.isPlaying()) this.state = 'free';
    } else {
      // Recoveries after a swing give way as soon as the player moves.
      const rec = c.action?.clip;
      if (amount > 0.3 && (rec === 'slashARec' || rec === 'slashBRec') && c.isPlaying()) c.stop(0.15);
      const sprint = input.down('sprint') && this.stamina > 0.02 && !this.carrying && !this.blocking && !aimingPistol && amount > 0.3;
      const cap = this.swimming ? SWIM : this.carrying ? CARRY : this.blocking || aimingPistol ? WALK : sprint ? SPRINT : amount < 0.55 ? WALK : RUN;
      speed = cap * (amount < 0.55 && cap > WALK ? amount / 0.55 : Math.min(1, amount * 1.2));
      if (sprint && speed > RUN) { this.stamina = Math.max(0, this.stamina - dt * 0.16); this.staminaWait = 0.6; }
      const accel = this.grounded || this.swimming ? 11 : 2.5;
      this.vel.x = damp(this.vel.x, amount > 0.05 ? (mx / (amount || 1)) * speed : 0, accel, dt);
      this.vel.z = damp(this.vel.z, amount > 0.05 ? (mz / (amount || 1)) * speed : 0, accel, dt);
      // Face where you go; face where the camera looks while aiming or guarding.
      const h = Math.hypot(this.vel.x, this.vel.z);
      if (aimingPistol || this.blocking) this.yaw = dampAngle(this.yaw, Math.atan2(_f.x, _f.z), 14, dt);
      else if (h > 0.3) this.yaw = dampAngle(this.yaw, Math.atan2(this.vel.x, this.vel.z), this.grounded ? 10 : 3, dt);
      if (input.consume('jump') && this.grounded && !this.carrying && !this.swimming && !this.locked) { this.vel.y = JUMP; this.grounded = false; }
    }
    this.moveBody(dt, this.vel.x, this.vel.z);
  }

  private moveBody(dt: number, vx: number, vz: number) {
    const t = this.body.translation();
    const water = this.hooks.water(t.x, t.z), floor = this.ground(t.x, t.z);
    // Deep water: swim with the chest at the surface.
    const depth = water - floor;
    if (!this.swimming && depth > 1.25 && t.y - HALF - RADIUS < water - 1.0) this.swimming = true;
    else if (this.swimming && depth < 1.1) this.swimming = false;
    let dy: number;
    if (this.swimming) {
      const want = water - 1.2 + HALF + RADIUS;
      dy = (want - t.y) * Math.min(1, dt * 4);
      this.vel.y = 0;
    } else {
      this.vel.y -= GRAVITY * dt;
      if (this.grounded && this.vel.y < 0) this.vel.y = -2;
      dy = this.vel.y * dt;
    }
    this.kcc.computeColliderMovement(this.collider, { x: vx * dt, y: dy, z: vz * dt }, undefined, undefined, (c) => !c.isSensor());
    const mv = this.kcc.computedMovement();
    const n = { x: t.x + mv.x, y: t.y + mv.y, z: t.z + mv.z };
    // Islands without colliders: never sink below the height function.
    const g = this.ground(n.x, n.z) + HALF + RADIUS;
    let grounded = this.kcc.computedGrounded();
    if (!this.swimming && n.y <= g + 0.04 && this.vel.y <= 0) { n.y = Math.max(n.y, g); grounded = true; }
    const wasAir = !this.grounded;
    this.grounded = grounded || this.swimming;
    if (this.grounded && this.vel.y < 0) this.vel.y = 0;
    if (wasAir && this.grounded && !this.swimming) this.engine.input.rumble(0.2, 60);
    this.body.setNextKinematicTranslation(n);
    this.pos.set(n.x, n.y - HALF - RADIUS, n.z);
  }

  // ---------------------------------------------------------------- weapons

  private weaponInput(dt: number, aiming: boolean) {
    const input = this.engine.input;
    if (this.weapon === 'pistol') {
      if (input.consume('reload') && this.ammo < 1 && !this.reloading) this.reload();
      if (input.consume('fire') && this.state === 'free') {
        if (this.ammo > 0 && !this.reloading) this.fire(aiming);
        else if (!this.reloading) this.reload();
      }
      return;
    }
    // Cutlass: a tap is a light cut (chaining A, B, C), holding past a moment winds up a heavy one.
    const pressed = input.consume('fire');
    if (this.state === 'attack' && pressed) this.queued = true;
    if (this.state !== 'free' || this.blocking) { this.charging = false; return; }
    if (pressed) { this.charging = true; this.fireHeld = 0; }
    if (!this.charging) return;
    if (input.down('fire')) {
      this.fireHeld += dt;
      if (this.fireHeld > 0.28 && this.stamina > 0.15) {
        this.charging = false;
        this.stamina -= 0.2;
        this.staminaWait = 0.8;
        this.startSwing('heavy', 1.2);
        this.state = 'heavy';
      }
      return;
    }
    this.charging = false;
    this.combo = 0;
    this.startSwing(COMBO[0].clip, COMBO[0].speed);
    this.state = 'attack';
  }

  private startSwing(clip: ClipName, speed: number) {
    const c = this.char;
    this.queued = false;
    // Swinging cuts a hit reaction short (but never a reload or a throw).
    if (c.upperBusy && this.throwT < 0 && !this.reloading) c.cancelFlinch();
    // Soft lock-on: turn to the nearest foe in front.
    this.lockTarget = this.combat.nearestFoe(this, 3.5, 1.2);
    if (this.lockTarget) this.yaw = Math.atan2(this.lockTarget.pos.x - this.pos.x, this.lockTarget.pos.z - this.pos.z);
    else { this.camera.forward(_f); if (this.engine.input.axis.move.lengthSq() < 0.01) this.yaw = Math.atan2(_f.x, _f.z); }
    // Short cuts hand over to their recovery clip, so they must not fade out early.
    c.play(clip, { speed, fade: 0.06, blendOut: clip === 'heavy' || clip === 'slashC' ? 0.25 : 0.04 });
    this.blade.start(c);
    this.combat.s.audio.play('sword_swing', { pos: this.pos, rate: 0.9 + Math.random() * 0.2 });
  }

  private updateAttack() {
    const c = this.char, a = c.action;
    if (!a) { this.state = 'free'; return; }
    const heavy = this.state === 'heavy';
    const step = heavy ? null : COMBO[this.combo];
    const p = a.progress;
    const dmg = (heavy ? 42 : step!.damage) * this.bladePower * (this.riposte > 0 ? 2.5 : 1);
    this.blade.step(this.combat, this, a.clip, p, dmg, heavy ? 'heavy' : 'light');
    if (this.blade.hit.size) this.riposte = 0;
    if (!heavy && this.queued && p >= step!.chain && this.combo < COMBO.length - 1) {
      this.combo++;
      this.startSwing(COMBO[this.combo].clip, COMBO[this.combo].speed);
      return;
    }
    if (p >= 0.95) {
      // No follow-up: recover (cancellable by moving or attacking again once it is past the danger).
      if (!heavy && this.combo === 0) c.play('slashARec', { speed: 1.9, fade: 0.1, blendOut: 0.3 });
      else if (!heavy && this.combo === 1) c.play('slashBRec', { speed: 1.9, fade: 0.1, blendOut: 0.3 });
      this.state = 'free';
    }
  }

  private fire(aiming: boolean) {
    const c = this.char;
    this.ammo = 0;
    const { origin, dir } = this.camera.aimRay(_o, _d);
    // Start the ball at the muzzle but aim it where the crosshair points.
    const target = origin.clone().addScaledVector(dir, 40);
    c.muzzlePoint(_v);
    const d = target.sub(_v).normalize();
    this.combat.shoot(this, _v, d, 45, 65 * this.pistolPower, aiming ? 0 : 0.06);
    this.combat.s.audio.play('pistol_fire', { pos: _v });
    this.combat.s.vfx.emit('muzzle', _v.clone(), { dir: d, scale: 0.35 });
    this.combat.s.vfx.shake?.(0.12);
    c.flinch('pistolShoot', { speed: 1.4 });
    if (!aiming) this.yaw = Math.atan2(d.x, d.z);
    this.hooks.onShot();
  }

  private reload() {
    this.reloading = true;
    this.char.setUpper(null, { fade: 0.1 });
    this.combat.s.audio.play('pistol_reload', { pos: this.pos });
    this.char.flinch('pistolReload', { speed: 0.75, onDone: () => { this.ammo = 1; this.reloading = false; } });
  }

  private startRoll() {
    const c = this.char, m = this.engine.input.axis.move;
    this.camera.forward(_f);
    const rx = -_f.z, rz = _f.x;
    if (m.lengthSq() > 0.01) this.rollDir.set(_f.x * m.y + rx * m.x, 0, _f.z * m.y + rz * m.x).normalize();
    else this.rollDir.set(Math.sin(this.yaw), 0, Math.cos(this.yaw));
    this.yaw = Math.atan2(this.rollDir.x, this.rollDir.z);
    this.stamina -= 0.25;
    this.staminaWait = 0.8;
    this.rollT = 0;
    this.state = 'roll';
    c.play('roll', { speed: 1.25, fade: 0.06, blendOut: 0.2 });
  }

  private updateThrow(dt: number) {
    const c = this.char;
    this.throwT += dt;
    if (this.throwT > 0.5 && c.hasGear('bombHand')) {
      c.setGear('bombHand', false);
      this.bombs--;
      const { dir } = this.camera.aimRay(_o, _d);
      c.bladePoint(0, _v);
      const vel = new THREE.Vector3(dir.x, Math.max(dir.y, -0.1) + 0.45, dir.z).normalize().multiplyScalar(11);
      this.combat.throwBomb(this, _v.clone(), vel);
    }
    if (!c.upperBusy) this.throwT = -1;
  }

  // ---------------------------------------------------------------- Fighter

  receive(hit: Hit): HitResult {
    if (this.state === 'dead') return 'ignored';
    const c = this.char;
    if (this.state === 'roll' && this.rollT > 0.05 && this.rollT < 0.5) return 'dodged';
    const melee = hit.kind === 'light' || hit.kind === 'heavy';
    if (this.blocking && melee && hit.from) {
      const toward = Math.atan2(hit.from.pos.x - this.pos.x, hit.from.pos.z - this.pos.z);
      if (Math.abs(angleDiff(this.yaw, toward)) < 1.7) {
        if (this.time - this.blockAt < 0.22) { this.riposte = 1.4; return 'parried'; }
        this.stamina -= hit.kind === 'heavy' ? 0.35 : 0.14;
        this.staminaWait = 0.8;
        this.hp -= hit.damage * 0.12;
        if (this.stamina < 0) { this.stamina = 0; this.stagger(); }
        else c.flinch('hitChest', { speed: 2.2 });
        return 'blocked';
      }
    }
    this.hp -= hit.damage;
    this.look.flash = 1;
    this.engine.input.rumble(0.5, 120);
    if (this.hp <= 0) {
      this.hp = 0;
      this.state = 'dead';
      c.setUpper(null);
      c.play('death', { hold: true, fade: 0.1 });
      this.hooks.onDeath();
    } else if (hit.kind === 'heavy' || hit.kind === 'blast') {
      this.state = 'stagger';
      c.play('knockback', { speed: 1.2, fade: 0.06 });
    } else c.flinch(Math.random() < 0.5 ? 'hitChest' : 'hitHead', { speed: 1.3 });
    return 'hit';
  }

  stagger() {
    if (this.state === 'dead') return;
    this.state = 'stagger';
    this.char.play('knockback', { speed: 1.1, fade: 0.06 });
  }

  private get look() { return this.char.look; }

  /** Brings the player back (respawn at a landing). */
  revive(at: THREE.Vector3) {
    this.hp = this.maxHp;
    this.stamina = 1;
    this.state = 'free';
    this.char.stop(0.3);
    this.teleport(at);
  }

  // ---------------------------------------------------------------- visuals (per frame)

  update(dt: number, alpha: number) {
    const c = this.char;
    c.root.position.lerpVectors(this.prev, this.pos, alpha);
    c.root.rotation.y = dampAngle(c.root.rotation.y, this.yaw, 18, dt);
    const h = Math.hypot(this.pos.x - this.prev.x, this.pos.z - this.prev.z) / (1 / 60);
    c.speed = this.state === 'attack' || this.state === 'heavy' || this.state === 'roll' ? 0 : h;
    c.grounded = this.grounded;
    c.swimming = this.swimming;
    c.vy = this.vel.y;
    c.cameraDistance = this.engine.camera.position.distanceTo(c.root.position);
    if (this.camera.aiming) {
      // Aim pitch follows the camera.
      // The up/down aim clips point straight up/down: weight = angle / 90 degrees.
      c.setAimPitch(clamp((0.12 - this.camera.pitch) / 1.57, -1, 1));
      this.camera.aimRay(_o, _d);
      c.lookTarget = _o.clone().addScaledVector(_d, 20);
    } else c.lookTarget = this.lockTarget?.alive ? this.lockTarget.pos.clone().setY(this.lockTarget.pos.y + 1.5) : null;
    this.look.flash = damp(this.look.flash, 0, 10, dt);
    c.update(dt);
    this.camera.update(dt, c.root.position);
    this.hudT -= dt;
    if (this.hudT <= 0) {
      this.hudT = 0.1;
      hud.patch('player', { hp: Math.round(this.hp), maxHp: this.maxHp, stamina: Math.round(this.stamina * 100) / 100, weapon: this.weapon, ammo: this.ammo, maxAmmo: 1, reloading: this.reloading, carrying: this.carrying });
      if (hud.get().aiming !== this.camera.aiming) hud.set({ aiming: this.camera.aiming });
      hud.set({ compass: this.camera.yaw + Math.PI });
    }
  }

  dispose() {
    const w = this.engine.physics.world;
    w.removeCharacterController(this.kcc);
    w.removeRigidBody(this.body);
    this.char.dispose();
  }
}
