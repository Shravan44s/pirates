/**
 * Land combat shared by the player, the crew and every enemy: who can be hit, cutlass sweeps (the blade's path between
 * frames tested against body capsules), pistol shots, powder-bomb blasts, and the feel: hit-stop, camera shake, sparks,
 * sounds. The player's weapon handling lives in player.ts, the enemies' in enemies.ts.
 */
import * as THREE from 'three/webgpu';
import type { Engine } from '../core/engine';
import type { AudioAPI, VfxAPI } from '../core/types';
import type { Character, GroundFn } from './character';
import type { ClipName } from './clips';
import { GeoBuilder, M, SURF, tube } from './geo';
import { angleDiff } from '../core/math';

/**
 * Who fights whom. The captain and the crew are 'crew'; Armada marines and officers are 'navy'; rival pirates are 'rival'.
 * Every side is hostile to every other: the navy fights everyone, rivals fight the navy and the captain.
 */
export type Team = 'crew' | 'navy' | 'rival';
export const hostile = (a: Team, b: Team) => a !== b;
export type HitKind = 'light' | 'heavy' | 'shot' | 'blast';
export type HitResult = 'hit' | 'blocked' | 'parried' | 'dodged' | 'ignored';

export interface Hit {
  from: Fighter | null;
  damage: number;
  kind: HitKind;
  /** Where it landed (for sparks) and which way it pushes. */
  point: THREE.Vector3;
  dir: THREE.Vector3;
  /** Knocks the target off its feet (finishers, blasts). */
  knock?: boolean;
}

export interface Fighter {
  readonly char: Character;
  /** Feet position. */
  readonly pos: THREE.Vector3;
  yaw: number;
  hp: number;
  maxHp: number;
  readonly team: Team;
  readonly alive: boolean;
  readonly radius: number;
  /** Resolves a hit against this fighter (dodge, block, parry or damage) and reacts to it. */
  receive(hit: Hit): HitResult;
  /** Knocked off balance by a parry or a guard break: open to a riposte. */
  stagger(from: Fighter): void;
  /** Seconds since this fighter was last hurt (markers show health bars of fighters in a fight). */
  readonly hurtAgo?: number;
}

export interface CombatServices {
  engine: Engine;
  vfx: VfxAPI;
  audio: AudioAPI;
  ground: GroundFn;
}

const _p = new THREE.Vector3(), _q = new THREE.Vector3(), _d = new THREE.Vector3(), _e = new THREE.Vector3();

/** Squared distance between segments p1-q1 and p2-q2 (closest points written to c1, c2). */
function segSeg(p1: THREE.Vector3, q1: THREE.Vector3, p2: THREE.Vector3, q2: THREE.Vector3, c1: THREE.Vector3, c2: THREE.Vector3) {
  const d1 = _d.subVectors(q1, p1), d2 = _e.subVectors(q2, p2), r = _p.subVectors(p1, p2);
  const a = d1.dot(d1), e = d2.dot(d2), f = d2.dot(r);
  let s = 0, t = 0;
  if (a <= 1e-9 && e <= 1e-9) { c1.copy(p1); c2.copy(p2); return c1.distanceToSquared(c2); }
  if (a <= 1e-9) t = THREE.MathUtils.clamp(f / e, 0, 1);
  else {
    const c = d1.dot(r);
    if (e <= 1e-9) s = THREE.MathUtils.clamp(-c / a, 0, 1);
    else {
      const b = d1.dot(d2), den = a * e - b * b;
      s = den !== 0 ? THREE.MathUtils.clamp((b * f - c * e) / den, 0, 1) : 0;
      t = (b * s + f) / e;
      if (t < 0) { t = 0; s = THREE.MathUtils.clamp(-c / a, 0, 1); } else if (t > 1) { t = 1; s = THREE.MathUtils.clamp((b - c) / a, 0, 1); }
    }
  }
  c1.copy(p1).addScaledVector(d1, s);
  c2.copy(p2).addScaledVector(d2, t);
  return c1.distanceToSquared(c2);
}

/** When each swing can hurt, as a fraction of its clip. */
export const SWING: Partial<Record<ClipName, [number, number]>> = {
  slashA: [0.3, 0.85], slashB: [0.25, 0.8], slashC: [0.18, 0.55], heavy: [0.38, 0.62], kick: [0.3, 0.55],
};

