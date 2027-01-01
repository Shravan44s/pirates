/**
 * The naval system: every ship at sea, the player's controls, gunnery, captains, allies, battles, loot, boarding, the
 * ship camera and the HUD. One Tickable; add it to the engine.
 *
 *   const naval = engine.add(new Naval({ engine, env, ocean, vfx, audio, islands }));
 *   naval.post = post;                                  // optional: screen flashes on big moments
 *   naval.spawnPlayer('sloop', pos, heading, upgrades);
 *   naval.spawn('frigate', 'navy', pos, heading, level);
 *   naval.spawnAlly('brigantine');                      // joins the player's fleet, in formation
 *   const b = naval.spawnBattle(center, { navy: 3, pirates: 2, level: 2 });  b.on((e) => ...)
 *   naval.onSunk = (ship) => ...   // also onSinking, onSurrender, onLoot, onBoardable, onBoarded, onPlayerDamaged, onPlayerSunk
 *   naval.camera.cinematic = false;                     // no broadside / sinking / boarding shots
 *   naval.spawnFort(pos, 6, 2, facing);                 // a coastal battery; onFortDestroyed
 *   naval.spawnBoss('frigate', pos, 'Isolde Ravenscar', 4);  // a rival captain; onBossDefeated, hud.boss
 *   naval.onHazard = (kind, text) => hud.set({ hazard: { kind, text } });   // shoals ahead, fort guns, a rival
 *
 * Player controls (engine.input actions): move.x = rudder (A/D); hold W / S (move.y) to raise / lower the sails
 * (sailUp / sailDown step a third); anchor toggles; fireLeft (Q) / fireRight (E) fire that broadside at once, the guns
 * laid on the locked enemy; fire (click) fires the side the locked enemy is on; board (F, middle mouse) fires the
 * bow chasers, or boards a beaten ship alongside; hold aim (right mouse) for the arc of the side the camera faces;
 * camera (T) skips a cinematic shot; ammoNext cycles ammo. Muskets and swivels fire by themselves at close range.
 */
import * as THREE from 'three/webgpu';
import type { Faction, Tickable } from '../core/types';
import { clamp, Rng } from '../core/math';
import { AMMO, SHIPS, type AmmoId, type LootKind, type ShipClass } from '../story/data';
import { commands, hud, type MapMarker } from '../ui-bridge/store';
import { hostile, ShipAI } from './ai';
import { Battle, type BattleOptions } from './battle';
import { Boarding, type BoardingInfo } from './boarding';
import { Fort, FORT_RANGE } from './fort';
import { HitFeedback } from './feedback';
import { Gunnery, MUZZLE_SPEED, type HitInfo, type ShotInfo } from './gunnery';
import { LootField } from './loot';
import { updateShipLighting } from './materials';
import { Muskets } from './muskets';
import { Ship, type NavalContext, type Side, type Upgrades } from './ship';
import { ShipCamera } from './shipCamera';

export type NavalOptions = NavalContext;
export type { BoardingInfo } from './boarding';
export type { Battle, BattleEvent, BattleOptions } from './battle';
export type { Fort } from './fort';

/** What the player's guns can lock on to. */
export type Foe = Ship | Fort;
export type HazardKind = 'reef' | 'fort' | 'rival';

/** Automatic spawning of ships around the player (the open-sea fleet). */
export interface FleetSettings {
  enabled: boolean;
  /** Most AI ships alive at once. */
  max: number;
  level: number;
  /** Spawn ring (m from the player). */
  minDist: number;
  maxDist: number;
  /** AI ships further than this (and not fighting) are removed. */
  despawn: number;
  /** Relative odds of each faction. */
  mix: Partial<Record<Exclude<Faction, 'player'>, number>>;
}

const MARKER = 'naval:';
const AMMO_ORDER: AmmoId[] = ['round', 'chain', 'grape', 'fire'];
/** The player's guns reach this far (m); the lock picks enemies inside it. */
const LOCK_RANGE = 430;
/** Formation slots round the player (x to port, z ahead, m). */
const SLOTS: [number, number][] = [[-45, -40], [45, -40], [-55, -100], [55, -100], [0, -150]];
const ALLY_NAMES = ['Black Gull', 'Saucy Meg', 'Kestrel', 'Red Revenge', 'Widow\u2019s Kiss'];
/** Damage the player's side takes, as a fraction: the game should be easy to win. */
const PLAYER_TAKES = 0.45;
const ALLY_TAKES = 0.6;
const _v = new THREE.Vector3();
const _fp = new THREE.Vector3();
const _c = new THREE.Color();
const WHITE = new THREE.Color(1, 0.95, 0.85);

