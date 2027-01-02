/**
 * The player on foot: a Rapier kinematic character controller (capsule; climbs 40 degree slopes and steps, snaps to the
 * ground), movement relative to the camera, sprint and roll, jumping, swimming in deep water, carrying a chest, and the
 * weapons, all built to be easy:
 *   cutlass  each press locks on to the nearest opponent in front (within 6 m), dashes in and cuts; keep pressing for a
 *            three-hit combo and a knock-down finisher. Right mouse guards; raising it just before a blow parries
 *            (the attacker reels and your next cut hits double).
 *   guns     flintlock pistol and musket: one ball each, then a loading cycle (powder, ball, ramrod, prime) that starts
 *            by itself after the shot (R starts it too) and must finish before the next shot. Right mouse aims over
 *            the shoulder with a gentle pull onto the nearest enemy; firing from the hip snaps to the target in front.
 *   bomb     a powder bomb in the fist (key 3): right mouse winds up, lights the fuse and shows the arc; attack throws
 *            it where the reticle meets the ground (onto a body near it). G lobs one from any weapon at the opponent in
 *            front. One at a time: the next is ready after the grenade upgrade's reload (land/bomb.ts).
 *   shovel   key 4: carried on the shoulder; attack digs a stroke where he stands (a test scoop, or the dig or search
 *            there), and interact on a dig site takes it out by itself (land/shovel.ts animates it).
 *   The weapon bar's slots and the rules for taking an item out are in land/loadout.ts (keys 1-5, Q cycles).
 * Health comes back on its own after a few seconds out of harm's way.
 */
import * as THREE from 'three/webgpu';
import type RAPIER from '@dimforge/rapier3d-simd-compat';
import { angleDiff, clamp, damp, dampAngle } from '../core/math';
import type { Engine } from '../core/engine';
import { hud, type Weapon } from '../ui-bridge/store';
import { ThirdPersonCamera } from './camera';
import type { Character, GroundFn } from './character';
import type { ClipName } from './clips';
import { BladeSweep, SWING, type CombatWorld, type Fighter, type Hit, type HitResult } from './combat';
import { Loader, isLongGun, musketMuzzle, type GunKind, type GunProps } from './guns';
import { weaponAt } from '../story/data';
import { FRIENDLY_COLLIDERS } from './enemies';
import { STILL, limitGroundMove } from './locomotion';
import { cycle, pick, pickWeapon, slotOf, type LoadoutState, type PickResult } from './loadout';
import { STANCE, ShovelRig, type StrokeEvents, type StrokeKind } from './shovel';
import { BLAST, BombHand, FUSE, lob } from './bomb';

const RADIUS = 0.32, HALF = 0.55, GRAVITY = 18, JUMP = 5.6;
const WALK = 1.6, RUN = 4.6, SPRINT = 7.0, CARRY = 2.6, SWIM = 2.4;
/** Downward speed (m/s) that keeps him on walkable ground (the controller snaps the rest). */
const STICK = 0.06;
/** Ground steeper than the controller's slide angle (48 degrees, rise over run) is slid down, not stood on. */
const SLIDE_SLOPE = Math.tan((48 * Math.PI) / 180);
/** How far an attack press looks for someone to lock on to, and the distance a cut lands from. */
const LOCK_RANGE = 6, REACH = 1.55;
/** The combo: clip, speed, when the next press may chain (progress), damage, and what the blow does. */
const COMBO: { clip: ClipName; speed: number; chain: number; damage: number; knock?: boolean; heavy?: boolean }[] = [
  { clip: 'slashA', speed: 1.2, chain: 0.42, damage: 24 },
  { clip: 'slashB', speed: 1.2, chain: 0.42, damage: 26 },
  { clip: 'kick', speed: 1.15, chain: 0.5, damage: 20, heavy: true },
  { clip: 'slashC', speed: 1.65, chain: 0.62, damage: 48, knock: true, heavy: true },
];
/** Seconds after the last hurt before health starts coming back, and how fast (hp/s). */
const REGEN_WAIT = 3.5, REGEN_RATE = 9;

type State = 'free' | 'lunge' | 'attack' | 'roll' | 'busy' | 'dead' | 'stagger';
export type PlayerWeapon = Weapon;
/** Upgrade levels 0..5 (story/data UPGRADES). Musket, blunderbuss and grenades at 0 are not owned yet. */
export interface PlayerUpgrades { blade?: number; pistol?: number; vitality?: number; musket?: number; blunderbuss?: number; grenades?: number }
/** The hand-item keys, read every step (land/loadout.ts). */
const SLOT_KEYS = ['weapon1', 'weapon2', 'weapon3', 'weapon4', 'weapon5'] as const;
/** Clip time (s) of the throw where the arm is cocked back: the aiming pose with a bomb. */
const WINDUP = 0.42;
/** Seconds after the last stroke before a shovel taken out for a job goes back (and the weapon comes back). */
const TOOL_LINGER = 1.4;
const isGun = (w: PlayerWeapon): w is GunKind => w === 'pistol' || isLongGun(w);

