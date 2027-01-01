/**
 * The naval system: every ship at sea, the player's controls, gunnery, enemy captains, loot, boarding, the ship camera
 * and the HUD. One Tickable; add it to the engine.
 *
 *   const naval = engine.add(new Naval({ engine, env, ocean, vfx, audio, islands }));
 *   naval.spawnPlayer('sloop', pos, heading, upgrades);
 *   naval.spawn('frigate', 'navy', pos, heading, level);
 *   naval.onSunk = (ship) => ...   // also onLoot, onBoardable, onBoarded, onPlayerDamaged, onPlayerSunk
 *
 * Player controls (engine.input actions): move.x = rudder; move.y (W/S) or sailUp/sailDown = sail level; anchor toggles;
 * hold fireLeft / fireRight to aim that broadside (arc preview, elevation from the camera pitch), release to fire;
 * ammoNext cycles ammo; board boards a surrendered ship alongside.
 */
import * as THREE from 'three/webgpu';
import type { Faction, Tickable } from '../core/types';
import { clamp, Rng } from '../core/math';
import { AMMO, SHIPS, type AmmoId, type LootKind, type ShipClass } from '../story/data';
import { commands, hud, type MapMarker } from '../ui-bridge/store';
import { ShipAI } from './ai';
import { Gunnery, type HitInfo } from './gunnery';
import { LootField } from './loot';
import { updateShipLighting } from './materials';
import { Ship, type NavalContext, type Side, type Upgrades } from './ship';
import { ShipCamera } from './shipCamera';

export type NavalOptions = NavalContext;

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
const _v = new THREE.Vector3();
const _fp = new THREE.Vector3();
const _c = new THREE.Color();

export class Naval implements Tickable {
  /** How the player's ship shows on the map: 'ship' while the captain is ashore (his own marker is the player then). */
  playerMarker: 'player' | 'ship' = 'player';
  readonly ships: Ship[] = [];
  player: Ship | null = null;
  readonly camera: ShipCamera;
  readonly gunnery: Gunnery;
  readonly loot: LootField;
  /** 0..100: raises how far navy ships spot the player. */
  notoriety = 0;
  /** Ammo the player owns (the game sets this from the save). */
  unlockedAmmo: AmmoId[] = ['round', 'chain', 'grape', 'fire'];
  readonly fleet: FleetSettings = { enabled: false, max: 4, level: 1, minDist: 550, maxDist: 900, despawn: 1500, mix: { navy: 3, merchant: 2, pirate: 2 } };

  onSunk?: (ship: Ship) => void;
  onLoot?: (kind: LootKind, amount: number) => void;
  onBoardable?: (ship: Ship) => void;
  onBoarded?: (ship: Ship) => void;
  onPlayerDamaged?: (amount: number) => void;
  onPlayerSunk?: () => void;

  private readonly ais = new Map<Ship, ShipAI>();
  private controls = true;
  private aiming: Side | null = null;
  private lastMoveY = 0;
  private hudT = 0;
  private boardable: Ship | null = null;
  private readonly rng = new Rng('naval');
  private fleetT = 0;
  private readonly picked: { kind: LootKind; amount: number; pos: THREE.Vector3 }[] = [];
  private readonly offCommands: () => void;

  constructor(readonly ctx: NavalOptions) {
    this.camera = new ShipCamera(ctx.engine, ctx.ocean);
    this.gunnery = new Gunnery(ctx, () => this.ships);
    this.gunnery.onHit = (h) => this.onHitShip(h);
    this.loot = new LootField(ctx.engine.scene, ctx.ocean);
    this.offCommands = commands.on((c) => {
      if (c.type === 'selectAmmo' && this.player && this.unlockedAmmo.includes(c.ammo)) this.player.ammo = c.ammo;
    });
  }

  spawnPlayer(cls: ShipClass, pos: THREE.Vector3, heading: number, upgrades?: Upgrades) {
    if (this.player) this.remove(this.player);
    const s = new Ship(cls, 'player', pos, heading, this.ctx, upgrades);
    s.name = hud.get().ship.name || 'Sea Wren';
    s.anchored = false;
    this.ships.push(s);
    this.player = s;
    this.camera.target = s;
    this.camera.enable();
    return s;
  }

  /** `opts.ai: false` leaves the ship without a captain (co-op: a guest's copy of a ship the host sails). */
  spawn(cls: ShipClass, faction: Exclude<Faction, 'player'>, pos: THREE.Vector3, heading: number, level = 1, opts: { ai?: boolean } = {}) {
    const s = new Ship(cls, faction, pos, heading, this.ctx, {}, clamp(level, 1, 5));
    this.ships.push(s);
    if (opts.ai !== false) this.ais.set(s, new ShipAI(s, pos.clone(), this.ctx, this.gunnery));
    return s;
  }