export class Naval implements Tickable {
  readonly ships: Ship[] = [];
  player: Ship | null = null;
  readonly camera: ShipCamera;
  readonly gunnery: Gunnery;
  readonly loot: LootField;
  readonly muskets: Muskets;
  readonly feedback: HitFeedback;
  readonly boarding: Boarding;
  readonly battles: Battle[] = [];
  readonly forts: Fort[] = [];
  /** 0..100: raises how far navy ships spot the player. */
  notoriety = 0;
  /** Ammo the player owns (the game sets this from the save). */
  unlockedAmmo: AmmoId[] = ['round', 'chain', 'grape', 'fire'];
  readonly fleet: FleetSettings = { enabled: false, max: 4, level: 1, minDist: 550, maxDist: 900, despawn: 1500, mix: { navy: 3, merchant: 2, pirate: 2 } };
  /** The player's hull mends itself out of combat (2% a second after 6 s without a hit). */
  regen = true;
  /** Optional screen effects (the post-processing pipeline). */
  post: { flash(color: THREE.Color | number, amount: number): void } | null = null;
  /** Map marker kind for the player's ship: the game sets 'ship' while the captain is ashore. */
  playerMarker: 'player' | 'ship' = 'player';
  /** The enemy the player's guns are laid on (nearest hostile ship or fort in range, kept while it stays valid). */
  lock: Foe | null = null;

  onSunk?: (ship: Ship) => void;
  /** A ship starts going down; `byPlayer` = the player's side did most of it (pay prize money only then). */
  onSinking?: (ship: Ship, byPlayer: boolean) => void;
  /** A ship strikes her colours (can be boarded with F). */
  onSurrender?: (ship: Ship) => void;
  onLoot?: (kind: LootKind, amount: number) => void;
  onBoardable?: (ship: Ship) => void;
  /** The boarding scene ended with the flash: start the deck fight here. The ships stay lashed until `endBoarding()`. */
  onBoarded?: (ship: Ship, info: BoardingInfo) => void;
  onPlayerDamaged?: (amount: number) => void;
  onPlayerSunk?: () => void;
  /** A fort battery's walls gave way (pay for it like a sinking; `byPlayer` = the player's side did it). */
  onFortDestroyed?: (fort: Fort, byPlayer: boolean) => void;
  /** A rival captain is beaten (struck or going down). */
  onBossDefeated?: (ship: Ship) => void;
  /**
   * A hurdle at sea: 'reef' (shoals ahead, or scraping), 'fort' (in range of its guns), 'rival' (a captain hunts you).
   * Left unset, the naval system shows it on hud.hazard for a few seconds itself.
   */
  onHazard?: (kind: HazardKind, text: string) => void;

  private readonly ais = new Map<Ship, ShipAI>();
  private controls = true;
  private aiming: Side | null = null;
  private hudT = 0;
  private boardable: Ship | null = null;
  private readonly rng = new Rng('naval');
  private fleetT = 0;
  private readonly picked: { kind: LootKind; amount: number; pos: THREE.Vector3 }[] = [];
  private readonly offCommands: () => void;
  private readonly seen = new WeakMap<Ship, 'sinking' | 'struck'>();
  private lastLevel = -1;
  private sinceHit = 99;
  private lockT = 0;
  private boomT = 0;
  private hitId = 1;
  private allyCount = 0;
  private controlsBeforeBoard = true;
  private lookoutT = 0;
  private shoalT = 0;
  private scrapeT = 0;
  private hazardClear: ReturnType<typeof setTimeout> | null = null;
  private readonly warned = new WeakSet<object>();
  private bossHud = false;

  constructor(readonly ctx: NavalOptions) {
    this.camera = new ShipCamera(ctx.engine, ctx.ocean);
    this.camera.others = this.ships;
    this.camera.onCinematic = (on) => hud.set({ cinematic: on });
    this.gunnery = new Gunnery(ctx, () => this.ships);
    this.gunnery.onHit = (h) => this.onHitShip(h);
    this.gunnery.onShot = (s) => this.onShot(s);
    this.loot = new LootField(ctx.engine.scene, ctx.ocean);
    this.muskets = new Muskets(ctx);
    this.muskets.onHit = (t, s, pos, dmg) => this.onMusketHit(t, s, pos, dmg);
    this.feedback = new HitFeedback(ctx.engine.scene, ctx.engine.camera);
    this.boarding = new Boarding(ctx);
    this.boarding.flash = () => {
      this.post?.flash(WHITE, 0.85);
      this.ctx.audio.play('sword_clash', { volume: 1 });
    };
    this.boarding.done = (info) => {
      this.setControlsEnabled(this.controlsBeforeBoard);
      this.onBoarded?.(info.ship, info);
    };
    // Middle mouse fires the bow chasers (the same action as F).
    ctx.engine.input.bind('Mouse1', ['board']);
    this.offCommands = commands.on((c) => {
      if (c.type === 'selectAmmo' && this.player && this.unlockedAmmo.includes(c.ammo)) this.player.ammo = c.ammo;
    });
  }

  spawnPlayer(cls: ShipClass, pos: THREE.Vector3, heading: number, upgrades?: Upgrades) {
    if (this.player) this.remove(this.player);
    const s = new Ship(cls, 'player', pos, heading, this.ctx, upgrades);
    s.name = hud.get().ship.name || 'Sea Wren';
    s.anchored = false;
    s.arcade = true;
    s.damageTakenMul = PLAYER_TAKES;
    // The player's guns reload fast (arcade): about 2.5 s on the sloop.
    s.baseReload *= 0.5;
    this.ships.push(s);
    this.player = s;
    this.lastLevel = -1;
    this.camera.target = s;
    this.camera.topSpeed = s.spec.speed * s.speedMul * 1.5 * 1.15;
    this.camera.enable();
    this.gunnery.listener = s;
    for (const ai of this.ais.values()) if (ai.ship.faction === 'player') ai.leader = s;
    return s;
  }

