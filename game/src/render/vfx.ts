/**
 * Particles and one-shot effects (VfxAPI). CPU-simulated pools drawn as instanced quads, so they work on WebGL2 too.
 * Four draw calls at most: lit smoke/water (alpha), glow (additive), wood/dirt chunks, gold coins.
 *   const vfx = engine.add(new Vfx(engine.scene, engine.camera, engine.quality));
 *   vfx.emit('explosion', pos, { scale: 1.5 }); vfx.attach('fire', mast, offset, 1).stop(); vfx.shake(0.6)
 * Set `vfx.ocean` to let splashes leave foam rings on the sea.
 */
import * as THREE from 'three/webgpu';
import { Rng, clamp, noise2 } from '../core/math';
import type { OceanAPI, Quality, Tickable, VfxAPI, VfxHandle, VfxKind, VfxOptions } from '../core/types';
import { DebrisLayer, shardGeometry } from './debris';
import { ParticleLayer } from './particles';
import { U } from './shared';
import { GLOW, SMOKE, makeGlowAtlas, makeSmokeAtlas } from './vfxTextures';

type AttachKind = 'fire' | 'smoke' | 'torch';

interface Emitter {
  kind: AttachKind;
  target: THREE.Object3D;
  offset: THREE.Vector3;
  scale: number;
  acc: [number, number, number];
  alive: boolean;
}

const WOOD = [new THREE.Color(0.36, 0.22, 0.12), new THREE.Color(0.5, 0.33, 0.18), new THREE.Color(0.62, 0.45, 0.27)];
const DIRT = [new THREE.Color(0.2, 0.14, 0.08), new THREE.Color(0.28, 0.2, 0.12)];
/** Freshly dug sand: damper and darker than the beach. */
const SAND = [new THREE.Color(0.55, 0.44, 0.3), new THREE.Color(0.45, 0.35, 0.23)];
const GOLD = new THREE.Color(1, 1, 1);
/** Sparkle colours: ruby, emerald, sapphire, diamond and gold. */
const GEMS: [number, number, number][] = [[1, 0.12, 0.2], [0.2, 1, 0.45], [0.25, 0.45, 1], [0.9, 0.95, 1], [1, 0.8, 0.35]];

export class Vfx implements VfxAPI, Tickable {
  /** Optional: splashes and explosions on the water also leave foam rings. */
  ocean: OceanAPI | null = null;
  readonly smoke: ParticleLayer;
  readonly glow: ParticleLayer;
  readonly chunks: DebrisLayer;
  readonly coins: DebrisLayer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.Camera;
  private readonly rng = new Rng(1234);
  private readonly density: number;
  private readonly emitters: Emitter[] = [];
  private time = 0;
  private trauma = 0;
  private readonly shakePos = new THREE.Vector3();
  private readonly shakeRot = new THREE.Euler();
  private readonly savedPos = new THREE.Vector3();
  private readonly savedQuat = new THREE.Quaternion();
  private shaking = false;
  private readonly atlases: THREE.Texture[];
  private readonly prevBefore: THREE.Scene['onBeforeRender'];
  private readonly prevAfter: THREE.Scene['onAfterRender'];

  constructor(scene: THREE.Scene, camera: THREE.Camera, quality?: Quality) {
    this.scene = scene;
    this.camera = camera;
    const max = quality?.maxParticles ?? 4000;
    this.density = quality ? clamp(quality.density, 0.35, 1) : 1;
    const smokeAtlas = makeSmokeAtlas(), glowAtlas = makeGlowAtlas();
    this.atlases = [smokeAtlas, glowAtlas];
    this.smoke = new ParticleLayer('smoke', Math.round(max * 0.55), smokeAtlas, true);
    this.glow = new ParticleLayer('glow', Math.round(max * 0.45), glowAtlas, true);
    const woodMat = new THREE.MeshStandardNodeMaterial({ roughness: 0.85, metalness: 0 });
    this.chunks = new DebrisLayer(shardGeometry(), woodMat, quality?.tier === 'low' ? 120 : 300);
    const goldMat = new THREE.MeshStandardNodeMaterial({ color: 0xffc85a, roughness: 0.22, metalness: 1 });
    this.coins = new DebrisLayer(new THREE.CylinderGeometry(0.5, 0.5, 0.12, 14), goldMat, quality?.tier === 'low' ? 80 : 200);
    scene.add(this.smoke.mesh, this.glow.mesh, this.chunks.mesh, this.coins.mesh);
    // camera shake is applied only while the scene is drawn, so game logic never sees (or accumulates) it
    this.prevBefore = scene.onBeforeRender;
    this.prevAfter = scene.onAfterRender;
    scene.onBeforeRender = (...a) => { this.prevBefore.apply(scene, a); if (a[2] === this.camera) this.applyShake(); };
    scene.onAfterRender = (...a) => { if (a[2] === this.camera) this.removeShake(); this.prevAfter.apply(scene, a); };
  }

