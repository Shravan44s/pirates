/**
 * Everything on foot, behind one Tickable: the captain, the crew who follow, everyone else on the island, combat, guns,
 * battles, treasure hunts, digging and the third-person camera. The game flow loads it once, then spawns the player at
 * a landing and fighters at camps, and listens to the callbacks.
 *
 *   const land = engine.add(new Land({ engine, env, vfx, audio, islands, ocean }));
 *   await land.load();
 *   land.spawnPlayer(landing.pos, yaw, { upgrades });
 *   land.spawnCrew(2);
 *   const battle = land.startSkirmish(camp, { marines: 6, rivals: 4, crew: 3, level: island.danger });
 *   land.hunt.start({ site, island, title: 'The Gull's Rest hoard' });   // or land.dig.begin(site) for a marked spot
 */
import * as THREE from 'three/webgpu';
import type { AudioAPI, EnvironmentAPI, IslandInfo, IslandsAPI, OceanAPI, Tickable, VfxAPI } from '../core/types';
import type { Engine } from '../core/engine';
import { commands, hud } from '../ui-bridge/store';
import { loadCharacterAssets, type CharacterAssets } from './assets';
import { Character, type GroundFn } from './character';
import { CombatWorld, type Fighter, type Hit } from './combat';
import { Dig, type Prompt } from './dig';
import type { Npc, NpcKind } from './enemies';
import { GunProps, isLongGun, musketMuzzle } from './guns';
import { Hunt } from './hunt';
import { CombatMarks, SIDE_COLOR } from './marks';
import { Player, type PlayerUpgrades } from './player';
import { Skirmish, type SkirmishOptions } from './skirmish';
import { Squad } from './squad';
import { Traps, type Hazard } from './traps';
import { dress, template, type Variant } from './variants';

export type { SkirmishOptions } from './skirmish';
export type { HuntOptions } from './hunt';
export type { Hazard, TrapKind } from './traps';

export interface LandOptions {
  engine: Engine;
  env: EnvironmentAPI;
  vfx: VfxAPI;
  audio: AudioAPI;
  islands: IslandsAPI;
  ocean?: OceanAPI;
  /** Where the character GLBs live (default /assets/characters/). */
  assetsBase?: string;
}

export interface PlayerLook {
  variant?: 'captain' | 'captainF';
  seed?: number | string;
  /** Upgrade levels 0..5 (see story/data UPGRADES); musket, blunderbuss and grenades at 0 are not owned. */
  upgrades?: PlayerUpgrades;
}

const GLINT = { light: new THREE.Color(1, 0.82, 0.35), heavy: new THREE.Color(1, 0.12, 0.06), shot: new THREE.Color(1, 0.55, 0.2) };
const GOLD = new THREE.Color(1, 0.78, 0.22), TRACER = new THREE.Color(1, 0.75, 0.4);
const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _d = new THREE.Vector3();

export class Land implements Tickable {
  player: Player | null = null;
  dig!: Dig;
  hunt!: Hunt;
  onPlayerDeath: (() => void) | null = null;
  onEnemyKilled: ((kind: NpcKind) => void) | null = null;
  onChestOpened: ((siteId: string) => void) | null = null;
  onCarryChanged: ((carrying: boolean) => void) | null = null;
  /** A trap went off on the captain (pit, rolling barrel, bridge): the game flow shows hud.hazard. */
  onHazard: ((h: Hazard) => void) | null = null;
  /** The battles started with startSkirmish() that are still on. */
  readonly skirmishes: Skirmish[] = [];

  private assets: CharacterAssets | null = null;
  private combat!: CombatWorld;
  private squad!: Squad;
  private marks!: CombatMarks;
  private props!: GunProps;
  private traps!: Traps;
  private readonly ground: GroundFn;
  private readonly water: (x: number, z: number) => number;
  private cameraActive = true;
  private shownPrompt = '';
  private bossShown = '';
  private cueShown = '';
  private battleShown = '';
  private tracers: { a: THREE.Vector3; b: THREE.Vector3; t: number }[] = [];

