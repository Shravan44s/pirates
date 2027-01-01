/**
 * An island's props: places every PropSpec of its layout, merges them into one mesh per material, and owns their
 * colliders (Rapier cuboids, created while the island is near). Dug holes are drawn here too.
 */
import * as THREE from 'three/webgpu';
import type RAPIER from '@dimforge/rapier3d-simd-compat';
import { Rng } from '../core/math';
import type { Physics } from '../core/physics';
import type { Quality } from '../core/types';
import type { PropSpec } from './layout-types';
import { GeoBuilder } from './geo-builder';
import { makePropMaterials, PropBatch, type BoxCollider, type PropMat, type PropMaterials } from './props-kit';
import * as B from './props-build';
import * as L from './props-landmarks';
import type { IslandShape } from './shape';
import type { SplatPainter } from './splat';

export interface Exclusion { x: number; z: number; r: number }

let shared: PropMaterials | null = null;
/** Prop materials are shared by every island (one pipeline each). */
export const propMaterials = () => (shared ??= makePropMaterials());

const NO_SHADOW = new Set<PropMat>(['glow', 'fire', 'steam', 'lava', 'ember']);
/** On the low tier only the big surfaces cast shadows (each caster is another draw in the shadow pass). */
const LOW_SHADOW = new Set<PropMat>(['wood', 'stone', 'plaster', 'rock']);

export class IslandProps {
  readonly group = new THREE.Group();
  readonly exclusions: Exclusion[] = [];
  private readonly colliderDefs: BoxCollider[];
  private colliders: RAPIER.Collider[] = [];
  private readonly holes = new GeoBuilder();
  private holeMesh: THREE.Mesh | null = null;
  private triangles = 0;

  constructor(
    readonly shape: IslandShape,
    readonly painter: SplatPainter,
    private readonly ground: (x: number, z: number) => number,
    readonly quality: Quality,
    private readonly physics?: Physics,
  ) {
    const batch = new PropBatch();
    const rng = new Rng(`${shape.def.id}:props`);
    const l: [number, number] = [0, 0];
    for (const spec of shape.layout.props) {
      shape.locate(spec.at, l);
      const x = l[0] + shape.cx, z = l[1] + shape.cz;
      const y0 = spec.y ?? this.ground(x, z);
      const f = ((spec.face ?? 0) * Math.PI) / 180;
      const yaw = Math.atan2(Math.sin(f), -Math.cos(f));
      batch.at(x, y0, z, yaw, () => {
        const ctx: B.BuildCtx = {
          b: batch, rng: rng.fork(spec.kind + x.toFixed(0)), y0, size: spec.size ?? 1, v: spec.v ?? 1,
          groundAt: (lx, lz) => { const p = batch.world(lx, 0, lz); return this.ground(p.x, p.z); },
        };
        build(spec, ctx);
      });
    }
    this.exclusions.push(...batch.exclusions);
    this.colliderDefs = batch.colliders;
    const mats = propMaterials().mats;
    for (const [m, geo] of batch.build()) {
      const mesh = new THREE.Mesh(geo, mats[m]);
      mesh.castShadow = this.quality.tier === 'low' ? LOW_SHADOW.has(m) : !NO_SHADOW.has(m);
      mesh.receiveShadow = m !== 'fire' && m !== 'steam';
      mesh.name = `props-${m}`;
      if (m === 'steam' || m === 'fire') mesh.renderOrder = 2;
      this.triangles += (geo.index?.count ?? 0) / 3;
      this.group.add(mesh);
    }
    this.group.name = `props-${shape.def.id}`;
  }

  /** Colliders exist only while the island is near. */
  update(_cam: THREE.Vector3, near: boolean) {
    if (!this.physics) return;
    if (near && !this.colliders.length && this.colliderDefs.length) {
      const R = this.physics.R;
      for (const c of this.colliderDefs) {
        const desc = R.ColliderDesc.cuboid(c.hx, c.hy, c.hz)
          .setTranslation(c.x, c.y, c.z)
          .setRotation({ x: 0, y: Math.sin(c.yaw / 2), z: 0, w: Math.cos(c.yaw / 2) });
        this.colliders.push(this.physics.world.createCollider(desc));
      }
    } else if (!near && this.colliders.length) {
      this.removeColliders();
    }
  }