  // ------------------------------------------------------------------ API

  emit(kind: VfxKind, pos: THREE.Vector3, opts: VfxOptions = {}) {
    const s = opts.scale ?? 1;
    const dir = opts.dir ? _dir.copy(opts.dir).normalize() : _dir.set(0, 1, 0);
    const v = opts.velocity;
    const n = (k: number) => Math.max(1, Math.round((opts.count ?? k) * this.density));
    switch (kind) {
      case 'muzzle': return this.muzzle(pos, dir, s, n);
      case 'cannonSmoke': return this.cannonSmoke(pos, dir, s, n);
      case 'splash': return this.splash(pos, s, n);
      case 'bigSplash': return this.splash(pos, s * 2.2, n);
      case 'spray': return this.spray(pos, v ?? dir, s, n);
      case 'explosion': return this.explosion(pos, s, n);
      case 'splinters': return this.splinters(pos, dir, s, n);
      case 'sparks': return this.sparks(pos, dir, s, n, opts.color);
      case 'dirt': return this.dirt(pos, s, n);
      case 'sand': return this.sand(pos, v ?? dir, !!v, s, n, opts.floor ?? pos.y - 0.05);
      case 'dust': return this.dust(pos, s, n);
      case 'coins': return this.coinBurst(pos, s, n);
      case 'sparkle': return this.sparkle(pos, s, n);
      case 'hit': return this.hit(pos, dir, s, n);
      case 'ember': return this.embers(pos, s, n(6));
    }
  }

  attach(kind: AttachKind, target: THREE.Object3D, offset = new THREE.Vector3(), scale = 1): VfxHandle {
    const e: Emitter = { kind, target, offset: offset.clone(), scale, acc: [0, 0, 0], alive: true };
    this.emitters.push(e);
    return {
      stop: () => { e.alive = false; },
      get alive() { return e.alive; },
    };
  }

  shake(amount: number) {
    this.trauma = Math.min(1, this.trauma + amount);
  }

  // ------------------------------------------------------------------ recipes

  private r(a: number, b: number) { return this.rng.range(a, b); }

  /** Random unit vector inside a cone around `dir` (half-angle in radians). */
  private cone(dir: THREE.Vector3, half: number, out: THREE.Vector3) {
    const u = Math.cos(half) + (1 - Math.cos(half)) * this.rng.next();
    const phi = this.rng.next() * Math.PI * 2;
    const sr = Math.sqrt(1 - u * u);
    _t1.set(Math.abs(dir.y) < 0.9 ? 0 : 1, Math.abs(dir.y) < 0.9 ? 1 : 0, 0).cross(dir).normalize();
    _t2.crossVectors(dir, _t1);
    return out.copy(dir).multiplyScalar(u).addScaledVector(_t1, Math.cos(phi) * sr).addScaledVector(_t2, Math.sin(phi) * sr);
  }

  private puff(x: number, y: number, z: number, o: Partial<Parameters<ParticleLayer['spawn']>[0]> & { size: number; life: number; grey: number }) {
    const g = o.grey;
    this.smoke.spawn({
      x, y, z, frame: o.frame ?? SMOKE.puff + this.rng.int(0, 7), rot: this.r(0, 6.28), rotV: this.r(-0.3, 0.3),
      r: o.r ?? g, g: o.g ?? g, b: o.b ?? g * 1.02, ...o,
    });
  }