  spawn(cls: ShipClass, faction: Exclude<Faction, 'player'>, pos: THREE.Vector3, heading: number, level = 1) {
    const s = new Ship(cls, faction, pos, heading, this.ctx, {}, clamp(level, 1, 5));
    this.ships.push(s);
    this.ais.set(s, new ShipAI(s, pos.clone(), this.ctx, this.gunnery));
    return s;
  }

  /**
   * A ship of the player's own fleet: follows the player in formation and fights whatever the player's guns are laid
   * on (or whatever comes near). Placed in its formation slot when `pos` is left out.
   */
  spawnAlly(cls: ShipClass, pos?: THREE.Vector3, level = 2, name?: string) {
    const p = this.player;
    const slot = SLOTS[this.allyCount % SLOTS.length];
    this.allyCount++;
    const h = p?.heading ?? 0;
    if (!pos) {
      const c = Math.cos(h), n = Math.sin(h);
      const bx = p?.position.x ?? 0, bz = p?.position.z ?? 0;
      pos = new THREE.Vector3(bx + slot[0] * c + slot[1] * n, 0, bz - slot[0] * n + slot[1] * c);
    }
    const s = new Ship(cls, 'player', pos, h, this.ctx, {}, clamp(level, 1, 5));
    s.name = name ?? ALLY_NAMES[(this.allyCount - 1) % ALLY_NAMES.length];
    // Allies must keep up with the (arcade) player, but never outrun her.
    s.speedMul *= 1.35;
    s.damageTakenMul = ALLY_TAKES;
    this.ships.push(s);
    const ai = new ShipAI(s, pos.clone(), this.ctx, this.gunnery);
    ai.leader = p;
    ai.slot.set(slot[0], 0, slot[1]);
    this.ais.set(s, ai);
    return s;
  }

  /**
   * A battle already raging between the Armada and rival pirates round `center`: the two lines sail at each other,
   * about 200 m apart, and open fire within seconds. Pirates leave the player alone unless hit (`truce`).
   */
  spawnBattle(center: THREE.Vector3, o: BattleOptions) {
    const lvl = clamp(o.level ?? 2, 1, 5);
    const navyCls: ShipClass[] = lvl >= 4 ? ['frigate', 'manowar', 'frigate'] : lvl >= 2 ? ['brigantine', 'frigate', 'brigantine'] : ['sloop', 'brigantine'];
    const pirCls: ShipClass[] = ['brigantine', 'sloop', 'frigate', 'sloop'];
    const a = this.rng.next() * Math.PI * 2;
    const ax = Math.sin(a), az = Math.cos(a); // the line between the fleets
    const navy: Ship[] = [], pirates: Ship[] = [];
    const place = (i: number, n: number, sgn: number) => {
      const along = (i - (n - 1) / 2) * 75;
      return new THREE.Vector3(center.x + ax * sgn * 110 + az * along, 0, center.z + az * sgn * 110 - ax * along);
    };
    for (let i = 0; i < o.navy; i++) {
      // Each line sails past the other, broadside-on, on opposite courses.
      const s = this.spawn(navyCls[i % navyCls.length], 'navy', place(i, o.navy, 1), a + Math.PI / 2 + 0.35, lvl);
      navy.push(s);
    }
    for (let i = 0; i < o.pirates; i++) {
      const s = this.spawn(pirCls[i % pirCls.length], 'pirate', place(i, o.pirates, -1), a - Math.PI / 2 - 0.35, Math.max(1, lvl - 1));
      s.truce = o.truce ?? true;
      pirates.push(s);
    }
    for (const s of [...navy, ...pirates]) {
      const ai = this.ais.get(s)!;
      ai.alert = 450;
      s.sailLevel = 3;
    }
    const b = new Battle(center.clone(), navy, pirates);
    this.battles.push(b);
    b.on((e) => { if (e.type === 'end') this.battles.splice(this.battles.indexOf(b), 1); });
    return b;
  }

  /**
   * A fort battery on a coast at `pos` (its base sits on the ground there), `guns` guns facing `facing` (yaw, towards
   * the sea). It fires at the player's side within ~420 m and can be shot down (onFortDestroyed).
   */
  spawnFort(pos: THREE.Vector3, guns = 5, level = 2, facing?: number) {
    let face = facing;
    if (face === undefined) {
      // Face the deepest water nearby.
      let best = -Infinity;
      for (let i = 0; i < 16; i++) {
        const a = (i / 16) * Math.PI * 2;
        const d = this.ctx.islands.depthAt(pos.x + Math.sin(a) * 200, pos.z + Math.cos(a) * 200);
        if (d > best) { best = d; face = a; }
      }
    }
    const f = new Fort(this.ctx, this.gunnery, pos, clamp(Math.round(guns), 1, 12), clamp(level, 1, 5), face ?? 0);
    f.onDestroyed = (ft) => {
      const byPlayer = ft.playerCredit > ft.maxHull * 0.25 || ft.lastAttacker?.faction === 'player';
      const p = this.player;
      if (p && ft.position.distanceTo(p.position) < 700) {
        this.feedback.number(_v.copy(ft.position).setY(ft.position.y + 12), 'SILENCED!', 'word');
        if (byPlayer) this.ctx.audio.play('crowd_cheer', { pos: p.position, volume: 0.8 });
      }
      this.onFortDestroyed?.(ft, byPlayer);
    };
    this.forts.push(f);
    this.gunnery.targets.push(f);
    return f;
  }