/** One swing of a blade: the blade's path between frames is swept, and each opponent is hit at most once. */
export class BladeSweep {
  readonly hit = new Set<Fighter>();
  private b0 = new THREE.Vector3();
  private b1 = new THREE.Vector3();
  private last = new THREE.Vector3();

  start(c: Character) {
    this.hit.clear();
    c.bladePoint(1, this.last);
  }

  /** Call every step: sweeps inside the clip's damage window, only tracks the tip outside it. */
  step(world: CombatWorld, attacker: Fighter, clip: ClipName, progress: number, damage: number, kind: HitKind) {
    const c = attacker.char, w = SWING[clip];
    if (w && progress >= w[0] && progress <= w[1]) {
      c.bladePoint(0.1, this.b0);
      c.bladePoint(1, this.b1);
      // The blade itself, then the arc its tip swept since the last step (fast swings).
      world.sweep(attacker, this.b0, this.b1, this.hit, damage, kind);
      world.sweep(attacker, this.last, this.b1, this.hit, damage, kind);
      this.last.copy(this.b1);
    } else c.bladePoint(1, this.last);
  }
}

interface Bomb { mesh: THREE.Mesh; vel: THREE.Vector3; fuse: number; from: Fighter; damage: number; radius: number }

export class CombatWorld {
  readonly fighters: Fighter[] = [];
  /** The player, for the feel (hit-stop and shake only on the blows the player gives or takes). */
  hero: Fighter | null = null;
  private stopFor = 0;
  private bombs: Bomb[] = [];
  private bombGeo: THREE.BufferGeometry | null = null;
  private c1 = new THREE.Vector3();
  private c2 = new THREE.Vector3();

  constructor(readonly s: CombatServices, private bombMaterial: THREE.Material) {}

  add(f: Fighter) { this.fighters.push(f); }
  remove(f: Fighter) { const i = this.fighters.indexOf(f); if (i >= 0) this.fighters.splice(i, 1); }

  /** Nearest living opponent of `f` within `max` metres (optionally only in front, within `cone` radians). */
  nearestFoe(f: Fighter, max: number, cone = Math.PI) {
    let best: Fighter | null = null, bd = max * max;
    for (const o of this.fighters) {
      if (!hostile(o.team, f.team) || !o.alive) continue;
      const dx = o.pos.x - f.pos.x, dz = o.pos.z - f.pos.z, d = dx * dx + dz * dz;
      if (d > bd) continue;
      if (cone < Math.PI) {
        const a = Math.atan2(dx, dz) - f.yaw;
        if (Math.abs(Math.atan2(Math.sin(a), Math.cos(a))) > cone) continue;
      }
      bd = d;
      best = o;
    }
    return best;
  }

  /**
   * The opponent an attack should lock on to: the best of those within `max` metres, scored by distance and by how far
   * off `yaw` (where the player wants to go or looks) they stand. Anyone within 1.6 m counts even behind you.
   */
  pickTarget(f: Fighter, yaw: number, max: number, cone = 1.9) {
    let best: Fighter | null = null, bs = Infinity;
    for (const o of this.fighters) {
      if (!hostile(o.team, f.team) || !o.alive) continue;
      const dx = o.pos.x - f.pos.x, dz = o.pos.z - f.pos.z, d = Math.hypot(dx, dz);
      if (d > max) continue;
      const off = Math.abs(angleDiff(yaw, Math.atan2(dx, dz)));
      if (off > cone && d > 1.6) continue;
      const score = d + off * 2.2;
      if (score < bs) { bs = score; best = o; }
    }
    return best;
  }

  /** Freezes time briefly so a heavy hit lands with weight. */
  hitStop(seconds: number) {
    this.stopFor = Math.max(this.stopFor, seconds);
    this.s.engine.timeScale = 0.06;
  }

