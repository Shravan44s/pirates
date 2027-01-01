/**
 * Firearms on foot, shared by the captain and everyone else: the flintlock pistol and the musket, their stats, the
 * loading cycle (powder, ball, ramrod, prime) that every gun goes through after a shot, and the musket and ramrod
 * models, drawn for everyone at once as two instanced meshes (the pistol is part of the skinned gear).
 */
import * as THREE from 'three/webgpu';
import type { AudioAPI } from '../core/types';
import type { Character } from './character';
import { weaponAt } from '../story/data';
import { GeoBuilder, M, SURF, lathe } from './geo';

export type GunKind = 'pistol' | 'musket' | 'blunderbuss';

export interface GunStats {
  damage: number;
  /** Metres the ball flies. */
  range: number;
  /** Balls per shot (the blunderbuss sprays a handful). */
  pellets: number;
  /** Random spread (radians-ish) from the hip; aimed shots use a fraction of it. The blunderbuss's cone. */
  spread: number;
  /** Seconds for the full loading cycle. */
  reload: number;
  /** How long people other than the captain take to aim before firing (the telegraph). */
  aimTime: number;
  sound: string;
  /** Pitch of the report. */
  rate: number;
  /** Size of the muzzle flash and smoke. */
  smoke: number;
  /** Camera field of view when aiming with it. */
  fov: number;
}

/** How each gun feels; damage, reload and range come from story/data WEAPONS at the owner's upgrade level. */
const FEEL: Record<GunKind, Omit<GunStats, 'damage' | 'range' | 'reload' | 'pellets'>> = {
  pistol: { spread: 0.05, aimTime: 0.8, sound: 'pistol_fire', rate: 1, smoke: 0.4, fov: 40 },
  musket: { spread: 0.035, aimTime: 1.1, sound: 'musket_fire', rate: 1, smoke: 0.65, fov: 30 },
  blunderbuss: { spread: 0.16, aimTime: 0.9, sound: 'musket_fire', rate: 0.75, smoke: 0.85, fov: 46 },
};

/** A gun's numbers at an upgrade level (1..5; 0 counts as 1). */
export function gunStats(kind: GunKind, level = 1): GunStats {
  const w = weaponAt(kind, Math.max(1, level));
  return { ...FEEL[kind], damage: w.damage, range: w.range, reload: w.reload, pellets: Math.max(1, w.shots) };
}

/** Long guns are drawn as separate models (the pistol is part of the skinned gear). */
export const isLongGun = (k: string | null | undefined): k is 'musket' | 'blunderbuss' => k === 'musket' || k === 'blunderbuss';

/** The loading cycle: where each step starts, as a fraction of the reload. */
export const STAGES = [
  { at: 0, name: 'Powder' },
  { at: 0.3, name: 'Ball' },
  { at: 0.42, name: 'Ramrod' },
  { at: 0.84, name: 'Prime' },
] as const;
export type StageName = (typeof STAGES)[number]['name'];

/** One gun's state: loaded, or part-way through loading. */
export class Loader {
  loaded = true;
  /** 0..1 through the loading cycle, or -1 when not loading. */
  t = -1;
  private stageIdx = -1;

  stats: GunStats;

  constructor(public kind: GunKind, private audio?: AudioAPI, level = 1) { this.stats = gunStats(kind, level); }

  get reloading() { return this.t >= 0; }
  get stage(): StageName | null { return this.stageIdx >= 0 ? STAGES[this.stageIdx].name : null; }

  /** The shot is gone: the gun is empty. */
  fired() { this.loaded = false; this.t = -1; this.stageIdx = -1; }

  /** Starts loading (if empty and not already loading). */
  start() {
    if (this.loaded || this.t >= 0) return false;
    this.t = 0;
    this.stageIdx = -1;
    return true;
  }

  /** Puts the gun away mid-load: the cycle starts again next time. */
  cancel() { this.t = -1; this.stageIdx = -1; }