  /** Take a fort away (scene change). */
  removeFort(f: Fort) {
    const i = this.forts.indexOf(f);
    if (i >= 0) this.forts.splice(i, 1);
    const j = this.gunnery.targets.indexOf(f);
    if (j >= 0) this.gunnery.targets.splice(j, 1);
    if (this.lock === f) this.lock = null;
    f.dispose();
  }

  /**
   * A rival captain: a named ship with twice the hull, faster and better handled than her class, deadly aim, a name
   * tag over her mastheads and the boss bar (hud.boss) while near. Strikes only when nearly sunk. onBossDefeated.
   */
  spawnBoss(cls: ShipClass, pos: THREE.Vector3, name: string, level = 4, faction: 'pirate' | 'navy' = 'pirate') {
    const s = this.spawn(cls, faction, pos, Math.atan2(-pos.x, -pos.z), clamp(level, 1, 5));
    s.boss = true;
    s.name = name;
    s.maxHull = s.hull = Math.round(s.maxHull * 2.2);
    s.speedMul *= 1.22;
    s.turnMul *= 1.3;
    s.damageMul *= 1.25;
    s.baseReload *= 0.8;
    s.maxCrew = s.crew = Math.round(s.maxCrew * 1.5);
    const ai = this.ais.get(s)!;
    ai.nerve = 0.07;
    ai.alert = 650;
    this.feedback.tag(s, name);
    return s;
  }

  remove(ship: Ship) {
    const i = this.ships.indexOf(ship);
    if (i >= 0) this.ships.splice(i, 1);
    this.ais.delete(ship);
    this.muskets.forget(ship);
    if (this.player === ship) { this.player = null; this.camera.target = null; this.gunnery.listener = null; }
    if (this.boardable === ship) this.boardable = null;
    if (this.lock === ship) this.lock = null;
    if (this.boarding.target === ship || this.boarding.player === ship) this.boarding.release();
    this.feedback.tag(ship, null);
    ship.dispose();
  }

  setControlsEnabled(on: boolean) {
    this.controls = on;
    if (this.player) this.player.controlsEnabled = on;
    if (!on) { this.aiming = null; this.gunnery.hideArc(); this.camera.aimSide = 0; }
  }

  /** Let a boarded ship go (after the deck fight); the player can sail on. */
  endBoarding() { this.boarding.release(); }

  /** Fire a broadside from any ship (robot tests, scripted events). Elevation defaults to the camera's for the player. */
  fire(ship: Ship, side: Side, elevation?: number) {
    const mine = ship === this.player;
    const ok = this.gunnery.fireBroadside(ship, side, elevation ?? (mine ? this.camera.aimElevation : 0.05), mine && elevation === undefined ? this.camera.aimTrain : 0);
    if (ok && mine) this.afterBroadside(ship, side, null);
    return ok;
  }

  /** Put a captain on alert: she spots enemies from `range` metres further off (an operation's fleet, an ambush). */
  alarm(ship: Ship, range = 700) { const ai = this.ais.get(ship); if (ai) ai.alert = Math.max(ai.alert, range); }

  /** The AI state of a ship (debug, HUD). */
  aiState(ship: Ship) { return this.ais.get(ship)?.state ?? null; }

  /** Which side of `p` a point lies on. */
  private sideOf(p: Ship, pos: THREE.Vector3): Side {
    const port = _fp.set(1, 0, 0).applyQuaternion(p.quaternion);
    return (pos.x - p.position.x) * port.x + (pos.z - p.position.z) * port.z > 0 ? 'left' : 'right';
  }

  /** The side of the ship the camera is looking towards. */
  private lookSide(p: Ship): Side {
    const port = _fp.set(1, 0, 0).applyQuaternion(p.quaternion);
    const y = this.camera.yaw;
    return Math.sin(y) * port.x + Math.cos(y) * port.z > 0 ? 'left' : 'right';
  }

  /** Keep the lock on the nearest hostile ship in gun range (sticky: a new one must be clearly nearer). */
  private updateLock(p: Ship) {
    const cur = this.lock;
    const ok = (s: Ship) => s !== p && s.alive && !s.surrendered && !s.boarded && hostile(p, s) && s.position.distanceTo(p.position) < LOCK_RANGE;
    const okFort = (f: Fort) => f.alive && f.position.distanceTo(p.position) < LOCK_RANGE;
    let best: Foe | null = cur && (cur instanceof Ship ? ok(cur) : okFort(cur)) ? cur : null;
    let bd = best ? best.position.distanceTo(p.position) - 60 : Infinity;
    for (const s of this.ships) {
      if (s === best || !ok(s)) continue;
      const d = s.position.distanceTo(p.position);
      if (d < bd) { bd = d; best = s; }
    }
    for (const f of this.forts) {
      if (f === best || !okFort(f)) continue;
      const d = f.position.distanceTo(p.position) + 40; // ships first, at equal range
      if (d < bd) { bd = d; best = f; }
    }
    this.lock = best;
  }

