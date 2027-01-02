/**
 * The game flow: title, sailing, going ashore, docking at Blackwater, operations (story + contracts), the economy
 * (through cloud.ts, which the database checks), saving, music and weather. It owns no rendering: it moves the player
 * between the systems built in boot.ts and keeps the HUD store filled.
 */
import * as THREE from 'three/webgpu';
import type { Engine } from '../core/engine';
import type { DigSite, IslandInfo, Tickable, Weather } from '../core/types';
import type { Environment } from '../render/environment';
import type { Post } from '../render/post';
import type { Audio } from '../core/audio';
import type { Islands } from '../world/islands';
import type { Naval } from '../sea/naval';
import type { Ship } from '../sea/ship';
import type { Land } from '../land/land';
import type { Coop } from '../net/coop';
import { cloud, type RunInfo } from './cloud';
import { commands, hud, type Command, type MapMarker, type Operation, type Quest } from '../ui-bridge/store';
import { ACTS, AMMO, ISLANDS, LOOT, RANKS, SHIPS, TASK_REWARDS, XP, rankOf, type AmmoId, type ShipClass, type TaskKind, type UpgradeTrack } from '../story/data';
import { STORY, available, chapterOf, contracts, type OpDef } from './operations';
import { RULES } from './cloud-rules';
import { newProgress, parseProgress, type Progress } from './state';
import { Rng, clamp } from '../core/math';
import { isResolutionChoice } from '../core/resolution';

export interface World {
  engine: Engine;
  env: Environment;
  post: Post;
  audio: Audio;
  islands: Islands;
  naval: Naval;
  land: Land;
  /** Co-op rooms (absent in benches). */
  coop?: Coop;
  /** Cutscenes (absent in benches). */
  cinema?: Cinema;
}

import type { Cinema } from '../cinema/cinema';

type Mode = 'title' | 'sea' | 'land' | 'port' | 'dead';
const MARK = 'game:';
const DAY_HOURS_PER_SECOND = 1 / 75; // one in-game day is 30 real minutes
const SAVE_EVERY = 20;
const ASHORE_RANGE = 260; // ship to landing, metres
const DOCK_RANGE = 240; // generous: at a harbour, F should dock rather than row to the beach
const _v = new THREE.Vector3();

export class Game implements Tickable {
  private mode: Mode = 'title';
  private p: Progress = newProgress();
  private run: RunInfo | null = null;
  private op: OpDef | null = null;
  /** Island dig site id -> run site id, for the active run's island. */
  private digMap = new Map<string, string>();
  private opShips = new Set<Ship>();
  /** Ships of the player's fleet (rank rewards) and the battles raging at sea. */
  private allies: Ship[] = [];
  private battles: { over: boolean; center: THREE.Vector3 }[] = [];
  private battleT = 40;
  private introPlayed = false;
  /** The dig's phase last frame (the chest scene starts as it turns to 'opening') and the last chest's loot. */
  private digPhase = 'none';
  private lootText: string | null = null;
  private fortsAt = new Set<string>();
  private fleetSpawned = false;
  private guardsSpawned = false;
  private landing: { island: IslandInfo; pos: THREE.Vector3; inland: THREE.Vector3 } | null = null;
  private timers: { at: number; fn: () => void }[] = [];
  private clock = 0;
  private saveT = SAVE_EVERY;
  private completing = false;
  private progressN = 0;
  private hudT = 0;
  private weatherT = 240;
  private course: { x: number; z: number } | null = null;
  private combatT = 0;
  private busy = false;
  private doomed = new WeakSet<Ship>();
  private offs: (() => void)[] = [];

  constructor(private w: World) {}

  // ---------------------------------------------------------------- start-up

  async init() {
    const { naval, land, engine, env } = this.w;
    env.timeScale = DAY_HOURS_PER_SECOND;
    naval.onLoot = (kind, n) => hud.toast(`+${n} ${LOOT[kind]?.name ?? kind}`, 'loot');
    naval.onBoarded = (s) => this.onBoarded(s);
    naval.onHazard = (kind, text) => {
      const hz = { kind, text };
      hud.set({ hazard: hz });
      this.later(5, () => { if (hud.get().hazard === hz) hud.set({ hazard: null }); });
    };
    naval.onFortDestroyed = (f, byPlayer) => {
      if (!byPlayer) return;
      this.gainXp(150);
      hud.toast(`${f.name ?? 'The battery'} is silenced!`, 'story', 4500);
      this.w.audio.play('explosion');
    };
    naval.onBossDefeated = (ship) => {
      this.gainXp(300);
      this.celebrate({ kind: 'quest', title: `${ship.name} is beaten!`, sub: 'The Reach will hear of this.' });
    };
    naval.onPlayerSunk = () => this.die('Your ship went down with all hands.');
    naval.onPlayerDamaged = (a) => { this.w.post.damage(clamp(a / 40, 0.15, 1)); this.combatT = 20; };
    land.onPlayerDeath = () => this.die('Cut down on the sand.');
    land.onEnemyKilled = (kind) => {
      if (kind === 'crew') return;
      this.p.stats.kills++;
      this.gainXp(XP.kill);
      // An assault counts the defenders it asked for: Armada men, or rivals when the guards are pirates.
      const g = this.op?.guards;
      if (this.p.active && (!g || (g.kind === 'pirate') === (kind === 'rival'))) this.p.active.killed++;
      this.checkOp();
    };
    const coop = this.w.coop;
    if (coop) {
      coop.onStart = (spot, slot) => this.startCoop(spot, slot);
      coop.onEnemyKilled = (_kind, byMe) => {
        if (byMe) { this.p.stats.kills++; this.gainXp(XP.kill); }
        if (this.p.active) this.p.active.killed++;
        this.checkOp();
      };
      coop.onHostChanged = (host) => { if (host) { this.fleetSpawned = false; this.guardsSpawned = false; } };
    }
    land.onHazard = (h) => {
      const hz = { kind: 'trap' as const, text: h.text };
      hud.set({ hazard: hz });
      this.later(4, () => { if (hud.get().hazard === hz) hud.set({ hazard: null }); });
    };
    land.onChestOpened = (siteId) => void this.onChest(siteId);
    engine.input.onDeviceChange = (d) => hud.set({ device: d });

    this.offs.push(commands.on((c) => void this.command(c)));
    this.offs.push(cloud.subscribe((s) => hud.set({ wallet: s.wallet, owned: s.owned })));

    await cloud.init();
    const loaded = await cloud.load();
    const hasSave = !!loaded.save;
    if (loaded.save) this.p = parseProgress(loaded.save);
    else this.p.ship = this.startSpot();
    hud.set({ wallet: loaded.wallet, owned: loaded.owned, hasSave });
    this.applySettings(this.p.settings);

    // The title backdrop: the ship riding at anchor where it was left.
    env.setTimeOfDay(this.p.timeOfDay);
    this.spawnShip(loaded.owned.ship);
    naval.player!.anchored = true;
    naval.player!.sailLevel = 0;
    naval.setControlsEnabled(false);
    this.w.islands.warm(this.p.ship.x, this.p.ship.z);
    this.w.audio.music('title');
    this.w.audio.setAmbience({ sea: 0.8, wind: 0.4, ship: 0.3 });
    this.setMode('title');
    hud.set({ loading: { progress: 1, label: 'Ready' }, markers: this.islandMarkers() });
  }

  dispose() {
    void this.save(true);
    for (const off of this.offs) off();
  }

  // ---------------------------------------------------------------- per frame

  fixed() {
    const { input } = this.w.engine;
    if (hud.get().menu) { input.clearPresses(); return; }
    if (this.mode === 'title' || this.busy || this.w.cinema?.playing) return;
    if (input.consume('pause')) { this.openMenu('pause'); return; }
    if (input.consume('map')) { this.openMenu('map'); return; }
    if (input.consume('quests')) { this.pushProgress(); this.openMenu('quests'); return; }
    if (this.mode === 'dead') return;
    const prompt = this.contextPrompt();
    if (prompt && input.consume('board')) prompt.go();
  }