  /**
   * Advances loading. Plays a sound at each step so the rhythm can be heard; returns true the moment it is loaded.
   * `pos` places the sound; `rate` > 1 loads faster.
   */
  step(dt: number, pos?: THREE.Vector3, rate = 1) {
    if (this.t < 0) return false;
    this.t = Math.min(1, this.t + (dt * rate) / this.stats.reload);
    let i = this.stageIdx;
    while (i + 1 < STAGES.length && this.t >= STAGES[i + 1].at) i++;
    if (i !== this.stageIdx) {
      this.stageIdx = i;
      const name = STAGES[i].name;
      // Powder pours, the ball drops, the rod rasps, the lock clicks: each its own pitch of the reload sound.
      this.audio?.play('pistol_reload', { pos, volume: pos ? 0.55 : 0.7, rate: name === 'Powder' ? 0.8 : name === 'Ball' ? 1.35 : name === 'Ramrod' ? 0.65 : 1.6 });
    }
    if (this.t >= 1) { this.loaded = true; this.t = -1; this.stageIdx = -1; return true; }
    return false;
  }
}

// ---------------------------------------------------------------- models

/** Musket in its own frame: the right hand's grip at the origin, barrel along +Z, sights up (+Y). About 1.45 m long. */
function musketGeometry() {
  const b = new GeoBuilder();
  // Stock: butt, wrist and a long forestock under the barrel.
  const stock = new THREE.Shape();
  stock.moveTo(-0.5, -0.11);
  stock.lineTo(-0.47, 0.03);
  stock.lineTo(-0.1, 0.02);
  stock.lineTo(-0.02, -0.02);
  stock.lineTo(0.78, -0.005);
  stock.lineTo(0.78, 0.03);
  stock.lineTo(-0.05, 0.04);
  stock.lineTo(-0.2, 0.045);
  stock.lineTo(-0.5, 0.06);
  stock.lineTo(-0.52, -0.1);
  stock.lineTo(-0.5, -0.11);
  const g = new THREE.ExtrudeGeometry(stock, { depth: 0.04, bevelEnabled: true, bevelThickness: 0.006, bevelSize: 0.006, bevelSegments: 1, curveSegments: 2 });
  g.translate(0, 0, -0.02);
  g.deleteAttribute('uv');
  // Shape X runs along the gun: turn it to +Z.
  b.add(g, M(0, 0, 0, 0, -Math.PI / 2, 0), SURF.wood);
  // Barrel, muzzle ring, bands and butt plate.
  b.add(new THREE.CylinderGeometry(0.012, 0.014, 1.02, 10), M(0, 0.042, 0.43, Math.PI / 2), SURF.iron);
  b.add(new THREE.CylinderGeometry(0.016, 0.016, 0.018, 12), M(0, 0.042, 0.93, Math.PI / 2), SURF.iron);
  for (const z of [0.25, 0.55]) b.add(new THREE.CylinderGeometry(0.02, 0.02, 0.014, 12), M(0, 0.03, z, Math.PI / 2), SURF.brass);
  b.add(new THREE.BoxGeometry(0.046, 0.17, 0.012), M(0, -0.025, -0.515, -0.12), SURF.brass);
  // Lock, hammer, trigger guard; a sling strap under the stock.
  b.add(new THREE.BoxGeometry(0.006, 0.028, 0.09), M(0.024, 0.03, 0.02), SURF.iron);
  b.add(new THREE.BoxGeometry(0.008, 0.035, 0.01), M(0.026, 0.055, -0.01, 0.5), SURF.ironDark);
  b.add(new THREE.TorusGeometry(0.025, 0.003, 5, 12, Math.PI), M(0, -0.02, 0.0, 0, Math.PI / 2, Math.PI), SURF.brass);
  b.add(new THREE.BoxGeometry(0.02, 0.004, 0.55), M(0, -0.09, 0.05, 0.13), SURF.leather);
  return b.build();
}

