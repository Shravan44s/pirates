/**
 * Background people: sailors leaning on the rail, a helmsman at the wheel, townsfolk talking on the quay. No physics and
 * no AI; one looping pose each, started at a random point so a crowd does not move in step. Add `root` to a ship or the
 * scene and register the figure with engine.add() (or call update yourself).
 */
import * as THREE from 'three/webgpu';
import type { Tickable } from '../core/types';
import { Rng } from '../core/math';
import { loadCharacterAssets } from './assets';
import { Character } from './character';
import type { ClipName } from './clips';
import { dress, template, type Variant } from './variants';

/** A looping clip, or 'helm': standing with both hands on the wheel. */
export type CrewPose = ClipName | 'helm';

export interface CrewFigureOptions {
  seed?: number | string;
  /** For the level of detail (far figures animate less often). Defaults to no reduction. */
  camera?: THREE.Camera;
  /** Carries a lit lantern in the left hand (night watch). */
  lantern?: boolean;
  /** Ground under the feet in the figure's parent space; omit for a flat deck at y = 0. */
  ground?: (x: number, z: number) => number;
}

export class CrewFigure implements Tickable {
  readonly root: THREE.Group;
  private pose: CrewPose = 'idle';
  private world = new THREE.Vector3();

  constructor(readonly char: Character, pose: CrewPose, private o: CrewFigureOptions, rng: Rng) {
    this.root = char.root;
    char.ground = o.ground ?? null;
    this.setPose(pose, rng.next());
  }

  /** Changes the pose (e.g. a sailor at the rail turns to call out). `at` 0..1 starts part-way through the loop. */
  setPose(pose: CrewPose, at = 0) {
    const c = this.char;
    this.pose = pose;
    c.stop(0.3);
    c.setUpper(null);
    if (pose === 'helm') c.setUpper('drive', { fade: 0.3 });
    else if (pose !== 'idle') c.play(pose, { fade: 0.3, from: at * (c.template.body.clips.get(pose)?.duration ?? 0) });
    if (this.o.lantern) c.setGear('lanternHand', true);
  }

  get currentPose() { return this.pose; }

  update(dt: number) {
    if (this.o.camera) this.char.cameraDistance = this.o.camera.position.distanceTo(this.root.getWorldPosition(this.world));
    this.char.update(dt);
  }

  dispose() {
    this.root.removeFromParent();
    this.char.dispose();
  }
}

/** Builds a dressed figure of a variant in a pose (the character assets load on first use and are shared). */
export async function createCrewFigure(variant: Variant, pose: CrewPose = 'idle', opts: CrewFigureOptions = {}) {
  const assets = await loadCharacterAssets();
  const seed = opts.seed ?? Math.floor(Math.random() * 1e9);
  const { outfit, look } = dress(variant, seed);
  if (opts.lantern) outfit.gear = { ...outfit.gear, lantern: true };
  const char = new Character(template(assets, outfit), look);
  return new CrewFigure(char, pose, opts, new Rng(`${seed}-pose`));
}