  update(dt: number) {
    if (dt <= 0) return;
    this.clock += dt;
    for (const t of this.timers.slice()) if (this.clock >= t.at) { this.timers.splice(this.timers.indexOf(t), 1); t.fn(); }
    this.tickCheers(dt);
    this.w.islands.update(this.w.engine.camera.position);
    if (this.mode === 'title' || this.mode === 'dead') return;

    this.p.stats.seconds += dt;
    this.p.timeOfDay = this.w.env.timeOfDay;
    // Nights pass three times faster: playing in the dark for long is no fun.
    const hr = this.w.env.timeOfDay;
    if (!this.w.cinema?.playing) this.w.env.timeScale = DAY_HOURS_PER_SECOND * (hr >= 20.5 || hr < 5 ? 3 : 1);
    this.combatT = Math.max(0, this.combatT - dt);
    this.tickWeather(dt);
    this.tickOperation();
    this.tickSeaWorld(dt);
    // Going down: a last look at her, then the death screen (the wreck takes up to a minute to vanish; nobody waits for that).
    const flagship = this.w.naval.player;
    if (this.mode === 'sea' && flagship?.sinking) {
      if (this.sinkWatch === 0) void this.w.cinema?.sink(flagship);
      this.sinkWatch += dt;
      if (this.sinkWatch > 4.5 && !this.w.cinema?.playing) this.die('Your ship went down with all hands.');
    } else this.sinkWatch = 0;
    this.tickCoasts();
    this.tickArrival();
    this.tickChestShot();
    for (const sh of this.w.naval.ships) {
      if (sh.sinking && sh.faction !== 'player' && !this.doomed.has(sh) && this.earns(sh)) { this.doomed.add(sh); void this.onSinking(sh); }
    }

    this.hudT -= dt;
    if (this.hudT <= 0) { this.hudT = 0.25; this.pushHud(); }
    this.saveT -= dt;
    if (this.saveT <= 0) { this.saveT = SAVE_EVERY; void this.save(); }
  }

  // ---------------------------------------------------------------- modes

  private setMode(m: Mode) {
    this.mode = m;
    hud.set({ mode: m === 'title' ? 'title' : m === 'dead' ? 'dead' : m });
    if (m !== 'title') this.pushProgress();
    this.w.naval.playerMarker = m === 'land' ? 'ship' : 'player';
    const { audio } = this.w;
    if (m === 'sea') { audio.music(this.combatT > 0 ? 'battle' : 'sail'); audio.setAmbience({ sea: 1, wind: 0.6, ship: 0.6, jungle: 0, crowd: 0 }); }
    if (m === 'land') { audio.music('calm'); audio.setAmbience({ sea: 0.5, wind: 0.3, ship: 0, jungle: 0.8, crowd: 0 }); }
    if (m === 'port') { audio.music('port'); audio.setAmbience({ sea: 0.6, wind: 0.3, ship: 0.3, jungle: 0, crowd: 0.9 }); }
  }

  /** Traces one island's real coastline per frame for the minimap and the chart (they start with rough outlines). */
  private coastsLeft: IslandInfo[] | null = null;
  private tickCoasts() {
    const { islands } = this.w;
    this.coastsLeft ??= [...islands.list];
    const isl = this.coastsLeft.pop();
    if (!isl) return;
    const pts: [number, number][] = [], c = isl.center, max = isl.radius * 1.8;
    for (let i = 0; i < 72; i++) {
      const a = (i / 72) * Math.PI * 2, sx = Math.sin(a), sz = Math.cos(a);
      let last = 0;
      for (let r = 0; r <= max; r += 4) if (islands.groundHeight(c.x + sx * r, c.z + sz * r) > 0.1) last = r;
      pts.push([Math.round(c.x + sx * last), Math.round(c.z + sz * last)]);
    }
    hud.set({ coasts: { ...hud.get().coasts, [isl.id]: pts } });
  }

  /**
   * The chest lid opens on camera (from the moment the captain takes hold of it), unless a fight is still going on
   * around him or the crew is in co-op: the lid, the gold, his grin, the crew cheering and the reward card.
   */
  private tickChestShot() {
    const land = this.w.land, phase = land.dig.phase, was = this.digPhase;
    this.digPhase = phase;
    if (phase !== 'opening' || was === 'opening') return;
    const c = this.w.cinema, me = land.player, site = land.dig.site;
    if (!c || c.playing || !me || !site || this.mode !== 'land' || this.w.coop?.active) return;
    if (land.enemies.some((n) => n.alive && n.pos.distanceTo(me.pos) < 45)) return;
    this.lootText = null;
    void c.chest(site.pos.clone(), me.pos.clone(), {
      hero: me.char,
      crew: () => land.crew,
      opened: () => { const a = me.char.action; return !a || a.clip !== 'chestOpen' || a.progress > 0.42; },
      title: 'Treasure!',
      sub: () => this.lootText ?? 'Buried gold of the Gilded Reach',
      lock: (on) => { me.locked = on; },
    });
  }

  /**
   * The victory scene: at sea the ship sails on at golden hour with the captain and crew cheering on deck; ashore the
   * captain and his crew cheer where they stand. Skipped in co-op, during a fight or while another scene plays.
   */
  private victoryScene(o: { title: string; sub: string; short?: boolean }) {
    const c = this.w.cinema;
    if (!c || c.playing || this.w.coop?.active || this.busy || hud.get().menu) return Promise.resolve();
    if (this.mode === 'land') {
      const land = this.w.land, me = land.player;
      if (!me || !me.alive || land.enemies.some((n) => n.alive && n.pos.distanceTo(me.pos) < 45)) return Promise.resolve();
      return c.victory({ ...o, hero: me.char.root, captain: me.char, crew: () => land.crew, lock: (on) => { me.locked = on; } });
    }
    const ship = this.w.naval.player;
    if (this.mode !== 'sea' || !ship || !ship.alive || ship.sinking) return Promise.resolve();
    const foe = this.w.naval.ships.some((s) => s.faction === 'navy' && s.alive && !s.sinking && !s.surrendered && s.position.distanceTo(ship.position) < 450);
    if (foe) return Promise.resolve();
    return c.victory({ ...o, ship });
  }

  /** The first time this session the ship closes on an island the captain has never landed on: a sweeping reveal. */
  private tickArrival() {
    const c = this.w.cinema, me = this.w.naval.player;
    if (!c || c.playing || this.mode !== 'sea' || !me || this.combatT > 0 || this.busy || hud.get().menu || this.w.coop?.active) return;
    for (const isl of this.w.islands.list) {
      if (this.p.visited.includes(isl.id)) continue;
      if (Math.hypot(me.position.x - isl.center.x, me.position.z - isl.center.z) > isl.radius + 450) continue;
      void c.arrival(isl, me);
      return;
    }
  }

  /**
   * The living sea: allied ships join as the captain's rank grows, battles between the Armada and rival pirates break
   * out ahead of the player now and then (join in for prize money), and fortress islands man their shore batteries.
   * The host of a co-op crew runs all of it.
   */
  private tickSeaWorld(dt: number) {
    const { naval, islands } = this.w, me = naval.player;
    if (this.mode !== 'sea' || !me || !(this.w.coop?.canSpawnWorld() ?? true)) return;
    // Rank 16 and 18 each bring an allied ship.
    const rank = rankOf(this.p.xp), want = (rank >= 16 ? 1 : 0) + (rank >= 18 ? 1 : 0);
    this.allies = this.allies.filter((a) => a.alive && !a.sinking);
    if (this.allies.length < want) {
      const a = naval.spawnAlly(this.allies.length ? 'brigantine' : 'sloop', undefined, Math.min(5, 2 + Math.floor(rank / 6)));
      this.allies.push(a);
      hud.toast(`${a.name || 'A new ship'} joins your fleet!`, 'story', 4000);
    }
    // A battle ahead every few minutes once the story is under way.
    this.battles = this.battles.filter((b) => !b.over);
    this.battleT -= dt;
    if (this.battleT <= 0 && this.p.done.includes('marooned') && !this.op?.fleet) {
      this.battleT = 150 + Math.random() * 90;
      const fwd = new THREE.Vector3(Math.sin(me.heading), 0, Math.cos(me.heading));
      const c = me.position.clone().addScaledVector(fwd, 800);
      const clear = islands.depthAt(c.x, c.z) > 25 && !this.battles.some((b) => b.center.distanceTo(c) < 1500);
      if (clear) {
        const n = chapterOf(new Set(this.p.done)), lvl = Math.min(5, n);
        const b = naval.spawnBattle(c, { navy: Math.min(3, 1 + Math.floor(n / 2)), pirates: Math.min(3, 1 + Math.floor((n + 1) / 2)), level: lvl });
        this.battles.push({ get over() { return b.over; }, center: c });
        hud.toast('Gunfire on the horizon: the Armada and rival pirates are at it. Join in for prize money!', 'warn', 6000);
        this.w.audio.play('drum_alert');
      }
    }
    // Fortress islands man their batteries when the player comes near.
    for (const isl of islands.list) {
      if (!isl.batteries?.length || this.fortsAt.has(isl.id)) continue;
      if (Math.hypot(me.position.x - isl.center.x, me.position.z - isl.center.z) > isl.radius + 1100) continue;
      this.fortsAt.add(isl.id);
      for (const b of isl.batteries) naval.spawnFort(b.pos, 4 + isl.danger, isl.danger, Math.atan2(b.dir.x, b.dir.z));
      naval.onHazard?.('fort', `${isl.name}'s shore batteries are manned: stay out of range or silence them!`);
    }
  }