  private muzzle(p: THREE.Vector3, dir: THREE.Vector3, s: number, n: (k: number) => number) {
    this.glow.spawn({ x: p.x, y: p.y, z: p.z, life: 0.12, size: 2.6 * s, size1: 3.4 * s, r: 7, g: 4.2, b: 1.8, frame: GLOW.flash, fadeIn: 0 });
    for (let i = 0; i < 3; i++) {
      this.cone(dir, 0.25, _v);
      const sp = this.r(14, 26) * s;
      this.glow.spawn({ x: p.x, y: p.y, z: p.z, vx: _v.x * sp, vy: _v.y * sp, vz: _v.z * sp, life: 0.1, size: 0.5 * s, size1: 0.9 * s, r: 6, g: 2.6, b: 0.7, frame: GLOW.flame, stretch: 0.06, drag: 8, fadeIn: 0 });
    }
    for (let i = 0; i < n(10); i++) {
      this.cone(dir, 0.5, _v);
      const sp = this.r(8, 22) * s;
      this.glow.spawn({ x: p.x, y: p.y, z: p.z, vx: _v.x * sp, vy: _v.y * sp, vz: _v.z * sp, life: this.r(0.2, 0.6), size: 0.05 * s, r: 5, g: 2.4, b: 0.8, frame: GLOW.spark, stretch: 0.035, grav: 9.8, drag: 1.5, fadeIn: 0 });
    }
    // the smoke cone: fast puffs thrown forward that drag to a stop and bloom, the first ones lit by the blast
    const count = n(18);
    for (let i = 0; i < count; i++) {
      // laid out along the barrel's line, near puffs small and hot, far ones big and slow: a plume, not a ball
      const k = i / count;
      this.cone(dir, 0.18 + k * 0.25, _v);
      const d0 = k * 7 * s;
      const sp = this.r(2, 6) * s * (1 - k * 0.5);
      this.puff(p.x + _v.x * d0, p.y + _v.y * d0, p.z + _v.z * d0, {
        vx: _v.x * sp, vy: _v.y * sp + this.r(0, 0.4), vz: _v.z * sp, life: this.r(6, 10), size: (0.9 + k * 2.2) * s, size1: (3.5 + k * 5) * s,
        grey: this.r(0.55, 0.66), alpha: this.r(0.6, 0.85), drag: 1.6, grav: -0.15, wind: 0.8, heat: k < 0.3 ? 1.8 : 0, heatLife: 0.04, fadeIn: 0.02 + k * 0.05,
      });
    }
  }

  private cannonSmoke(p: THREE.Vector3, dir: THREE.Vector3, s: number, n: (k: number) => number) {
    for (let i = 0; i < n(20); i++) {
      const a = this.r(0, 6.28), rr = this.r(0, 2.5) * s;
      this.puff(p.x + Math.cos(a) * rr + dir.x * this.r(0, 4) * s, p.y + this.r(-0.5, 1.5) * s, p.z + Math.sin(a) * rr + dir.z * this.r(0, 4) * s, {
        vx: dir.x * this.r(1, 4), vy: this.r(0.1, 0.6), vz: dir.z * this.r(1, 4), life: this.r(9, 15), size: this.r(2.5, 4) * s, size1: this.r(8, 12) * s,
        grey: this.r(0.58, 0.68), alpha: this.r(0.35, 0.6), drag: 0.6, grav: -0.08, wind: 1, fadeIn: 0.1,
      });
    }
  }

