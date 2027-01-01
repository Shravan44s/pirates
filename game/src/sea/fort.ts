/**
 * A coastal fort battery: a round stone bastion with guns through its embrasures, facing the sea. It fires at the
 * player's side within range (leading the target, a little help on the aim by level), takes cannon hits, and when
 * its walls are beaten down it blows up, burns and falls silent. Made in code: one merged stone mesh, instanced
 * barrels, a flag.
 *   const fort = naval.spawnFort(pos, 6, 2, facing);   naval.onFortDestroyed = (f) => ...
 */
import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { angleDiff, clamp, Rng } from '../core/math';
import type { VfxHandle } from '../core/types';
import type { Aimable, Gunnery, Shooter, ShotTarget } from './gunnery';
import type { NavalContext, Ship } from './ship';

export const FORT_RANGE = 420;
/** Guns cover this far either side of the fort's facing (rad). */
const ARC = 1.9;

interface Gun { muzzle: THREE.Vector3; yaw: number; reload: number }

const _v = new THREE.Vector3();
const _d = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3(1, 1, 1);
const _e = new THREE.Euler();

let stoneMat: THREE.MeshStandardNodeMaterial | null = null;
let ironMat: THREE.MeshStandardNodeMaterial | null = null;
let flagMat: THREE.MeshStandardNodeMaterial | null = null;

export class Fort implements ShotTarget, Shooter {
  readonly faction = 'navy' as const;
  readonly arcade = false;
  readonly damageMul: number;
  readonly sinking = false;
  readonly heading: number;
  readonly position: THREE.Vector3;
  readonly root = new THREE.Group();
  readonly radius: number;
  readonly aimLength: number;
  readonly aimHeight: number;
  readonly maxHull: number;
  hull: number;
  alive = true;
  name = 'Fort battery';
  /** Hull damage dealt by the player's side. */
  playerCredit = 0;
  lastAttacker: Shooter | null = null;
  private readonly height = 7;
  private readonly guns: Gun[] = [];
  private readonly barrels: THREE.InstancedMesh;
  private readonly rng: Rng;
  private readonly fires: VfxHandle[] = [];
  private booms = 0;
  private boomT = 0;
  /** Called once when the walls give way. */
  onDestroyed?: (f: Fort) => void;