  /**
   * Tests the blade's path this frame (segment a..b, with its last position) against every opponent not in `done`.
   * Each opponent is hit at most once per swing.
   */
  sweep(attacker: Fighter, base: THREE.Vector3, tip: THREE.Vector3, done: Set<Fighter>, damage: number, kind: HitKind) {
    for (const o of this.fighters) {
      if (!hostile(o.team, attacker.team) || !o.alive || done.has(o)) continue;
      _q.copy(o.pos).setY(o.pos.y + 0.35);
      const top = new THREE.Vector3(o.pos.x, o.pos.y + 1.55, o.pos.z);
      const r = o.radius + 0.08;
      if (segSeg(base, tip, _q, top, this.c1, this.c2) > r * r) continue;
      done.add(o);
      const dir = new THREE.Vector3(o.pos.x - attacker.pos.x, 0, o.pos.z - attacker.pos.z).normalize();
      this.resolve(attacker, o, { from: attacker, damage, kind, point: this.c1.clone(), dir });
    }
  }

  /** Called after every resolved hit (the game flow and the markers listen). */
  onHit: ((attacker: Fighter | null, target: Fighter, hit: Hit, res: HitResult) => void) | null = null;
  /** Called for every shot fired (muzzle, end point), so tracers can be drawn. */
  onShot: ((from: Fighter, a: THREE.Vector3, b: THREE.Vector3) => void) | null = null;

  /** Applies a hit and plays its feedback. Returns what happened. */
  resolve(attacker: Fighter | null, target: Fighter, hit: Hit): HitResult {
    // Fights between other people hurt less, so battles last and the captain's blows decide them.
    if (attacker && attacker.team !== 'crew' && target.team !== 'crew' && hit.kind !== 'blast') hit.damage *= 0.6;
    else if (attacker && attacker.team === 'crew' && attacker !== this.hero && target.team !== 'crew') hit.damage *= 0.7;
    const res = target.receive(hit);
    this.onHit?.(attacker, target, hit, res);
    const { vfx, audio } = this.s;
    const melee = hit.kind === 'light' || hit.kind === 'heavy';
    if (res === 'parried') {
      vfx.emit('sparks', hit.point, { count: 30, scale: 1.4 });
      audio.play('parry', { pos: hit.point });
      if (attacker) attacker.stagger(target);
      this.hitStop(0.12);
      vfx.shake?.(0.25);
    } else if (res === 'blocked') {
      vfx.emit('sparks', hit.point, { count: 14 });
      audio.play('sword_clash', { pos: hit.point, rate: 0.9 + Math.random() * 0.2 });
      this.hitStop(0.04);
    } else if (res === 'hit') {
      vfx.emit('hit', hit.point, { dir: hit.dir });
      if (melee) vfx.emit('sparks', hit.point, { count: 6, scale: 0.6 });
      audio.play(melee ? 'sword_hit' : 'grunt_hurt', { pos: hit.point });
      if (melee) audio.play('grunt_hurt', { pos: hit.point, volume: 0.7, rate: 0.9 + Math.random() * 0.25 });
      if (!target.alive) audio.play('death', { pos: hit.point });
      const heavy = hit.kind === 'heavy' || hit.kind === 'blast' || hit.knock;
      // Weight on the blows the captain gives and takes; other people's fights stay at full speed.
      if (this.hero && (attacker === this.hero || target === this.hero)) {
        const kill = !target.alive;
        this.hitStop(kill ? 0.13 : heavy ? 0.1 : melee ? 0.055 : 0.03);
        vfx.shake?.(kill || heavy ? 0.4 : melee ? 0.18 : 0.12);
      }
    }
    return res;
  }

  /** A pistol ball from `origin` along `dir`: the first body or obstacle within `range` stops it. */
  shoot(from: Fighter, origin: THREE.Vector3, dir: THREE.Vector3, range: number, damage: number, spread = 0) {
    const d = dir.clone();
    if (spread) d.add(new THREE.Vector3((Math.random() - 0.5) * spread, (Math.random() - 0.5) * spread, (Math.random() - 0.5) * spread)).normalize();
    const end = origin.clone().addScaledVector(d, range);
    let best: Fighter | null = null, bestT = range;
    for (const o of this.fighters) {
      if (!hostile(o.team, from.team) || !o.alive) continue;
      _q.copy(o.pos).setY(o.pos.y + 0.2);
      const top = new THREE.Vector3(o.pos.x, o.pos.y + 1.7, o.pos.z);
      if (segSeg(origin, end, _q, top, this.c1, this.c2) > o.radius * o.radius) continue;
      const t = this.c1.distanceTo(origin);
      if (t < bestT) { bestT = t; best = o; }
    }
    // Terrain and colliders block the shot.
    const phys = this.s.engine.physics;
    const hit = phys.ray(origin.x, origin.y, origin.z, d.x, d.y, d.z, bestT, (c) => !c.isSensor() && c.parent()?.userData !== 'fighter');
    const point = origin.clone().addScaledVector(d, hit ? hit.toi : bestT);
    this.onShot?.(from, origin, point);
    if (best && !hit) this.resolve(from, best, { from, damage, kind: 'shot', point, dir: d });
    else if (hit || bestT >= range) { this.s.vfx.emit('dust', point, { scale: 0.5 }); this.s.vfx.emit('sparks', point, { count: 4, scale: 0.4 }); }
    return { point, target: hit ? null : best };
  }