  constructor(private o: LandOptions) {
    this.ground = (x, z) => o.islands.groundHeight(x, z);
    this.water = o.ocean ? (x, z) => o.ocean!.heightAt(x, z) : () => 0;
    o.engine.canvas.addEventListener('pointerdown', this.onPointer);
    // The weapon bar: a click or a tap on a slot takes that item out (the player checks it can).
    this.offCommands = commands.on((c) => { if (c.type === 'selectWeapon') this.player?.requestWeapon(c.weapon); });
  }
  private readonly offCommands: () => void;

  get loaded() { return this.assets !== null; }

  /** Loads the characters, animations and materials (shared by every figure). */
  async load(onProgress?: (p: number) => void) {
    if (this.assets) return;
    const assets = await loadCharacterAssets(this.o.assetsBase, onProgress);
    this.assets = assets;
    const { engine, vfx, audio } = this.o;
    this.combat = new CombatWorld({ engine, vfx, audio, ground: this.ground }, assets.prop);
    this.combat.onShot = (_f, a, b) => { if (this.tracers.length < 32) this.tracers.push({ a: a.clone(), b: b.clone(), t: 0 }); };
    this.squad = new Squad({ engine, combat: this.combat, ground: this.ground, water: this.water, makeChar: (k, s) => this.makeChar(k, s) });
    this.squad.onKilled = (n) => this.killed(n);
    this.squad.onVolley = (b) => {
      const first = [...b.members].find((m) => m.alive);
      if (first) audio.play('drum_alert', { pos: first.pos, volume: 0.7 });
    };
    this.marks = new CombatMarks(engine.scene);
    this.props = new GunProps(engine.scene, assets.prop);
    this.dig = new Dig({ engine, vfx, audio, islands: this.o.islands, ground: this.ground }, () => this.player, assets.prop, assets.prop);
    this.hunt = new Hunt({ engine, vfx, audio, ground: this.ground, dig: this.dig, player: () => this.player });
    this.dig.onChestOpened = (id) => { this.hunt.chestOpened(id); this.onChestOpened?.(id); };
    this.dig.onCarryChanged = (on) => this.onCarryChanged?.(on);
    this.dig.onLift = (at) => this.assignPorters(at);
    this.dig.portersAt = (out) => this.chestBetweenPorters(out);
    this.traps = new Traps({
      scene: engine.scene, physics: engine.physics, vfx, audio, combat: this.combat, ground: this.ground, water: this.water, material: assets.prop,
      player: () => this.player, onHazard: (h) => this.onHazard?.(h),
    });
  }

  /**
   * Hurdles on the island: `n` traps (pit, rolling barrel, rope bridge over a gully where the island has one), seeded,
   * away from landings, camps and dig sites. Returns their kinds and places. Cleared when the captain leaves.
   */
  placeTraps(island: IslandInfo, seed: number | string, n: number) {
    this.need();
    return this.traps.place(island, seed, n);
  }

  clearTraps() { this.traps?.clear(); }

  private need() {
    if (!this.assets) throw new Error('Land: call load() first');
    return this.assets;
  }

  /** A dressed character of a variant (any look: the same templates are reused). */
  makeFigure(variant: Variant, seed: number | string) {
    const { outfit, look } = dress(variant, seed);
    return new Character(template(this.need(), outfit), look);
  }

  private makeChar(kind: NpcKind, seed: number) {
    const female = (seed >>> 3) % 3 === 0;
    const v: Variant = kind === 'marine' ? 'marine' : kind === 'officer' ? 'officer' : kind === 'rival' ? (female ? 'rivalF' : 'rival') : female ? 'crewF' : 'crew';
    return this.makeFigure(v, `${kind}-${seed}`);
  }