  /** Fire one side with the guns laid on the lock (if it's on that side), leading it. */
  private fireAuto(p: Ship, side: Side) {
    const t = this.lock;
    if (t && this.sideOf(p, t.position) === side) {
      const dist = t.position.distanceTo(p.position);
      const tt = dist / (MUZZLE_SPEED * 0.9);
      t.velocity(_v).sub(p.velocity(_fp)).multiplyScalar(tt).add(t.position);
      const d = Math.hypot(_v.x - p.position.x, _v.z - p.position.z);
      const elev = this.gunnery.elevationFor(d, t instanceof Ship ? 1 : t.position.y + t.aimHeight * 0.6) ?? 0.25;
      const beam = side === 'left' ? Math.PI / 2 : -Math.PI / 2;
      const bearing = p.bearingTo(_v);
      const train = (bearing - beam) * (side === 'left' ? -1 : 1);
      if (this.gunnery.fireBroadside(p, side, elev, train, t, 1)) this.afterBroadside(p, side, t);
      return;
    }
    if (this.gunnery.fireBroadside(p, side, this.camera.aimElevation, 0)) this.afterBroadside(p, side, null);
  }

  /** The weight of a broadside: boom, shake, flash, rumble, and the broadside cam. */
  private afterBroadside(p: Ship, side: Side, target: Foe | null) {
    const { vfx, audio, engine } = this.ctx;
    vfx.shake?.(0.42);
    engine.input.rumble(0.7, 300);
    this.post?.flash(0xffc070, 0.12);
    if (this.boomT <= 0) {
      // A deep boom under the ripple of single guns.
      audio.play('explosion', { pos: p.position, volume: 0.45, rate: 0.7 });
      this.boomT = 0.5;
    }
    if (target) this.camera.broadside(p, side, target);
  }

  fixed(dt: number) {
    const p = this.player;
    this.boomT -= dt;
    this.sinceHit += dt;
    if (p && p.alive) {
      this.lockT -= dt;
      if (this.lockT <= 0) { this.lockT = 0.25; this.updateLock(p); }
      if (!this.boarding.playing) this.playerControls(dt, p);
      else p.rudder = 0;
      if (this.regen && this.sinceHit > 6 && p.hull < p.maxHull) p.hull = Math.min(p.maxHull, p.hull + p.maxHull * 0.02 * dt);
    }
    for (const s of this.ships) s.fixed(dt);
    for (const ai of this.ais.values()) {
      if (ai.leader && ai.leader !== p) ai.leader = p;
      if (ai.leader) ai.focus = this.lock instanceof Ship ? this.lock : null;
      ai.fixed(dt, p, this.notoriety, this.ships);
    }
    this.gunnery.fixed(dt);
    for (const f of this.forts) f.fixed(dt, this.ships);
    this.muskets.fixed(dt, this.ships);
    this.boarding.fixed(dt);
    this.loot.fixed(dt);
    for (const b of this.battles.slice()) b.tick();
    this.watchShips(p);
    // Sunk ships leave loot and go away.
    for (let i = this.ships.length - 1; i >= 0; i--) {
      const s = this.ships[i];
      if (!s.sunk) continue;
      if (s !== p) this.loot.spill(s.position, 2 + Math.round(s.spec.length / 10), s.level);
      this.onSunk?.(s);
      if (s === p) this.onPlayerSunk?.();
      this.remove(s);
    }
    if (p && p.alive) {
      this.picked.length = 0;
      this.loot.collect(p.position, p.design.B * 0.5 + 4, this.picked);
      for (const l of this.picked) {
        this.onLoot?.(l.kind, l.amount);
        this.ctx.vfx.emit('coins', l.pos.setY(0.6));
        this.ctx.audio.play('coins', { pos: l.pos });
      }
      this.checkBoarding(p);
      this.lookout(dt, p);
    }
    if (this.fleet.enabled) this.runFleet(dt);
  }

  /** Ships that just started sinking or struck: events, the glamour shot, words over the ship. */
  private watchShips(p: Ship | null) {
    for (const s of this.ships) {
      if (s === p) continue;
      const was = this.seen.get(s);
      const near = p ? s.position.distanceTo(p.position) < 500 : false;
      if (was !== 'sinking' && s.sinking) {
        this.seen.set(s, 'sinking');
        const byPlayer = s.faction !== 'player' && (s.lastAttacker?.faction === 'player' || s.playerCredit > s.maxHull * 0.25);
        if (near) {
          this.feedback.number(_v.copy(s.position).setY(s.design.L * 0.35), s.faction === 'player' ? 'LOST' : 'SUNK!', 'word');
          if (byPlayer) { this.camera.glamour(s, p); this.ctx.audio.play('crowd_cheer', { pos: p!.position, volume: 0.8 }); }
        }
        this.onSinking?.(s, byPlayer);
        if (s.boss && was !== 'struck') this.onBossDefeated?.(s);
      } else if (!was && s.surrendered) {
        this.seen.set(s, 'struck');
        if (near && s.faction !== 'player') {
          this.feedback.number(_v.copy(s.position).setY(s.design.L * 0.35), 'STRUCK!', 'word');
          if (hostile(p!, s)) hud.toast(`The ${s.name} strikes her colours! Come alongside and press F to board`, 'story', 4500);
        }
        this.onSurrender?.(s);
        if (s.boss) this.onBossDefeated?.(s);
      }
    }
  }

