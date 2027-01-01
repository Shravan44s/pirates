/**
 * Rapier physics world. The engine steps it at the fixed 60 Hz rate AFTER every system's fixed(), so forces that
 * systems add in fixed() are integrated in the same step.
 * Load with `await Physics.create()`; the WASM is embedded in the SIMD-compat build, so no bundler setup is needed.
 */
import RAPIER from '@dimforge/rapier3d-simd-compat';

export type Rapier = typeof RAPIER;

export class Physics {
  static R: Rapier;
  readonly R: Rapier;
  readonly world: RAPIER.World;
  readonly events: RAPIER.EventQueue;

  private constructor() {
    this.R = Physics.R;
    this.world = new this.R.World({ x: 0, y: -9.81, z: 0 });
    this.world.timestep = 1 / 60;
    this.events = new this.R.EventQueue(true);
  }

  static async create() {
    if (!Physics.R) {
      await RAPIER.init();
      Physics.R = RAPIER;
    }
    return new Physics();
  }

  step() {
    this.world.step(this.events);
  }

  /** Cast a ray; returns the hit distance and collider, or null. */
  ray(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxDist: number, filter?: (c: RAPIER.Collider) => boolean) {
    const ray = new this.R.Ray({ x: ox, y: oy, z: oz }, { x: dx, y: dy, z: dz });
    const hit = this.world.castRay(ray, maxDist, true, undefined, undefined, undefined, undefined, filter);
    return hit ? { toi: hit.timeOfImpact, collider: hit.collider } : null;
  }

  dispose() {
    this.events.free();
    this.world.free();
  }
}