  /** Whether a sinking ship pays the player: they (or their fleet) hurt her, or she was an operation's target. */
  private earns(sh: Ship) {
    const coop = this.w.coop;
    if (coop?.active) return coop.earnsCredit(sh);
    return sh.playerCredit > 0 || this.opShips.has(sh);
  }

  /** The crew set sail together: start next to the host (each captain keeps their own ship, progress and wallet). */
  private startCoop(spot: { x: number; z: number }, slot: number) {
    if (this.mode !== 'title') return;
    this.transition(() => {
      this.p.ship = { ...this.p.ship, x: spot.x + 60 * slot, z: spot.z + 40 * slot };
      this.startPlaying();
      this.placeShip(new THREE.Vector3(this.p.ship.x, 0, this.p.ship.z), this.p.ship.heading);
    });
  }

  private startPlaying() {
    this.refreshOperations();
    if (this.p.active) void this.resumeOperation();
    else void this.ensurePatrolRun();
    this.enterSea();
    const cinema = this.w.cinema, fresh = !this.p.done.length && !this.p.active;
    cinema?.markSeen(...this.p.visited);
    cinema?.prewarm();
    if (fresh && cinema && !this.w.coop?.active && this.w.naval.player && !this.introPlayed) {
      // A new captain: the opening cinematic (skip with Esc / Space / the skip button), then the first quest. The intro
      // itself reveals Gull's Rest, so the arrival shot must not fire for it; it starts at once (black until staged).
      this.introPlayed = true;
      cinema.markSeen('gulls-rest');
      void cinema.intro({ ship: this.w.naval.player })
        .then(() => void this.startOperation('marooned'));
    } else if (fresh) this.later(1.5, () => void this.startOperation('marooned'));
  }

  private enterSea() {
    const { naval, land } = this.w;
    if (land.player) land.despawnPlayer();
    land.clearEnemies();
    land.setCameraActive(false);
    naval.camera.enable();
    naval.setControlsEnabled(true);
    const s = naval.player;
    if (s) {
      s.anchored = false;
      // Get under way at once, unless she lies off a beach (the player probably wants to go ashore).
      const nearLanding = this.w.islands.list.some((i) => i.landings.some((l) => Math.hypot(l.pos.x - s.position.x, l.pos.z - s.position.z) < ASHORE_RANGE));
      if (!nearLanding) s.sailLevel = Math.max(s.sailLevel, 2) as 2 | 3;
    }
    this.landing = null;
    this.setMode('sea');
  }

  private goAshore(island: IslandInfo, landing: { pos: THREE.Vector3; inland: THREE.Vector3 }) {
    this.transition(() => {
      const { naval, land, islands } = this.w;
      const ship = naval.player!;
      ship.anchored = true;
      ship.sailLevel = 0;
      naval.setControlsEnabled(false);
      naval.camera.disable();
      islands.warm(landing.pos.x, landing.pos.z);
      const pos = landing.pos.clone().addScaledVector(landing.inland, 4);
      const yaw = Math.atan2(landing.inland.x, landing.inland.z);
      land.spawnPlayer(pos, yaw, { variant: 'captain', seed: this.p.captain, upgrades: this.captainUpgrades() });
      if (!island.port) land.placeTraps(island, `${island.id}:${this.p.day}`, 2 + Math.floor(island.danger / 2));
      land.setCameraActive(true);
      this.landing = { island, pos: landing.pos.clone(), inland: landing.inland.clone() };
      land.boatAt = landing.pos.clone().addScaledVector(landing.inland, 1.5);
      this.guardsSpawned = false;
      // There is always a fight going on ashore: the operation's defenders, or Armada men and rivals at each other's throats.
      const opHere = this.op && this.op.island === island.id ? this.op : null;
      if (!island.port && (this.w.coop?.canSpawnWorld() ?? true)) { this.startBattle(island, opHere); this.guardsSpawned = true; }
      else land.spawnCrew(this.w.engine.quality.tier === 'low' ? 2 : 4, 1 + Math.floor((hud.get().owned?.upgrades?.crew ?? 0) / 2));
      this.p.island = island.id;
      this.setMode('land');
      hud.toast(`Ashore on ${island.name}`, 'info');
      if (!this.p.visited.includes(island.id)) { this.p.visited.push(island.id); this.gainXp(XP.firstVisit, `First landing on ${island.name}`); }
      this.checkOp();
    });
  }

  private returnToShip() {
    this.transition(() => {
      const { land } = this.w;
      if (land.dig.carrying || land.dig.phase === 'porters') { land.dig.release(); hud.toast('Chest stowed in the hold', 'loot'); }
      this.enterSea();
    });
  }

  private dock(island: IslandInfo) {
    this.transition(() => this.dockNow(island));
  }

  /** Moors at the island's harbour at once (inside a transition that is already fading). */
  private dockNow(island: IslandInfo) {
    const port = island.port!;
    {
      const { naval } = this.w;
      const s = naval.player!;
      this.placeShip(port.mooring, port.mooringYaw);
      s.anchored = true;
      s.sailLevel = 0;
      s.hull = s.maxHull; // the shipwright patches her up for free
      s.sails = 1;
      s.crew = s.maxCrew;
      naval.setControlsEnabled(false);
      this.p.island = island.id;
      if (!this.p.visited.includes(island.id)) this.p.visited.push(island.id);
      this.w.cinema?.markSeen(island.id);
      this.setMode('port');
      hud.toast(`Docked at ${island.name}. Repairs done.`, 'info');
      this.checkOp();
      void this.save(true);
    }
  }

  private undock() {
    this.transition(() => this.enterSea());
  }

  private die(cause: string) {
    if (this.mode === 'dead') return;
    const from = this.mode;
    this.setMode('dead');
    hud.set({ death: { cause, wait: 3 } });
    this.w.audio.music('tension');
    this.respawnFrom = from;
  }
  private respawnFrom: Mode = 'sea';
  private sinkWatch = 0;

  private respawn() {
    this.transition(() => {
      const { naval, land } = this.w;
      if (this.respawnFrom === 'land' && this.landing && land.player) {
        land.player.revive(this.landing.pos.clone().addScaledVector(this.landing.inland, 4));
        this.setMode('land');
        return;
      }
      // Lost at sea: wake up in Blackwater with a patched ship.
      const bw = this.w.islands.list.find((i) => i.port);
      this.spawnShip(hud.get().owned?.ship ?? 'sloop');
      if (bw?.port) this.placeShip(bw.port.mooring, bw.port.mooringYaw);
      if (land.player) land.despawnPlayer();
      land.clearEnemies();
      naval.camera.enable();
      if (bw) this.dockNow(bw); else this.enterSea();
    });
  }