  private splash(p: THREE.Vector3, s: number, n: (k: number) => number) {
    const y = p.y;
    for (let i = 0; i < n(12); i++) {
      const a = this.r(0, 6.28), rr = this.r(0, 0.6) * s;
      this.smoke.spawn({
        x: p.x + Math.cos(a) * rr, y, z: p.z + Math.sin(a) * rr, vx: Math.cos(a) * this.r(0.3, 1.5), vy: this.r(6, 13) * Math.sqrt(s), vz: Math.sin(a) * this.r(0.3, 1.5),
        life: this.r(1, 1.6), size: this.r(0.9, 1.5) * s, size1: this.r(1.8, 2.8) * s, r: 0.9, g: 0.95, b: 0.97, alpha: 0.85, frame: SMOKE.streak, grav: 9.8, drag: 0.4, fadeIn: 0.02,
      });
    }
    for (let i = 0; i < n(46); i++) {
      this.cone(_up, 0.75, _v);
      const sp = this.r(3, 11) * Math.sqrt(s);
      this.smoke.spawn({
        x: p.x, y: y + 0.2, z: p.z, vx: _v.x * sp, vy: _v.y * sp, vz: _v.z * sp, life: this.r(0.9, 1.8), size: this.r(0.1, 0.26) * s,
        r: 0.92, g: 0.96, b: 1, alpha: 0.95, frame: SMOKE.droplet, grav: 9.8, drag: 0.3, fadeIn: 0, floorY: -0.5,
      });
    }
    for (let i = 0; i < n(7); i++) {
      const a = this.r(0, 6.28);
      this.smoke.spawn({
        x: p.x, y: y + this.r(0.5, 2) * s, z: p.z, vx: Math.cos(a) * 1.5, vy: this.r(0.5, 2), vz: Math.sin(a) * 1.5, life: this.r(2, 3.5), size: 1.5 * s, size1: 5 * s,
        r: 0.88, g: 0.93, b: 0.96, alpha: 0.35, frame: SMOKE.ball, drag: 1.2, grav: 0.3, wind: 0.6, fadeIn: 0.05,
      });
    }
    this.ocean?.addImpact?.(p.x, p.z, s);
  }

  private spray(p: THREE.Vector3, v: THREE.Vector3, s: number, n: (k: number) => number) {
    _d2.copy(v);
    const speed = Math.max(2, _d2.length());
    _d2.normalize();
    for (let i = 0; i < n(14); i++) {
      this.cone(_d2, 0.5, _v);
      const sp = speed * this.r(0.4, 1.1);
      this.smoke.spawn({
        x: p.x, y: p.y, z: p.z, vx: _v.x * sp, vy: _v.y * sp + this.r(1, 3), vz: _v.z * sp, life: this.r(0.5, 1), size: this.r(0.08, 0.2) * s,
        r: 0.92, g: 0.96, b: 1, alpha: 0.8, frame: SMOKE.droplet, grav: 9.8, drag: 0.8, fadeIn: 0,
      });
    }
    for (let i = 0; i < n(3); i++) {
      this.smoke.spawn({
        x: p.x, y: p.y, z: p.z, vx: _d2.x * speed * 0.4, vy: this.r(0.5, 1.5), vz: _d2.z * speed * 0.4, life: this.r(1, 1.8), size: 0.8 * s, size1: 2.6 * s,
        r: 0.9, g: 0.94, b: 0.97, alpha: 0.28, frame: SMOKE.ball, drag: 1.5, wind: 0.8, fadeIn: 0.1,
      });
    }
  }

