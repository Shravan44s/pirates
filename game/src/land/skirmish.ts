/**
 * A battle already raging when the captain comes ashore: a line of Armada marines under an officer and a band of rival
 * pirates trading musket volleys across a stretch of sand, behind crates, barrels and a barricade, with smoke in the
 * air and a fire burning. Both sides turn on the captain when he joins in; his crew follow and fight with him.
 *
 *   const battle = land.startSkirmish(center, { marines: 6, rivals: 4, crew: 3, level: 2 });
 *   battle.onFighterKilled = (kind, byPlayer) => ...;
 *   battle.onCleared = () => ...;   // every marine and rival is down
 */
import * as THREE from 'three/webgpu';
import { Rng } from '../core/math';
import type { VfxAPI, VfxHandle } from '../core/types';
import type { Physics } from '../core/physics';
import type RAPIER from '@dimforge/rapier3d-simd-compat';
import type { GroundFn } from './character';
import type { Npc, NpcKind } from './enemies';
import { GeoBuilder, M, SURF, lathe } from './geo';
import type { Squad } from './squad';

export interface SkirmishOptions {
  /** Armada marines, 0..8 (default 6). */
  marines?: number;
  /** An officer leads the marines (default true when there are marines). */
  officer?: boolean;
  /** Rival pirates, 0..6 (default 4). */
  rivals?: number;
  /** The captain's crew at his side: spawns more to reach this many, 0..4 (default 3). */
  crew?: number;
  /** 1..5: health, damage, accuracy, reload speed. */
  level?: number;
  /** Unit XZ direction from the marines' line to the pirates' line. Default: across the captain's view of the centre. */
  axis?: THREE.Vector3;
  /** Distance between the two lines (default 22 m). */
  gap?: number;
  /** Crates, barrels and a barricade with colliders to take cover behind (default true). */
  cover?: boolean;
  seed?: number | string;
}

export interface SkirmishHost {
  squad: Squad;
  vfx: VfxAPI;
  scene: THREE.Scene;
  ground: GroundFn;
  water: (x: number, z: number) => number;
  physics: Physics;
  propMaterial: THREE.Material;
  player: () => { pos: THREE.Vector3 } | null;
  spawnCrew: (count: number) => void;
  crewCount: () => number;
}

type Side = 'navy' | 'rival';

const _v = new THREE.Vector3();

export class Skirmish {
  readonly fighters: Npc[] = [];
  /** Every marine and rival is down. */
  cleared = false;
  /** When one of this battle's fighters dies; `byPlayer` when the captain dealt the last blow. */
  onFighterKilled: ((kind: NpcKind, byPlayer: boolean, npc: Npc) => void) | null = null;
  /** Once, when every marine and rival of this battle is down. */
  onCleared: (() => void) | null = null;
  readonly center: THREE.Vector3;

  private props: THREE.Mesh | null = null;
  private bodies: RAPIER.RigidBody[] = [];
  private fires: VfxHandle[] = [];
  private anchors: THREE.Object3D[] = [];
  private smokeT = 0;
  private ended = false;

