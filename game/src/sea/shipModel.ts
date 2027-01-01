/**
 * A complete procedural ship: hull + details + rig + sails + flags + instanced cannons, in three LOD levels.
 *   near: hull, wood (spars, props, rope), sails, flags, glow, cannons  -> 6 draw calls
 *   far:  hull, wood (deck + spars + stays), sails                      -> 3 draw calls
 *   distant: the same three, coarser
 * Geometry is built once per (class, faction) and shared; each ship only clones the hull's `damage` attribute.
 */
import * as THREE from 'three/webgpu';
import type { Faction } from '../core/types';
import type { ShipClass } from '../story/data';
import { LIVERIES, shipDesign, type Livery, type ShipDesign } from './design';
import { Parts } from './geo';
import { HullShape } from './hull';
import { cannonMaterial, flagMaterial, glowMaterial, hullMaterial, newPose, sailMaterial, woodMaterial, type RigPose } from './materials';
import { buildRig, type RigInfo } from './rig';
import { addHullDetails, type GunMount } from './shipDetails';

interface LevelGeo { hull: THREE.BufferGeometry; wood: THREE.BufferGeometry; sail: THREE.BufferGeometry; flag?: THREE.BufferGeometry; glow?: THREE.BufferGeometry }

export interface ShipKit {
  cls: ShipClass;
  faction: Faction;
  design: ShipDesign;
  shape: HullShape;
  rig: RigInfo;
  levels: LevelGeo[];
  guns: GunMount[];
  cannon: THREE.BufferGeometry;
  /** Points on deck where fires burn (ship space). */
  firePoints: THREE.Vector3[];
  /** Highest point of the rig (m). */
  top: number;
  /** Widest yard half-length (m). */
  yardHalf: number;
}

const kits = new Map<string, ShipKit>();

function cannonGeometry(lv: Livery) {
  const P = new Parts();
  const prof = [[0, -0.5], [0.05, -0.5], [0.075, -0.47], [0.06, -0.44], [0.105, -0.42], [0.105, -0.3], [0.095, -0.28], [0.09, 0.1],
    [0.082, 0.12], [0.078, 0.42], [0.088, 0.45], [0.088, 0.5], [0.05, 0.5], [0.05, 0.45]].map(([r, y]) => new THREE.Vector2(r, y));
  const barrel = new THREE.LatheGeometry(prof, 12).rotateX(Math.PI / 2);
  P.add(barrel, null, { color: 0x141516, rough: 0.42, metal: 0.8, grain: 0 });
  const car = { color: lv === LIVERIES.navy ? 0x6a2416 : 0x4a3424, rough: 0.8, grain: 0 };
  P.box(0, -0.16, -0.18, 0.36, 0.18, 0.62, car);
  P.box(0.15, -0.1, -0.18, 0.06, 0.2, 0.55, car);
  P.box(-0.15, -0.1, -0.18, 0.06, 0.2, 0.55, car);
  for (const [x, z] of [[0.19, 0.05], [-0.19, 0.05], [0.19, -0.42], [-0.19, -0.42]]) {
    P.add(new THREE.CylinderGeometry(0.1, 0.1, 0.05, 10).rotateZ(Math.PI / 2), new THREE.Matrix4().makeTranslation(x, -0.24, z), car);
  }
  return P.build();
}

const SAIL_EXTRA = { furl: 3, billow: 3, bnrm: 3, sailInfo: 2 };

export function shipKit(cls: ShipClass, faction: Faction): ShipKit {
  const key = `${cls}:${faction}`;
  const hit = kits.get(key);
  if (hit) return hit;
  const design = shipDesign(cls);
  const shape = new HullShape(design);
  const lv = LIVERIES[faction];
  const emblem = faction === 'navy' || faction === 'pirate';
  const levels: LevelGeo[] = [];
  let rig!: RigInfo;
  let guns: GunMount[] = [];
  let firePoints: THREE.Vector3[] = [];
  const res = [
    { nu: Math.round(Math.min(90, Math.max(44, design.L * 1.7))), nv: 18, deckNu: Math.round(Math.min(70, Math.max(30, design.L * 1.2))) },
    { nu: 30, nv: 9, deckNu: 18 },
    { nu: 10, nv: 4, deckNu: 6 },
  ];
  for (const level of [0, 1, 2] as const) {
    const r = res[level];
    const wood = new Parts();
    const sail = new Parts(SAIL_EXTRA);
    const flag = level === 0 ? new Parts({ pivot: 3 }) : null;
    const glow = level === 0 ? new Parts() : null;
    shape.buildDeckAndBulwarks(wood, r.deckNu, lv.inner, faction === 'navy' ? lv.trim.clone().multiplyScalar(0.7) : lv.wale, lv.deck);
    const info = buildRig(design, shape, lv, { wood, sail, flag }, level, emblem);
    if (level === 0) {
      rig = info;
      const det = addHullDetails(design, shape, lv, faction, wood, glow!, info, r.nu);
      guns = det.guns;
      firePoints = det.firePoints;
    }
    levels.push({
      hull: shape.buildSkin(r.nu, r.nv), wood: wood.build(), sail: sail.build(),
      flag: flag?.build(), glow: glow && glow.vertexCount ? glow.build() : undefined,
    });
  }
  const top = Math.max(...design.masts.map((m) => m.top));
  const yardHalf = Math.max(...design.masts.map((m) => design.B * 1.06 * m.yard));
  const kit: ShipKit = { cls, faction, design, shape, rig, levels, guns, cannon: cannonGeometry(lv), firePoints, top, yardHalf };
  kits.set(key, kit);
  return kit;
}

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();
const _e = new THREE.Euler();