  // Co-op hook (game/src/net): other captains' ships, which enemy captains hunt too (each picks the nearest).
  readonly allies: Ship[] = [];

  private huntTarget(s: Ship, p: Ship | null) {
    let best = p && p.alive ? p : null;
    let bd = best ? best.position.distanceToSquared(s.position) : Infinity;
    for (const a of this.allies) {
      if (!a.alive) continue;
      const d = a.position.distanceToSquared(s.position);
      if (d < bd) { bd = d; best = a; }
    }
    return best;
  }

  remove(ship: Ship) {
    const i = this.ships.indexOf(ship);
    if (i >= 0) this.ships.splice(i, 1);
    this.ais.delete(ship);
    if (this.player === ship) { this.player = null; this.camera.target = null; }
    if (this.boardable === ship) this.boardable = null;
    ship.dispose();
  }

  setControlsEnabled(on: boolean) {
    this.controls = on;
    if (this.player) this.player.controlsEnabled = on;
    if (!on) { this.aiming = null; this.gunnery.hideArc(); this.camera.aimSide = 0; }
  }

  /** Fire a broadside from any ship (robot tests, scripted events). Elevation defaults to the camera's for the player. */
  fire(ship: Ship, side: Side, elevation?: number) {
    const mine = ship === this.player;
    const ok = this.gunnery.fireBroadside(ship, side, elevation ?? (mine ? this.camera.aimElevation : 0.05), mine && elevation === undefined ? this.camera.aimTrain : 0);
    if (ok && ship === this.player) {
      this.ctx.vfx.shake?.(0.35);
      this.ctx.engine.input.rumble(0.6, 250);
    }
    return ok;
  }

  /** The nearest enemy within gun range of the player, and on which side it lies. */
  private nearestFoe(p: Ship): { ship: Ship; side: Side; dist: number } | null {
    let best: { ship: Ship; side: Side; dist: number } | null = null;
    const port = _fp.set(1, 0, 0).applyQuaternion(p.quaternion);
    for (const s of this.ships) {
      if (s === p || !s.alive || s.surrendered || s.faction === 'player') continue;
      const dx = s.position.x - p.position.x, dz = s.position.z - p.position.z;
      const dist = Math.hypot(dx, dz);
      if (dist > 420 || (best && dist >= best.dist)) continue;
      best = { ship: s, side: dx * port.x + dz * port.z > 0 ? 'left' : 'right', dist };
    }
    return best;
  }

  /** The side of the ship the camera is looking towards. */
  private lookSide(p: Ship): Side {
    const port = _fp.set(1, 0, 0).applyQuaternion(p.quaternion);
    const y = this.camera.yaw;
    return Math.sin(y) * port.x + Math.cos(y) * port.z > 0 ? 'left' : 'right';
  }

  private fireAuto(p: Ship, side: Side) {
    const foe = this.nearestFoe(p);
    const elev = foe && foe.side === side ? this.gunnery.elevationFor(foe.dist, 1, p.ammo) ?? undefined : undefined;
    this.fire(p, side, elev);
  }

  /** The AI state of a ship (debug, HUD). */
  aiState(ship: Ship) { return this.ais.get(ship)?.state ?? null; }