const _v = new THREE.Vector3(), _f = new THREE.Vector3(), _o = new THREE.Vector3(), _d = new THREE.Vector3(), _t = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0), DOWN = new THREE.Vector3(0, -1, 0);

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
  /** The weapons the captain owns, in wheel order. */
  owned: PlayerWeapon[] = ['cutlass', 'pistol'];
  /** Grenade upgrade level (0 = none), and 0..1 until the next one is ready. */
  grenadeLevel = 0;
  grenadeCharge = 1;
  carrying = false;
  /** While true (digging, opening a chest, cutscenes, a shovel stroke) movement and weapons are off. */
  get locked() { return this.lockedBy || this.rig.busy; }
  set locked(on: boolean) { this.lockedBy = on; }
  private lockedBy = false;
  readonly camera: ThirdPersonCamera;
  /** One loader per gun: each remembers whether it is loaded. */
  readonly guns: Record<GunKind, Loader>;
  /** The opponent an attack would lock on to right now (for the marker), or the one being fought. */
  focus: Fighter | null = null;
  /**
   * Set by Land: the shovel's attack in hand found something to work on (a dig or a search at his feet). False and he
   * makes a test scoop where he stands.
   */
  onShovel: (() => boolean) | null = null;
  /** The shovel (and the body that works it) and the bomb's fuse and arc. */
  readonly rig: ShovelRig;
  readonly bomb: BombHand;
  /** Shots and cuts landed, for tests and stats. */
  readonly tally = { swings: 0, hits: 0, shots: 0, shotHits: 0, parries: 0, dodges: 0 };
  /** Set by Land: the musket models. */
  props: GunProps | null = null;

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
  private blocking = false;
  private blockAt = -10;
  private riposte = 0;
  private staminaWait = 0;
  private rollDir = new THREE.Vector3();
  private rollT = 0;
  private lungeT = 0;
  private throwT = -1;
  private hudT = 0;
  private time = 0;
  private hurtAt = -100;
  private firedAt = -100;
  private aimingGun = false;
  private lockTarget: Fighter | null = null;
  private assistedHit = false;
  private slide: THREE.Vector3 | null = null;
  private lastYaw = 0;
  private bladePower = 1;
  /** A hand item asked for (key, Q, a tap on the bar) waiting for the current swing or roll to end. */
  private pending: PickResult | null = null;
  private pendingT = 0;
  private request: Weapon | null = null;
  private refusals = 0;
  private refusedAt = new Map<string, number>();
  private bombAim = false;
  /** The weapon to go back to after a bomb is thrown or a job's shovel is put away. */
  private returnTo: PlayerWeapon | null = null;
  private toolIdle = 0;
  /** Another shovel stroke was asked for while one was going. */
  private moreStrokes = false;

  constructor(readonly char: Character, private engine: Engine, private combat: CombatWorld, private ground: GroundFn, private hooks: PlayerHooks, at: THREE.Vector3, yaw: number, propMaterial: THREE.Material) {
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
    this.yaw = this.lastYaw = yaw;
    this.char.root.position.copy(at);
    this.char.root.rotation.y = yaw;
    this.char.ground = ground;
    this.camera = new ThirdPersonCamera(engine, ground);
    this.camera.ignore = this.collider.handle;
    this.camera.reset(at, yaw);
    const audio = combat.s.audio;
    this.guns = { pistol: new Loader('pistol', audio), musket: new Loader('musket', audio), blunderbuss: new Loader('blunderbuss', audio) };
    this.rig = new ShovelRig(engine.scene, propMaterial, char);
    this.bomb = new BombHand(char, combat.s.vfx, audio);
    this.setWeapon('cutlass');
    // Item keys pressed before he came ashore (or at sea) are not meant for him.
    for (const a of [...SLOT_KEYS, 'weaponNext', 'weaponPrev'] as const) engine.input.consume(a);
  }

  get alive() { return this.state !== 'dead'; }
  get isSwimming() { return this.swimming; }
  get hurtAgo() { return this.time - this.hurtAt; }
  /** The gun in hand (null with the cutlass, a bomb or the shovel). */
  get gun(): Loader | null { return isGun(this.weapon) ? this.guns[this.weapon] : null; }
  get reloading() { return !!this.gun?.reloading; }
  get ammo() { return this.gun ? (this.gun.loaded ? 1 : 0) : 1; }
  /** What the player is doing, for tests: free, lunge, attack, roll, busy, dead or stagger. */
  get action() { return this.state; }
  get comboStep() { return this.combo; }
  get aiming() { return this.aimingGun; }
  get guarding() { return this.blocking; }
  /** Winding up a bomb with the arc showing. */
  get aimingBomb() { return this.bombAim; }

  /** Whether an item can be in his hands at all (owned; the shovel always is; bombs once bought). */
  has(w: PlayerWeapon) { return w === 'shovel' || (w === 'bomb' ? this.grenadeLevel > 0 : this.owned.includes(w)); }

  setWeapon(w: PlayerWeapon) {
    if (this.carrying || !this.has(w)) return;
    // Putting a gun away mid-load loses the cycle; it starts again when the gun comes back out.
    if (this.gun && this.gun.reloading && w !== this.weapon) { this.gun.cancel(); this.char.cancelFlinch(); }
    if (w !== 'shovel' && this.rig.busy) this.rig.cancel();
    this.weapon = w;
    const c = this.char;
    c.setGear('swordHand', w === 'cutlass');
    c.setGear('swordHip', w !== 'cutlass');
    c.setGear('pistolHand', w === 'pistol');
    c.setGear('pistolHip', w !== 'pistol');
    c.setGear('bombHand', w === 'bomb');
    this.rig.want = w === 'shovel';
    this.bomb.lit = false;
    const g = this.gun;
    if (g) { this.camera.aimFov = g.stats.fov; this.camera.aimDist = g.kind === 'musket' ? 1.25 : 1.5; }
    // Aiming a bomb pulls the camera back a little, to see where it comes down.
    if (w === 'bomb') { this.camera.aimFov = 62; this.camera.aimDist = 2.3; }
    if (w === 'cutlass') this.camera.aiming = false;
    c.setUpper(null);
    // An empty gun drawn: start loading at once.
    if (g && !g.loaded) this.firedAt = this.time - 1;
  }

  /** The weapon bar asks for an item (a click or a tap); it is taken out on the next step, if it can be. */
  requestWeapon(w: Weapon) { this.request = w; }

  /** Hands are full: slow walk, no weapons, no jumping or rolling. */
  setCarrying(on: boolean) {
    this.carrying = on;
    this.char.carrying = on;
    const c = this.char;
    if (on) {
      this.blocking = false;
      this.camera.aiming = false;
      this.gun?.cancel();
      for (const s of ['swordHand', 'pistolHand', 'bombHand'] as const) c.setGear(s, false);
      c.setGear('swordHip', true);
      c.setGear('pistolHip', true);
      c.setUpper(null);
      this.rig.cancel();
      this.rig.want = false;
      this.bomb.lit = false;
      this.bombAim = false;
      this.throwT = -1;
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

  /**
   * Upgrade levels (0..5) from the shipyard: which weapons the captain owns and their numbers (story/data WEAPONS),
   * and his health.
   */
  setUpgrades(u: PlayerUpgrades) {
    this.bladePower = weaponAt('cutlass', Math.max(1, u.blade ?? 0)).damage / weaponAt('cutlass', 1).damage;
    const audio = this.combat.s.audio;
    this.guns.pistol = new Loader('pistol', audio, u.pistol ?? 1);
    this.guns.musket = new Loader('musket', audio, u.musket ?? 0);
    this.guns.blunderbuss = new Loader('blunderbuss', audio, u.blunderbuss ?? 0);
    this.owned = ['cutlass', 'pistol'];
    if ((u.musket ?? 0) > 0) this.owned.push('musket');
    if ((u.blunderbuss ?? 0) > 0) this.owned.push('blunderbuss');
    this.grenadeLevel = u.grenades ?? 0;
    if (!this.has(this.weapon)) this.setWeapon('cutlass');
    const k = this.hp / this.maxHp;
    this.maxHp = 150 + 20 * (u.vitality ?? 0);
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
    this.handItems(dt);
    if (this.state === 'dead') { this.moveBody(dt, 0, 0); return; }
    // A cutscene holds the camera: stand still until it hands control back.
    if (!this.camera.active) { this.moveBody(dt, 0, 0); return; }

    // Stamina comes back quickly; health comes back after a breather.
    this.staminaWait -= dt;
    if (this.staminaWait <= 0) this.stamina = Math.min(1, this.stamina + dt * 0.45);
    this.riposte = Math.max(0, this.riposte - dt);
    if (this.time - this.hurtAt > REGEN_WAIT && this.hp < this.maxHp) this.hp = Math.min(this.maxHp, this.hp + REGEN_RATE * dt);

    const free = !this.locked && (this.state === 'free' || this.state === 'attack' || this.state === 'lunge');
    const armed = !this.locked && !this.carrying && !this.swimming && this.state !== 'roll' && this.state !== 'stagger';
    const gun = this.gun;
    const guard = armed && this.weapon === 'cutlass' && input.down('aim') && this.state === 'free';
    // The perfect-parry window opens when the guard goes up, so parrying is about timing, not holding.
    if (guard && !this.blocking) this.blockAt = this.time;
    this.blocking = guard;
    // A bomb in hand aims like a gun (walk, face where the camera looks): the arm cocks and the fuse is lit.
    this.bombAim = armed && this.weapon === 'bomb' && input.down('aim') && this.state === 'free' && this.throwT < 0 && this.grenadeCharge >= 1;
    if (this.bombAim) this.bomb.lit = true;
    this.aimingGun = this.bombAim || (armed && !!gun && !gun.reloading && input.down('aim') && this.state === 'free');
    this.camera.aiming = this.aimingGun;
    if (this.weapon === 'bomb') { if (this.throwT < 0) c.setUpper(this.bombAim ? 'throw' : null, { at: WINDUP, fade: 0.16 }); }
    else if (!gun) c.setUpper(this.blocking ? 'block' : null, { at: 0.32, fade: 0.08 });
    else if (!gun.reloading) c.setUpper(this.aimingGun ? 'pistolAim' : null, { fade: 0.1 });

    if (armed) this.weaponInput(dt);
    else { input.consume('fire'); input.consume('reload'); }
    if (gun?.reloading && (this.locked || this.carrying || this.swimming)) gun.cancel();

    // Dodge roll: cancels a swing at any point.
    if (input.consume('dodge') && (free || this.state === 'stagger') && !this.locked && !this.carrying && !this.swimming && this.grounded && this.stamina > 0.12) this.startRoll();
    // Bombs: the next one comes with time; G lobs one from any weapon.
    if (this.grenadeLevel > 0 && this.grenadeCharge < 1) this.grenadeCharge = Math.min(1, this.grenadeCharge + dt / weaponAt('grenade', this.grenadeLevel).reload);
    if (input.consume('throw') && armed && this.state === 'free') this.startThrow(false);
    if (this.throwT >= 0) this.updateThrow(dt);

    // Movement intent relative to the camera.
    const m = input.axis.move;
    this.camera.forward(_f);
    const rx = -_f.z, rz = _f.x;
    const mx = _f.x * m.y + rx * m.x, mz = _f.z * m.y + rz * m.x;
    const amount = Math.min(1, Math.hypot(m.x, m.y));
    if (this.state === 'roll') {
      this.rollT += dt;
      const p = (this.rollT / (c.action?.duration ?? 1)) * 1.35;
      const speed = p < 0.7 ? 6.2 : Math.max(0, 6.2 * (1 - (p - 0.7) / 0.3));
      this.vel.x = this.rollDir.x * speed;
      this.vel.z = this.rollDir.z * speed;
      if (!c.isPlaying('roll')) this.state = 'free';
    } else if (this.state === 'lunge') {
      this.updateLunge(dt);
    } else if (this.state === 'attack') {
      this.updateAttack(dt, amount);
    } else if (this.state === 'stagger' || this.state === 'busy' || this.locked) {
      const sx = this.slide ? this.slide.x - this.pos.x : 0, sz = this.slide ? this.slide.z - this.pos.z : 0;
      const sd = Math.hypot(sx, sz);
      if (this.slide && sd < 0.05) this.slide = null;
      const sv = this.slide ? Math.min(1.6, sd * 8) / sd : 0;
      this.vel.x = damp(this.vel.x, sx * sv, 12, dt);
      this.vel.z = damp(this.vel.z, sz * sv, 12, dt);
      if (this.fallT >= 0) {
        // Down in the pit, then up and out.
        this.fallT += dt;
        if (this.fallT > 1.1 && !c.isPlaying('getUp')) { c.play('getUp', { speed: 1.3, fade: 0.15 }); this.sinkTo = 0; }
        if (this.fallT > 1.3 && !c.isPlaying()) { this.fallT = -1; this.state = 'free'; }
      } else if ((this.state === 'stagger' || this.state === 'busy') && !c.isPlaying()) this.state = 'free';
    } else {
      // Recoveries after a swing give way as soon as the player moves.
      const rec = c.action?.clip;
      if (amount > 0.3 && (rec === 'slashARec' || rec === 'slashBRec' || rec === 'kickRec') && c.isPlaying()) c.stop(0.12);
      const loading = gun?.reloading;
      const sprint = input.down('sprint') && this.stamina > 0.02 && !this.carrying && !this.blocking && !this.aimingGun && !loading && amount > 0.3;
      const cap = this.swimming ? SWIM : this.carrying ? CARRY : this.blocking || this.aimingGun ? WALK * 1.3 : loading ? (gun!.kind === 'musket' ? WALK * 1.2 : RUN * 0.7) : sprint ? SPRINT : amount < 0.55 ? WALK : RUN;
      const speed = cap * (amount < 0.55 && cap > WALK ? amount / 0.55 : Math.min(1, amount * 1.2));
      if (sprint && speed > RUN) { this.stamina = Math.max(0, this.stamina - dt * 0.12); this.staminaWait = 0.5; }
      const accel = this.grounded || this.swimming ? 14 : 2.5;
      this.vel.x = damp(this.vel.x, amount > 0.05 ? (mx / (amount || 1)) * speed : 0, accel, dt);
      this.vel.z = damp(this.vel.z, amount > 0.05 ? (mz / (amount || 1)) * speed : 0, accel, dt);
      // Face where you go; face where the camera looks while aiming or guarding.
      const h = Math.hypot(this.vel.x, this.vel.z);
      if (this.aimingGun || this.blocking) this.yaw = dampAngle(this.yaw, Math.atan2(_f.x, _f.z), 16, dt);
      else if (h > 0.3) this.yaw = dampAngle(this.yaw, Math.atan2(this.vel.x, this.vel.z), this.grounded ? 12 : 3, dt);
      if (input.consume('jump') && this.grounded && !this.carrying && !this.swimming && !this.locked) { this.vel.y = JUMP; this.grounded = false; }
    }
    this.moveBody(dt, this.vel.x, this.vel.z);
    c.turnRate = angleDiff(this.lastYaw, this.yaw) / dt;
    this.lastYaw = this.yaw;
    c.combatState = this.state === 'stagger' ? 'hit' : this.state === 'attack' || this.state === 'lunge' ? 'attack'
      : this.blocking ? 'block' : gun?.reloading ? 'reload' : this.aimingGun ? 'aim' : this.focus ? 'alert' : 'idle';
    // Aiming or guarding keeps the chest on the camera: the legs step sideways or backwards under it.
    c.strafe = this.aimingGun || this.blocking;
  }

  private moveBody(dt: number, vx: number, vz: number) {
    const t = this.body.translation();
    const water = this.hooks.water(t.x, t.z), floor = this.ground(t.x, t.z);
    // Deep water: swim with the chest at the surface.
    const depth = water - floor;
    if (!this.swimming && depth > 1.25 && t.y - HALF - RADIUS < water - 1.0) this.swimming = true;
    else if (this.swimming && depth < 1.1) this.swimming = false;
    let dy: number;
    const steep = !this.swimming && this.slope(t.x, t.z) > SLIDE_SLOPE;
    if (this.swimming) {
      const want = water - 1.2 + HALF + RADIUS;
      dy = (want - t.y) * Math.min(1, dt * 4);
      this.vel.y = 0;
    } else {
      this.vel.y -= GRAVITY * dt;
      // On walkable ground a light touch downwards is all the controller needs to snap to the ground. A harder push is
      // what made him slide on a slope after letting go of the stick: Rapier turns the part the ground stops into a
      // slide along the slope whenever the horizontal input points even a little downhill. Too steep to stand: slide.
      if (this.grounded && this.vel.y < 0) this.vel.y = steep ? -2 : -STICK;
      dy = this.vel.y * dt;
    }
    let want = Math.hypot(vx, vz);
    if (want < STILL) { vx = 0; vz = 0; want = 0; }
    this.kcc.computeColliderMovement(this.collider, { x: vx * dt, y: dy, z: vz * dt }, undefined, undefined, (c) => !c.isSensor() && !FRIENDLY_COLLIDERS.has(c.handle));
    const mv = this.kcc.computedMovement();
    // No further along the ground than asked and not at all when standing still: no slide, no creep from the contact
    // nudges, no shove or step-up from someone brushing past.
    if (!steep && !this.swimming) limitGroundMove(mv, want * dt, this.grounded && this.vel.y <= 0);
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

  /** Steepness of the ground under (x, z): rise over run. */
  private slope(x: number, z: number) {
    const e = 0.4, g = this.ground;
    return Math.hypot(g(x + e, z) - g(x - e, z), g(x, z + e) - g(x, z - e)) / (2 * e);
  }

  // ---------------------------------------------------------------- weapons

  /** Which way the player means: the stick if it is pushed, else where the camera looks. */
  private intentYaw() {
    const m = this.engine.input.axis.move;
    this.camera.forward(_f);
    if (m.lengthSq() > 0.04) return Math.atan2(_f.x * m.y - _f.z * m.x, _f.z * m.y + _f.x * m.x);
    return Math.atan2(_f.x, _f.z);
  }

  private weaponInput(dt: number) {
    const input = this.engine.input;
    const gun = this.gun;
    if (this.weapon === 'bomb' || this.weapon === 'shovel') {
      input.consume('reload');
      if (!input.consume('fire') || this.state !== 'free') return;
      if (this.weapon === 'bomb') this.startThrow(this.bombAim);
      else this.useShovel();
      return;
    }
    if (gun) {
      this.queued = false;
      if (input.consume('reload') && !gun.loaded) this.startReload();
      if (input.consume('fire') && this.state === 'free') {
        if (gun.loaded) this.fire();
        else if (!gun.reloading) this.startReload();
      }
      // The gun reloads itself a moment after the shot.
      if (!gun.loaded && !gun.reloading && this.time - this.firedAt > 0.45 && this.state === 'free') this.startReload();
      if (gun.reloading) this.stepReload(dt);
      return;
    }
    input.consume('reload');
    const pressed = input.consume('fire');
    if (!pressed) return;
    if (this.state === 'attack' || this.state === 'lunge') { this.queued = true; return; }
    if (this.state !== 'free' || this.blocking) return;
    // A fresh press after a finished combo starts it again.
    this.combo = -1;
    this.attack();
  }

  /** Locks on to the best opponent in front, dashes in if they are a few steps away, then cuts. */
  private attack() {
    const c = this.char;
    if (c.upperBusy && this.throwT < 0) c.cancelFlinch();
    const t = this.combat.pickTarget(this, this.intentYaw(), LOCK_RANGE);
    this.lockTarget = t;
    if (t) {
      this.yaw = Math.atan2(t.pos.x - this.pos.x, t.pos.z - this.pos.z);
      const d = Math.hypot(t.pos.x - this.pos.x, t.pos.z - this.pos.z);
      if (d > REACH + 0.4) { this.state = 'lunge'; this.lungeT = 0; return; }
    } else this.yaw = this.intentYaw();
    this.nextSwing();
  }

  private updateLunge(dt: number) {
    const t = this.lockTarget;
    this.lungeT += dt;
    if (!t || !t.alive || this.lungeT > 0.6) { this.nextSwing(); return; }
    const dx = t.pos.x - this.pos.x, dz = t.pos.z - this.pos.z, d = Math.hypot(dx, dz);
    this.yaw = Math.atan2(dx, dz);
    if (d <= REACH + 0.15) { this.vel.x *= 0.3; this.vel.z *= 0.3; this.nextSwing(); return; }
    const sp = Math.min(11, (d - REACH) / dt);
    this.vel.x = (dx / d) * sp;
    this.vel.z = (dz / d) * sp;
    this.char.speed = sp;
  }

  private nextSwing() {
    const c = this.char;
    this.combo = this.combo >= COMBO.length - 1 ? 0 : this.combo + 1;
    const step = COMBO[this.combo];
    this.queued = false;
    this.assistedHit = false;
    this.state = 'attack';
    this.tally.swings++;
    if (this.lockTarget?.alive) this.yaw = Math.atan2(this.lockTarget.pos.x - this.pos.x, this.lockTarget.pos.z - this.pos.z);
    c.play(step.clip, { speed: step.speed, fade: 0.05, blendOut: step.clip === 'slashC' ? 0.3 : 0.06 });
    if (step.knock) c.face.express('shout', 0.8);
    this.blade.start(c);
    this.combat.s.audio.play('sword_swing', { pos: this.pos, rate: (step.knock ? 0.8 : 0.95) + Math.random() * 0.2 });
  }

  private updateAttack(dt: number, amount: number) {
    const c = this.char, a = c.action;
    const step = COMBO[this.combo];
    if (!a || a.clip !== step.clip) { this.state = 'free'; return; }
    const p = a.progress;
    const t = this.lockTarget?.alive ? this.lockTarget : null;
    const dmg = step.damage * this.bladePower * (this.riposte > 0 ? 2 : 1);
    const kind = step.heavy ? 'heavy' : 'light';
    const before = this.blade.hit.size;
    this.blade.step(this.combat, this, a.clip, p, dmg, kind);
    // The blade may pass beside a locked target the clip does not quite reach: count the cut anyway, so every press
    // that was aimed at someone lands.
    const w = SWING[a.clip] ?? [0.3, 0.55];
    if (t && !this.assistedHit && !this.blade.hit.has(t) && p >= w[0] + (w[1] - w[0]) * 0.35) {
      this.assistedHit = true;
      const d = Math.hypot(t.pos.x - this.pos.x, t.pos.z - this.pos.z);
      const off = Math.abs(angleDiff(this.yaw, Math.atan2(t.pos.x - this.pos.x, t.pos.z - this.pos.z)));
      if (d < REACH + 0.75 && off < 1.1) {
        this.blade.hit.add(t);
        c.bladePoint(0.8, _v);
        _d.set(t.pos.x - this.pos.x, 0, t.pos.z - this.pos.z).normalize();
        this.combat.resolve(this, t, { from: this, damage: dmg, kind, point: _v.clone(), dir: _d.clone(), knock: step.knock });
      }
    }
    if (this.blade.hit.size > before) { this.tally.hits += this.blade.hit.size - before; this.riposte = 0; }
    // The cut carries the body forward, never into the target.
    let move = c.takeRootMotion();
    if (t) {
      const d = Math.hypot(t.pos.x - this.pos.x, t.pos.z - this.pos.z);
      move = Math.min(move, Math.max(0, d - 1.05));
      this.yaw = dampAngle(this.yaw, Math.atan2(t.pos.x - this.pos.x, t.pos.z - this.pos.z), 14, dt);
    }
    this.vel.x = (Math.sin(this.yaw) * move) / dt;
    this.vel.z = (Math.cos(this.yaw) * move) / dt;
    if (this.queued && p >= step.chain) {
      // Follow-up: re-pick if the target went down.
      if (!t) this.lockTarget = this.combat.pickTarget(this, this.intentYaw(), LOCK_RANGE);
      const nt = this.lockTarget;
      if (nt && Math.hypot(nt.pos.x - this.pos.x, nt.pos.z - this.pos.z) > REACH + 0.6) { this.state = 'lunge'; this.lungeT = 0; this.queued = false; return; }
      this.nextSwing();
      return;
    }
    // Once the blow has landed, moving cancels the rest of the swing.
    if (p > w[1] + 0.08 && amount > 0.4) { c.stop(0.12); this.state = 'free'; return; }
    if (p >= 0.95 || (!c.isPlaying(step.clip) && p > 0.5)) {
      if (this.combo === 0) c.play('slashARec', { speed: 2.2, fade: 0.08, blendOut: 0.3 });
      else if (this.combo === 1) c.play('slashBRec', { speed: 2.2, fade: 0.08, blendOut: 0.3 });
      else if (this.combo === 2) c.play('kickRec', { speed: 1.8, fade: 0.08, blendOut: 0.2 });
      this.state = 'free';
      if (this.combo === COMBO.length - 1) this.combo = -1;
    }
  }

  private fire() {
    const c = this.char, gun = this.gun!, st = gun.stats;
    const aiming = this.aimingGun;
    gun.fired();
    this.firedAt = this.time;
    this.tally.shots++;
    // Where the ball goes: the reticle, pulled onto a body just beside it; from the hip, the opponent in front.
    let target: Fighter | null = null;
    const { origin, dir } = this.camera.aimRay(_o, _d);
    if (aiming) target = this.aimTarget(origin, dir, st.range, 0.07);
    else target = this.combat.pickTarget(this, Math.atan2(dir.x, dir.z), st.range * 0.7, 0.7);
    if (target) _t.set(target.pos.x, target.pos.y + 1.25, target.pos.z);
    else _t.copy(origin).addScaledVector(dir, 50);
    if (!aiming) this.yaw = Math.atan2(_t.x - this.pos.x, _t.z - this.pos.z);
    const muzzle = this.muzzle(_v, _t).clone();
    const d = _f.subVectors(_t, muzzle).normalize().clone();
    // The blunderbuss sprays a cone of shot; the others fire one ball, steady when aimed or locked on.
    let hits = 0;
    for (let i = 0; i < st.pellets; i++) {
      const spread = st.pellets > 1 ? st.spread : target ? 0 : st.spread * (aiming ? 0.15 : 1);
      if (this.combat.shoot(this, muzzle, d, st.range, st.damage, spread).target) hits++;
    }
    if (hits) this.tally.shotHits++;
    const fx = this.combat.s;
    fx.audio.play(st.sound, { pos: muzzle, rate: st.rate });
    fx.vfx.emit('muzzle', muzzle.clone(), { dir: d, scale: st.smoke });
    fx.vfx.emit('cannonSmoke', muzzle.clone().addScaledVector(d, 0.6), { dir: d, scale: st.smoke * 0.16, count: 5 });
    const big = gun.kind !== 'pistol';
    fx.vfx.shake?.(big ? 0.25 : 0.12);
    this.camera.kick(big ? 0.05 : 0.025);
    c.flinch('pistolShoot', { speed: big ? 1.1 : 1.4 });
    c.recoil(gun.kind);
    this.hooks.onShot();
  }

  /** The muzzle of the gun in hand, aimed at `at`. */
  private muzzle(out: THREE.Vector3, at: THREE.Vector3) {
    const w = this.weapon;
    if (isLongGun(w)) {
      this.char.bones.hand_r.getWorldPosition(out);
      _f.subVectors(at, out).normalize();
      return musketMuzzle(this.char, _f, out, w);
    }
    return this.char.muzzlePoint(out);
  }

  /** The foe closest to a ray (within `cone` radians of it and `range` metres), for aim assist and ball magnetism. */
  private aimTarget(origin: THREE.Vector3, dir: THREE.Vector3, range: number, cone: number) {
    let best: Fighter | null = null, ba = cone;
    for (const o of this.combat.fighters) {
      if (o.team === this.team || !o.alive) continue;
      _v.set(o.pos.x - origin.x, o.pos.y + 1.2 - origin.y, o.pos.z - origin.z);
      const d = _v.length();
      if (d > range + 4 || d < 0.5) continue;
      const a = Math.acos(clamp(_v.dot(dir) / d, -1, 1));
      if (a < ba) { ba = a; best = o; }
    }
    return best;
  }

  private startReload() {
    const gun = this.gun;
    if (!gun || !gun.start()) return;
    this.camera.aiming = false;
    const c = this.char;
    c.setUpper(null, { fade: 0.1 });
    const clip = c.template.body.clips.get('pistolReload');
    // The reload clip stretched over the whole cycle; the musket's ramrod strokes are added by the props.
    c.flinch('pistolReload', { speed: (clip?.duration ?? 1.67) / gun.stats.reload });
  }

  private stepReload(dt: number) {
    const gun = this.gun!;
    if (gun.step(dt, this.pos)) this.combat.s.audio.play('pistol_reload', { pos: this.pos, rate: 1.9, volume: 0.5 });
  }

  private startRoll() {
    const c = this.char, m = this.engine.input.axis.move;
    this.camera.forward(_f);
    const rx = -_f.z, rz = _f.x;
    if (m.lengthSq() > 0.01) this.rollDir.set(_f.x * m.y + rx * m.x, 0, _f.z * m.y + rz * m.x).normalize();
    else this.rollDir.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    this.yaw = Math.atan2(this.rollDir.x, this.rollDir.z);
    this.stamina -= 0.16;
    this.staminaWait = 0.5;
    this.rollT = 0;
    this.state = 'roll';
    this.blocking = false;
    c.cancelFlinch();
    c.play('roll', { speed: 1.35, fade: 0.05, blendOut: 0.2 });
  }

  /** A bomb leaves the hand: G from any weapon (at the opponent in front), or attack with one in hand (where it is aimed). */
  private startThrow(aimed: boolean) {
    const c = this.char;
    if (this.throwT >= 0 || c.upperBusy) return;
    if (this.grenadeLevel <= 0 || this.grenadeCharge < 1) {
      const r = pick({ ...this.loadout(), weapon: 'cutlass' }, 'bomb');
      if ('refuse' in r) this.refuse('bomb', r.refuse);
      return;
    }
    this.throwT = 0;
    this.throwAimed = aimed;
    // Whatever is in the throwing hand goes to the belt (or the back) for the moment of the throw.
    c.setGear('swordHand', false);
    c.setGear('pistolHand', false);
    c.setGear('swordHip', true);
    c.setGear('pistolHip', true);
    c.setGear('bombHand', true);
    this.rig.want = false;
    this.bomb.lit = true;
    c.setUpper(null, { fade: 0.05 });
    c.flinch('throw', { speed: 1.3 });
    c.secondary.kick(0.6);
    c.face.express('shout', 0.7);
  }

  private updateThrow(dt: number) {
    const c = this.char;
    this.throwT += dt;
    if (this.throwT > 0.45 && c.hasGear('bombHand')) {
      c.setGear('bombHand', false);
      this.bomb.lit = false;
      this.grenadeCharge = 0;
      const w = weaponAt('grenade', this.grenadeLevel);
      c.bladePoint(0, _v);
      this.bombTarget(this.throwAimed, w.range, _t);
      const T = lob(_v, _t, _f);
      this.combat.throwBomb(this, _v.clone(), _f.clone(), FUSE - 0.2 + T * 0.3, w.damage, BLAST);
      this.combat.s.audio.play('bomb_fuse', { pos: _v, volume: 0.6 });
    }
    if (!c.upperBusy) {
      this.throwT = -1;
      // Thrown from the bomb slot: back to what was in hand before (the next bomb is on its way). Else it comes back out.
      this.setWeapon(this.weapon === 'bomb' ? this.takeReturn() : this.weapon);
    }
  }

  /**
   * Where a bomb comes down: aimed, where the reticle meets the ground, or on the body right by it; thrown from the hip,
   * on the opponent in front, else the reticle. Never beyond the bomb's range.
   */
  private bombTarget(aimed: boolean, range: number, out: THREE.Vector3) {
    const f = aimed ? this.focus : this.combat.pickTarget(this, this.intentYaw(), range, 0.8);
    if (f?.alive && Math.hypot(f.pos.x - this.pos.x, f.pos.z - this.pos.z) <= range) return out.copy(f.pos);
    const { origin, dir } = this.camera.aimRay(_o, _d);
    let r = 3;
    for (; r < range + 6; r += 0.5) if (origin.y + dir.y * r < this.ground(origin.x + dir.x * r, origin.z + dir.z * r)) break;
    out.copy(origin).addScaledVector(dir, r);
    const flat = Math.hypot(out.x - this.pos.x, out.z - this.pos.z);
    if (flat > range) out.set(this.pos.x + ((out.x - this.pos.x) / flat) * range, 0, this.pos.z + ((out.z - this.pos.z) / flat) * range);
    out.y = this.ground(out.x, out.z);
    return out;
  }

  // ---------------------------------------------------------------- hand items and the shovel

  /** What the weapon bar rules (land/loadout.ts) need to know, refilled each time. */
  private loadout(): LoadoutState {
    const ls = this.ls, level = this.grenadeLevel;
    ls.weapon = this.weapon;
    ls.owned = this.owned;
    ls.bomb = level > 0 ? this.grenadeCharge : undefined;
    ls.bombIn = level > 0 ? (1 - this.grenadeCharge) * weaponAt('grenade', level).reload : undefined;
    ls.carrying = this.carrying;
    ls.swimming = this.swimming;
    return ls;
  }
  private readonly ls: LoadoutState = { weapon: 'cutlass', owned: [] };

  /**
   * Hand items: keys 1-5, Q / the pad to cycle, taps on the weapon bar. Read every step: an item asked for in the middle
   * of a swing, a roll or a stroke comes out when it ends; one asked for in a cutscene or while busy is dropped.
   */
  private handItems(dt: number) {
    const input = this.engine.input;
    let asked: PickResult | null = null, item: Weapon = 'cutlass';
    for (const a of SLOT_KEYS) {
      if (!input.consume(a)) continue;
      const slot = slotOf(a)!;
      asked = pick(this.loadout(), slot);
      item = slot === 'longgun' ? 'musket' : slot;
    }
    for (const dir of [1, -1] as const) {
      if (!input.consume(dir > 0 ? 'weaponNext' : 'weaponPrev')) continue;
      const w = cycle(this.loadout(), dir);
      asked = w ? { weapon: w } : pick(this.loadout(), 'cutlass');
    }
    if (this.request) { item = this.request; asked = pickWeapon(this.loadout(), this.request); this.request = null; }
    if (asked) { this.pending = asked; this.pendingItem = item; this.pendingT = 0.8; }
    this.toolStep(dt);
    const p = this.pending;
    if (!p) return;
    this.pendingT -= dt;
    if (this.state === 'dead' || !this.camera.active || this.lockedBy || this.pendingT <= 0) { this.pending = null; return; }
    if ('refuse' in p) { this.pending = null; this.refuse(this.pendingItem, p.refuse); return; }
    // Wait for the swing, roll, throw or stroke to end.
    if (this.rig.busy || this.throwT >= 0 || (this.state !== 'free' && this.state !== 'stagger')) return;
    this.pending = null;
    if (p.weapon === this.weapon) return;
    if (p.weapon === 'bomb' || this.weapon !== 'shovel' || !this.toolJob) this.returnTo = this.weapon;
    this.toolJob = false;
    this.setWeapon(p.weapon);
  }
  private pendingItem: Weapon = 'cutlass';
  private throwAimed = false;
  /** The shovel came out for a job (a dig, a search) and goes back when it is done. */
  private toolJob = false;
  private slideWait = 0;
  private thudT = -1;
  private readonly thudAt = new THREE.Vector3();

  /** Something could not be taken out: say why (not the same words twice in a row quickly) and shake its slot. */
  private refuse(item: Weapon, text: string) {
    hud.patch('player', { refused: { weapon: item, n: ++this.refusals } });
    this.say(text);
  }

  private say(text: string) {
    if (this.time - (this.refusedAt.get(text) ?? -10) < 1.6) return;
    this.refusedAt.set(text, this.time);
    hud.toast(text, 'info', 1800);
  }

  /** The weapon to go back to after a thrown bomb or a job's shovel (the bomb only if another one is ready). */
  private takeReturn(): PlayerWeapon {
    const w = this.returnTo;
    this.returnTo = null;
    if (!w || !this.has(w) || w === 'shovel' || (w === 'bomb' && this.grenadeCharge < 1)) return 'cutlass';
    return w;
  }

  /** The shovel's stroke clock, a roll or a hit cutting a stroke short, and the shovel going back after a job. */
  private toolStep(dt: number) {
    const input = this.engine.input, rig = this.rig;
    if (rig.busy) {
      if (this.state === 'dead' || !this.camera.active) rig.cancel();
      // A tap of attack during a stroke asks for one more.
      else if (this.weapon === 'shovel' && input.consume('fire')) this.moreStrokes = true;
      if (rig.busy && input.consume('dodge')) {
        rig.cancel();
        if (!this.locked && this.grounded && this.stamina > 0.12) this.startRoll();
      }
    }
    this.slideWait = this.slide ? this.slideWait + dt : 0;
    rig.fixed(dt, !!this.slide && this.slideWait < 0.7);
    if (this.thudT >= 0 && (this.thudT -= dt) < 0) this.combat.s.audio.play('sand_thud', { pos: this.thudAt, rate: 0.9 + Math.random() * 0.2 });
    if (this.toolJob && this.weapon === 'shovel' && !rig.busy && !this.lockedBy) {
      this.toolIdle += dt;
      if (this.toolIdle > TOOL_LINGER) { this.toolJob = false; this.setWeapon(this.takeReturn()); }
    } else this.toolIdle = 0;
  }

  /** The shovel's attack: the dig or the search at his feet if there is one, else a test scoop just in front of him. */
  private useShovel() {
    if (this.onShovel?.()) return;
    _t.set(this.pos.x + Math.sin(this.yaw) * STANCE, 0, this.pos.z + Math.cos(this.yaw) * STANCE);
    _t.y = this.ground(_t.x, _t.z);
    this.scoop(_t, 'test', {
      toss: () => this.say('Nothing here but sand'),
      end: (cut) => { if (!cut && (this.takeStroke() || this.shovelHeld)) this.useShovel(); },
    });
  }

  /** Attack held down with the shovel in hand (keep digging). */
  get shovelHeld() { return this.weapon === 'shovel' && this.engine.input.down('fire'); }

  /** Whether another stroke was asked for during the last one (and forget it). */
  takeStroke() {
    const more = this.moreStrokes;
    this.moreStrokes = false;
    return more;
  }

  /** Busy with a shovel stroke. */
  get scooping() { return this.rig.busy; }

  /**
   * One shovel stroke with the blade going in at `at`: the shovel comes out for it if it is not in hand (and goes back a
   * moment after the last stroke), and he steps to stand just behind the spot, facing it. False if he cannot now.
   */
  scoop(at: THREE.Vector3, kind: StrokeKind, events: StrokeEvents = {}) {
    if (this.state !== 'free' || this.carrying || this.swimming || this.rig.busy || this.throwT >= 0) return false;
    if (this.weapon !== 'shovel') { this.returnTo = this.weapon; this.setWeapon('shovel'); this.toolJob = true; }
    if (this.weapon !== 'shovel') return false;
    this.moreStrokes = false;
    this.toolIdle = 0;
    this.blocking = false;
    this.aimingGun = false;
    this.camera.aiming = false;
    let dx = at.x - this.pos.x, dz = at.z - this.pos.z, d = Math.hypot(dx, dz);
    if (d < 0.05) { dx = Math.sin(this.yaw); dz = Math.cos(this.yaw); d = 1; }
    else this.yaw = Math.atan2(dx, dz);
    // Stand the stance's length behind the spot.
    const k = (Math.hypot(at.x - this.pos.x, at.z - this.pos.z) - STANCE) / d;
    this.slide = Math.abs(k * d) > 0.08 ? new THREE.Vector3(this.pos.x + dx * k, this.pos.y, this.pos.z + dz * k) : null;
    return this.rig.begin(kind, at, this.strokeFx(events));
  }

  /** The sound and the sand of every stroke, around what the job adds. */
  private strokeFx(e: StrokeEvents): StrokeEvents {
    const { vfx, audio } = this.combat.s;
    return {
      bite: (at) => {
        _v.set(at.x, this.ground(at.x, at.z) + 0.04, at.z);
        vfx.emit('sand', _v, { dir: UP, scale: 0.45, count: 5, floor: _v.y - 0.04 });
        vfx.emit('dust', _v, { scale: 0.3, count: 2 });
        audio.play('dig_shovel', { pos: _v, rate: 0.92 + Math.random() * 0.16 });
        e.bite?.(at);
      },
      push: (at) => {
        audio.play('footstep_sand', { pos: at, rate: 0.7 });
        audio.play('dig_shovel', { pos: at, rate: 0.72, volume: 0.55 });
        e.push?.(at);
      },
      lift: (at) => {
        vfx.emit('sand', at, { dir: DOWN, scale: 0.3, count: 3, floor: this.ground(at.x, at.z) });
        e.lift?.(at);
      },
      toss: (at, vel) => {
        const floor = this.ground(at.x, at.z);
        vfx.emit('sand', at, { velocity: vel, scale: 1, count: 14, floor });
        audio.play('sand_toss', { pos: at, rate: 0.9 + Math.random() * 0.2 });
        // The load lands a moment later.
        this.thudAt.copy(at).addScaledVector(vel, 0.3).setY(floor);
        this.thudT = 0.3;
        e.toss?.(at, vel);
      },
      end: (cut) => {
        this.slide = null;
        e.end?.(cut);
      },
    };
  }

  // ---------------------------------------------------------------- Fighter

  receive(hit: Hit): HitResult {
    if (this.state === 'dead') return 'ignored';
    const c = this.char;
    if (this.state === 'roll' && this.rollT > 0.02 && this.rollT < 0.55) { this.tally.dodges++; return 'dodged'; }
    const melee = hit.kind === 'light' || hit.kind === 'heavy';
    if (this.blocking && melee && hit.from) {
      const toward = Math.atan2(hit.from.pos.x - this.pos.x, hit.from.pos.z - this.pos.z);
      if (Math.abs(angleDiff(this.yaw, toward)) < 1.8) {
        if (this.time - this.blockAt < 0.32) { this.riposte = 1.6; this.tally.parries++; this.combat.hitStop(0.2); return 'parried'; }
        this.stamina -= hit.kind === 'heavy' ? 0.3 : 0.1;
        this.staminaWait = 0.6;
        this.hp -= hit.damage * 0.1;
        if (this.stamina < 0) { this.stamina = 0; this.stagger(); }
        else c.flinch('hitChest', { speed: 2.2 });
        return 'blocked';
      }
    }
    // Forgiving: the captain takes a little less than what is dealt. A blow stops a shovel stroke.
    this.hp -= hit.damage * 0.8;
    this.rig.cancel();
    this.hurtAt = this.time;
    this.look.flash = 1;
    this.engine.input.rumble(0.5, 120);
    if (this.hp <= 0) {
      this.hp = 0;
      this.state = 'dead';
      this.gun?.cancel();
      c.setUpper(null);
      c.play('death', { hold: true, fade: 0.1 });
      this.hooks.onDeath();
    } else if ((hit.kind === 'heavy' || hit.kind === 'blast') && this.state !== 'attack') {
      this.state = 'stagger';
      c.play('knockback', { speed: 1.4, fade: 0.06 });
    } else if (!this.gun?.reloading) c.flinch(Math.random() < 0.5 ? 'hitChest' : 'hitHead', { speed: 1.5 });
    return 'hit';
  }

  stagger() {
    if (this.state === 'dead') return;
    this.rig.cancel();
    this.state = 'stagger';
    this.char.play('knockback', { speed: 1.3, fade: 0.06 });
  }

  /**
   * A trap caught the captain: down he goes (sinking `depth` metres into a pit), loses `damage` health, then climbs out
   * on his own a moment later. Returns false if he was rolling clear (dodging is the way out of a trap too).
   */
  fall(damage: number, depth = 0) {
    if (this.state === 'dead' || this.locked) return false;
    if (this.state === 'roll' && this.rollT < 0.55) return false;
    this.hp = Math.max(1, this.hp - damage);
    this.hurtAt = this.time;
    this.look.flash = 1;
    this.gun?.cancel();
    this.rig.cancel();
    this.blocking = false;
    this.camera.aiming = false;
    this.state = 'busy';
    this.fallT = 0;
    this.sinkTo = depth;
    this.char.cancelFlinch();
    this.char.setUpper(null);
    this.char.play('death', { speed: 2.4, fade: 0.08, hold: true });
    this.engine.input.rumble(0.7, 200);
    this.combat.s.vfx.shake?.(0.45);
    return true;
  }
  private fallT = -1;
  private sinkTo = 0;
  private sink = 0;

  private get look() { return this.char.look; }

  /** Brings the player back (respawn at a landing). */
  revive(at: THREE.Vector3) {
    this.hp = this.maxHp;
    this.stamina = 1;
    this.state = 'free';
    for (const g of Object.values(this.guns)) { g.loaded = true; g.cancel(); }
    this.rig.cancel();
    this.char.stop(0.3);
    this.teleport(at);
  }

  // ---------------------------------------------------------------- visuals (per frame)

  update(dt: number, alpha: number) {
    const c = this.char;
    c.root.position.lerpVectors(this.prev, this.pos, alpha);
    this.sink = damp(this.sink, this.sinkTo, this.sinkTo > this.sink ? 9 : 3, dt);
    c.root.position.y -= this.sink;
    c.root.rotation.y = dampAngle(c.root.rotation.y, this.yaw, 20, dt);
    const h = Math.hypot(this.pos.x - this.prev.x, this.pos.z - this.prev.z) / (1 / 60);
    c.speed = this.state === 'attack' || this.state === 'roll' ? 0 : h;
    c.grounded = this.grounded;
    c.swimming = this.swimming;
    c.vy = this.vel.y;
    c.cameraDistance = this.engine.camera.position.distanceTo(c.root.position);
    // Who an attack would go for (the marker shows it): the one being fought, else the best one in front.
    if (this.state === 'attack' || this.state === 'lunge') this.focus = this.lockTarget?.alive ? this.lockTarget : null;
    else if (!this.locked && !this.carrying) {
      const range = this.gun && this.aimingGun ? this.gun.stats.range : LOCK_RANGE;
      this.focus = this.aimingGun ? this.aimTarget(this.camera.aimRay(_o, _d).origin, _d, range, 0.14) : this.combat.pickTarget(this, this.intentYaw(), range);
    } else this.focus = null;
    if (this.camera.aiming) {
      // Aim assist: a gentle pull onto the body nearest the reticle.
      if (this.focus) {
        const { origin, dir } = this.camera.aimRay(_o, _d);
        _t.set(this.focus.pos.x, this.focus.pos.y + 1.2, this.focus.pos.z);
        const a = Math.acos(clamp(_v.subVectors(_t, origin).normalize().dot(dir), -1, 1));
        if (a > 0.004) this.camera.assist(_t, clamp(1 - a / 0.14, 0, 1) * 0.6, dt);
      }
      c.setAimPitch(clamp((0.12 - this.camera.pitch) / 1.57, -1, 1));
      this.camera.aimRay(_o, _d);
      c.lookTarget = _o.clone().addScaledVector(_d, 20);
    } else c.lookTarget = this.focus ? this.focus.pos.clone().setY(this.focus.pos.y + 1.5) : null;
    // Digging, he watches the blade.
    if (this.rig.busy) c.lookTarget = this.rig.tip.clone();
    this.look.flash = damp(this.look.flash, 0, 10, dt);
    this.rig.unpose();
    c.update(dt);
    this.rig.pose(dt, alpha);
    this.camera.update(dt, c.root.position);
    this.drawMusket();
    this.bomb.preview = this.bombAim;
    if (this.bombAim) {
      // The arc from the hand to where the reticle puts the bomb down.
      c.bladePoint(0, this.bomb.from);
      this.bombTarget(true, weaponAt('grenade', this.grenadeLevel).range, _t);
      this.bomb.flight = lob(this.bomb.from, _t, this.bomb.vel);
    }
    this.bomb.update(dt, c.hasGear('bombHand'));
    this.hudT -= dt;
    if (this.hudT <= 0) {
      this.hudT = 0.1;
      const g = this.gun;
      hud.patch('player', {
        hp: Math.round(this.hp), maxHp: this.maxHp, stamina: Math.round(this.stamina * 100) / 100, weapon: this.weapon, ammo: this.ammo, maxAmmo: 1,
        reloading: this.reloading, carrying: this.carrying, reload: g?.reloading ? Math.round(g.t * 100) / 100 : g && !g.loaded ? 0 : 1, reloadStage: g?.stage ?? null,
        weapons: this.owned, grenade: this.grenadeLevel > 0 ? Math.round(this.grenadeCharge * 100) / 100 : undefined,
        bombIn: this.grenadeLevel > 0 && this.grenadeCharge < 1 ? Math.ceil((1 - this.grenadeCharge) * weaponAt('grenade', this.grenadeLevel).reload) : undefined,
        swimming: this.swimming,
      });
      if (hud.get().aiming !== this.camera.aiming) hud.set({ aiming: this.camera.aiming });
      hud.set({ compass: this.camera.yaw + Math.PI });
    }
  }

  /** The long guns: the one in hand (aiming, at the ready, loading with the ramrod), the others slung on the back. */
  private drawMusket() {
    const props = this.props;
    if (!props) return;
    let slung = false;
    for (const k of ['musket', 'blunderbuss'] as const) {
      if (!this.owned.includes(k)) continue;
      const g = this.guns[k];
      // One long gun on the back at a time (the other stays with the boat).
      if (this.weapon !== k || this.carrying || this.locked || this.throwT >= 0 || this.state === 'dead') { if (!slung && (!isLongGun(this.weapon) || this.throwT >= 0)) { slung = true; props.add(this.char, 'slung', null, -1, k); } continue; }
      if (g.reloading) props.add(this.char, 'reload', null, g.stage === 'Ramrod' ? clamp((g.t - 0.42) / 0.42, 0, 1) : -1, k);
      else if (this.aimingGun || this.time - this.firedAt < 0.4) {
        const { origin, dir } = this.camera.aimRay(_o, _d);
        _t.copy(origin).addScaledVector(dir, 40);
        this.char.bones.hand_r.getWorldPosition(_v);
        props.add(this.char, 'aim', _f.subVectors(_t, _v).normalize(), -1, k);
      } else props.add(this.char, 'ready', null, -1, k);
    }
  }

  dispose() {
    const w = this.engine.physics.world;
    w.removeCharacterController(this.kcc);
    w.removeRigidBody(this.body);
    this.rig.dispose();
    this.bomb.dispose();
    this.char.dispose();
    // Keys of the land (E, Q) double as broadsides at sea: leave no press behind for the ship.
    for (const a of ['fireLeft', 'fireRight', 'ammoNext', 'spyglass'] as const) this.engine.input.consume(a);
  }
}