/** One ship's visuals. Move `root`; set `pose` fields; call `setRecoil`, `addDamage`. */
export class ShipModel {
  readonly root = new THREE.Group();
  readonly lod = new THREE.LOD();
  readonly pose: RigPose = newPose();
  readonly kit: ShipKit;
  readonly cannons: THREE.InstancedMesh;
  /** The near hull's own geometry (shares everything but `damage`). */
  private hullGeo: THREE.BufferGeometry;
  private owned: THREE.BufferGeometry[] = [];
  private recoil: Float32Array;

  constructor(cls: ShipClass, faction: Faction) {
    const kit = (this.kit = shipKit(cls, faction));
    const { shape } = kit;
    const hm = hullMaterial(cls, faction, shape), wm = woodMaterial(faction), sm = sailMaterial(faction);
    const L = kit.design.L;
    const dists = [0, L * 8, L * 30];
    kit.levels.forEach((lg, i) => {
      const g = new THREE.Group();
      let hullGeo = lg.hull;
      if (i === 0) {
        hullGeo = new THREE.BufferGeometry();
        for (const k of ['position', 'normal', 'uv', 'band']) hullGeo.setAttribute(k, lg.hull.attributes[k]);
        hullGeo.setIndex(lg.hull.index);
        hullGeo.setAttribute('damage', new THREE.Float32BufferAttribute(new Float32Array(lg.hull.attributes.position.count), 1));
        hullGeo.boundingSphere = lg.hull.boundingSphere;
        this.owned.push(hullGeo);
      }
      const meshes = [new THREE.Mesh(hullGeo, hm), new THREE.Mesh(lg.wood, wm), new THREE.Mesh(lg.sail, sm)];
      if (lg.flag) meshes.push(new THREE.Mesh(lg.flag, flagMaterial(faction)));
      if (lg.glow) meshes.push(new THREE.Mesh(lg.glow, glowMaterial(faction)));
      for (const m of meshes) {
        m.userData = this.pose as unknown as Record<string, unknown>;
        m.castShadow = i < 2;
        m.receiveShadow = i === 0;
        // Sails and rigging move in the vertex shader: keep the bounds generous so they never pop out of view.
        m.frustumCulled = false;
        g.add(m);
      }
      this.lod.addLevel(g, dists[i], L * 0.2);
      if (i === 0) this.hullGeo = hullGeo;
    });
    this.hullGeo ??= kit.levels[0].hull;
    this.cannons = new THREE.InstancedMesh(kit.cannon, cannonMaterial(), kit.guns.length);
    this.cannons.castShadow = true;
    this.cannons.frustumCulled = false;
    this.recoil = new Float32Array(kit.guns.length);
    for (let i = 0; i < kit.guns.length; i++) this.placeGun(i);
    (this.lod.levels[0].object as THREE.Group).add(this.cannons);
    this.root.add(this.lod);
  }

  private placeGun(i: number) {
    const g = this.kit.guns[i];
    const back = this.recoil[i] * 0.9;
    _m.compose(_s.copy(g.pos).addScaledVector(g.dir, -back), _q.setFromEuler(_e.set(0, Math.atan2(g.dir.x, g.dir.z), 0)), new THREE.Vector3(g.scale, g.scale, g.scale));
    this.cannons.setMatrixAt(i, _m);
    this.cannons.instanceMatrix.needsUpdate = true;
  }

  /** 0 = run out, 1 = fully recoiled. */
  setRecoil(i: number, amount: number) {
    if (Math.abs(this.recoil[i] - amount) < 0.002) return;
    this.recoil[i] = amount;
    this.placeGun(i);
  }

  /** Char and hole the planking around a ship-space point. */
  addDamage(p: THREE.Vector3, radius: number, amount: number) {
    const pos = this.hullGeo.attributes.position, dmg = this.hullGeo.attributes.damage as THREE.BufferAttribute;
    const r2 = radius * radius;
    for (let i = 0; i < pos.count; i++) {
      const dx = pos.getX(i) - p.x, dy = pos.getY(i) - p.y, dz = pos.getZ(i) - p.z;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 > r2) continue;
      const f = 1 - Math.sqrt(d2) / radius;
      dmg.setX(i, Math.min(1, dmg.getX(i) + amount * (0.35 + f)));
    }
    dmg.needsUpdate = true;
  }

  dispose() {
    for (const g of this.owned) g.dispose();
    this.cannons.dispose();
    this.root.removeFromParent();
  }
}