  /** Puts the captain on land at `pos` facing `yaw` (0 = +Z). */
  spawnPlayer(pos: THREE.Vector3, yaw: number, look: PlayerLook = {}) {
    this.despawnPlayer();
    const assets = this.need();
    const { outfit, look: lk } = dress(look.variant ?? 'captain', look.seed ?? 'captain');
    const char = new Character(template(assets, outfit), lk);
    const at = pos.clone();
    at.y = Math.max(at.y, this.ground(at.x, at.z));
    const p = new Player(char, this.o.engine, this.combat, this.ground, {
      water: this.water,
      onDeath: () => { this.dig.drop(); this.onPlayerDeath?.(); },
      onShot: () => this.squad.noise(p.pos, 35, p),
    }, at, yaw, assets.prop);
    // Attack with the shovel in hand works the dig or the search at his feet, if there is one.
    p.onShovel = () => this.dig.useShovel() || this.hunt.useShovel();
    p.setUpgrades(look.upgrades ?? {});
    p.camera.active = this.cameraActive;
    p.props = this.props;
    this.o.engine.scene.add(char.root);
    this.combat.add(p);
    this.combat.hero = p;
    this.squad.leader = p;
    this.squad.everyone.push(p);
    this.player = p;
    return p;
  }

  despawnPlayer() {
    const p = this.player;
    if (!p) return;
    this.hunt?.stop();
    this.dig?.cancel();
    this.traps?.clear();
    this.squad.clear(true);
    this.endSkirmishes();
    this.combat.remove(p);
    this.combat.hero = null;
    this.squad.everyone.splice(this.squad.everyone.indexOf(p), 1);
    this.squad.leader = null;
    p.dispose();
    this.player = null;
    hud.set({ prompt: null, boss: null, aiming: false, cinematic: false, cue: null, battle: null });
    this.shownPrompt = '';
    this.bossShown = '';
    this.cueShown = '';
    this.battleShown = '';
  }

  /** Friendly sailors who follow the captain and join fights (they get back up after being knocked down). */
  spawnCrew(count: number, level = 1) {
    if (!this.player) return [];
    return this.squad.spawn(this.player.pos, count, 'crew', level);
  }

  /** Opponents around a camp. `level` 1..5 scales health, damage, accuracy and how often they block. */
  spawnEnemies(center: THREE.Vector3, count: number, kind: Exclude<NpcKind, 'crew'>, level = 1) {
    this.need();
    const out = this.squad.spawn(center, count, kind, level);
    // Marines at a camp stand to their muskets together.
    const marines = out.filter((n) => n.kind !== 'rival');
    if (marines.length > 1) this.squad.band('navy', marines);
    return out;
  }

  /**
   * A battle already raging around `center`: Armada marines (and an officer) against rival pirates, behind cover,
   * trading volleys; both sides turn on the captain, whose crew (topped up to `opts.crew`) fight with him. Returns the
   * battle: set `onFighterKilled(kind, byPlayer)` and `onCleared()`. It ends with clearEnemies() or `battle.end()`.
   */
  startSkirmish(center: THREE.Vector3, opts: SkirmishOptions = {}) {
    this.need();
    const e = this.o.engine;
    const s = new Skirmish({
      squad: this.squad, vfx: this.o.vfx, scene: e.scene, ground: this.ground, water: this.water, physics: e.physics, propMaterial: this.need().prop,
      player: () => this.player, spawnCrew: (n) => { this.spawnCrew(n, opts.level ?? 1); }, crewCount: () => this.crew.length,
    }, center, opts, this.player);
    this.skirmishes.push(s);
    this.o.audio.music('battle');
    return s;
  }

  /** Removes every opponent and battle (leaving the island). The crew stay with the captain. */
  clearEnemies() {
    this.squad?.clear(false);
    this.endSkirmishes();
    this.bossShown = '';
    this.battleShown = '';
    hud.set({ boss: null, battle: null, cue: null });
  }

  private endSkirmishes() {
    for (const s of this.skirmishes) s.end();
    this.skirmishes.length = 0;
  }

  /** Everyone not on the captain's side (Armada and rival pirates). */
  get enemies(): readonly Npc[] { return this.squad ? this.squad.npcs.filter((n) => n.team !== 'crew') : []; }
  /** The captain's crew on land. */
  get crew(): readonly Npc[] { return this.squad ? this.squad.npcs.filter((n) => n.team === 'crew') : []; }

  // ---------------------------------------------------------------- co-op hook (game/src/net): fighters driven by the network

  /** Adds a fighter moved by the network (a partner's captain, or a host's enemy seen by a guest) to combat and crowding. */
  addNetFighter(f: Fighter) {
    this.need();
    this.combat.add(f);
    this.squad.everyone.push(f);
  }

