/**
 * The cinematics, behind one object the game flow holds.
 *
 *   const cinema = new Cinema({ engine, env, ocean, islands, naval, vfx, audio, land, post, take, give });
 *   await cinema.intro({ ship: naval.player!, hint: { text: 'Go ashore', actions: ['board'] } });
 *   void cinema.arrival(island, naval.player!);      // also chest(), sink(), boss(), victory()
 *   if (cinema.playing) return;                      // at the top of Game.fixed: the cutscene owns the input
 *
 * The director is added to the engine here: build the Cinema after the naval and land systems, so it runs after
 * their cameras each frame (that is how it glides back into them).
 */
import * as THREE from 'three/webgpu';
import type { IslandInfo } from '../core/types';
import type { Ship } from '../sea/ship';
import { Director, type DirectorPost, type Sequence, type Shot } from './director';
import { warmGulls } from './gulls';
import { introSequence, type IntroOptions } from './intro';
import { arrivalShot, bossIntro, chestShot, sinkShot, victoryShot, type ChestOptions, type VictoryOptions } from './moments';
import { deckAt, deckFigure, floorOf, helmZ, syncSky, warmVfx, type CinemaWorld } from './world';

export interface CinemaOptions extends Omit<CinemaWorld, 'director'> {
  post?: DirectorPost;
  /** Take the camera and controls from the ship / land systems. */
  take?: () => void;
  /** Give them back (to whichever system the game mode uses). */
  give?: () => void;
}

export class Cinema {
  readonly director: Director;
  readonly world: CinemaWorld;
  /** Islands already revealed this session (arrival plays once per island). */
  private seen = new Set<string>();

  constructor(o: CinemaOptions) {
    const { post, take, give, ...rest } = o;
    this.director = o.engine.add(new Director({ engine: o.engine, post, take, give, floor: floorOf(o.ocean, o.islands), afterCamera: syncSky(o.env, o.engine.camera) }));
    this.world = { ...rest, post, director: this.director };
  }

  /** A cutscene is on screen: ignore gameplay input and menus. */
  get playing() { return this.director.playing; }

  /**
   * The resolution is held while a cutscene runs: a change in sharpness mid-shot shows, and the dynamic scaler would
   * read the heavier establishing shots as a reason to drop it for the whole scene. A replacing play keeps the hold.
   */
  play(what: Shot | Sequence) {
    const engine = this.world.engine;
    engine.holdResolution = true;
    return this.director.play(what).finally(() => { engine.holdResolution = this.director.playing; });
  }
  skip() { this.director.skip(); }
  stop() { this.director.stop(); }

  /** The opening cinematic (about 45 s). */
  intro(o: IntroOptions) { return this.play(introSequence(this.world, o)); }

  /** First approach to an island (once per island per session; returns at once if already seen). */
  arrival(island: IslandInfo, from: Ship | THREE.Vector3) {
    if (this.seen.has(island.id)) return Promise.resolve();
    this.seen.add(island.id);
    return this.play(arrivalShot(this.world, island, from));
  }

  /** Mark islands as already revealed (from the save, or the start island after the intro). */
  markSeen(...ids: string[]) { for (const id of ids) this.seen.add(id); }

  /** The chest opening: start it as the captain takes hold of the lid (ChestOptions: his face, the crew, the reward). */
  chest(pos: THREE.Vector3, captain?: THREE.Vector3, o?: ChestOptions) { return this.play(chestShot(this.world, pos, captain, o)); }
  sink(ship: Ship) { return this.play(sinkShot(this.world, ship)); }
  boss(ship: Ship, name: string, sub?: string) { return this.play(bossIntro(this.world, ship, name, sub)); }
  /**
   * An operation or chapter won. At sea the captain and crew are staged on deck first (hidden until the scene starts,
   * so nothing pops in during play); ashore the captain and crew ashore act it themselves.
   */
  async victory(o: VictoryOptions = {}) {
    const s = o.ship;
    if (s && !o.short && !o.deck) {
      const z = helmZ(s) - 0.55;
      const at = (x: number, zz: number) => new THREE.Vector3(x, deckAt(s, zz), zz);
      const cast = await Promise.all([
        deckFigure(this.world, s, 'captain', 'helm', at(0, z), 0, o.captainSeed ?? 'captain'),
        deckFigure(this.world, s, 'crew', 'idle', at(1.1, -1.6), 0.3, 'rook'),
        deckFigure(this.world, s, 'crewF', 'idle', at(-1, -0.6), -0.3, 'mags'),
      ]);
      for (const a of cast) a.fig.root.visible = false;
      if (this.playing || !s.alive) { for (const a of cast) a.dispose(); return; }
      o = { ...o, deck: { captain: cast[0], crew: cast.slice(1) } };
    }
    return this.play(victoryShot(this.world, o));
  }

  /** Compiles every effect's and the gulls' shaders ahead of their first use (once the world is up: when play starts). */
  prewarm() {
    warmVfx(this.world, this.world.engine.camera.position);
    warmGulls(this.world.engine);
  }
}