/** Blunderbuss: a short stock and a brass barrel that flares into a bell at the muzzle, about 0.95 m. Same frame. */
function blunderbussGeometry() {
  const b = new GeoBuilder();
  const stock = new THREE.Shape();
  stock.moveTo(-0.36, -0.12);
  stock.lineTo(-0.33, 0.03);
  stock.lineTo(-0.08, 0.025);
  stock.lineTo(-0.02, -0.02);
  stock.lineTo(0.3, -0.005);
  stock.lineTo(0.3, 0.03);
  stock.lineTo(-0.05, 0.045);
  stock.lineTo(-0.36, 0.06);
  stock.lineTo(-0.38, -0.11);
  stock.lineTo(-0.36, -0.12);
  const g = new THREE.ExtrudeGeometry(stock, { depth: 0.045, bevelEnabled: true, bevelThickness: 0.006, bevelSize: 0.006, bevelSegments: 1, curveSegments: 2 });
  g.translate(0, 0, -0.0225);
  g.deleteAttribute('uv');
  b.add(g, M(0, 0, 0, 0, -Math.PI / 2, 0), SURF.woodDark);
  // The barrel: a brass tube widening into a bell.
  b.add(lathe([[0.016, 0], [0.018, 0.3], [0.022, 0.42], [0.034, 0.5], [0.05, 0.56], [0.046, 0.565], [0.03, 0.52], [0.012, 0.44], [0.01, 0]], 14), M(0, 0.045, 0.03, Math.PI / 2), SURF.brass);
  b.add(new THREE.BoxGeometry(0.046, 0.15, 0.012), M(0, -0.03, -0.375, -0.12), SURF.brass);
  b.add(new THREE.BoxGeometry(0.006, 0.028, 0.08), M(0.026, 0.03, 0.02), SURF.iron);
  b.add(new THREE.TorusGeometry(0.025, 0.003, 5, 12, Math.PI), M(0, -0.02, 0.0, 0, Math.PI / 2, Math.PI), SURF.brass);
  return b.build();
}

/** Ramrod: a thin steel rod along +Z with a small knob, 0.9 m. */
function ramrodGeometry() {
  const b = new GeoBuilder();
  b.add(new THREE.CylinderGeometry(0.004, 0.004, 0.9, 6), M(0, 0, 0, Math.PI / 2), SURF.steel);
  b.add(new THREE.SphereGeometry(0.009, 8, 6), M(0, 0, 0.45), SURF.steel);
  return b.build();
}

export type MusketPose = 'aim' | 'ready' | 'reload' | 'slung';

const _x = new THREE.Vector3(), _y = new THREE.Vector3(), _z = new THREE.Vector3(), _p = new THREE.Vector3(), _h = new THREE.Vector3();
const _m = new THREE.Matrix4(), _up = new THREE.Vector3(0, 1, 0);

/**
 * Every musket and ramrod in view, as two instanced meshes (two draw calls, plus shadows). Fill with `add()` each frame
 * between `begin()` and `end()`.
 */
export class GunProps {
  readonly muskets: THREE.InstancedMesh;
  readonly blunders: THREE.InstancedMesh;
  readonly rods: THREE.InstancedMesh;
  private nm = 0;
  private nb = 0;
  private nr = 0;

  constructor(scene: THREE.Scene, material: THREE.Material, capacity = 32) {
    this.muskets = new THREE.InstancedMesh(musketGeometry(), material, capacity);
    this.blunders = new THREE.InstancedMesh(blunderbussGeometry(), material, 16);
    this.rods = new THREE.InstancedMesh(ramrodGeometry(), material, capacity);
    for (const m of this.meshes) {
      m.castShadow = true;
      m.frustumCulled = false;
      m.count = 0;
      scene.add(m);
    }
    this.muskets.name = 'muskets';
    this.blunders.name = 'blunderbusses';
    this.rods.name = 'ramrods';
  }

