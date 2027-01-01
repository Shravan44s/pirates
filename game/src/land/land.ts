/**
 * Everything on foot, behind one Tickable: the captain, the crew who follow, the enemies on the island, combat, digging
 * up treasure and the third-person camera. The game flow loads it once, then spawns the player at a landing and enemies
 * at camps, and listens to the callbacks.
 *
 *   const land = engine.add(new Land({ engine, env, vfx, audio, islands, ocean }));
 *   await land.load();
 *   land.spawnPlayer(landing.pos, yaw);
 *   land.spawnCrew(2);
 *   land.spawnEnemies(camp, 4, 'marine', island.danger);
 *   land.dig.begin(site);
 */
import * as THREE from 'three/webgpu';
import type { AudioAPI, EnvironmentAPI, IslandsAPI, OceanAPI, Tickable, VfxAPI } from '../core/types';
import type { Engine } from '../core/engine';
import { hud } from '../ui-bridge/store';
import { loadCharacterAssets, type CharacterAssets } from './assets';
import { Character, type GroundFn } from './character';
import { CombatWorld, type Fighter, type Hit } from './combat';
import { Dig, type Prompt } from './dig';
import { Squad, type Npc, type NpcKind } from './enemies';
import { Player } from './player';
import { dress, template, type Variant } from './variants';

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
  /** Upgrade levels 0..5 (see story/data UPGRADES). */
  upgrades?: { blade?: number; pistol?: number; vitality?: number };
}

export class Land implements Tickable {
  player: Player | null = null;
  dig!: Dig;
  onPlayerDeath: (() => void) | null = null;
  onEnemyKilled: ((kind: NpcKind) => void) | null = null;
  onChestOpened: ((siteId: string) => void) | null = null;
  onCarryChanged: ((carrying: boolean) => void) | null = null;

  private assets: CharacterAssets | null = null;
  private combat!: CombatWorld;
  private squad!: Squad;
  private readonly ground: GroundFn;
  private readonly water: (x: number, z: number) => number;
  private cameraActive = true;
  private shownPrompt = '';
  private bossShown = '';

  constructor(private o: LandOptions) {
    this.ground = (x, z) => o.islands.groundHeight(x, z);
    this.water = o.ocean ? (x, z) => o.ocean!.heightAt(x, z) : () => 0;
    o.engine.canvas.addEventListener('pointerdown', this.onPointer);
  }

  get loaded() { return this.assets !== null; }

  /** Loads the characters, animations and materials (shared by every figure). */
  async load(onProgress?: (p: number) => void) {
    if (this.assets) return;
    const assets = await loadCharacterAssets(this.o.assetsBase, onProgress);
    this.assets = assets;
    const { engine, vfx, audio } = this.o;
    this.combat = new CombatWorld({ engine, vfx, audio, ground: this.ground }, assets.prop);
    this.squad = new Squad({ engine, combat: this.combat, ground: this.ground, water: this.water, makeChar: (k, s) => this.makeChar(k, s) });
    this.squad.onKilled = (n: Npc) => this.onEnemyKilled?.(n.kind);
    this.dig = new Dig({ engine, vfx, audio, islands: this.o.islands, ground: this.ground }, () => this.player, assets.prop, assets.prop);
    this.dig.onChestOpened = (id) => this.onChestOpened?.(id);
    this.dig.onCarryChanged = (on) => this.onCarryChanged?.(on);
  }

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
      onShot: () => this.squad.noise(p.pos, 30, p),
    }, at, yaw);
    if (look.upgrades) p.setUpgrades(look.upgrades);
    p.camera.active = this.cameraActive;
    this.o.engine.scene.add(char.root);
    this.combat.add(p);
    this.squad.leader = p;
    this.squad.everyone.push(p);
    this.player = p;
    return p;
  }

  despawnPlayer() {
    const p = this.player;
    if (!p) return;
    this.dig?.cancel();
    this.squad.clear(true);
    this.combat.remove(p);
    this.squad.everyone.splice(this.squad.everyone.indexOf(p), 1);
    this.squad.leader = null;
    p.dispose();
    this.player = null;
    hud.set({ prompt: null, boss: null, aiming: false, cinematic: false });
    this.shownPrompt = '';
    this.bossShown = '';
  }

  /** Friendly sailors who follow the captain and join fights (they get back up after being knocked down). */
  spawnCrew(count: number, level = 1) {
    if (!this.player) return [];
    return this.squad.spawn(this.player.pos, count, 'crew', level);
  }

  /** Enemies around a camp. `level` 1..5 scales health, damage, accuracy and how often they block. */
  spawnEnemies(center: THREE.Vector3, count: number, kind: Exclude<NpcKind, 'crew'>, level = 1) {
    this.need();
    return this.squad.spawn(center, count, kind, level);
  }

  /** Removes all enemies (leaving the island). The crew stay with the captain. */
  clearEnemies() {
    this.squad?.clear(false);
    this.bossShown = '';
    hud.set({ boss: null });
  }

  get enemies(): readonly Npc[] { return this.squad ? this.squad.npcs.filter((n) => n.team === 'foe') : []; }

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

  // ---------------------------------------------------------------- tick

  fixed(dt: number) {
    if (!this.assets) return;
    this.player?.fixed(dt);
    this.squad.fixed(dt);
    this.dig.fixed(dt);
  }

  update(dt: number, alpha: number) {
    if (!this.assets) return;
    const e = this.o.engine;
    // Hit-stop slows game time; its own timer runs on real time.
    const realDt = e.timeScale > 0 ? dt / e.timeScale : dt;
    this.combat.update(dt, realDt);
    this.player?.update(dt, alpha);
    this.squad.update(dt, alpha);
    this.dig.update(dt, e.elapsed);
    this.hudPrompt(this.dig.prompt);
    const b = this.squad.boss();
    const key = b ? `${b.name}:${Math.round(b.hp)}` : '';
    if (key !== this.bossShown) {
      this.bossShown = key;
      hud.set({ boss: b ? { name: b.name, hp: Math.max(0, Math.round(b.hp)), maxHp: b.maxHp } : null });
    }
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
    this.dig?.dispose();
    this.combat?.dispose();
    this.o.engine.canvas.removeEventListener('pointerdown', this.onPointer);
  }
}