  removeNetFighter(f: Fighter) {
    if (!this.assets) return;
    this.combat.remove(f);
    const i = this.squad.everyone.indexOf(f);
    if (i >= 0) this.squad.everyone.splice(i, 1);
  }

  /** Applies a hit that arrived over the network, with the usual sparks, sounds and hit-stop. */
  resolveHit(from: Fighter | null, target: Fighter, hit: Hit) {
    return this.combat.resolve(from, target, hit);
  }

  /** Hands the camera to someone else (the ship, a cutscene) while the player stays in the world. */
  setCameraActive(on: boolean) {
    this.cameraActive = on;
    if (this.player) this.player.camera.active = on;
  }

  private onPointer = () => {
    if (this.player && this.cameraActive) this.o.engine.input.requestPointerLock();
  };

  private killed(n: Npc) {
    const byPlayer = !!this.player && n.lastHitBy === this.player;
    this.onEnemyKilled?.(n.kind);
    for (const s of this.skirmishes) s.killed(n, byPlayer);
  }

  // ---------------------------------------------------------------- tick

  fixed(dt: number) {
    if (!this.assets) return;
    this.player?.fixed(dt);
    this.squad.fixed(dt);
    this.hunt.fixed();
    this.dig.fixed(dt);
    this.tickPorters();
    for (const s of this.skirmishes) s.fixed(dt);
    this.traps.fixed(dt);
  }

  update(dt: number, alpha: number) {
    if (!this.assets) return;
    const e = this.o.engine;
    // Hit-stop slows game time; its own timer runs on real time.
    const realDt = e.timeScale > 0 ? dt / e.timeScale : dt;
    this.combat.update(dt, realDt);
    this.props.begin();
    this.player?.update(dt, alpha);
    this.squad.update(dt, alpha);
    this.hideNearCamera();
    this.dig.update(dt, e.elapsed);
    this.drawNpcGuns();
    this.props.end();
    this.traps.update();
    this.drawMarks(realDt);
    this.hudPrompt(this.dig.prompt ?? this.hunt.prompt);
    const b = this.squad.boss();
    const key = b ? `${b.name}:${Math.round(b.hp)}` : '';
    if (key !== this.bossShown) {
      this.bossShown = key;
      hud.set({ boss: b ? { name: b.name, hp: Math.max(0, Math.round(b.hp)), maxHp: b.maxHp } : null });
    }
    this.hudCue();
    this.hudBattle();
  }

  /** Muskets in everyone's hands or on their backs, with the ramrod while loading. */
  /** Nobody stands in the lens: people closer than ~1.4 m to the camera are hidden (with their guns) until it moves off. */
  private hideNearCamera() {
    const cam = this.o.engine.camera.position;
    for (const n of this.squad.npcs) {
      const dx = n.pos.x - cam.x, dz = n.pos.z - cam.z, dy = n.pos.y + 1.1 - cam.y;
      n.char.root.visible = dx * dx + dz * dz + dy * dy * 0.5 > 1.4 * 1.4;
    }
  }

  // ---------------------------------------------------------------- the crew carry the chest

  /** Where the boat waits on the beach (set by the game on landing); the porters run the chest there. */
  boatAt: THREE.Vector3 | null = null;
  /** Fired when the crew have loaded the chest into the boat. */
  onChestAboard: (() => void) | null = null;
  private porters: { lead: Npc; mate: Npc; stage: 'fetch' | 'carry'; chest: THREE.Vector3 } | null = null;

  /** Two crewmen near the chest take it to the boat; false if there aren't two to spare (the captain carries it). */
  private assignPorters(at: THREE.Vector3, within = 150) {
    if (!this.boatAt) return false;
    const free = this.squad.npcs
      .filter((n) => n.team === 'crew' && n.alive && !n.porter && n.pos.distanceTo(at) < within)
      .sort((a, b) => a.pos.distanceTo(at) - b.pos.distanceTo(at));
    if (free.length < 2) return false;
    const [lead, mate] = free;
    const chest = at.clone();
    lead.setPorter({ to: chest.clone(), lead: null, mate });
    mate.setPorter({ to: chest.clone(), lead, mate: null });
    this.porters = { lead, mate, stage: 'fetch', chest };
    hud.toast(`${free.length > 2 ? 'Two of the crew' : 'Your crew'} will run the chest to the boat. You're free!`, 'loot', 4000);
    return true;
  }