  private get meshes() { return [this.muskets, this.blunders, this.rods]; }

  begin() { this.nm = 0; this.nb = 0; this.nr = 0; }

  /**
   * Places a long gun for a character. `aim` is the aim direction for 'aim' (world, unit); `ram` 0..1 is how far
   * through the ramrod step (-1: no ramrod).
   */
  add(c: Character, pose: MusketPose, aim: THREE.Vector3 | null, ram = -1, kind: 'musket' | 'blunderbuss' = 'musket') {
    const mesh = kind === 'musket' ? this.muskets : this.blunders;
    if ((kind === 'musket' ? this.nm : this.nb) >= mesh.instanceMatrix.count) return;
    const yaw = c.root.rotation.y;
    const fx = Math.sin(yaw), fz = Math.cos(yaw);
    c.bones.hand_r.getWorldPosition(_h);
    if (pose === 'aim' && aim) {
      _z.copy(aim);
      _p.copy(_h);
    } else if (pose === 'ready') {
      // Low ready: across the body, muzzle forward and down.
      _z.set(fx * 0.8 - fz * 0.35, -0.45, fz * 0.8 + fx * 0.35).normalize();
      _p.copy(_h);
    } else if (pose === 'reload') {
      // Butt on the ground in front of the feet, muzzle up by the chest.
      const g = c.root.position;
      _z.set(-fx * 0.18, 1, -fz * 0.18).normalize();
      _p.set(g.x + fx * 0.42 - fz * 0.06, g.y + 0.52, g.z + fz * 0.42 + fx * 0.06);
    } else {
      // Slung across the back, muzzle over the left shoulder.
      c.bones.spine_03.getWorldPosition(_p);
      _p.x -= fx * 0.17; _p.z -= fz * 0.17; _p.y -= 0.1;
      _z.set(fz * 0.55, 0.83, -fx * 0.55).normalize();
    }
    // Sights up: build a basis around the barrel.
    _x.crossVectors(Math.abs(_z.y) > 0.95 ? _x.set(fx, 0, fz) : _up, _z).normalize();
    if (pose === 'reload') _x.set(fz, 0, -fx);
    _y.crossVectors(_z, _x).normalize();
    _x.crossVectors(_y, _z);
    _m.makeBasis(_x, _y, _z).setPosition(_p);
    mesh.setMatrixAt(kind === 'musket' ? this.nm++ : this.nb++, _m);
    if (ram >= 0 && this.nr < this.rods.instanceMatrix.count) {
      // Three strokes down the barrel: the rod slides in and out of the muzzle.
      const stroke = 0.5 - 0.5 * Math.cos(ram * Math.PI * 6);
      _p.addScaledVector(_z, (kind === 'musket' ? 0.93 : 0.58) + 0.45 - stroke * 0.5 + 0.1);
      _p.addScaledVector(_y, 0.042);
      _m.makeBasis(_x, _y, _z).setPosition(_p);
      this.rods.setMatrixAt(this.nr++, _m);
    }
  }

  end() {
    this.muskets.count = this.nm;
    this.blunders.count = this.nb;
    this.rods.count = this.nr;
    for (const m of this.meshes) m.instanceMatrix.needsUpdate = true;
  }

  dispose() {
    for (const m of this.meshes) { m.removeFromParent(); m.geometry.dispose(); m.dispose(); }
  }
}

/** The muzzle of a long gun aimed along `aim` (world), for the flash and the ball. */
export function musketMuzzle(c: Character, aim: THREE.Vector3, out: THREE.Vector3, kind: 'musket' | 'blunderbuss' = 'musket') {
  c.bones.hand_r.getWorldPosition(out);
  return out.addScaledVector(aim, kind === 'musket' ? 0.95 : 0.6).setY(out.y + 0.045);
}
