/**
 * The islands of the Gilded Reach (IslandsAPI). Every island in ISLANDS gets terrain from its authored layout
 * (world/layouts.ts), a far silhouette from the start, and — when the camera comes near — the 2 m terrain, a Rapier
 * heightfield, vegetation and props, streamed in over a few frames and dropped again when it sails away.
 *
 *   new Islands(scene, physics?, quality?, env?)
 */
import * as THREE from 'three/webgpu';
import type RAPIER from '@dimforge/rapier3d-simd-compat';
import type { Physics } from '../core/physics';
import { TIERS } from '../core/quality';
import type { Biome, DigSite, EnvironmentAPI, IslandInfo, IslandsAPI, Quality } from '../core/types';
import { ISLANDS } from '../story/data';
import { LAYOUTS } from './layouts';
import type { Where } from './layout-types';
import { Noise } from './noise';
import { deepFloor, IslandShape } from './shape';
import { SplatPainter } from './splat';
import { IslandTerrain } from './terrain';
import { terrainMaterial } from './terrain-material';
import { IslandProps, propMaterials } from './props';
import { IslandVegetation, VegetationAssets } from './vegetation';

const NEAR_IN = 560; // m from the coast: stream detail in
const NEAR_OUT = 700; // ... and out (hysteresis)
const EVICT = 1500; // drop the fine grid entirely
const PROPS_VISIBLE = 2200; // big props (fort, town) stay visible from far out at sea
const PACE = 0.75;

interface Runtime {
  info: IslandInfo;
  shape: IslandShape;
  painter: SplatPainter;
  terrain: IslandTerrain;
  near: boolean;
  collider: RAPIER.Collider | null;
  props: IslandProps | null;
  veg: IslandVegetation | null;
  landmarks: Map<string, THREE.Vector3>;
  dug: Set<string>;
}

const _n = new THREE.Vector3();

export class Islands implements IslandsAPI {
  readonly list: IslandInfo[] = [];
  readonly group = new THREE.Group();
  seabed?: { texture: THREE.Texture; minX: number; minZ: number; size: number };
  private readonly rts: Runtime[] = [];
  private readonly noise = new Noise('reach-floor');
  private readonly quality: Quality;
  private readonly materials = new Map<Biome, THREE.Material>();
  private readonly vegAssets: VegetationAssets;
  private readonly siteIsland = new Map<string, Runtime>();
  private readonly pendingDug = new Set<string>();

  constructor(scene: THREE.Scene, private readonly physics?: Physics, quality?: Quality, private readonly env?: EnvironmentAPI, camera?: THREE.Camera) {
    this.quality = quality ?? TIERS.high;
    this.group.name = 'islands';
    scene.add(this.group);
    const minStep = this.quality.tier === 'low' ? 2 : 1;
    this.vegAssets = new VegetationAssets(this.quality, env);
    this.vegAssets.camera = camera ?? null;
    for (const def of ISLANDS) {
      const layout = LAYOUTS[def.id];
      if (!layout) throw new Error(`No layout for island ${def.id}`);
      const shape = new IslandShape(def, layout, this.noise);
      const painter = new SplatPainter(shape, def.biome);
      let mat = this.materials.get(def.biome);
      if (!mat) { mat = terrainMaterial(def.biome, this.quality.tier); this.materials.set(def.biome, mat); }
      const terrain = new IslandTerrain(shape, painter, mat, minStep);
      this.group.add(terrain.group);
      const rt: Runtime = { info: null as unknown as IslandInfo, shape, painter, terrain, near: false, collider: null, props: null, veg: null, landmarks: new Map(), dug: new Set() };
      rt.info = this.makeInfo(rt);
      for (const s of rt.info.digSites) this.siteIsland.set(s.id, rt);
      this.rts.push(rt);
      this.list.push(rt.info);
    }
    this.seabed = this.makeSeabed();
  }

  // ---------------------------------------------------------------- queries