  /** Damage falling off with distance; knocks people down near the centre. */
  explode(pos: THREE.Vector3, radius: number, damage: number, from: Fighter | null) {
    this.s.vfx.emit('explosion', pos, { scale: 1 });
    this.s.vfx.shake?.(0.6);
    this.s.audio.play('explosion', { pos });
    for (const o of this.fighters) {
      if (!o.alive) continue;
      const d = o.pos.distanceTo(pos);
      if (d > radius) continue;
      const k = 1 - d / radius;
      // Your own bombs hurt you less, but they do hurt.
      const dmg = damage * k * (from && o.team === from.team ? 0.35 : 1);
      this.resolve(from, o, { from, damage: dmg, kind: 'blast', knock: k > 0.45, point: o.pos.clone().setY(o.pos.y + 1), dir: new THREE.Vector3().subVectors(o.pos, pos).setY(0).normalize() });
    }
  }

  /** Throws a lit grenade; it explodes when the fuse burns down. */
  throwBomb(from: Fighter, origin: THREE.Vector3, vel: THREE.Vector3, fuse = 1.8, damage = 85, radius = 4.2) {
    if (!this.bombGeo) {
      const b = new GeoBuilder();
      b.add(new THREE.SphereGeometry(0.07, 14, 10), new THREE.Matrix4(), SURF.black);
      b.add(new THREE.CylinderGeometry(0.02, 0.024, 0.025, 10), M(0, 0.075, 0), SURF.iron);
      b.add(tube([new THREE.Vector3(0, 0.085, 0), new THREE.Vector3(0.01, 0.11, 0.005), new THREE.Vector3(0.025, 0.12, 0)], 0.004, false, 4, 6), new THREE.Matrix4(), { color: 0xffa040, rough: 0.5, glow: 1.5 });
      this.bombGeo = b.build();
    }
    const mesh = new THREE.Mesh(this.bombGeo, this.bombMaterial);
    mesh.castShadow = true;
    mesh.position.copy(origin);
    this.s.engine.scene.add(mesh);
    this.bombs.push({ mesh, vel: vel.clone(), fuse, from, damage, radius });
  }

  /** Real (unscaled) seconds since the last frame, for the hit-stop timer; and bomb flight in game time. */
  update(dt: number, realDt: number) {
    if (this.stopFor > 0) {
      this.stopFor -= realDt;
      if (this.stopFor <= 0) this.s.engine.timeScale = 1;
    }
    for (let i = this.bombs.length - 1; i >= 0; i--) {
      const b = this.bombs[i];
      b.vel.y -= 9.81 * dt;
      b.mesh.position.addScaledVector(b.vel, dt);
      b.mesh.rotation.x += dt * 6;
      const g = this.s.ground(b.mesh.position.x, b.mesh.position.z) + 0.07;
      if (b.mesh.position.y < g) {
        b.mesh.position.y = g;
        b.vel.y = Math.abs(b.vel.y) * 0.3;
        b.vel.x *= 0.5; b.vel.z *= 0.5;
      }
      b.fuse -= dt;
      if (Math.random() < dt * 20) this.s.vfx.emit('ember', b.mesh.position, { count: 1, scale: 0.3 });
      if (b.fuse <= 0) {
        this.explode(b.mesh.position.clone(), b.radius, b.damage, b.from);
        b.mesh.removeFromParent();
        this.bombs.splice(i, 1);
      }
    }
  }

  dispose() {
    for (const b of this.bombs) b.mesh.removeFromParent();
    this.bombs = [];
    this.bombGeo?.dispose();
    this.s.engine.timeScale = 1;
  }
}