  constructor(private ctx: NavalContext, private gunnery: Gunnery, pos: THREE.Vector3, guns: number, readonly level: number, facing: number) {
    this.rng = new Rng(`fort:${Math.round(pos.x)}:${Math.round(pos.z)}`);
    this.heading = facing;
    const ground = Math.max(0.4, ctx.islands.groundHeight(pos.x, pos.z));
    this.position = new THREE.Vector3(pos.x, ground, pos.z);
    this.radius = 7 + guns * 0.8;
    this.aimLength = this.radius * 0.8;
    this.aimHeight = this.height * 0.5;
    this.maxHull = this.hull = Math.round(70 * guns * (0.8 + 0.2 * level));
    this.damageMul = 0.55 + level * 0.12;
    stoneMat ??= new THREE.MeshStandardNodeMaterial({ color: 0xa8957a, roughness: 0.95 });
    ironMat ??= new THREE.MeshStandardNodeMaterial({ color: 0x1c1c1e, roughness: 0.45, metalness: 0.7 });
    flagMat ??= new THREE.MeshStandardNodeMaterial({ color: 0xb8342a, roughness: 0.8, side: THREE.DoubleSide });

    // Bastion: a battered drum, a parapet with merlons between the gun embrasures, and a low keep.
    const r = this.radius, h = this.height;
    const parts: THREE.BufferGeometry[] = [new THREE.CylinderGeometry(r, r * 1.15, h + 3, 20).translate(0, (h + 3) / 2 - 3, 0)];
    const merlons = 18;
    for (let i = 0; i < merlons; i++) {
      const a = (i / merlons) * Math.PI * 2;
      const gap = Math.abs(angleDiff(0, a)) < ARC * 0.55 && i % 2 === 0;
      if (gap) continue;
      parts.push(new THREE.BoxGeometry(2.2, 1.6, 1.2).translate(0, h + 0.8, r - 0.6).rotateY(a));
    }
    parts.push(new THREE.CylinderGeometry(r * 0.35, r * 0.4, 4, 10).translate(0, h + 2, -r * 0.35));
    const stone = new THREE.Mesh(mergeGeometries(parts.map((g) => g.toNonIndexed())), stoneMat);
    stone.castShadow = stone.receiveShadow = true;
    this.root.add(stone);
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 9, 5).translate(0, h + 4 + 4.5, -r * 0.35), ironMat);
    const flag = new THREE.Mesh(new THREE.PlaneGeometry(4, 2.4).translate(2, h + 11.5, -r * 0.35), flagMat);
    this.root.add(pole, flag);

    // Guns spread over the seaward arc.
    this.barrels = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.28, 0.36, 3.2, 8).rotateX(Math.PI / 2).translate(0, 0, 1.2), ironMat, guns);
    this.barrels.castShadow = true;
    for (let i = 0; i < guns; i++) {
      const a = guns > 1 ? -ARC * 0.5 + (ARC * (i / (guns - 1))) : 0;
      const local = new THREE.Vector3(Math.sin(a) * (r - 0.6), h + 0.6, Math.cos(a) * (r - 0.6));
      _m.compose(local, _q.setFromEuler(_e.set(-0.05, a, 0)), _s);
      this.barrels.setMatrixAt(i, _m);
      this.guns.push({ muzzle: local.clone().add(new THREE.Vector3(Math.sin(a) * 2.6, 0, Math.cos(a) * 2.6)), yaw: a, reload: 1.5 + this.rng.range(0, 4) });
    }
    this.root.add(this.barrels);
    this.root.position.copy(this.position);
    this.root.rotation.y = facing;
    this.root.updateMatrixWorld(true);
    for (const g of this.guns) g.muzzle.applyMatrix4(this.root.matrixWorld);
    ctx.engine.scene.add(this.root);
  }

  velocity(out: THREE.Vector3) { return out.set(0, 0, 0); }

  contains(p: THREE.Vector3) {
    const dx = p.x - this.position.x, dz = p.z - this.position.z;
    return dx * dx + dz * dz < (this.radius + 1) ** 2 && p.y < this.position.y + this.height + 2 && p.y > this.position.y - 4;
  }

  hit(world: THREE.Vector3, power: number, by: Shooter, crit: boolean) {
    if (!this.alive) return 0;
    const dmg = Math.min(this.hull, power);
    this.hull -= dmg;
    this.lastAttacker = by;
    if (by.faction === 'player') this.playerCredit += dmg;
    const { vfx, audio } = this.ctx;
    vfx.emit('dirt', world, { scale: crit ? 2 : 1.3 });
    vfx.emit('dust', world, { scale: 2 });
    audio.play('wood_crack', { pos: world, rate: 0.6, volume: 0.8 });
    if (this.hull <= 0) this.destroy();
    return dmg;
  }

  private destroy() {
    this.alive = false;
    this.booms = 4;
    this.boomT = 0;
    // Guns knocked askew.
    for (let i = 0; i < this.guns.length; i++) {
      this.barrels.getMatrixAt(i, _m);
      _m.multiply(new THREE.Matrix4().makeRotationX(0.4 + this.rng.next() * 0.5));
      this.barrels.setMatrixAt(i, _m);
    }
    this.barrels.instanceMatrix.needsUpdate = true;
    for (let i = 0; i < 3; i++) {
      const a = this.rng.range(-1, 1);
      const anchor = new THREE.Object3D();
      anchor.position.set(Math.sin(a) * this.radius * 0.6, this.height + 0.5, Math.cos(a) * this.radius * 0.6);
      this.root.add(anchor);
      this.fires.push(this.ctx.vfx.attach(i ? 'fire' : 'smoke', anchor, undefined, 2));
    }
    this.onDestroyed?.(this);
  }

  /** Fire at the nearest enemy of the Armada in range. */
  fixed(dt: number, ships: readonly Ship[]) {
    if (!this.alive) {
      // The magazine goes up in a few blasts.
      if (this.booms > 0 && (this.boomT -= dt) <= 0) {
        this.booms--;
        this.boomT = 0.35 + this.rng.next() * 0.4;
        _v.set(this.position.x + this.rng.range(-1, 1) * this.radius * 0.6, this.position.y + this.height, this.position.z + this.rng.range(-1, 1) * this.radius * 0.6);
        this.ctx.vfx.emit('explosion', _v, { scale: 2.2 });
        this.ctx.vfx.shake?.(0.15);
        this.ctx.audio.play('explosion', { pos: _v });
      }
      return;
    }
    let target: Ship | null = null, bd = FORT_RANGE;
    for (const s of ships) {
      if (s.faction !== 'player' || !s.alive) continue;
      const d = s.position.distanceTo(this.position);
      if (d < bd) { bd = d; target = s; }
    }
    for (const g of this.guns) {
      g.reload -= dt;
      if (g.reload > 0 || !target) continue;
      const bearing = Math.atan2(target.position.x - this.position.x, target.position.z - this.position.z);
      if (Math.abs(angleDiff(this.heading + g.yaw, bearing)) > 1.1) continue;
      g.reload = 5.5 - this.level * 0.4 + this.rng.range(0, 1.5);
      this.shoot(g, target);
    }
  }

  private shoot(g: Gun, t: Aimable & { velocity(o: THREE.Vector3): THREE.Vector3 }) {
    const d = t.position.distanceTo(g.muzzle);
    const tt = d / 76;
    t.velocity(_v).multiplyScalar(tt * (0.5 + this.level * 0.1)).add(t.position);
    const dist = Math.hypot(_v.x - g.muzzle.x, _v.z - g.muzzle.z);
    const elev = this.gunnery.elevationFor(dist, 1.5 - g.muzzle.y) ?? 0.2;
    const err = this.rng.gauss() * (0.02 - this.level * 0.003);
    const yaw = Math.atan2(_v.x - g.muzzle.x, _v.z - g.muzzle.z) + this.rng.gauss() * 0.02;
    _d.set(Math.sin(yaw) * Math.cos(elev + err), Math.sin(elev + err), Math.cos(yaw) * Math.cos(elev + err));
    this.gunnery.fireFrom(this, g.muzzle, _d, t, clamp(0.05 + this.level * 0.03, 0, 0.25), 1.4);
  }

  dispose() {
    for (const f of this.fires) f.stop();
    this.root.removeFromParent();
    this.barrels.dispose();
  }
}