  /** Fade out, run fn, fade in. */
  private transition(fn: () => void) {
    if (this.busy) return;
    this.busy = true;
    hud.set({ fade: 1, prompt: null });
    this.later(0.55, () => {
      try { fn(); } finally {
        this.later(0.35, () => { hud.set({ fade: 0 }); this.busy = false; });
      }
    });
  }

  private later(s: number, fn: () => void) { this.timers.push({ at: this.clock + s, fn }); }

  private openMenu(menu: 'pause' | 'map' | 'quests') {
    hud.set({ menu });
    this.w.engine.paused = menu === 'pause';
    document.exitPointerLock?.();
  }

  // ---------------------------------------------------------------- ship

  private spawnShip(cls: ShipClass) {
    const { naval } = this.w;
    const up = hud.get().owned?.upgrades;
    const s = naval.spawnPlayer(cls, new THREE.Vector3(this.p.ship.x, 0, this.p.ship.z), this.p.ship.heading, up);
    s.name = this.p.captain === 'Captain' ? 'Sea Wren' : s.name;
    naval.unlockedAmmo = hud.get().owned?.ammo ?? ['round'];
    if (!naval.unlockedAmmo.includes(s.ammo)) s.ammo = 'round';
    return s;
  }

  /** Where a new game starts: at anchor off the first landing of Gull's Rest. */
  private startSpot(): Progress['ship'] {
    const isl = this.w.islands.list.find((i) => i.id === 'gulls-rest') ?? this.w.islands.list[0];
    const l = isl.landings[0];
    const a = isl.anchorages[0] ?? l.pos.clone().addScaledVector(l.inland, -120);
    // Bow out to sea, so raising sail never runs her onto the beach.
    return { x: a.x, z: a.z, heading: Math.atan2(a.x - isl.center.x, a.z - isl.center.z), cls: 'sloop' };
  }

  private placeShip(pos: THREE.Vector3, heading: number) {
    const s = this.w.naval.player;
    if (!s) return;
    this.p.ship = { ...this.p.ship, x: pos.x, z: pos.z, heading };
    this.spawnShip(s.cls);
  }

  // ---------------------------------------------------------------- context prompt

  private contextPrompt(): { text: string; go: () => void } | null {
    const { naval, land } = this.w;
    if (this.mode === 'sea') {
      const s = naval.player;
      if (!s || !s.alive || Math.abs(s.speed) > 4) return null;
      for (const isl of this.w.islands.list) {
        if (isl.port && s.position.distanceTo(isl.port.mooring) < DOCK_RANGE) return { text: `Dock at ${isl.name}`, go: () => this.dock(isl) };
      }
      let best: { isl: IslandInfo; l: IslandInfo['landings'][number]; d: number } | null = null;
      for (const isl of this.w.islands.list) {
        for (const l of isl.landings) {
          const d = Math.hypot(s.position.x - l.pos.x, s.position.z - l.pos.z);
          if (d < ASHORE_RANGE && (!best || d < best.d)) best = { isl, l, d };
        }
      }
      if (best) { const b = best; return { text: `Go ashore · ${b.isl.name}`, go: () => this.goAshore(b.isl, b.l) }; }
      return null;
    }
    if (this.mode === 'land') {
      const pl = land.player;
      if (!pl || !this.landing || !pl.alive) return null;
      if (Math.hypot(pl.pos.x - this.landing.pos.x, pl.pos.z - this.landing.pos.z) < 10) {
        return { text: land.dig.carrying ? 'Row the chest back to the ship' : land.dig.phase === 'porters' ? 'Return to the ship (the crew bring the chest)' : 'Return to the ship', go: () => this.returnToShip() };
      }
      return null;
    }
    if (this.mode === 'port') return { text: 'Set sail', go: () => this.undock() };
    return null;
  }

  // ---------------------------------------------------------------- operations

  private refreshOperations() {
    const done = new Set(this.p.done);
    const avail = new Set(available(done).map((o) => o.id));
    const list: Operation[] = [
      ...STORY.map((o) => this.opCard(o, this.p.active?.id === o.id ? 'active' : done.has(o.id) ? 'done' : avail.has(o.id) ? 'available' : 'locked')),
      ...contracts(this.p.day, done).filter((o) => !this.p.tasksDone.includes(o.id))
        .map((o) => this.opCard(o, this.p.active?.id === o.id ? 'active' : 'available')),
    ];
    hud.set({ operations: list });
    this.pushProgress();
  }

  private opCard(o: OpDef, status: Operation['status']): Operation {
    const isl = ISLANDS.find((i) => i.id === o.island)!;
    const kind = o.kind === 'treasure' ? 'salvage' : o.kind === 'sink' ? 'hunt' : o.kind === 'convoy' ? 'raid' : o.kind === 'assault' ? 'siege' : o.kind === 'boss' ? 'boarding' : 'rescue';
    return { id: o.id, title: o.title, blurb: o.blurb, island: o.island, danger: isl.danger, reward: o.reward, status, kind };
  }

  private findOp(id: string): OpDef | null {
    return STORY.find((o) => o.id === id) ?? contracts(this.p.day, new Set(this.p.done)).find((o) => o.id === id) ?? null;
  }

  private async startOperation(id: string) {
    const op = this.findOp(id);
    if (!op) return;
    if (op.act && !available(new Set(this.p.done)).some((o) => o.id === id)) { hud.toast('That operation is not open yet', 'warn'); return; }
    await this.closeRun('abandoned');
    const r = await cloud.startRun(op.id, op.island);
    if (!r.ok || !r.run) { hud.toast(r.status === 'offline' ? 'Offline: try again in a moment' : 'Cannot start that now', 'warn'); return; }
    this.p.active = { id: op.id, run: r.run.id, found: [], sunk: 0, killed: 0 };
    this.w.coop?.setOperation(op.id);
    this.begin(op, r.run);
    hud.set({ menu: null });
    this.w.engine.paused = false;
    this.speak(op.intro);
    hud.toast(`Operation: ${op.title}`, 'story', 5000);
    void this.save(true);
  }

  private async resumeOperation() {
    const a = this.p.active;
    const op = a && this.findOp(a.id);
    if (!a || !op) { this.p.active = null; return this.ensurePatrolRun(); }
    const run = await cloud.activeRun();
    if (!run || run.op !== op.id) {
      // The run ran out while away: start it again (finds reset).
      const r = await cloud.startRun(op.id, op.island);
      if (!r.run) { this.p.active = null; return; }
      a.run = r.run.id; a.found = []; a.sunk = 0; a.killed = 0;
      this.begin(op, r.run);
    } else this.begin(op, run);
  }

  private begin(op: OpDef, run: RunInfo) {
    this.op = op;
    this.run = run;
    this.fleetSpawned = false;
    this.guardsSpawned = false;
    this.opShips.clear();
    this.digMap.clear();
    const isl = this.w.islands.list.find((i) => i.id === op.island);
    if (isl && (op.kind === 'treasure' || op.kind === 'boss' || op.kind === 'assault')) {
      // Spread the run's loot over the island's dig sites, the same way every time for this run.
      const rng = new Rng(run.seed);
      const sites = isl.digSites.filter((s) => !this.p.dug.includes(s.id)).slice();
      for (let i = sites.length - 1; i > 0; i--) { const j = rng.int(0, i); [sites[i], sites[j]] = [sites[j], sites[i]]; }
      const want = Math.min(op.kind === 'treasure' ? (op.count ?? 1) : 1, run.sites.length, sites.length);
      for (let i = 0; i < want; i++) this.digMap.set(sites[i].id, run.sites[i].site);
      for (const sid of this.p.active?.found ?? []) this.digMap.delete(sid);
    }
    this.refreshOperations();
    this.pushObjective();
  }

  private async ensurePatrolRun() {
    const active = await cloud.activeRun();
    if (active && active.op === 'patrol') { this.run = active; return; }
    if (active) await cloud.finishRun(active.id, 'abandoned');
    const r = await cloud.startRun('patrol', this.p.island);
    this.run = r.run;
    this.op = null;
  }

  private async closeRun(outcome: 'success' | 'failed' | 'abandoned') {
    if (this.run) await cloud.finishRun(this.run.id, outcome);
    this.run = null;
  }