  private explosion(p: THREE.Vector3, s: number, n: (k: number) => number) {
    this.glow.spawn({ x: p.x, y: p.y, z: p.z, life: 0.16, size: 9 * s, size1: 14 * s, r: 8, g: 5, b: 2.5, frame: GLOW.flash, fadeIn: 0 });
    this.glow.spawn({ x: p.x, y: p.y, z: p.z, life: 0.3, size: 2 * s, size1: 11 * s, r: 0.7, g: 0.55, b: 0.4, frame: GLOW.ring, fadeIn: 0 });
    for (let i = 0; i < n(6); i++) {
      this.cone(_up, 1.4, _v);
      this.glow.spawn({ x: p.x + _v.x * s, y: p.y + _v.y * s, z: p.z + _v.z * s, vx: _v.x * 4 * s, vy: _v.y * 4 * s + 2, vz: _v.z * 4 * s, life: this.r(0.2, 0.4), size: 2.5 * s, size1: 5 * s, r: 3.5, g: 1.1, b: 0.15, frame: GLOW.fireball, drag: 4, fadeIn: 0 });
    }
    // fireball that cools into a rolling column of dark smoke
    for (let i = 0; i < n(18); i++) {
      this.cone(_up, 1.2, _v);
      const sp = this.r(3, 12) * s;
      this.puff(p.x, p.y + 0.5 * s, p.z, {
        vx: _v.x * sp, vy: _v.y * sp + 1, vz: _v.z * sp, life: this.r(5, 9), size: this.r(1.5, 3) * s, size1: this.r(6, 10) * s,
        grey: this.r(0.035, 0.07), alpha: this.r(0.8, 0.95), drag: 2.8, grav: -1.6, wind: 0.8, heat: this.r(1.4, 2.6), heatLife: this.r(0.06, 0.12), fadeIn: 0.01,
      });
    }
    for (let i = 0; i < n(36); i++) {
      this.cone(_up, 1.3, _v);
      const sp = this.r(8, 26) * s;
      this.glow.spawn({ x: p.x, y: p.y, z: p.z, vx: _v.x * sp, vy: _v.y * sp, vz: _v.z * sp, life: this.r(0.5, 1.4), size: 0.08 * s, r: 5, g: 2.3, b: 0.7, frame: GLOW.spark, stretch: 0.04, grav: 9.8, drag: 0.8, fadeIn: 0 });
    }
    this.splinters(p, _up, s, n);
    this.embers(p, s, n(14));
    this.shakeFrom(p, 0.7 * s);
  }

  private splinters(p: THREE.Vector3, dir: THREE.Vector3, s: number, n: (k: number) => number) {
    const rnd = () => this.rng.next();
    for (let i = 0; i < n(14); i++) {
      this.cone(dir, 0.9, _v);
      const sp = this.r(4, 13) * s;
      const len = this.r(0.15, 0.6) * s;
      this.chunks.spawn({
        x: p.x, y: p.y, z: p.z, vx: _v.x * sp, vy: _v.y * sp + 2, vz: _v.z * sp, life: this.r(5, 9),
        sx: len, sy: len * this.r(0.15, 0.3), sz: len * this.r(0.08, 0.2), color: WOOD[this.rng.int(0, 2)], floorY: 0, floats: true,
      }, rnd);
    }
    for (let i = 0; i < n(4); i++) {
      this.cone(dir, 0.6, _v);
      this.puff(p.x, p.y, p.z, { vx: _v.x * 3, vy: _v.y * 3, vz: _v.z * 3, life: this.r(1.2, 2), size: 0.5 * s, size1: 2 * s, r: 0.5, g: 0.4, b: 0.3, grey: 0.5, alpha: 0.45, drag: 2, wind: 0.5, frame: SMOKE.dust });
    }
  }

  private sparks(p: THREE.Vector3, dir: THREE.Vector3, s: number, n: (k: number) => number, color?: THREE.Color) {
    const c = color ?? _spark;
    this.glow.spawn({ x: p.x, y: p.y, z: p.z, life: 0.06, size: 0.6 * s, r: c.r * 2, g: c.g * 2, b: c.b * 2, frame: GLOW.flash, fadeIn: 0 });
    for (let i = 0; i < n(22); i++) {
      this.cone(dir, 0.9, _v);
      const sp = this.r(3, 10) * s;
      this.glow.spawn({ x: p.x, y: p.y, z: p.z, vx: _v.x * sp, vy: _v.y * sp, vz: _v.z * sp, life: this.r(0.25, 0.7), size: 0.035 * s, r: c.r, g: c.g, b: c.b, frame: GLOW.spark, stretch: 0.03, grav: 9.8, drag: 1, fadeIn: 0 });
    }
  }

  private dirt(p: THREE.Vector3, s: number, n: (k: number) => number) {
    const rnd = () => this.rng.next();
    for (let i = 0; i < n(12); i++) {
      this.cone(_up, 0.6, _v);
      const sp = this.r(2.5, 6) * s;
      const k = this.r(0.06, 0.16) * s;
      this.chunks.spawn({ x: p.x, y: p.y + 0.1, z: p.z, vx: _v.x * sp, vy: _v.y * sp, vz: _v.z * sp, life: this.r(1.5, 3), sx: k, sy: k * 1.3, sz: k * 3, color: DIRT[this.rng.int(0, 1)], floorY: p.y }, rnd);
    }
    this.dust(p, s * 0.8, n);
  }