  private playerControls(dt: number, p: Ship) {
    const input = this.ctx.engine.input;
    if (!this.controls) { p.rudder = 0; return; }
    p.rudder = input.axis.move.x;
    // Someone else (the game flow) set the sails: follow it.
    if (p.sailLevel !== this.lastLevel) p.throttle = p.sailLevel / 3;
    // Throttle: hold W to raise the sails fast, S to take them in.
    const my = input.axis.move.y;
    let th = p.throttle;
    if (my > 0.3) th += dt * 1.6 * my;
    if (my < -0.3) th += dt * 1.6 * my;
    if (input.consume('sailUp')) th = Math.floor(th * 3 + 1.01) / 3;
    if (input.consume('sailDown')) th = Math.ceil(th * 3 - 1.01) / 3;
    th = clamp(th, 0, 1);
    if (th > p.throttle && p.anchored) p.anchored = false;
    const lvl = Math.ceil(th * 3 - 0.01) as 0 | 1 | 2 | 3;
    if (lvl !== p.sailLevel) this.ctx.audio.play('sail_flap', { pos: p.position, volume: 0.6 });
    p.throttle = th;
    p.sailLevel = lvl;
    this.lastLevel = lvl;
    if (input.consume('anchor')) {
      p.anchored = !p.anchored;
      if (p.anchored) { p.sailLevel = 0; p.throttle = 0; this.lastLevel = 0; }
      this.ctx.audio.play('anchor_drop', { pos: p.position });
    }
    if (input.consume('ammoNext')) {
      const owned = AMMO_ORDER.filter((a) => this.unlockedAmmo.includes(a));
      p.ammo = owned[(owned.indexOf(p.ammo) + 1) % owned.length] ?? 'round';
      hud.toast(AMMO[p.ammo].name, 'info', 1500);
    }
    if (input.consume('camera')) {
      if (this.camera.inShot) this.camera.skip();
      else {
        this.camera.cinematic = !this.camera.cinematic;
        hud.toast(this.camera.cinematic ? 'Cinematic camera on' : 'Cinematic camera off', 'info', 1500);
      }
    }
    // Easy gunnery: Q / E (or the touch cannons) fire that side at once; the click fires the side the locked enemy is
    // on (or the side the camera faces). The guns lay themselves on the locked enemy, leading it.
    if (input.consume('fireLeft')) this.fireAuto(p, 'left');
    if (input.consume('fireRight')) this.fireAuto(p, 'right');
    if (input.consume('fire')) this.fireAuto(p, this.lock ? this.sideOf(p, this.lock.position) : this.lookSide(p));
    this.aiming = input.down('aim') ? this.lookSide(p) : null;
    // F / middle mouse: board a beaten ship alongside, else the bow chasers. A game prompt (go ashore, dock) wins.
    if (input.wasPressed('board')) {
      if (this.boardable) {
        input.consume('board');
        this.startBoarding(p, this.boardable);
      } else if (!hud.get().prompt) {
        input.consume('board');
        const t = this.lock && Math.abs(p.bearingTo(this.lock.position)) < 0.7 ? this.lock : null;
        if (this.gunnery.fireChaser(p, t, t ? 1 : 0)) {
          this.ctx.vfx.shake?.(0.2);
          this.ctx.engine.input.rumble(0.4, 150);
        }
      }
    }
  }

  /** Hurdles: the lookout calls shoals under the bow, the ship scrapes a reef, fort guns and rival captains. */
  private lookout(dt: number, p: Ship) {
    this.shoalT -= dt;
    this.scrapeT -= dt;
    if (p.aground && Math.abs(p.speed) > 1 && this.scrapeT <= 0) {
      this.scrapeT = 4;
      this.hazard('reef', 'Aground on the reef! Hard over and get off her');
    }
    this.lookoutT -= dt;
    if (this.lookoutT > 0) return;
    this.lookoutT = 0.3;
    const { islands } = this.ctx;
    if (this.shoalT <= 0 && p.speed > 3 && !p.aground) {
      // Sample a fan ahead of the bow out to 60 m.
      let shoal = false;
      for (let r = 15; r <= 60 && !shoal; r += 9) {
        for (const off of [-0.25, 0, 0.25]) {
          const a = p.heading + off;
          if (islands.depthAt(p.position.x + Math.sin(a) * r, p.position.z + Math.cos(a) * r) < 4) { shoal = true; break; }
        }
      }
      if (shoal) {
        this.shoalT = 8;
        this.ctx.audio.play('ship_bell', { pos: p.position, volume: 0.9 });
        this.hazard('reef', 'Shoals ahead! Bear away!');
      }
    }
    for (const f of this.forts) {
      if (!f.alive || this.warned.has(f)) continue;
      if (f.position.distanceTo(p.position) < FORT_RANGE + 60) { this.warned.add(f); this.hazard('fort', `${f.name}: her guns can reach you!`); }
    }
    let boss: Ship | null = null;
    for (const s of this.ships) {
      if (!s.boss || !s.alive || s.surrendered) continue;
      const d = s.position.distanceTo(p.position);
      if (d < 700) boss = s;
      if (d < 600 && !this.warned.has(s)) { this.warned.add(s); this.hazard('rival', `${s.name} is hunting you!`); this.ctx.audio.play('drum_alert'); }
    }
    if (boss) { hud.set({ boss: { name: boss.name, hp: Math.round(boss.hull), maxHp: boss.maxHull } }); this.bossHud = true; }
    else if (this.bossHud) { hud.set({ boss: null }); this.bossHud = false; }
  }