  /** Spawns the operation's ships and guards when the player gets near, and checks completion. */
  private tickOperation() {
    const op = this.op;
    if (!op) return;
    const isl = this.w.islands.list.find((i) => i.id === op.island);
    if (!isl) return;
    const me = this.mode === 'land' ? this.w.land.player?.pos : this.w.naval.player?.position;
    if (!me) return;
    const d = Math.hypot(me.x - isl.center.x, me.z - isl.center.z);
    const coop = this.w.coop, world = coop?.canSpawnWorld() ?? true;
    if (!this.fleetSpawned && op.fleet && world && (d < isl.radius + 900 || coop?.partyNear(isl.center.x, isl.center.z, isl.radius + 900))) {
      this.fleetSpawned = true;
      const rng = new Rng(`${op.id}:fleet`);
      let bossDone = false;
      op.fleet.forEach((f, i) => {
        const a = rng.range(0, Math.PI * 2);
        const r = isl.radius + 260 + i * 70;
        const pos = new THREE.Vector3(isl.center.x + Math.cos(a) * r, 0, isl.center.z + Math.sin(a) * r);
        // A chapter's strongest ship is its boss: a named captain with a health bar.
        const bossName = op.act && !bossDone && f.level >= 3 && f.faction !== 'merchant' ? (f.name ?? ACTS[op.act - 1].boss) : null;
        const s = bossName
          ? this.w.naval.spawnBoss(f.cls, pos, bossName, f.level, f.faction === 'navy' ? 'navy' : 'pirate')
          : this.w.naval.spawn(f.cls, f.faction, pos, a + Math.PI / 2, f.level);
        if (bossName) { bossDone = true; const act = op.act ? ACTS[op.act - 1] : null; this.later(0.5, () => void this.w.cinema?.boss(s, bossName, act ? `Chapter ${op.act}: ${act.title}` : undefined)); }
        else if (f.name) s.name = f.name;
        this.opShips.add(s);
        coop?.markOpShip(s);
      });
      hud.toast(op.kind === 'convoy' ? 'The convoy is in sight!' : 'Sails on the horizon!', 'warn');
      this.w.audio.play('drum_alert');
      this.combatT = 30;
      this.w.audio.music('battle');
    }
    const partyAshore = !!coop && isl.camps.some((c) => coop.partyNear(c.x, c.z, 120));
    if (!this.guardsSpawned && op.guards && world && ((this.mode === 'land' && this.landing?.island.id === isl.id) || partyAshore)) {
      this.guardsSpawned = true;
      this.w.land.clearEnemies();
      this.startBattle(isl, op);
    }
    // Dig: arm the nearest site of this operation while ashore on its island.
    // Treasure: hand the player a map of the nearest chest of this operation; searching and digging it is land.hunt's job.
    const land = this.w.land;
    if (this.mode === 'land' && this.landing?.island.id === isl.id && land.dig.phase === 'none' && !land.hunt.active) {
      const site = this.nearestDigAny(isl);
      if (site) land.hunt.start({ site, island: isl, title: op.kind === 'boss' ? 'The Drowned Crown' : op.title });
    }
  }

  /**
   * Starts the fighting on an island: one battle at the camp nearest the landing, and on dangerous islands a second one
   * further inland. With an operation, its guards make up the Armada (or rival) line.
   */
  private startBattle(isl: IslandInfo, op: OpDef | null) {
    const land = this.w.land, at = this.landing?.pos ?? isl.center, lvl = isl.danger;
    const camps = (isl.camps.length ? isl.camps : [isl.center]).slice()
      .sort((a, b) => Math.hypot(a.x - at.x, a.z - at.z) - Math.hypot(b.x - at.x, b.z - at.z));
    const near = camps[0] && Math.hypot(camps[0].x - at.x, camps[0].z - at.z) < 140 ? camps[0].clone()
      : at.clone().addScaledVector(this.landing?.inland ?? new THREE.Vector3(0, 0, 1), 40);
    // Bigger fights on stronger machines: `k` scales the extra men (phones on the low tier keep the old numbers).
    const tier = this.w.engine.quality.tier, k = tier === 'low' ? 0 : tier === 'medium' ? 1 : 2;
    const g = op?.guards, up = hud.get().owned?.upgrades, crew = Math.min(4 + k, 3 + k + Math.floor((up?.crew ?? 0) / 2));
    if (g && g.kind === 'pirate') land.startSkirmish(near, { rivals: Math.min(6 + k, g.count + k), marines: Math.min(4 + k, 2 + lvl + k), crew, level: g.level });
    else if (g) land.startSkirmish(near, { marines: Math.min(8 + k, g.count + k), officer: g.kind === 'officer' || g.count >= 4, rivals: 2 + k + Math.floor(lvl / 2), crew, level: g.level });
    else land.startSkirmish(near, { marines: Math.min(8 + k, 2 + lvl + k), rivals: Math.min(6 + k, 2 + k + Math.floor(lvl / 2)), crew, level: lvl });
    // A second fight further inland (from danger 1 on good machines), and a third camp on the most dangerous islands.
    const far = camps.filter((c) => Math.hypot(c.x - near.x, c.z - near.z) > 70);
    // Camps further inland are calm until someone spots the captain: men on watch, walking a beat, drinking, talking.
    // Alternate who holds them (an Armada post, then a rival pirates' camp) so the island feels contested.
    if (far[0] && lvl >= (k ? 1 : 2)) land.spawnEnemies(far[0].clone(), 3 + Math.floor(lvl / 2) + (k ? 1 : 0), 'marine', lvl);
    if (far[1] && k && lvl >= 2) land.spawnEnemies(far[1].clone(), 3 + Math.floor(lvl / 2), 'rival', lvl);
    this.combatT = 20;
  }

  private async onChest(siteId: string) {
    const a = this.p.active;
    const runSite = this.digMap.get(siteId);
    if (!a || !this.run || !runSite) return;
    this.digMap.delete(siteId);
    const r = await cloud.claimLoot(this.run.id, runSite);
    if (r.ok && r.loot) {
      const l = r.loot;
      const parts = [l.gold && `${l.gold} gold`, l.jewels && `${l.jewels} jewels`, l.diamonds && `${l.diamonds} diamonds`].filter(Boolean).join(', ');
      this.lootText = `${LOOT[l.kind].name}${l.qty > 1 ? ` ×${l.qty}` : ''}: ${parts}`;
      hud.toast(this.lootText, 'loot', 5000);
      this.w.audio.play('coins');
      this.p.stats.plunder += l.gold;
    } else hud.toast(r.reason === 'too-fast' ? 'The crew is still counting the last chest' : 'Someone got here first...', 'warn');
    a.found.push(siteId);
    this.p.dug.push(siteId);
    this.w.coop?.dug(siteId);
    this.p.stats.digs++;
    this.gainXp(XP.dig);
    this.w.islands.setDug?.(siteId);
    this.checkOp();
    void this.save(true);
  }

  /** Pays out the moment an enemy starts to go down (the ship's own sunk event comes ~20 s later). */
  private async onSinking(s: Ship) {
    if (s.faction === 'player' || s.boarded) return;
    this.p.stats.sunk++;
    this.gainXp(XP.sink);
    this.combatT = 12;
    if ((this.opShips.has(s) || this.w.coop?.isOpShip(s)) && this.p.active) { this.p.active.sunk++; this.opShips.delete(s); }
    await this.reward(s);
    this.checkOp();
  }

  private async onBoarded(s: Ship) {
    this.doomed.add(s);
    hud.toast(`Boarded the ${s.name || SHIPS[s.cls].name}! Her crew strikes their colours.`, 'story', 4500);
    this.w.audio.play('crowd_cheer');
    if (this.opShips.has(s) && this.p.active) { this.p.active.sunk++; this.opShips.delete(s); }
    this.p.stats.sunk++;
    this.gainXp(XP.board);
    await this.reward(s, 1.25);
    this.later(3, () => { this.w.naval.endBoarding(); if (s.alive) this.w.naval.remove(s); });
    this.checkOp();
  }