  fixed(dt: number) {
    const p = this.player;
    if (p && p.alive) this.playerControls(dt, p);
    for (const s of this.ships) s.fixed(dt);
    for (const [s, ai] of this.ais) ai.fixed(dt, this.allies.length ? this.huntTarget(s, p) : p, this.notoriety, this.ships);
    this.gunnery.fixed(dt);
    this.loot.fixed(dt);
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
    }
    if (this.fleet.enabled) this.runFleet(dt);
  }

  private playerControls(dt: number, p: Ship) {
    const input = this.ctx.engine.input;
    if (!this.controls) { p.rudder = 0; return; }
    p.rudder = input.axis.move.x;
    const my = input.axis.move.y;
    let step = 0;
    if (my > 0.5 && this.lastMoveY <= 0.5) step = 1;
    if (my < -0.5 && this.lastMoveY >= -0.5) step = -1;
    this.lastMoveY = my;
    if (input.consume('sailUp')) step = 1;
    if (input.consume('sailDown')) step = -1;
    if (step) {
      p.sailLevel = clamp(p.sailLevel + step, 0, 3) as 0 | 1 | 2 | 3;
      if (step > 0 && p.anchored) p.anchored = false;
      this.ctx.audio.play('sail_flap', { pos: p.position, volume: 0.6 });
    }
    if (input.consume('anchor')) {
      p.anchored = !p.anchored;
      if (p.anchored) p.sailLevel = 0;
      this.ctx.audio.play('anchor_drop', { pos: p.position });
    }
    if (input.consume('ammoNext')) {
      const owned = AMMO_ORDER.filter((a) => this.unlockedAmmo.includes(a));
      p.ammo = owned[(owned.indexOf(p.ammo) + 1) % owned.length] ?? 'round';
      hud.toast(AMMO[p.ammo].name, 'info', 1500);
    }
    // Easy gunnery: Q / E (or the touch cannons) fire that side at once; the click fires whichever side has the nearest
    // enemy. The guns lay themselves on the nearest enemy on that side; with none, they follow the camera's pitch.
    // Holding the right mouse button shows the arc of the side the camera looks at.
    if (input.consume('fireLeft')) this.fireAuto(p, 'left');
    if (input.consume('fireRight')) this.fireAuto(p, 'right');
    if (input.consume('fire')) this.fireAuto(p, this.nearestFoe(p)?.side ?? this.lookSide(p));
    this.aiming = input.down('aim') ? this.lookSide(p) : null;
    if (this.boardable && input.consume('board')) {
      const b = this.boardable;
      b.boarded = true;
      this.boardable = null;
      this.onBoarded?.(b);
    }
  }

  private checkBoarding(p: Ship) {
    let best: Ship | null = null, bestD = Infinity;
    for (const s of this.ships) {
      if (s === p || !s.surrendered || s.boarded || !s.alive) continue;
      const d = s.position.distanceTo(p.position) - (s.design.B + p.design.B) * 0.5;
      if (d < 28 && Math.abs(p.speed) < 5 && d < bestD) { best = s; bestD = d; }
    }
    if (best !== this.boardable) {
      this.boardable = best;
      if (best) this.onBoardable?.(best);
    }
  }

  private onHitShip(h: HitInfo) {
    if (h.target === this.player && h.damage > 0) {
      this.onPlayerDamaged?.(h.damage);
      this.ctx.vfx.shake?.(0.25);
    }
    if (h.shooter === this.player) this.ctx.engine.input.rumble(0.3, 80);
  }

  private runFleet(dt: number) {
    this.fleetT -= dt;
    const p = this.player;
    if (this.fleetT > 0 || !p) return;
    this.fleetT = 2;
    const f = this.fleet;
    for (const s of this.ships.slice()) {
      if (s === p) continue;
      const d = s.position.distanceTo(p.position);
      const ai = this.ais.get(s);
      if (d > f.despawn && ai?.state !== 'engage') this.remove(s);
    }
    const count = this.ships.filter((s) => s !== p && s.alive).length;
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
    const p = this.player;
    this.camera.aimSide = this.aiming === 'left' ? 1 : this.aiming === 'right' ? -1 : 0;
    this.camera.update(dt);
    if (p && this.aiming && p.alive) this.gunnery.showArc(p, this.aiming, this.camera.aimElevation, this.camera.aimTrain);
    else this.gunnery.hideArc();
    this.hudT -= dt;
    if (this.hudT <= 0) { this.hudT = 0.1; this.pushHud(); }
  }

  private pushHud() {
    const p = this.player;
    const { env } = this.ctx;
    if (p) {
      hud.patch('ship', {
        name: p.name, hull: Math.round(p.hull), maxHull: p.maxHull, sails: p.sails, sailLevel: p.sailLevel,
        speedKnots: Math.round(Math.abs(p.speed) * 1.944 * 10) / 10, heading: p.heading,
        leftReady: p.reload.left > 0 ? 1 - p.reload.left / p.reloadTime : 1, rightReady: p.reload.right > 0 ? 1 - p.reload.right / p.reloadTime : 1,
        ammo: p.ammo, crew: Math.round(p.crew), maxCrew: p.maxCrew, onFire: p.fires.length > 0, anchored: p.anchored,
      });
    }
    const keep = hud.get().markers.filter((m) => !m.id.startsWith(MARKER));
    const mine: MapMarker[] = this.ships.filter((s) => !s.sunk).map((s) => ({
      id: `${MARKER}${s.id}`, kind: s === p ? this.playerMarker : s.faction === 'merchant' ? 'merchant' : s.faction === 'player' ? 'ship' : 'enemyShip',
      x: s.position.x, z: s.position.z, heading: s.heading, label: s === p ? p.name : SHIPS[s.cls].name,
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
    hud.set({ markers: hud.get().markers.filter((m) => !m.id.startsWith(MARKER)) });
  }
}