  private hazard(kind: HazardKind, text: string) {
    if (this.onHazard) { this.onHazard(kind, text); return; }
    hud.set({ hazard: { kind, text } });
    if (this.hazardClear) clearTimeout(this.hazardClear);
    this.hazardClear = setTimeout(() => { if (hud.get().hazard?.text === text) hud.set({ hazard: null }); }, 3500);
  }

  private startBoarding(p: Ship, s: Ship) {
    this.boardable = null;
    this.controlsBeforeBoard = this.controls;
    this.setControlsEnabled(false);
    this.boarding.start(p, s);
    this.lastLevel = 0;
    this.camera.boarding(p, s, 2.9);
  }

  private checkBoarding(p: Ship) {
    let best: Ship | null = null, bestD = Infinity;
    if (!this.boarding.target) {
      for (const s of this.ships) {
        if (s === p || s.boarded || !s.alive || s.faction === 'player') continue;
        // Struck ships, or any enemy shot to pieces, can be boarded from close alongside at low speed.
        if (!s.surrendered && !(hostile(p, s) && s.hull < s.maxHull * 0.3)) continue;
        const d = s.position.distanceTo(p.position) - (s.design.B + p.design.B) * 0.5;
        if (d < 60 && Math.abs(p.speed) < 10 && d < bestD) { best = s; bestD = d; }
      }
    }
    if (best !== this.boardable) {
      this.boardable = best;
      if (best) this.onBoardable?.(best);
    }
  }

  private onShot(s: ShotInfo) {
    if (s.ship !== this.player) return;
    this.camera.kick(s.pos, s.chaser ? 0.6 : 0.35);
  }

  private onHitShip(h: HitInfo) {
    const p = this.player;
    if (h.target === p && h.damage > 0) {
      this.sinceHit = 0;
      this.onPlayerDamaged?.(h.damage);
      this.ctx.vfx.shake?.(0.3);
      this.feedback.number(h.point, `-${Math.max(1, Math.round(h.damage))}`, 'taken');
    }
    if (h.target.faction === 'player' && h.target !== p) this.sinceHit = Math.min(this.sinceHit, 3);
    if (h.shooter === p && h.damage > 0) {
      this.ctx.engine.input.rumble(0.3, 80);
      this.feedback.number(h.point, h.crit ? `${Math.round(h.damage)}!` : `${Math.max(1, Math.round(h.damage))}`, h.crit ? 'crit' : 'dealt');
      if (h.target === this.lock) this.feedback.pulse();
      if (h.crit) this.ctx.audio.play('explosion', { pos: h.point, volume: 0.6 });
      hud.set({ hitMarker: { id: this.hitId++, damage: Math.round(h.damage), crit: h.crit, kill: h.target instanceof Ship ? h.target.hull <= 0 : !h.target.alive } });
    }
  }

  private onMusketHit(t: Ship, s: Ship, pos: THREE.Vector3, dmg: number) {
    if (t === this.player) this.sinceHit = 0;
    if (s === this.player && dmg >= 2) this.feedback.number(pos, `${Math.round(dmg)}`, 'dealt');
  }

  private runFleet(dt: number) {
    this.fleetT -= dt;
    const p = this.player;
    if (this.fleetT > 0 || !p) return;
    this.fleetT = 2;
    const f = this.fleet;
    for (const s of this.ships.slice()) {
      if (s === p || s.faction === 'player') continue;
      const d = s.position.distanceTo(p.position);
      const ai = this.ais.get(s);
      if (d > f.despawn && ai?.state !== 'engage') this.remove(s);
    }
    const count = this.ships.filter((s) => s.faction !== 'player' && s.alive).length;
    if (count >= f.max) return;
    const a = this.rng.next() * Math.PI * 2, r = this.rng.range(f.minDist, f.maxDist);
    const pos = _v.set(p.position.x + Math.sin(a) * r, 0, p.position.z + Math.cos(a) * r);
    if (this.ctx.islands.depthAt(pos.x, pos.z) < 15) return;
    const entries = Object.entries(f.mix) as [Exclude<Faction, 'player'>, number][];
    const total = entries.reduce((s, [, w]) => s + w, 0);
    let pick = this.rng.next() * total, faction: Exclude<Faction, 'player'> = 'navy';
    for (const [k, w] of entries) { if (pick < w) { faction = k; break; } pick -= w; }
    const lv = f.level;
    const classes: ShipClass[] = faction === 'merchant' ? ['brigantine', 'galleon'] : faction === 'pirate' ? ['sloop', 'brigantine', 'frigate']
      : lv >= 4 ? ['frigate', 'manowar', 'galleon'] : lv >= 2 ? ['brigantine', 'frigate'] : ['sloop', 'brigantine'];
    this.spawn(this.rng.pick(classes), faction, pos.clone(), this.rng.next() * Math.PI * 2, lv);
  }