  private async reward(s: Ship, mul = 1) {
    if (!this.run) await this.ensurePatrolRun();
    if (!this.run) return;
    let r = await cloud.sinkReward(this.run.id, s.cls);
    if (!r.ok && r.reason === 'cap' && this.run.op === 'patrol') {
      await this.closeRun('success');
      await this.ensurePatrolRun();
      if (this.run) r = await cloud.sinkReward(this.run.id, s.cls);
    }
    if (r.ok && r.reward) {
      const w = r.reward;
      hud.toast(`Prize money: ${w.gold} gold${w.jewels ? `, ${w.jewels} jewels` : ''}${w.diamonds ? `, ${w.diamonds} diamonds` : ''}`, 'loot');
      this.p.stats.plunder += w.gold;
    }
    void mul;
  }

  private checkOp() {
    const op = this.op, a = this.p.active;
    if (!op || !a || a.id !== op.id) return;
    const need = op.count ?? 1;
    let done = false;
    if (op.kind === 'treasure') done = a.found.length >= Math.min(need, a.found.length + this.digMap.size);
    else if (op.kind === 'sink' || op.kind === 'convoy') done = a.sunk >= need;
    else if (op.kind === 'assault') done = a.killed >= need && (!op.fleet || a.sunk >= op.fleet.length);
    else if (op.kind === 'boss') done = a.sunk >= 1 && a.found.length >= 1;
    else if (op.kind === 'reach') done = (this.mode === 'port' || this.mode === 'land') && this.p.island === op.island;
    if (op.kind === 'treasure' && this.digMap.size === 0 && a.found.length > 0) done = true;
    if (done) void this.completeOp(op);
    else this.pushObjective();
  }

  private async completeOp(op: OpDef) {
    if (this.completing) return;
    this.completing = true;
    const before = chapterOf(new Set(this.p.done));
    const kind: TaskKind | null = op.task ?? (op.act ? 'story' : null);
    let paid: { gold: number; jewels: number; diamonds: number } | null = null;
    if (this.run && kind) {
      // The server pays a task no sooner than task_after_start seconds into its run.
      const age = (Date.now() - Date.parse(this.run.startedAt)) / 1000;
      if (age < RULES.task_after_start + 1) await new Promise((r) => setTimeout(r, (RULES.task_after_start + 1 - age) * 1000));
      const r = await cloud.completeTask(this.run.id, kind);
      if (r.ok) { paid = r.reward; this.run = null; }
    }
    if (this.run) await this.closeRun('success');
    if (op.act && !this.p.done.includes(op.id)) this.p.done.push(op.id);
    if (!op.act && !this.p.tasksDone.includes(op.id)) this.p.tasksDone.push(op.id);
    this.p.active = null;
    this.op = null;
    this.digMap.clear();
    this.completing = false;
    this.w.coop?.setOperation(null);
    this.w.audio.music('victory');
    this.w.audio.play('crowd_cheer');
    this.w.post.flash(new THREE.Color(1, 0.85, 0.5), 0.35);
    const xp = kind ? TASK_REWARDS[kind].xp : 100;
    if (paid) this.p.stats.plunder += paid.gold;
    this.celebrate({ kind: 'quest', title: op.title, sub: paid ? 'Complete! Reward paid.' : 'Complete!', reward: { ...(paid ?? { gold: 0, jewels: 0, diamonds: 0 }), xp } });
    this.gainXp(xp);
    this.speak(op.outro);
    hud.set({ objective: null });
    await this.ensurePatrolRun();
    this.refreshOperations();
    const after = chapterOf(new Set(this.p.done));
    if (after > before || (op.id === 'drowned-crown')) {
      const act = ACTS[before - 1], nextAct = ACTS[after - 1];
      this.later(2.5, () => {
        const shot = this.victoryScene({ title: `Chapter ${before} complete`, sub: act.title });
        void shot.then(() => this.celebrate({ kind: 'chapter', title: `Chapter ${before} complete: ${act.title}`, sub: `Unlocked: ${act.unlock}` }));
      });
      if (after > before) this.later(19, () => this.celebrate({ kind: 'chapter', title: `Chapter ${after}: ${nextAct.title}`, sub: nextAct.sub }));
    }
    // A story operation that does not end a chapter still gets its moment: one short shot with the reward card.
    else if (op.act) this.later(1.2, () => void this.victoryScene({ short: true, title: op.title, sub: paid ? `Complete! ${paid.gold} gold` : 'Complete!' }));
    const next = available(new Set(this.p.done))[0];
    if (next) {
      this.p.tracked = next.id;
      this.later(8, () => hud.toast(`Next: ${next.title}. Open the quest log (J) to set out.`, 'info', 6000));
    }
    if (op.id === 'drowned-crown') this.later(6, () => hud.set({ subtitle: { speaker: 'The Gilded Reach', line: 'The Crown is yours. Your legend sails on: keep plundering.' } }));
    void this.save(true);
  }

  // ---------------------------------------------------------------- progression

  /** Adds captain XP and celebrates a new rank. */
  private gainXp(n: number, why?: string) {
    const before = rankOf(this.p.xp);
    this.p.xp += n;
    const after = rankOf(this.p.xp);
    if (why) hud.toast(`${why}: +${n} XP`, 'info', 3500);
    if (after > before) {
      const r = RANKS[after - 1];
      this.later(1.5, () => this.celebrate({ kind: 'rank', title: `Rank ${after}: ${r.title}`, sub: r.reward || undefined }));
    }
    this.pushRank();
  }

  /** Big cards (quest done, rank up, new chapter) wait their turn, and never cover a menu or a cutscene. */
  private cheers: NonNullable<ReturnType<typeof hud.get>['celebrate']>[] = [];
  private cheerT = 0;
  private celebrate(c: NonNullable<ReturnType<typeof hud.get>['celebrate']>) {
    this.cheers.push(c);
  }

  private tickCheers(dt: number) {
    const showing = hud.get().celebrate;
    const blocked = !!hud.get().menu || !!this.w.cinema?.playing || this.busy;
    if (showing) {
      this.cheerT -= dt;
      // A menu opened over the card: take it down and show it again afterwards.
      if (blocked) { this.cheers.unshift(showing); hud.set({ celebrate: null }); }
      else if (this.cheerT <= 0) hud.set({ celebrate: null });
      return;
    }
    if (blocked || !this.cheers.length) return;
    const c = this.cheers.shift()!;
    hud.set({ celebrate: c });
    this.cheerT = 5.5;
    this.w.audio.play(c.kind === 'quest' ? 'coins' : 'crowd_cheer');
  }

  private pushRank() {
    const r = rankOf(this.p.xp), cur = RANKS[r - 1], nxt = RANKS[r] ?? null;
    hud.set({ rank: { rank: r, title: cur.title, xp: this.p.xp, from: cur.xp, next: nxt?.xp ?? null, reward: nxt?.reward ?? '' } });
  }

  /** The quest log, the job board, the chapter and the rank. */
  private pushProgress() {
    const done = new Set(this.p.done), n = chapterOf(done), act = ACTS[n - 1];
    const card = (o: OpDef, state: Quest['state']): Quest => {
      const isl = ISLANDS.find((i) => i.id === o.island)!, k: TaskKind = o.task ?? 'story', r = TASK_REWARDS[k];
      const active = this.p.active?.id === o.id;
      return {
        id: o.id, kind: k, title: o.title, blurb: o.blurb, danger: isl.danger, state,
        next: active ? this.nextStep(o) : state === 'offered' ? `Accept, then sail to ${isl.name}` : 'Done',
        target: { x: isl.x, z: isl.z, label: isl.name },
        progress: active && o.count && o.kind !== 'reach' ? { done: this.progressOf(o), of: o.count } : null,
        reward: { gold: r.gold, jewels: r.jewels, diamonds: r.diamonds, xp: r.xp },
      };
    };
    const quests: Quest[] = [];
    const main = (this.op && this.op.act ? this.op : null) ?? available(done)[0];
    if (main) quests.push(card(main, this.p.active?.id === main.id ? 'active' : 'offered'));
    for (const o of available(done)) if (o !== main) quests.push(card(o, 'offered'));
    if (this.op && !this.op.act) quests.push(card(this.op, 'active'));
    const board = contracts(this.p.day, done).filter((o) => !this.p.tasksDone.includes(o.id))
      .map((o) => card(o, this.p.active?.id === o.id ? 'active' : 'offered'));
    const tracked = this.p.active?.id ?? (this.p.tracked && quests.some((q) => q.id === this.p.tracked) ? this.p.tracked : main?.id ?? null);
    hud.set({ quests, board, tracked, chapter: { n, title: act.title, sub: act.sub } });
    this.pushRank();
  }