  private handT = 0;
  private tickPorters() {
    const P = this.porters;
    // Still carrying it yourself (no crew were free): hand it over as soon as two of them are at your side.
    if (!P && this.dig.phase === 'carried' && this.player && (this.handT += 1 / 60) > 1) {
      this.handT = 0;
      this.dig.handOff((at) => this.assignPorters(at, 8));
    }
    if (!P) return;
    const gone = (n: Npc) => !n.alive || !this.squad.npcs.includes(n);
    if (this.dig.phase !== 'porters') { this.endPorters(); return; }
    if (gone(P.lead) || gone(P.mate)) {
      // One is down: the chest goes down on the sand, to be picked up again (by the captain, or handed to others).
      const a = gone(P.lead) ? P.mate : P.lead;
      this.dig.dropAt(P.stage === 'carry' ? a.pos.clone() : P.chest, a.yaw);
      hud.toast('A porter is down: the chest is on the sand! Pick it up (E).', 'warn', 4000);
      this.endPorters();
      return;
    }
    if (P.stage === 'fetch') {
      // Both at the chest: lift and go.
      if (P.lead.pos.distanceTo(P.chest) < 1.8 && P.mate.pos.distanceTo(P.chest) < 2.2) {
        P.stage = 'carry';
        P.lead.porter!.to.copy(this.boatAt!);
      }
      return;
    }
    if (Math.hypot(P.lead.pos.x - this.boatAt!.x, P.lead.pos.z - this.boatAt!.z) < 2.5) {
      this.dig.release();
      this.endPorters();
      this.o.audio.play('coins', { pos: this.boatAt! });
      hud.toast('The chest is in the boat!', 'loot', 3500);
      this.onChestAboard?.();
    }
  }

  private endPorters() {
    const P = this.porters;
    if (!P) return;
    for (const n of [P.lead, P.mate]) if (this.squad.npcs.includes(n)) n.setPorter(null);
    this.porters = null;
  }

  /** The chest rides between the porters' hands (null while they are still walking to it). */
  private chestBetweenPorters(out: THREE.Vector3): number | null {
    const P = this.porters;
    if (!P || P.stage !== 'carry') return null;
    P.lead.char.handsPoint(out);
    P.mate.char.handsPoint(_v);
    out.add(_v).multiplyScalar(0.5);
    out.y -= 0.2;
    return P.lead.yaw;
  }

  private drawNpcGuns() {
    for (const n of this.squad.npcs) {
      const g = n.gun, k = g?.kind;
      if (!n.char.root.visible) continue;
      if (!g || !isLongGun(k) || (n.mode === 'dead' && n.deadT > 11) || n.char.cameraDistance > 90) continue;
      const t = n.target;
      if (n.act === 'reload' && g.reloading) {
        this.props.add(n.char, 'reload', null, g.stage === 'Ramrod' ? Math.min(1, (g.t - 0.42) / 0.42) : -1, k);
      } else if (n.alive && t && (n.act === 'aim' || n.time - n.firedAt < 0.45)) {
        n.char.bones.hand_r.getWorldPosition(_v);
        _d.set(t.pos.x, t.pos.y + 1.2, t.pos.z).sub(_v).normalize();
        this.props.add(n.char, 'aim', _d, -1, k);
      } else this.props.add(n.char, 'slung', null, -1, k);
    }
  }