  constructor(private h: SkirmishHost, center: THREE.Vector3, o: SkirmishOptions, hero: { pos: THREE.Vector3; team: 'crew' } | null) {
    const rng = new Rng(`skirmish-${o.seed ?? `${Math.round(center.x)},${Math.round(center.z)}`}`);
    this.center = center.clone();
    const level = Math.max(1, Math.min(5, o.level ?? 1));
    const nMar = Math.max(0, Math.min(8, o.marines ?? 6)), nRiv = Math.max(0, Math.min(6, o.rivals ?? 4));
    const officer = (o.officer ?? true) && nMar > 0;
    // The two lines face each other across the centre, side by side in the captain's view as he walks up.
    const p = h.player();
    const axis = o.axis ? o.axis.clone().setY(0).normalize() : new THREE.Vector3(1, 0, 0);
    if (!o.axis && p) { _v.subVectors(center, p.pos).setY(0); if (_v.lengthSq() > 1) axis.set(-_v.z, 0, _v.x).normalize(); }
    const along = new THREE.Vector3(-axis.z, 0, axis.x);
    const half = (o.gap ?? 22) / 2;
    const place = (side: Side, i: number, n: number) => {
      const k = n > 1 ? i / (n - 1) - 0.5 : 0;
      const pt = center.clone().addScaledVector(axis, (side === 'navy' ? -half : half) + rng.range(-1.5, 1.5)).addScaledVector(along, k * Math.min(14, n * 2.6) + rng.range(-0.8, 0.8));
      return this.dry(pt);
    };
    const marines: Npc[] = [], rivals: Npc[] = [];
    for (let i = 0; i < nMar; i++) marines.push(h.squad.spawnAt(place('navy', i, nMar), 'marine', level, i));
    if (officer) marines.push(h.squad.spawnAt(this.dry(center.clone().addScaledVector(axis, -half - 3.5)), 'officer', level, 99));
    for (let i = 0; i < nRiv; i++) rivals.push(h.squad.spawnAt(place('rival', i, nRiv), 'rival', level, 50 + i));
    this.fighters.push(...marines, ...rivals);
    // Already fighting: each takes the nearest of the other side (or waits for the captain if there is none).
    const engage = (list: Npc[], foes: Npc[]) => {
      for (const n of list) {
        let best: Npc | null = null, bd = Infinity;
        for (const f of foes) { const d = f.pos.distanceTo(n.pos); if (d < bd) { bd = d; best = f; } }
        n.yaw = Math.atan2((best?.pos.x ?? center.x) - n.pos.x, (best?.pos.z ?? center.z) - n.pos.z);
        if (best) n.engage(best);
      }
    };
    engage(marines, rivals);
    engage(rivals, marines);
    if (marines.length) h.squad.band('navy', marines);
    // Some pirates have been loading: the battle is mid-rhythm, not at its first volley.
    for (const n of this.fighters) if (n.gun && rng.chance(0.35)) n.gun.loaded = false;
    if (o.cover ?? true) this.buildCover(center, axis, along, half, rng);
    // Smoke of the fighting so far hangs over the field.
    for (let i = 0; i < 4; i++) h.vfx.emit('cannonSmoke', _v.copy(center).addScaledVector(axis, rng.range(-half, half)).addScaledVector(along, rng.range(-6, 6)).setY(h.ground(_v.x, _v.z) + 0.5), { scale: 0.45, count: 6 });
    const want = Math.max(0, Math.min(4, o.crew ?? 3));
    if (hero && want > h.crewCount()) h.spawnCrew(want - h.crewCount());
  }

  /** Nudges a point onto dry land (towards the centre) if it fell in the water. */
  private dry(p: THREE.Vector3) {
    for (let i = 0; i < 12 && this.h.water(p.x, p.z) - this.h.ground(p.x, p.z) > 0.2; i++) p.lerp(this.center, 0.25);
    p.y = this.h.ground(p.x, p.z);
    return p;
  }

  /** Crates, barrels and a plank barricade in front of each line: one merged mesh and a few colliders. */
  private buildCover(center: THREE.Vector3, axis: THREE.Vector3, along: THREE.Vector3, half: number, rng: Rng) {
    const b = new GeoBuilder();
    const spots: THREE.Vector3[] = [];
    const { world, R } = this.h.physics;
    const put = (at: THREE.Vector3, kind: 'crate' | 'barrel' | 'barricade', yaw: number) => {
      const g = this.h.ground(at.x, at.z);
      const m = new THREE.Matrix4().compose(new THREE.Vector3(at.x, g, at.z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw), new THREE.Vector3(1, 1, 1));
      const body = world.createRigidBody(R.RigidBodyDesc.fixed().setTranslation(at.x, g, at.z).setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) }));
      if (kind === 'crate') {
        crate(b, m);
        world.createCollider(R.ColliderDesc.cuboid(0.42, 0.42, 0.42).setTranslation(0, 0.42, 0), body);
      } else if (kind === 'barrel') {
        barrel(b, m);
        world.createCollider(R.ColliderDesc.cylinder(0.45, 0.34).setTranslation(0, 0.45, 0), body);
      } else {
        barricade(b, m);
        world.createCollider(R.ColliderDesc.cuboid(1.5, 0.5, 0.15).setTranslation(0, 0.5, 0), body);
      }
      this.bodies.push(body);
      spots.push(new THREE.Vector3(at.x, g, at.z));
    };
    for (const side of [-1, 1]) {
      const line = center.clone().addScaledVector(axis, side * (half - 2.2));
      const face = Math.atan2(axis.x, axis.z);
      put(this.dry(line.clone()), 'barricade', face);
      for (let i = 0; i < 4; i++) {
        const at = this.dry(line.clone().addScaledVector(along, (i < 2 ? -1 : 1) * rng.range(3.2, 7)).addScaledVector(axis, rng.range(-1, 1) * side));
        put(at, i % 2 ? 'barrel' : 'crate', rng.range(0, Math.PI));
      }
    }
    const mesh = new THREE.Mesh(b.build(), this.h.propMaterial);
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.name = 'skirmish-cover';
    this.h.scene.add(mesh);
    this.props = mesh;
    this.h.squad.addCover(spots);
    // One barrel burns: fire and a column of smoke over the field.
    const burning = spots[2] ?? spots[0];
    if (burning) {
      const a = new THREE.Object3D();
      a.position.copy(burning).setY(burning.y + 0.9);
      this.h.scene.add(a);
      this.anchors.push(a);
      this.fires.push(this.h.vfx.attach('fire', a, undefined, 0.7), this.h.vfx.attach('smoke', a, new THREE.Vector3(0, 0.6, 0), 0.6));
    }
  }

  /** How many are still standing on each side. */
  get remaining() {
    let navy = 0, rival = 0;
    for (const n of this.fighters) if (n.alive) { if (n.team === 'navy') navy++; else rival++; }
    return { navy, rival };
  }

  /** Called by Land when any fighter dies. */
  killed(n: Npc, byPlayer: boolean) {
    if (!this.fighters.includes(n) || this.ended) return;
    this.onFighterKilled?.(n.kind, byPlayer, n);
    const r = this.remaining;
    if (!this.cleared && r.navy + r.rival === 0) { this.cleared = true; this.onCleared?.(); }
  }

  /** Every few seconds a drift of fresh gunsmoke over the field while both sides still stand. */
  fixed(dt: number) {
    if (this.ended || this.cleared) return;
    this.smokeT -= dt;
    if (this.smokeT > 0) return;
    this.smokeT = 6;
    const r = this.remaining;
    if (r.navy && r.rival) this.h.vfx.emit('cannonSmoke', _v.copy(this.center).setY(this.h.ground(this.center.x, this.center.z) + 0.6), { scale: 0.35, count: 4 });
  }

  /** Takes away the cover and the fires (the fighters are removed with land.clearEnemies()). */
  end() {
    if (this.ended) return;
    this.ended = true;
    for (const f of this.fires) f.stop();
    for (const a of this.anchors) a.removeFromParent();
    for (const body of this.bodies) this.h.physics.world.removeRigidBody(body);
    this.bodies = [];
    if (this.props) { this.props.removeFromParent(); this.props.geometry.dispose(); this.props = null; }
  }
}