  private removeColliders() {
    for (const c of this.colliders) this.physics?.world.removeCollider(c, false);
    this.colliders = [];
  }

  /** A dug hole: dark churned soil in the dent and a ring of thrown-up dirt. */
  addHole(p: THREE.Vector3) {
    const g = this.holes;
    const seg = 14;
    g.color = [0.32, 0.24, 0.17];
    const y = this.ground(p.x, p.z);
    const c = g.vert(p.x, y - 0.55, p.z, 0, 1, 0, 0.5, 0.5);
    for (let i = 0; i <= seg; i++) {
      const a = (i / seg) * Math.PI * 2, x = p.x + Math.cos(a) * 1.15, z = p.z + Math.sin(a) * 1.15;
      g.vert(x, this.ground(x, z) + 0.02, z, 0, 1, 0, 0, 0);
    }
    for (let i = 0; i < seg; i++) g.tri(c, c + 2 + i, c + 1 + i);
    g.color = [0.5, 0.38, 0.27];
    const ring: THREE.Vector3[] = [];
    for (let i = 0; i <= seg; i++) {
      const a = (i / seg) * Math.PI * 2, x = p.x + Math.cos(a) * 1.7, z = p.z + Math.sin(a) * 1.7;
      ring.push(new THREE.Vector3(x, this.ground(x, z) + 0.05, z));
    }
    g.tube(ring, ring.map((_, i) => 0.3 + 0.15 * Math.sin(i * 2.3)), 6, 1, 0.5, () => 0, false);
    if (this.holeMesh) { this.holeMesh.geometry.dispose(); this.holeMesh.removeFromParent(); }
    this.holeMesh = new THREE.Mesh(g.build({ color: true }), propMaterials().mats.rock);
    this.holeMesh.receiveShadow = true;
    this.holeMesh.name = 'holes';
    this.group.add(this.holeMesh);
  }

  get triangleCount() { return this.triangles; }

  dispose() {
    this.removeColliders();
    for (const c of this.group.children) (c as THREE.Mesh).geometry?.dispose();
    this.group.removeFromParent();
  }
}

function build(spec: PropSpec, c: B.BuildCtx) {
  switch (spec.kind) {
    case 'hut': return B.hut(c, 0.6);
    case 'stiltHut': return B.hut(c, 2.4);
    case 'stiltHouse': return L.stiltHouse(c);
    case 'dock': return B.dock(c, spec.y ?? 1.3);
    case 'campfire': return B.campfire(c);
    case 'crates': return B.crates(c);
    case 'barrels': return B.barrels(c);
    case 'palisade': return B.palisade(c);
    case 'wreck': return B.wreck(c, false);
    case 'wreckSmall': return B.wreck(c, true);
    case 'skullRock': return L.skullRock(c);
    case 'statue': return L.statue(c);
    case 'tower': return L.tower(c);
    case 'lighthouse': return L.lighthouse(c);
    case 'warehouse': return B.warehouse(c);
    case 'tavern': return B.tavern(c);
    case 'house': return B.house(c);
    case 'shipyard': return B.shipyard(c);
    case 'fortress': return L.fortress(c);
    case 'battery': return L.battery(c);
    case 'temple': return L.temple(c);
    case 'steamVent': return L.steamVent(c);
    case 'lavaPool': return L.lavaPool(c);
    case 'stoneRing': return L.stoneRing(c);
    case 'tents': return B.tents(c);
    case 'lanternPost': return B.lanternPost(c);
    case 'boat': return B.boat(c);
    case 'gallows': return B.gallows(c);
    case 'market': return B.market(c);
    case 'ruinWall': return L.ruinWall(c);
    case 'rockArch': return L.rockArch(c);
  }
}