  update(dt: number, alpha: number) {
    const { env } = this.ctx;
    _c.copy(env.sun.color).multiplyScalar(env.sun.intensity / 3);
    updateShipLighting(env.sunDir, _c, env.daylight);
    for (const s of this.ships) s.update(dt, alpha);
    this.gunnery.update(dt, alpha);
    this.loot.update(dt);
    this.boarding.update();
    const p = this.player;
    this.camera.foe = this.lock;
    this.camera.aimSide = this.aiming === 'left' ? 1 : this.aiming === 'right' ? -1 : 0;
    this.camera.update(dt);
    // The arc: while aiming (right mouse) the side the camera faces; otherwise the loaded side facing the lock.
    const lock = this.lock;
    const lockSide = p && lock ? this.sideOf(p, lock.position) : null;
    const ready = !!(p && lockSide && p.reload[lockSide] <= 0);
    if (p && p.alive && this.aiming) this.gunnery.showArc(p, this.aiming, this.camera.aimElevation, this.camera.aimTrain);
    else if (p && p.alive && lock && lockSide && ready && this.controls && !this.camera.inShot) this.showLockArc(p, lock, lockSide);
    else this.gunnery.hideArc();
    this.feedback.lock(this.controls && p?.alive ? lock : null, lock instanceof Ship ? lock.design.L : lock ? lock.radius * 2 : 0, ready);
    this.feedback.update(dt);
    this.hudT -= dt;
    if (this.hudT <= 0) { this.hudT = 0.1; this.pushHud(); }
  }

  private showLockArc(p: Ship, t: Foe, side: Side) {
    const dist = t.position.distanceTo(p.position);
    const elev = this.gunnery.elevationFor(dist, t instanceof Ship ? 1 : t.position.y + t.aimHeight * 0.6) ?? 0.25;
    const beam = side === 'left' ? Math.PI / 2 : -Math.PI / 2;
    const train = (p.bearingTo(t.position) - beam) * (side === 'left' ? -1 : 1);
    this.gunnery.showArc(p, side, elev, train);
  }

  private pushHud() {
    const p = this.player;
    const { env } = this.ctx;
    if (p) {
      hud.patch('ship', {
        name: p.name, hull: Math.round(p.hull), maxHull: p.maxHull, sails: p.sails, sailLevel: p.sailLevel,
        speedKnots: Math.round(Math.abs(p.speed) * 1.944 * 10) / 10, heading: p.heading,
        leftReady: p.reload.left > 0 ? 1 - p.reload.left / p.reloadTime : 1, rightReady: p.reload.right > 0 ? 1 - p.reload.right / p.reloadTime : 1,
        chaserReady: p.reload.bow > 0 ? 1 - p.reload.bow / 2.2 : 1, throttle: p.throttle,
        ammo: p.ammo, crew: Math.round(p.crew), maxCrew: p.maxCrew, onFire: p.fires.length > 0, anchored: p.anchored,
      });
    }
    const t = this.lock;
    hud.set({
      shipTarget: p && t ? {
        name: t.name, cls: t instanceof Ship ? t.cls : 'fort', faction: t.faction, hull: Math.round(t.hull), maxHull: t.maxHull, dist: Math.round(t.position.distanceTo(p.position)),
        side: Math.abs(p.bearingTo(t.position)) < 0.7 ? 'ahead' : this.sideOf(p, t.position), ready: p.reload[this.sideOf(p, t.position)] <= 0,
      } : null,
    });
    const keep = hud.get().markers.filter((m) => !m.id.startsWith(MARKER));
    const mine: MapMarker[] = this.ships.filter((s) => !s.sunk).map((s) => ({
      id: `${MARKER}${s.id}`, kind: s === p ? this.playerMarker : s.faction === 'merchant' ? 'merchant' : s.faction === 'player' ? 'ship' : 'enemyShip',
      x: s.position.x, z: s.position.z, heading: s.heading, label: s === p ? p.name : s.faction === 'player' ? s.name : SHIPS[s.cls].name,
    }));
    hud.set({
      markers: [...keep, ...mine],
      wind: { dir: Math.atan2(env.windDir.x, env.windDir.y), speed: env.windSpeed },
      compass: this.camera.enabled ? this.camera.yaw : hud.get().compass,
      aiming: this.aiming !== null,
      prompt: this.boardable ? { text: 'Board', action: 'board' } : hud.get().prompt?.text === 'Board' ? null : hud.get().prompt,
    });
    if (p) this.ctx.audio.setAmbience({ ship: clamp(Math.abs(p.speed) / 10, 0.15, 1) });
  }

  dispose() {
    this.offCommands();
    for (const s of this.ships.slice()) this.remove(s);
    this.gunnery.dispose();
    this.loot.dispose();
    this.feedback.dispose();
    this.boarding.dispose();
    hud.set({ markers: hud.get().markers.filter((m) => !m.id.startsWith(MARKER)), shipTarget: null });
  }
}