  /**
   * A shovel load of sand: small clumps that fly along `v` (a velocity, or a direction at a toss's speed) and settle on
   * `floor`, and a fine sheet of sand-coloured dust that trails them.
   */
  private sand(p: THREE.Vector3, v: THREE.Vector3, isVel: boolean, s: number, n: (k: number) => number, floor: number) {
    const rnd = () => this.rng.next();
    const speed = isVel ? Math.min(7, v.length()) : 2.6 * s;
    _dir2.copy(v).normalize();
    for (let i = 0; i < n(10); i++) {
      this.cone(_dir2, 0.32, _v);
      const sp = speed * this.r(0.55, 1.1);
      const k = this.r(0.018, 0.045) * Math.sqrt(s);
      this.chunks.spawn({ x: p.x, y: p.y, z: p.z, vx: _v.x * sp, vy: _v.y * sp, vz: _v.z * sp, life: this.r(1.2, 2.2), sx: k, sy: k * 0.8, sz: k * 1.2, color: SAND[this.rng.int(0, 1)], floorY: floor }, rnd);
    }
    for (let i = 0; i < n(4); i++) {
      const t = this.r(0, 0.25);
      this.puff(p.x + _dir2.x * t, p.y + _dir2.y * t, p.z + _dir2.z * t, {
        vx: _dir2.x * speed * this.r(0.3, 0.6), vy: _dir2.y * speed * this.r(0.2, 0.5) + 0.2, vz: _dir2.z * speed * this.r(0.3, 0.6), life: this.r(0.7, 1.4),
        size: 0.14 * s, size1: this.r(0.5, 0.8) * s, grey: 0.6, r: 0.8, g: 0.69, b: 0.5, alpha: 0.32, drag: 3, wind: 0.5, frame: SMOKE.dust, fadeIn: 0.03,
      });
    }
  }

  private dust(p: THREE.Vector3, s: number, n: (k: number) => number) {
    for (let i = 0; i < n(7); i++) {
      const a = this.r(0, 6.28);
      this.puff(p.x, p.y + 0.15, p.z, {
        vx: Math.cos(a) * this.r(0.8, 2) * s, vy: this.r(0.2, 0.8), vz: Math.sin(a) * this.r(0.8, 2) * s, life: this.r(1.2, 2.2), size: 0.35 * s, size1: this.r(1.2, 1.8) * s,
        grey: 0.6, r: 0.72, g: 0.63, b: 0.48, alpha: 0.35, drag: 2.5, wind: 0.6, frame: SMOKE.dust, fadeIn: 0.05,
      });
    }
  }

  private coinBurst(p: THREE.Vector3, s: number, n: (k: number) => number) {
    const rnd = () => this.rng.next();
    for (let i = 0; i < n(20); i++) {
      this.cone(_up, 0.5, _v);
      const sp = this.r(3.5, 7) * s;
      const k = 0.11 * s;
      this.coins.spawn({ x: p.x, y: p.y, z: p.z, vx: _v.x * sp, vy: _v.y * sp, vz: _v.z * sp, life: this.r(2.5, 4), sx: k, sy: k, sz: k, color: GOLD, floorY: p.y - 0.2 }, rnd);
      if (i % 2 === 0) {
        this.glow.spawn({ x: p.x, y: p.y, z: p.z, vx: _v.x * sp, vy: _v.y * sp, vz: _v.z * sp, life: this.r(0.6, 1.3), size: this.r(0.25, 0.5) * s, r: 9, g: 7, b: 3, frame: GLOW.glint, grav: 9.8, fadeIn: 0.3 });
      }
    }
    for (let i = 0; i < n(10); i++) {
      this.glow.spawn({ x: p.x + this.r(-0.4, 0.4), y: p.y + this.r(0, 0.6), z: p.z + this.r(-0.4, 0.4), vy: this.r(0.3, 1), life: this.r(0.4, 1.2), size: this.r(0.2, 0.45) * s, r: 8, g: 6.5, b: 2.6, frame: GLOW.glint, fadeIn: 0.4 });
    }
  }