  /** Health bars, telegraph glints, the lock-on chevron and ball tracers. */
  private drawMarks(dt: number) {
    const m = this.marks, cam = this.o.engine.camera, p = this.player;
    m.begin();
    const now = performance.now() / 1000;
    for (const n of this.squad.npcs) {
      if (!n.alive) continue;
      const d = n.char.cameraDistance;
      if (d > 48) continue;
      const fighting = n.mode === 'fight' || n.mode === 'alert' || n.hurtAgo < 4;
      if (fighting && (n.team !== 'crew' || n.hp < n.maxHp)) {
        _v.set(n.char.root.position.x, n.char.root.position.y + 2.12, n.char.root.position.z);
        const col = n.kind === 'officer' ? SIDE_COLOR.officer : SIDE_COLOR[n.team];
        m.bar(_v, col, Math.max(0, n.hp / n.maxHp), (n.kind === 'officer' ? 0.85 : 0.6) * Math.max(1, d / 16));
      }
      if (n.glint) {
        const age = n.time - n.glint.at;
        const k = n.glint.kind;
        if (k === 'shot') {
          const k = n.gun?.kind;
          if (isLongGun(k) && n.target) { n.char.bones.hand_r.getWorldPosition(_w); _d.set(n.target.pos.x, n.target.pos.y + 1.2, n.target.pos.z).sub(_w).normalize(); musketMuzzle(n.char, _d, _v, k); }
          else n.char.muzzlePoint(_v);
        } else n.char.bladePoint(0.95, _v);
        const bright = Math.min(1, age / 0.08) * (0.75 + 0.25 * Math.sin(now * 40));
        // Bigger for whoever threatens the captain.
        const mine = n.target === p;
        m.glint(_v, GLINT[k], bright, (k === 'heavy' ? 0.55 : 0.38) * (mine ? 1.2 : 0.8) * Math.max(1, d / 10));
      }
    }
    const f = p?.focus;
    if (f && f.alive && p?.alive) {
      _v.set(f.pos.x, f.pos.y + 2.45 + Math.sin(now * 5) * 0.05, f.pos.z);
      m.chevron(_v, GOLD, 1, 0.28 * Math.max(1, f.pos.distanceTo(cam.position) / 12));
    }
    for (let i = this.tracers.length - 1; i >= 0; i--) {
      const t = this.tracers[i];
      t.t += dt;
      if (t.t > 0.14) { this.tracers.splice(i, 1); continue; }
      m.tracer(t.a, t.b, TRACER, 1 - t.t / 0.14);
    }
    // Aiming a bomb: its arc and the blast ring where it comes down.
    if (p?.alive) p.bomb.draw(m, this.ground, now);
    m.end();
  }

  /** "Dodge!" when a heavy blow or a shot is coming at the captain, "Parry!" for a cut. */
  private hudCue() {
    const p = this.player;
    let cue: { text: string; action: 'dodge' | 'aim' } | null = null;
    if (p?.alive && !p.locked) {
      for (const n of this.squad.npcs) {
        if (n.target !== p || !n.alive) continue;
        const d = n.pos.distanceTo(p.pos);
        if (n.windingUp && d < 5) { cue = n.heavyBlow || p.weapon !== 'cutlass' ? { text: 'Dodge!', action: 'dodge' } : { text: 'Parry!', action: 'aim' }; if (n.heavyBlow) break; }
        else if (!cue && n.glint?.kind === 'shot') cue = { text: 'Dodge!', action: 'dodge' };
      }
    }
    const key = cue ? cue.text : '';
    if (key === this.cueShown) return;
    this.cueShown = key;
    hud.set({ cue });
  }

  private hudBattle() {
    if (!this.skirmishes.length) return;
    let navy = 0, rival = 0;
    for (const s of this.skirmishes) { const r = s.remaining; navy += r.navy; rival += r.rival; }
    const crew = this.crew.filter((n) => n.alive).length;
    const key = `${navy}:${rival}:${crew}`;
    if (key === this.battleShown) return;
    this.battleShown = key;
    hud.set({ battle: { navy, rival, crew } });
  }

  private hudPrompt(p: Prompt) {
    const key = p ? `${p.text}|${p.hold ? Math.round((p.progress ?? 0) * 50) : ''}` : '';
    if (key === this.shownPrompt) return;
    this.shownPrompt = key;
    hud.set({ prompt: p });
  }

  dispose() {
    this.despawnPlayer();
    this.squad?.clear(true);
    this.endSkirmishes();
    this.dig?.dispose();
    this.marks?.dispose();
    this.traps?.dispose();
    this.props?.dispose();
    this.combat?.dispose();
    this.o.engine.canvas.removeEventListener('pointerdown', this.onPointer);
    this.offCommands();
  }
}