  private heightWith(x: number, z: number, fineOnly: boolean) {
    let best = -Infinity;
    for (const rt of this.rts) {
      const t = rt.terrain;
      if (!t.coarse.contains(x, z)) continue;
      const f = t.fine;
      const h = f && t.ready && f.contains(x, z) ? f.sample(x, z) : fineOnly ? -Infinity : t.coarse.sample(x, z);
      if (h > best) best = h;
    }
    return best === -Infinity ? deepFloor(this.noise, x, z) : best;
  }

  groundHeight(x: number, z: number) {
    return this.heightWith(x, z, false);
  }

  groundNormal(x: number, z: number, out: THREE.Vector3) {
    const e = 1;
    const dx = this.groundHeight(x + e, z) - this.groundHeight(x - e, z);
    const dz = this.groundHeight(x, z + e) - this.groundHeight(x, z - e);
    return out.set(-dx, 2 * e, -dz).normalize();
  }

  islandAt(x: number, z: number) {
    for (const rt of this.rts) {
      if (!rt.terrain.coarse.contains(x, z)) continue;
      if (this.groundHeight(x, z) > -14) return rt.info;
    }
    return null;
  }

  depthAt(x: number, z: number) {
    return Math.max(0, -this.groundHeight(x, z));
  }

  // ---------------------------------------------------------------- streaming

  update(cameraPos: THREE.Vector3) {
    let buildBudget = 1;
    this.vegAssets.update();
    if (this.env) propMaterials().night.value = 1 - Math.min(1, this.env.daylight * 3);
    for (const rt of this.rts) {
      const d = Math.hypot(cameraPos.x - rt.shape.cx, cameraPos.z - rt.shape.cz) - rt.shape.R;
      if (!rt.near && d < NEAR_IN) rt.near = true;
      else if (rt.near && d > NEAR_OUT) rt.near = false;
      const t = rt.terrain;
      if (rt.near && !t.ready) {
        // Standing on it (spawn, teleport): build now. Approaching by sea: a slice per frame.
        if (d < 60) t.buildFine(); else if (buildBudget-- > 0) t.buildFine(28);
        if (t.ready) this.onFineReady(rt);
      }
      if (!rt.near && d > EVICT && t.ready) this.evict(rt);
      t.updateLod(cameraPos, rt.near, this.quality.shadowDistance);
      if (rt.near && t.ready) {
        if (!rt.props) this.makeProps(rt);
        if (!rt.veg && rt.props) this.makeVegetation(rt);
      }
      if (rt.props) rt.props.group.visible = d < PROPS_VISIBLE;
      if (rt.props) rt.props.update(cameraPos, rt.near);
      if (rt.veg) rt.veg.update(cameraPos, rt.near);
    }
  }

  /** Build the detail of the island around (x, z) right now (benches, spawning on land). */
  warm(x: number, z: number) {
    _n.set(x, 30, z);
    for (const rt of this.rts) {
      const d = Math.hypot(x - rt.shape.cx, z - rt.shape.cz) - rt.shape.R;
      if (d < NEAR_IN) { rt.terrain.buildFine(); rt.near = true; if (!rt.collider) this.onFineReady(rt); }
    }
    this.update(_n);
    for (const rt of this.rts) rt.veg?.finish();
    this.update(_n);
  }

  private onFineReady(rt: Runtime) {
    if (this.physics && !rt.collider) {
      const g = rt.terrain.fine!;
      const R = this.physics.R;
      const desc = R.ColliderDesc.heightfield(g.n, g.n, g.rapierBlock(0, 0, g.n), { x: g.size, y: 1, z: g.size })
        .setTranslation(g.x0 + g.size / 2, 0, g.z0 + g.size / 2)
        .setFriction(0.9);
      rt.collider = this.physics.world.createCollider(desc);
    }
    for (const id of this.pendingDug) if (this.siteIsland.get(id) === rt) this.applyDug(rt, id);
  }

  private makeProps(rt: Runtime) {
    rt.props = new IslandProps(rt.shape, rt.painter, (x, z) => this.groundHeight(x, z), this.quality, this.physics);
    this.group.add(rt.props.group);
    for (const id of rt.dug) rt.props.addHole(rt.info.digSites.find((s) => s.id === id)!.pos);
  }