  /** Jewels catching the light: gem-coloured glints over a spread of `s` metres that rise slowly and twinkle out. */
  private sparkle(p: THREE.Vector3, s: number, n: (k: number) => number) {
    for (let i = 0; i < n(14); i++) {
      const [r, g, b] = GEMS[this.rng.int(0, GEMS.length - 1)];
      const k = this.r(4, 9);
      this.glow.spawn({
        x: p.x + this.r(-0.5, 0.5) * s, y: p.y + this.r(-0.1, 0.35) * s, z: p.z + this.r(-0.5, 0.5) * s, vy: this.r(0.05, 0.35),
        life: this.r(0.35, 1.1), size: this.r(0.07, 0.16) * s, r: r * k, g: g * k, b: b * k, frame: GLOW.glint, fadeIn: 0.45, drag: 1.5,
      });
    }
  }

  private hit(p: THREE.Vector3, dir: THREE.Vector3, s: number, n: (k: number) => number) {
    this.glow.spawn({ x: p.x, y: p.y, z: p.z, life: 0.07, size: 0.7 * s, r: 3, g: 2.8, b: 2.5, frame: GLOW.flash, fadeIn: 0 });
    for (let i = 0; i < n(5); i++) {
      this.cone(dir, 0.8, _v);
      this.puff(p.x, p.y, p.z, { vx: _v.x * 2, vy: _v.y * 2 + 0.3, vz: _v.z * 2, life: this.r(0.5, 0.9), size: 0.25 * s, size1: this.r(0.8, 1.2) * s, grey: 0.18, alpha: 0.6, drag: 4, frame: SMOKE.puff + this.rng.int(0, 7), fadeIn: 0 });
    }
  }

  private embers(p: THREE.Vector3, s: number, count: number) {
    for (let i = 0; i < count; i++) {
      this.glow.spawn({
        x: p.x + this.r(-0.5, 0.5) * s, y: p.y + this.r(0, 1) * s, z: p.z + this.r(-0.5, 0.5) * s, vx: this.r(-1, 1), vy: this.r(1, 3), vz: this.r(-1, 1),
        life: this.r(1.5, 4), size: this.r(0.04, 0.08), r: 12, g: 3.5, b: 0.6, frame: GLOW.ember, stretch: 0.05, grav: -0.3, drag: 0.9, wind: 0.9, fadeIn: 0.1,
      });
    }
  }

  private shakeFrom(p: THREE.Vector3, amount: number) {
    const d = this.camera.position.distanceTo(p);
    this.shake(amount * Math.exp(-d / 45));
  }

  // ------------------------------------------------------------------ continuous emitters