  private progressOf(o: OpDef) {
    const a = this.p.active;
    if (!a) return 0;
    if (o.kind === 'treasure') return a.found.length;
    if (o.kind === 'sink' || o.kind === 'convoy') return a.sunk;
    if (o.kind === 'assault') return a.killed;
    return 0;
  }

  /** The next thing to do for the active operation, as a short imperative. */
  private nextStep(o: OpDef): string {
    const isl = ISLANDS.find((i) => i.id === o.island)!;
    const here = this.p.island === o.island && this.mode !== 'sea';
    const me = this.mode === 'land' ? this.w.land.player?.pos : this.w.naval.player?.position;
    const far = !me || Math.hypot(me.x - isl.x, me.z - isl.z) > isl.radius + 700;
    const left = (o.count ?? 1) - this.progressOf(o);
    switch (o.kind) {
      case 'reach': return here ? 'Done' : isl.port ? `Sail to ${isl.name} and dock (F)` : `Sail to ${isl.name} and go ashore (F)`;
      case 'sink': case 'convoy': return far ? `Sail to ${isl.name}` : `Sink the enemy ships (${left} left)`;
      case 'assault': return here ? `Beat the defenders (${left} left)` : `Sail to ${isl.name} and go ashore (F)`;
      case 'treasure': return here ? `Follow the map, search and dig (${left} left)` : `Sail to ${isl.name} and go ashore (F)`;
      case 'boss': return this.p.active?.sunk ? 'Go ashore and dig up the Crown' : 'Sink the Iron Sovereign';
    }
    return o.blurb;
  }

  private pushObjective() {
    const op = this.op, a = this.p.active;
    if (!op || !a) {
      hud.set({ objective: this.course ? { title: 'Course set', detail: 'Follow the compass marker', x: this.course.x, z: this.course.z } : null });
      return;
    }
    const isl = this.w.islands.list.find((i) => i.id === op.island);
    const need = op.count ?? 1;
    let detail = op.blurb;
    if (op.kind === 'treasure') detail = `Chests found: ${a.found.length} / ${Math.min(need, a.found.length + this.digMap.size)}`;
    if (op.kind === 'sink' || op.kind === 'convoy') detail = `Ships taken: ${a.sunk} / ${need}`;
    if (op.kind === 'assault') detail = `Defenders beaten: ${a.killed} / ${need}`;
    if (op.kind === 'boss') detail = a.sunk ? 'Dig up the Crown' : 'Sink the Iron Sovereign';
    // Point at the nearest dig site when ashore, else the island.
    let tx = isl?.center.x, tz = isl?.center.z;
    if (this.mode === 'land' && isl) {
      // Point at the map's search circle, never at the chest itself: finding it is the game.
      const m = hud.get().treasureMap;
      if (m && !m.found) { tx = m.x; tz = m.z; detail += ` · ${m.clue}`; }
    }
    hud.set({ objective: { title: op.title, detail, x: tx, z: tz } });
  }

  private nearestDigAny(isl: IslandInfo) {
    const p = this.w.land.player?.pos;
    let best: DigSite | null = null, bd = Infinity;
    for (const s of isl.digSites) {
      if (!this.digMap.has(s.id)) continue;
      const d = p ? Math.hypot(s.pos.x - p.x, s.pos.z - p.z) : 0;
      if (d < bd) { bd = d; best = s; }
    }
    return best;
  }

  private speak(lines?: [string, string][]) {
    if (!lines?.length) return;
    lines.forEach(([speaker, line], i) => {
      this.later(i * 4.5, () => hud.set({ subtitle: { speaker, line } }));
    });
    this.later(lines.length * 4.5, () => hud.set({ subtitle: null }));
  }

  // ---------------------------------------------------------------- world

  private tickWeather(dt: number) {
    const { env } = this.w;
    // Cutscenes set their own sky (and put the player's back after).
    if (this.w.cinema?.playing) return;
    const me = this.mode === 'land' ? this.w.land.player?.pos : this.w.naval.player?.position;
    // The eye of the storm is always stormy.
    const storm = ISLANDS.find((i) => i.id === 'storms-eye')!;
    const inStorm = !!me && Math.hypot(me.x - storm.x, me.z - storm.z) < 1100;
    const h = hud.get().hazard;
    if (inStorm && !h) hud.set({ hazard: { kind: 'storm', text: "The Storm's Eye: big waves, keep your sails short" } });
    if (!inStorm && h?.kind === 'storm') hud.set({ hazard: null });
    if (inStorm) {
      if (env.weather !== 'storm') env.setWeather('storm', 25);
      this.weatherT = 60;
      return;
    }
    this.weatherT -= dt;
    if (this.weatherT > 0) return;
    const rng = Math.random();
    const next: Weather = rng < 0.45 ? 'clear' : rng < 0.7 ? 'cloudy' : rng < 0.82 ? 'fog' : rng < 0.95 ? 'rain' : 'storm';
    env.setWeather(next, 40);
    this.weatherT = 180 + Math.random() * 240;
  }

  private islandMarkers(): MapMarker[] {
    return this.w.islands.list.map((i) => ({ id: `${MARK}isl:${i.id}`, kind: i.port ? 'port' : 'island', x: i.center.x, z: i.center.z, label: i.name }));
  }

  private pushHud() {
    const { naval, land, env, engine, audio } = this.w;
    const prompt = this.contextPrompt();
    const cur = hud.get().prompt;
    const landPrompt = this.mode === 'land' && land.dig.prompt;
    if (!landPrompt && cur?.text !== 'Board') {
      if (prompt && cur?.text !== prompt.text) hud.set({ prompt: { text: prompt.text, action: 'board' } });
      if (!prompt && cur && cur.action === 'board' && cur.text !== 'Board') hud.set({ prompt: null });
    }

    // Markers: islands, objective, dig sites and the captain on foot. Other systems own their own prefixes.
    const mine: MapMarker[] = this.islandMarkers();
    const obj = hud.get().objective;
    if (obj?.x !== undefined && obj.z !== undefined) mine.push({ id: `${MARK}obj`, kind: 'objective', x: obj.x, z: obj.z, label: obj.title });
    if (this.mode === 'land' && land.player) {
      mine.push({ id: `${MARK}me`, kind: 'player', x: land.player.pos.x, z: land.player.pos.z, heading: land.player.yaw });
      const isl = this.landing?.island;
      const m = hud.get().treasureMap;
      if (isl && m && !m.found) mine.push({ id: `${MARK}dig:map`, kind: 'dig', x: m.x, z: m.z });
    }
    const others = hud.get().markers.filter((m) => !m.id.startsWith(MARK) && !(this.mode === 'land' && m.kind === 'player'));
    hud.set({
      markers: [...others, ...mine],
      timeOfDay: env.timeOfDay,
      weather: env.weather,
      notoriety: naval.notoriety,
      stats: { fps: Math.round(engine.stats.fps), backend: engine.stats.backend, tier: engine.quality.tier, width: engine.stats.width, height: engine.stats.height, scale: engine.renderScale },
      captain: this.captainCard(),
    });

    // Music follows danger.
    const nearFoe = naval.ships.some((s) => s.faction === 'navy' && s.alive && !s.surrendered && naval.player && s.position.distanceTo(naval.player.position) < 450);
    // A cutscene scores itself: the danger music waits until it ends.
    const scene = !!this.w.cinema?.playing;
    if (this.mode === 'sea') {
      if (nearFoe) this.combatT = Math.max(this.combatT, 8);
      if (!scene) audio.music(this.combatT > 0 ? 'battle' : 'sail');
      audio.setAmbience({ wind: clamp(env.windSpeed / 18, 0.2, 1), rain: env.storminess });
    } else if (this.mode === 'land') {
      const alerted = land.enemies.some((e) => e.alive && e.target !== null);
      if (!scene) audio.music(alerted ? 'battle' : 'calm');
      audio.setAmbience({ rain: env.storminess });
    }
    if (this.mode === 'sea' || this.mode === 'land') this.pushObjective();
    if (this.mode !== 'title' && --this.progressN <= 0) { this.progressN = 4; this.pushProgress(); }
  }