  private makeVegetation(rt: Runtime) {
    // Keep plants off props, landing beaches (room for a rowboat) and dig sites.
    const ex = [...rt.props!.exclusions];
    for (const l of rt.info.landings) ex.push({ x: l.pos.x, z: l.pos.z, r: 7 });
    for (const d of rt.info.digSites) ex.push({ x: d.pos.x, z: d.pos.z, r: 2.2 });
    rt.veg = new IslandVegetation(rt.shape, rt.painter, rt.terrain, ex, this.vegAssets, this.quality);
    this.group.add(rt.veg.group);
  }

  private evict(rt: Runtime) {
    if (rt.collider && this.physics) this.physics.world.removeCollider(rt.collider, false);
    rt.collider = null;
    rt.veg?.dispose();
    rt.veg = null;
    rt.props?.dispose();
    rt.props = null;
    rt.terrain.dropFine();
  }

  setDug(siteId: string) {
    const rt = this.siteIsland.get(siteId);
    if (!rt || rt.dug.has(siteId)) return;
    if (rt.terrain.ready) this.applyDug(rt, siteId);
    else this.pendingDug.add(siteId);
  }

  private applyDug(rt: Runtime, siteId: string) {
    const site = rt.info.digSites.find((s) => s.id === siteId)!;
    rt.dug.add(siteId);
    this.pendingDug.delete(siteId);
    // The size of the hole the captain digs (dig.ts): he stands at its edge, not inside a crater.
    rt.terrain.dent(site.pos.x, site.pos.z, 1.5, 0.5);
    rt.props?.addHole(site.pos);
    if (this.physics && rt.collider) {
      this.physics.world.removeCollider(rt.collider, false);
      rt.collider = null;
      this.onFineReady(rt);
    }
  }

  // ---------------------------------------------------------------- island info

  private worldOf(rt: Runtime, w: Where) {
    const l = rt.shape.locate(w);
    const x = l[0] + rt.shape.cx, z = l[1] + rt.shape.cz;
    return new THREE.Vector3(x, rt.shape.worldHeight(x, z), z);
  }