  private runEmitter(e: Emitter, dt: number) {
    if (!e.target.parent) e.alive = false;
    if (!e.alive) return false;
    e.target.localToWorld(_e.copy(e.offset));
    const s = e.scale;
    const rates = e.kind === 'fire' ? [22, 5, 3] : e.kind === 'torch' ? [16, 1.5, 0.8] : [0, 5, 0];
    for (let k = 0; k < 3; k++) e.acc[k] += rates[k] * dt * (k === 0 ? 1 : this.density);
    const fs = e.kind === 'torch' ? 0.28 * s : s;
    while (e.acc[0] >= 1) {
      e.acc[0]--;
      this.glow.spawn({
        x: _e.x + this.r(-0.3, 0.3) * fs, y: _e.y + this.r(0, 0.2) * fs, z: _e.z + this.r(-0.3, 0.3) * fs, vx: this.r(-0.3, 0.3), vy: this.r(1.5, 3) * Math.sqrt(fs), vz: this.r(-0.3, 0.3),
        life: this.r(0.4, 0.8), size: this.r(0.8, 1.3) * fs, size1: 0.35 * fs, r: 14, g: 5.5, b: 1.2, frame: GLOW.flame + this.rng.int(0, 1), wind: 0.4, drag: 1, fadeIn: 0.15,
      });
    }
    while (e.acc[1] >= 1) {
      e.acc[1]--;
      const dark = e.kind === 'smoke' ? this.r(0.1, 0.2) : this.r(0.07, 0.13);
      const ss = e.kind === 'torch' ? 0.3 * s : s;
      this.puff(_e.x + this.r(-0.3, 0.3) * ss, _e.y + (e.kind === 'smoke' ? 0 : 0.8 * ss), _e.z + this.r(-0.3, 0.3) * ss, {
        vx: 0, vy: this.r(1, 2.5) * Math.sqrt(ss), vz: 0, life: this.r(5, 9) * Math.sqrt(ss), size: this.r(0.8, 1.4) * ss, size1: this.r(4, 7) * ss,
        grey: dark, alpha: this.r(0.45, 0.7), drag: 0.5, grav: -0.8, wind: 0.9, heat: e.kind === 'fire' ? 1.2 : 0, heatLife: 0.12, fadeIn: 0.08,
      });
    }
    while (e.acc[2] >= 1) { e.acc[2]--; this.embers(_e, s * 0.6, 1); }
    return true;
  }

  // ------------------------------------------------------------------ frame

  update(dt: number) {
    this.time += dt;
    for (let i = this.emitters.length - 1; i >= 0; i--) if (!this.runEmitter(this.emitters[i], dt)) this.emitters.splice(i, 1);
    const ws = U.windSpeed.value, wd = U.windDir.value;
    // effects drift with a little less than the full wind, which keeps them readable in frame
    this.smoke.update(dt, wd.x * ws * 0.6, wd.y * ws * 0.6, this.camera);
    this.glow.update(dt, wd.x * ws * 0.6, wd.y * ws * 0.6, this.camera);
    this.chunks.update(dt, this.time);
    this.coins.update(dt, this.time);
    // shake: squared trauma feels right (small knocks stay small); smooth noise, not jitter
    this.trauma = Math.max(0, this.trauma - dt * 1.4);
    const k = this.trauma * this.trauma;
    const t = this.time * 22;
    this.shakePos.set(noise2(t, 1.3), noise2(t, 7.9), noise2(t, 4.4)).multiplyScalar(0.3 * k);
    this.shakeRot.set(noise2(t, 11.2) * 0.025 * k, noise2(t, 17.5) * 0.025 * k, noise2(t, 23.1) * 0.035 * k);
  }

  private applyShake() {
    if (this.trauma <= 0.001) return;
    const c = this.camera;
    this.savedPos.copy(c.position);
    this.savedQuat.copy(c.quaternion);
    c.position.add(this.shakePos);
    c.quaternion.multiply(_q.setFromEuler(this.shakeRot));
    c.updateMatrixWorld(true);
    this.shaking = true;
  }

  private removeShake() {
    if (!this.shaking) return;
    const c = this.camera;
    c.position.copy(this.savedPos);
    c.quaternion.copy(this.savedQuat);
    c.updateMatrixWorld(true);
    this.shaking = false;
  }

  /** Remove every live particle (scene change). */
  clear() {
    this.smoke.clear(); this.glow.clear(); this.chunks.clear(); this.coins.clear();
    this.emitters.length = 0;
  }

  dispose() {
    this.scene.onBeforeRender = this.prevBefore;
    this.scene.onAfterRender = this.prevAfter;
    this.scene.remove(this.smoke.mesh, this.glow.mesh, this.chunks.mesh, this.coins.mesh);
    this.smoke.dispose(); this.glow.dispose();
    for (const t of this.atlases) t.dispose();
  }
}

const _dir = new THREE.Vector3();
const _dir2 = new THREE.Vector3();
const _d2 = new THREE.Vector3();
const _v = new THREE.Vector3();
const _e = new THREE.Vector3();
const _t1 = new THREE.Vector3();
const _t2 = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
const _q = new THREE.Quaternion();
const _spark = new THREE.Color(12, 7, 2.5);