  private captainCard() {
    const s = this.p.stats;
    const done = this.p.done.length;
    const rank = done >= 10 ? 'Pirate King' : done >= 7 ? 'Commodore of the Black' : done >= 4 ? 'Captain' : done >= 2 ? 'First Mate' : 'Castaway';
    return {
      name: this.p.captain, rank,
      stats: [
        { label: 'Plunder', value: `${s.plunder.toLocaleString()} gold` },
        { label: 'Ships taken', value: String(s.sunk) },
        { label: 'Chests dug', value: String(s.digs) },
        { label: 'Foes beaten', value: String(s.kills) },
        { label: 'Story', value: `${done} / ${STORY.length}` },
        { label: 'Time at sea', value: `${Math.floor(s.seconds / 3600)}h ${Math.floor((s.seconds % 3600) / 60)}m` },
      ],
    };
  }

  // ---------------------------------------------------------------- commands from the interface

  private async command(c: Command) {
    const { engine, naval } = this.w;
    switch (c.type) {
      case 'start':
        if (this.mode === 'title') this.transition(() => this.startPlaying());
        break;
      case 'newGame':
        if (this.mode !== 'title') break;
        await this.closeRun('abandoned');
        this.p = { ...newProgress(), settings: this.p.settings };
        this.p.ship = this.startSpot();
        this.placeShip(new THREE.Vector3(this.p.ship.x, 0, this.p.ship.z), this.p.ship.heading);
        this.transition(() => this.startPlaying());
        break;
      case 'respawn':
        if (this.mode === 'dead') this.respawn();
        break;
      case 'quitToTitle':
        this.w.coop?.leave();
        await this.save(true);
        location.reload();
        break;
      case 'menu':
        engine.paused = c.menu !== null && c.menu !== 'map';
        if (c.menu === 'operations') this.refreshOperations();
        document.exitPointerLock?.();
        break;
      case 'resume':
        engine.paused = false;
        hud.set({ menu: null });
        break;
      case 'acceptQuest':
        await this.startOperation(c.id);
        break;
      case 'trackQuest':
        this.p.tracked = c.id;
        this.pushProgress();
        break;
      case 'abandonQuest':
        if (this.p.active?.id === c.id) {
          await this.closeRun('abandoned');
          this.p.active = null;
          this.op = null;
          this.digMap.clear();
          hud.set({ objective: null });
          await this.ensurePatrolRun();
          this.refreshOperations();
          hud.toast('Quest abandoned. You can take it again from the board.', 'info');
        }
        break;
      case 'startOperation':
        await this.startOperation(c.id);
        break;
      case 'setCourse':
        this.course = { x: c.x, z: c.z };
        hud.toast('Course set', 'info', 1800);
        this.pushObjective();
        break;
      case 'fastTravel': {
        const isl = this.w.islands.list.find((i) => i.id === c.islandId);
        if (!isl || this.mode !== 'port' && this.mode !== 'sea') break;
        if (this.combatT > 0) { hud.toast('Not with enemies about!', 'warn'); break; }
        const a = isl.anchorages[0] ?? isl.center.clone().add(_v.set(isl.radius + 120, 0, 0));
        hud.set({ menu: null });
        engine.paused = false;
        this.transition(() => {
          const h = Math.atan2(isl.center.x - a.x, isl.center.z - a.z);
          this.placeShip(a, h);
          this.w.islands.warm(a.x, a.z);
          this.enterSea();
          this.w.env.setTimeOfDay((this.w.env.timeOfDay + 3) % 24);
        });
        break;
      }
      case 'buyShip': {
        const r = await cloud.buyShip(c.id as ShipClass);
        if (r.ok) { hud.toast(`The ${SHIPS[c.id as ShipClass].name} is yours`, 'loot'); this.w.audio.play('ui_buy'); await cloud.selectShip(c.id as ShipClass); this.refitShip(); }
        else hud.toast(this.why(r.reason), 'warn');
        break;
      }
      case 'selectShip': {
        const r = await cloud.selectShip(c.id as ShipClass);
        if (r.ok) this.refitShip(); else hud.toast(this.why(r.reason), 'warn');
        break;
      }
      case 'buyUpgrade': {
        const r = await cloud.buyUpgrade(c.id as UpgradeTrack);
        if (r.ok) { hud.toast('Upgrade fitted', 'loot'); this.w.audio.play('ui_buy'); this.refitShip(); }
        else hud.toast(this.why(r.reason), 'warn');
        break;
      }
      case 'buyAmmo': {
        const r = await cloud.buyAmmo(c.ammo as AmmoId);
        if (r.ok) { hud.toast(`${AMMO[c.ammo as AmmoId].name} in the magazine`, 'loot'); this.w.audio.play('ui_buy'); naval.unlockedAmmo = r.owned.ammo; }
        else hud.toast(this.why(r.reason), 'warn');
        break;
      }
      case 'quality':
        engine.setQuality(c.tier === 'auto' ? engine.quality.tier : c.tier);
        this.w.post.setQuality();
        this.w.audio.setQuality(engine.quality.tier);
        break;
      case 'setting':
        this.p.settings[c.key] = c.value;
        this.applySettings({ [c.key]: c.value });
        break;
      default:
        break;
    }
  }

  private why(reason: string | null) {
    if (reason === 'not-enough') return 'Not enough treasure';
    if (reason === 'owned' || reason === 'already') return 'Already yours';
    if (reason === 'level') return 'Buy the earlier levels first';
    if (reason === 'max-level') return 'Fully upgraded';
    if (reason === 'shop' || reason === 'rewards') return 'Easy there: too many orders at once';
    return 'The shipwright shakes her head';
  }

  /** After buying a ship or upgrade in port, rebuild the player's ship with the new class and levels. */
  private refitShip() {
    const s = this.w.naval.player;
    if (!s) return;
    this.p.ship = { ...this.p.ship, x: s.position.x, z: s.position.z, heading: s.heading };
    const ns = this.spawnShip(hud.get().owned?.ship ?? s.cls);
    ns.anchored = this.mode !== 'sea';
    if (this.mode !== 'sea') this.w.naval.setControlsEnabled(false);
    this.w.land.player?.setUpgrades(this.captainUpgrades());
    void this.save(true);
  }

  /** The captain's shipyard levels for the land player. All of them: leaving one out after a purchase in port would
   *  take the musket or the powder bombs out of his hands until the next landing. */
  private captainUpgrades() {
    const up = hud.get().owned?.upgrades;
    return {
      blade: up?.blade ?? 0, pistol: up?.pistol ?? 0, vitality: up?.vitality ?? 0,
      musket: up?.musket ?? 0, blunderbuss: up?.blunderbuss ?? 0, grenades: up?.grenades ?? 0,
    };
  }

  private applySettings(s: Record<string, number | boolean | string>) {
    const { engine, audio } = this.w;
    for (const [k, v] of Object.entries(s)) {
      if (k === 'master' || k === 'music' || k === 'sfx') audio.setVolume(k, Number(v));
      if (k === 'mouseSens' || k === 'touchSens') engine.input.sensitivity = Number(v);
      if (k === 'invertY') engine.input.invertY = !!v;
      if (k === 'resolution' && isResolutionChoice(v)) engine.setResolution(v);
    }
  }

  // ---------------------------------------------------------------- saving

  private async save(now = false) {
    const s = this.w.naval.player;
    if (s && s.alive && this.mode !== 'title') this.p.ship = { x: s.position.x, z: s.position.z, heading: s.heading, cls: s.cls };
    const r = await cloud.save(this.p as unknown as Record<string, unknown>);
    if (now) await cloud.flush();
    if (r.status === 'conflict' && r.data) {
      this.p = parseProgress(r.data);
      hud.toast('Loaded newer progress from another device', 'info');
    }
    hud.set({ hasSave: true });
  }
}