function crate(b: GeoBuilder, m: THREE.Matrix4) {
  const at = (x: number, y: number, z: number, sx: number, sy: number, sz: number) => m.clone().multiply(M(x, y, z, 0, 0, 0, sx, sy, sz));
  b.add(new THREE.BoxGeometry(1, 1, 1), at(0, 0.42, 0, 0.82, 0.82, 0.82), SURF.woodLight);
  // Dark battens on the edges of each side.
  for (const s of [-1, 1]) {
    b.add(new THREE.BoxGeometry(1, 1, 1), at(0, 0.06, s * 0.42, 0.86, 0.1, 0.03), SURF.wood);
    b.add(new THREE.BoxGeometry(1, 1, 1), at(0, 0.78, s * 0.42, 0.86, 0.1, 0.03), SURF.wood);
    b.add(new THREE.BoxGeometry(1, 1, 1), at(s * 0.42, 0.42, 0, 0.03, 0.86, 0.1), SURF.wood);
  }
}

function barrel(b: GeoBuilder, m: THREE.Matrix4) {
  b.add(lathe([[0, 0], [0.3, 0], [0.34, 0.2], [0.36, 0.45], [0.34, 0.7], [0.3, 0.9], [0, 0.9]], 16), m.clone(), SURF.wood);
  for (const y of [0.12, 0.78]) b.add(new THREE.TorusGeometry(0.325, 0.015, 4, 18), m.clone().multiply(M(0, y, 0, Math.PI / 2)), SURF.iron);
}

function barricade(b: GeoBuilder, m: THREE.Matrix4) {
  const at = (x: number, y: number, z: number, rz: number, sx: number, sy: number, sz: number) => m.clone().multiply(M(x, y, z, 0, 0, rz, sx, sy, sz));
  // Three planks nailed across two posts, one askew.
  b.add(new THREE.BoxGeometry(1, 1, 1), at(0, 0.25, 0, 0, 3.0, 0.24, 0.06), SURF.wood);
  b.add(new THREE.BoxGeometry(1, 1, 1), at(0, 0.55, 0, 0.04, 2.9, 0.22, 0.06), SURF.woodLight);
  b.add(new THREE.BoxGeometry(1, 1, 1), at(0.1, 0.84, 0, -0.06, 2.6, 0.2, 0.06), SURF.wood);
  for (const x of [-1.3, 1.3]) b.add(new THREE.BoxGeometry(1, 1, 1), at(x, 0.5, -0.06, 0, 0.12, 1.05, 0.12), SURF.woodDark);
  // Sandbags at the foot.
  for (let i = 0; i < 5; i++) b.add(new THREE.SphereGeometry(0.22, 8, 6), at(-1.2 + i * 0.6, 0.11, 0.2, 0, 1.3, 0.55, 0.9), SURF.white);
}