  private makeInfo(rt: Runtime): IslandInfo {
    const { shape } = rt;
    const def = shape.def, layout = shape.layout;
    const landmarks = rt.landmarks;
    for (const p of layout.props) if (p.landmark) landmarks.set(p.landmark, this.worldOf(rt, p.at));
    for (const t of layout.trees) if (t.landmark) landmarks.set(t.landmark, this.worldOf(rt, t.at));

    const landings: IslandInfo['landings'] = [];
    const anchorages: THREE.Vector3[] = [];
    for (const deg of layout.landings) {
      const a = (deg * Math.PI) / 180, dx = Math.sin(a), dz = -Math.cos(a);
      // Walk out to the waterline, then back up the sand to ~0.5 m above the sea.
      let dist = shape.R * 0.2;
      while (dist < shape.R * 2 && shape.height(dx * dist, dz * dist) > 0.2) dist += 1;
      let back = dist;
      while (back > 0 && shape.height(dx * back, dz * back) < 0.55) back -= 0.5;
      const pos = new THREE.Vector3(shape.cx + dx * back, 0, shape.cz + dz * back);
      pos.y = shape.worldHeight(pos.x, pos.z);
      landings.push({ pos, inland: new THREE.Vector3(-dx, 0, -dz) });
      // Anchorage: out until the water is comfortably deep for a keel, plus a swinging margin.
      let out = dist;
      while (out < dist + 400 && shape.height(dx * out, dz * out) > -9) out += 2;
      out += 20;
      const ax = shape.cx + dx * out, az = shape.cz + dz * out;
      anchorages.push(new THREE.Vector3(ax, 0, az));
    }

    const digSites: DigSite[] = [];
    layout.digs.forEach((d, i) => {
      const lm = landmarks.get(d.landmark);
      if (!lm) throw new Error(`${def.id}: dig clue refers to missing landmark "${d.landmark}"`);
      const a = (d.deg * Math.PI) / 180, dist = d.paces * PACE;
      let x = lm.x + Math.sin(a) * dist, z = lm.z - Math.cos(a) * dist;
      // Keep the hole on dry, walkable ground: nudge towards the island centre if it landed in the surf or a cliff.
      for (let k = 0; k < 60; k++) {
        const h = shape.worldHeight(x, z);
        const s = Math.abs(shape.worldHeight(x + 1, z) - shape.worldHeight(x - 1, z)) + Math.abs(shape.worldHeight(x, z + 1) - shape.worldHeight(x, z - 1));
        if (h > 0.9 && s < 1.2) break;
        const vx = shape.cx - x, vz = shape.cz - z, l = Math.hypot(vx, vz) || 1;
        x += (vx / l) * 1.5; z += (vz / l) * 1.5;
      }
      if (d.paces === 0) { x += 0.6; z += 0.4; }
      digSites.push({ id: `${def.id}:${i}`, pos: new THREE.Vector3(x, shape.worldHeight(x, z), z), clue: d.clue, landmark: lm.clone() });
    });

    const camps = layout.camps.map((w) => this.worldOf(rt, w));
    const info: IslandInfo = {
      id: def.id, name: def.name, biome: def.biome,
      center: new THREE.Vector3(def.x, 0, def.z), radius: def.radius,
      landings, digSites, camps, anchorages, danger: def.danger,
      landmarks: [...landmarks].map(([name, pos]) => ({ name, pos })),
    };
    if (layout.batteries) {
      info.batteries = layout.batteries.map((w) => {
        const pos = this.worldOf(rt, w);
        const dir = new THREE.Vector3(pos.x - shape.cx, 0, pos.z - shape.cz).normalize();
        return { pos, dir };
      });
    }
    if (layout.port) {
      const f = (layout.port.mooringFace * Math.PI) / 180;
      const mooring = this.worldOf(rt, layout.port.mooring);
      mooring.y = 0;
      // The ship lies alongside the pier, bow pointing out of the harbour.
      info.port = { mooring, mooringYaw: Math.atan2(Math.sin(f), -Math.cos(f)), shipyard: this.worldOf(rt, layout.port.shipyard) };
    }
    return info;
  }

  // ---------------------------------------------------------------- seabed texture

  private makeSeabed() {
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
    for (const rt of this.rts) {
      const c = rt.terrain.coarse;
      x0 = Math.min(x0, c.x0); z0 = Math.min(z0, c.z0);
      x1 = Math.max(x1, c.x0 + c.size); z1 = Math.max(z1, c.z0 + c.size);
    }
    const size = Math.ceil(Math.max(x1 - x0, z1 - z0) / 64) * 64;
    const minX = (x0 + x1) / 2 - size / 2, minZ = (z0 + z1) / 2 - size / 2;
    const S = this.quality.tier === 'low' ? 512 : 1024;
    const data = new Uint16Array(S * S);
    const texel = size / S;
    for (let j = 0; j < S; j++) {
      const z = minZ + (j + 0.5) * texel;
      for (let i = 0; i < S; i++) data[j * S + i] = THREE.DataUtils.toHalfFloat(this.heightWith(minX + (i + 0.5) * texel, z, false));
    }
    const tex = new THREE.DataTexture(data, S, S, THREE.RedFormat, THREE.HalfFloatType);
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearFilter;
    tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.flipY = false;
    tex.needsUpdate = true;
    tex.name = 'seabed';
    return { texture: tex, minX, minZ, size };
  }

  // ---------------------------------------------------------------- debug / bench

  /** The runtime record of an island (benches). */
  debugIsland(id: string) {
    const rt = this.rts.find((r) => r.info.id === id);
    return rt ? { shape: rt.shape, terrain: rt.terrain, props: rt.props, veg: rt.veg } : null;
  }

  dispose() {
    for (const rt of this.rts) {
      if (rt.collider && this.physics) this.physics.world.removeCollider(rt.collider, false);
      rt.veg?.dispose();
      rt.props?.dispose();
      rt.terrain.dispose();
    }
    this.seabed?.texture.dispose();
    this.vegAssets.dispose();
    this.group.removeFromParent();
  }
}
