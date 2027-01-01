/**
 * Hurdles on an island, fair and readable: each one warns before it bites (a creak or a rumble and a puff of dust)
 * and a dodge roll gets you clear.
 *   pit     a patch of woven sticks and leaves on the sand; step on it and it creaks, then gives way: down you go
 *           (some health lost) and climb out.
 *   barrel  a barrel chocked at the top of a slope; come up below it and the chock gives with a rumble: it rolls down
 *           the slope, knocking over anyone in its path, then bursts at the bottom (and is back at the top later).
 *   bridge  a rope bridge over a gully; halfway across the ropes groan, the planks shake, and it drops you in.
 *
 *   land.placeTraps(island, seed, n);   land.onHazard = (h) => hud.set({ hazard: { kind: 'trap', text: h.text } });
 */
import * as THREE from 'three/webgpu';
import type RAPIER from '@dimforge/rapier3d-simd-compat';
import { Rng, clamp } from '../core/math';
import type { AudioAPI, IslandInfo, VfxAPI } from '../core/types';
import type { Physics } from '../core/physics';
import type { GroundFn } from './character';
import type { Fighter, CombatWorld } from './combat';
import { GeoBuilder, M, SURF, lathe, tube } from './geo';
import type { Player } from './player';

export type TrapKind = 'pit' | 'barrel' | 'bridge';
export interface Hazard { kind: TrapKind; text: string; pos: THREE.Vector3 }

export interface TrapServices {
  scene: THREE.Scene;
  physics: Physics;
  vfx: VfxAPI;
  audio: AudioAPI;
  combat: CombatWorld;
  ground: GroundFn;
  water: (x: number, z: number) => number;
  material: THREE.Material;
  player: () => Player | null;
  onHazard: (h: Hazard) => void;
}

interface Trap {
  kind: TrapKind;
  pos: THREE.Vector3;
  fixed(dt: number): void;
  update?(): void;
  dispose(): void;
}

const _v = new THREE.Vector3();
const LEAF = { color: 0x5b6a2c, rough: 0.8 }, DRYLEAF = { color: 0x8a7440, rough: 0.85 };

export class Traps {
  readonly list: Trap[] = [];

  constructor(private s: TrapServices) {}

  /** Places `n` traps on the island (seeded), away from landings, camps and dig sites. Returns where they went. */
  place(island: IslandInfo, seed: number | string, n: number) {
    const rng = new Rng(`traps-${island.id}-${seed}`);
    const avoid = [...island.landings.map((l) => l.pos), ...island.camps, ...island.digSites.map((d) => d.pos)];
    const kinds: TrapKind[] = ['pit', 'barrel', 'bridge'];
    for (let i = 0; i < n; i++) {
      const want = kinds[i % kinds.length];
      const t = (want === 'bridge' && this.bridge(island, rng, avoid)) || (want !== 'pit' && this.barrel(island, rng, avoid)) || this.pit(island, rng, avoid);
      if (t) { this.list.push(t); avoid.push(t.pos); }
    }
    return this.list.map((t) => ({ kind: t.kind, pos: t.pos.clone() }));
  }

  clear() {
    for (const t of this.list) t.dispose();
    this.list.length = 0;
  }

  fixed(dt: number) { for (const t of this.list) t.fixed(dt); }
  update() { for (const t of this.list) t.update?.(); }

  private dry(x: number, z: number) { return this.s.ground(x, z) > this.s.water(x, z) + 0.3; }
  private slope(x: number, z: number, out: THREE.Vector3) {
    const g = this.s.ground;
    return out.set(g(x + 1, z) - g(x - 1, z), 0, g(x, z + 1) - g(x, z - 1)).multiplyScalar(0.5);
  }
  private free(p: THREE.Vector3, avoid: THREE.Vector3[], r: number) { return avoid.every((a) => Math.hypot(a.x - p.x, a.z - p.z) > r); }

  private randomPoint(island: IslandInfo, rng: Rng, scale = 0.75) {
    const a = rng.range(0, Math.PI * 2), r = Math.sqrt(rng.next()) * island.radius * scale;
    return new THREE.Vector3(island.center.x + Math.sin(a) * r, 0, island.center.z + Math.cos(a) * r);
  }

  // ---------------------------------------------------------------- pit

  private pit(island: IslandInfo, rng: Rng, avoid: THREE.Vector3[]): Trap | null {
    for (let k = 0; k < 80; k++) {
      const p = this.randomPoint(island, rng);
      if (!this.dry(p.x, p.z) || !this.free(p, avoid, 12) || this.slope(p.x, p.z, _v).length() > 0.12) continue;
      p.y = this.s.ground(p.x, p.z);
      return new PitTrap(this.s, p, rng);
    }
    return null;
  }

  // ---------------------------------------------------------------- barrel

  private barrel(island: IslandInfo, rng: Rng, avoid: THREE.Vector3[]): Trap | null {
    const g = new THREE.Vector3();
    for (let k = 0; k < 160; k++) {
      const top = this.randomPoint(island, rng, 0.8);
      if (!this.dry(top.x, top.z) || !this.free(top, avoid, 12)) continue;
      if (this.slope(top.x, top.z, g).length() < 0.16) continue;
      // Follow the slope down: the run must be long enough and stay on dry land.
      const path = [top.clone().setY(this.s.ground(top.x, top.z))];
      const at = top.clone();
      for (let i = 0; i < 40; i++) {
        this.slope(at.x, at.z, g);
        const l = g.length();
        if (l < 0.05) break;
        at.addScaledVector(g, -1 / l);
        if (!this.dry(at.x, at.z)) break;
        path.push(at.clone().setY(this.s.ground(at.x, at.z)));
      }
      if (path.length < 14) continue;
      return new BarrelTrap(this.s, path);
    }
    return null;
  }

  // ---------------------------------------------------------------- bridge

  private bridge(island: IslandInfo, rng: Rng, avoid: THREE.Vector3[]): Trap | null {
    // A gully: two dry banks 9-14 m apart with the ground between them well below both.
    for (let k = 0; k < 400; k++) {
      const a = this.randomPoint(island, rng, 0.85);
      if (!this.dry(a.x, a.z) || !this.free(a, avoid, 12)) continue;
      const yaw = rng.range(0, Math.PI * 2), len = rng.range(9, 14);
      const b = a.clone().add(new THREE.Vector3(Math.sin(yaw) * len, 0, Math.cos(yaw) * len));
      if (!this.dry(b.x, b.z)) continue;
      const ha = this.s.ground(a.x, a.z), hb = this.s.ground(b.x, b.z);
      if (Math.abs(ha - hb) > 1.2) continue;
      let low = Infinity;
      for (let i = 2; i <= 8; i++) { _v.lerpVectors(a, b, i / 10); low = Math.min(low, this.s.ground(_v.x, _v.z)); }
      if (Math.min(ha, hb) - low < 1.6) continue;
      a.y = ha; b.y = hb;
      return new BridgeTrap(this.s, a, b);
    }
    return null;
  }

  dispose() { this.clear(); }
}

/** A fighter on foot within `r` of a point (the player first). */
function near(s: TrapServices, p: THREE.Vector3, r: number): Fighter[] {
  const out: Fighter[] = [];
  for (const f of s.combat.fighters) if (f.alive && Math.hypot(f.pos.x - p.x, f.pos.z - p.z) < r) out.push(f);
  return out;
}

class PitTrap implements Trap {
  readonly kind = 'pit' as const;
  private cover: THREE.Mesh;
  private hole: THREE.Mesh;
  private state: 'set' | 'creak' | 'open' = 'set';
  private t = 0;

  constructor(private s: TrapServices, readonly pos: THREE.Vector3, rng: Rng) {
    // Woven sticks with leaves strewn over them: it reads as "something is off here" from a few steps away.
    const b = new GeoBuilder();
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * Math.PI + rng.range(-0.1, 0.1);
      b.add(new THREE.CylinderGeometry(0.02, 0.025, 2.8, 5), M(rng.range(-0.3, 0.3), 0.04, rng.range(-0.3, 0.3), Math.PI / 2, 0, a), SURF.woodLight);
    }
    for (let i = 0; i < 22; i++) {
      const r = Math.sqrt(rng.next()) * 1.25, a = rng.range(0, Math.PI * 2);
      b.add(new THREE.CircleGeometry(0.22, 5), M(Math.cos(a) * r, 0.07, Math.sin(a) * r, -Math.PI / 2, 0, rng.range(0, 6), 1, 0.45, 1), rng.chance(0.5) ? LEAF : DRYLEAF);
    }
    this.cover = new THREE.Mesh(b.build(), s.material);
    this.cover.position.copy(pos);
    this.cover.receiveShadow = true;
    this.hole = new THREE.Mesh(new THREE.CircleGeometry(1.2, 20).rotateX(-Math.PI / 2), new THREE.MeshStandardNodeMaterial({ color: 0x0e0a06, roughness: 1 }));
    this.hole.position.copy(pos).setY(pos.y + 0.04);
    this.hole.visible = false;
    s.scene.add(this.cover, this.hole);
  }

  fixed(dt: number) {
    const p = this.s.player();
    if (this.state === 'set') {
      if (p?.alive && Math.hypot(p.pos.x - this.pos.x, p.pos.z - this.pos.z) < 1.15) {
        this.state = 'creak';
        this.t = 0;
        this.s.audio.play('rope_creak', { pos: this.pos, rate: 1.4 });
        this.s.audio.play('wood_crack', { pos: this.pos, volume: 0.5, rate: 1.5 });
        this.s.vfx.emit('dust', this.pos, { scale: 1.1 });
      }
    } else if (this.state === 'creak') {
      this.t += dt;
      // A moment to jump clear.
      if (this.t > 0.45) {
        this.state = 'open';
        this.cover.visible = false;
        this.hole.visible = true;
        this.s.vfx.emit('dirt', this.pos, { scale: 1.2, count: 16 });
        this.s.vfx.emit('dust', this.pos, { scale: 1.6 });
        this.s.audio.play('wood_crack', { pos: this.pos });
        if (p?.alive && Math.hypot(p.pos.x - this.pos.x, p.pos.z - this.pos.z) < 1.35 && p.fall(14, 1.05)) {
          this.s.audio.play('grunt_hurt', { pos: p.pos });
          this.s.onHazard({ kind: 'pit', text: 'Pit trap! Climb out', pos: this.pos });
        }
      }
    }
  }

  update() {
    // The sticks tremble while they creak.
    if (this.state === 'creak') this.cover.position.y = this.pos.y - this.t * 0.08 + Math.sin(this.t * 70) * 0.01;
  }

  dispose() { this.cover.removeFromParent(); this.hole.removeFromParent(); this.cover.geometry.dispose(); }
}

class BarrelTrap implements Trap {
  readonly kind = 'barrel' as const;
  readonly pos: THREE.Vector3;
  private mesh: THREE.Mesh;
  private chock: THREE.Mesh;
  private state: 'set' | 'rumble' | 'roll' | 'gone' = 'set';
  private t = 0;
  private along = 0;
  private speed = 0;
  private spin = 0;
  private hit = new Set<Fighter>();

  constructor(private s: TrapServices, private path: THREE.Vector3[]) {
    this.pos = path[0].clone();
    const b = new GeoBuilder();
    // A barrel lying on its side (axis along X), rolled by turning about X.
    b.add(lathe([[0, -0.45], [0.3, -0.45], [0.36, -0.2], [0.38, 0], [0.36, 0.2], [0.3, 0.45], [0, 0.45]], 16), M(0, 0, 0, 0, 0, Math.PI / 2), SURF.wood);
    for (const x of [-0.32, 0.32]) b.add(new THREE.TorusGeometry(0.345, 0.018, 4, 18), M(x, 0, 0, 0, Math.PI / 2, 0), SURF.iron);
    this.mesh = new THREE.Mesh(b.build(), s.material);
    this.mesh.castShadow = true;
    const c = new GeoBuilder();
    c.add(new THREE.BoxGeometry(0.5, 0.18, 0.25), M(0, 0.09, 0, 0.3), SURF.woodDark);
    this.chock = new THREE.Mesh(c.build(), s.material);
    s.scene.add(this.mesh, this.chock);
    this.reset();
  }

  private reset() {
    this.state = 'set';
    this.along = 0;
    this.speed = 0;
    this.hit.clear();
    this.mesh.visible = this.chock.visible = true;
    this.place();
    const p = this.path[0], q = this.path[1];
    this.chock.position.set(p.x + (q.x - p.x) * 0.45, this.s.ground(p.x + (q.x - p.x) * 0.45, p.z + (q.z - p.z) * 0.45), p.z + (q.z - p.z) * 0.45);
    this.chock.rotation.y = Math.atan2(q.x - p.x, q.z - p.z);
  }

  private place() {
    const i = Math.min(this.path.length - 2, Math.floor(this.along)), f = this.along - i;
    const a = this.path[i], b = this.path[i + 1];
    this.mesh.position.lerpVectors(a, b, f).setY(this.s.ground(this.mesh.position.x, this.mesh.position.z) + 0.38);
    this.mesh.rotation.set(this.spin, Math.atan2(b.x - a.x, b.z - a.z), 0, 'YXZ');
  }

  fixed(dt: number) {
    const p = this.s.player();
    if (this.state === 'set') {
      // Anyone coming up the run below the barrel sets it off.
      if (!p?.alive) return;
      for (let i = 3; i < this.path.length; i += 2) {
        const q = this.path[i];
        if (Math.hypot(p.pos.x - q.x, p.pos.z - q.z) < 2.5) {
          this.state = 'rumble';
          this.t = 0;
          this.s.audio.play('wood_crack', { pos: this.pos, rate: 0.6 });
          this.s.audio.play('rope_creak', { pos: this.pos, rate: 0.7 });
          this.s.vfx.emit('dust', this.pos, { scale: 1.3 });
          this.s.onHazard({ kind: 'barrel', text: 'Barrel rolling! Dodge aside', pos: this.pos });
          break;
        }
      }
    } else if (this.state === 'rumble') {
      this.t += dt;
      this.mesh.position.x += Math.sin(this.t * 60) * 0.004;
      if (this.t > 0.8) { this.state = 'roll'; this.chock.visible = false; }
    } else if (this.state === 'roll') {
      const i = Math.min(this.path.length - 2, Math.floor(this.along));
      const drop = this.path[i].y - this.path[i + 1].y;
      this.speed = clamp(this.speed + (2 + drop * 9) * dt, 0, 8.5);
      this.along += this.speed * dt;
      this.spin += (this.speed / 0.38) * dt;
      this.place();
      if (Math.random() < dt * 8) this.s.vfx.emit('dust', this.mesh.position.clone().setY(this.mesh.position.y - 0.35), { scale: 0.5 });
      for (const f of near(this.s, this.mesh.position, 0.95)) {
        if (this.hit.has(f)) continue;
        this.hit.add(f);
        _v.subVectors(f.pos, this.mesh.position).setY(0).normalize();
        this.s.combat.resolve(null, f, { from: null, damage: 18, kind: 'heavy', knock: true, point: f.pos.clone().setY(f.pos.y + 0.6), dir: _v.clone() });
      }
      if (this.along >= this.path.length - 1.05) {
        this.state = 'gone';
        this.t = 0;
        this.mesh.visible = false;
        this.s.vfx.emit('splinters', this.mesh.position, { scale: 0.6, dir: new THREE.Vector3(0, 1, 0) });
        this.s.audio.play('wood_crack', { pos: this.mesh.position });
      }
    } else {
      this.t += dt;
      if (this.t > 20) this.reset();
    }
  }

  dispose() { this.mesh.removeFromParent(); this.chock.removeFromParent(); this.mesh.geometry.dispose(); this.chock.geometry.dispose(); }
}

const PLANKS = 14;

class BridgeTrap implements Trap {
  readonly kind = 'bridge' as const;
  readonly pos: THREE.Vector3;
  private planks: THREE.InstancedMesh;
  private ropes: THREE.Mesh;
  private body: RAPIER.RigidBody;
  private state: 'set' | 'groan' | 'down' = 'set';
  private t = 0;
  private fall: { y: number; v: number; r: number }[] = [];
  private dir: THREE.Vector3;
  private len: number;
  private m = new THREE.Matrix4();

  constructor(private s: TrapServices, private a: THREE.Vector3, private b: THREE.Vector3) {
    this.pos = a.clone().lerp(b, 0.5);
    this.dir = new THREE.Vector3().subVectors(b, a);
    this.len = this.dir.length();
    this.dir.normalize();
    const pg = new GeoBuilder();
    pg.add(new THREE.BoxGeometry(1.3, 0.05, this.len / PLANKS * 0.82), new THREE.Matrix4(), SURF.woodLight);
    this.planks = new THREE.InstancedMesh(pg.build(), s.material, PLANKS);
    this.planks.castShadow = this.planks.receiveShadow = true;
    this.planks.frustumCulled = false;
    for (let i = 0; i < PLANKS; i++) this.fall.push({ y: 0, v: 0, r: 0 });
    // Hand ropes sagging between posts at each end.
    const side = new THREE.Vector3(-this.dir.z, 0, this.dir.x);
    const rb = new GeoBuilder();
    for (const sd of [-0.7, 0.7]) {
      const pts: THREE.Vector3[] = [];
      for (let i = 0; i <= 8; i++) { const k = i / 8; pts.push(this.deck(k).addScaledVector(side, sd).setY(this.deck(k).y + 0.95 + Math.sin(k * Math.PI) * 0.1)); }
      rb.add(tube(pts, 0.018, false, 5, 24), new THREE.Matrix4(), SURF.leather);
      for (const end of [a, b]) rb.add(new THREE.CylinderGeometry(0.07, 0.09, 1.6, 7), M(end.x + side.x * sd, end.y + 0.55, end.z + side.z * sd), SURF.woodDark);
    }
    this.ropes = new THREE.Mesh(rb.build(), s.material);
    this.ropes.castShadow = true;
    s.scene.add(this.planks, this.ropes);
    // One long deck collider to walk on.
    const { world, R } = s.physics;
    const yaw = Math.atan2(this.dir.x, this.dir.z), mid = this.deck(0.5);
    const pitch = Math.asin(clamp((b.y - a.y) / this.len, -1, 1));
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(-pitch, yaw, 0, 'YXZ'));
    this.body = world.createRigidBody(R.RigidBodyDesc.fixed().setTranslation(mid.x, mid.y - 0.05, mid.z).setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }));
    world.createCollider(R.ColliderDesc.cuboid(0.7, 0.05, this.len / 2 + 0.3), this.body);
    this.update();
  }

  /** A point on the deck, 0..1 from bank to bank (a slight sag in the middle). */
  private deck(k: number) {
    return new THREE.Vector3().lerpVectors(this.a, this.b, k).setY(this.a.y + (this.b.y - this.a.y) * k + 0.15 - Math.sin(k * Math.PI) * 0.12);
  }

  fixed(dt: number) {
    const p = this.s.player();
    if (this.state === 'set') {
      if (p?.alive && p.pos.distanceTo(this.pos) < 2.2 && p.pos.y > this.pos.y - 0.6) {
        this.state = 'groan';
        this.t = 0;
        this.s.audio.play('rope_creak', { pos: this.pos, rate: 0.8 });
        this.s.audio.play('rope_creak', { pos: this.pos, rate: 0.55, volume: 0.8 });
        this.s.onHazard({ kind: 'bridge', text: 'The bridge is giving way! Run!', pos: this.pos });
      }
    } else if (this.state === 'groan') {
      this.t += dt;
      // A second and a half to run for a bank.
      if (this.t > 1.5) {
        this.state = 'down';
        this.t = 0;
        this.s.physics.world.removeRigidBody(this.body);
        this.ropes.visible = false;
        this.s.audio.play('wood_crack', { pos: this.pos });
        this.s.vfx.emit('splinters', this.pos, { scale: 0.7, dir: new THREE.Vector3(0, -1, 0) });
        for (let i = 0; i < PLANKS; i++) this.fall[i].v = -Math.random() * 2;
        if (p?.alive && Math.hypot(p.pos.x - this.pos.x, p.pos.z - this.pos.z) < this.len / 2 - 0.5 && p.fall(12, 0)) this.s.audio.play('grunt_hurt', { pos: p.pos });
      }
    } else {
      this.t += dt;
      for (let i = 0; i < PLANKS; i++) { const f = this.fall[i]; f.v -= 9.8 * dt; f.y += f.v * dt; f.r += dt * (i % 2 ? 3 : -2); }
    }
  }

  update() {
    const yaw = Math.atan2(this.dir.x, this.dir.z);
    for (let i = 0; i < PLANKS; i++) {
      const k = (i + 0.5) / PLANKS, f = this.fall[i];
      const p = this.deck(k);
      const shake = this.state === 'groan' ? Math.sin(this.t * 40 + i) * 0.03 * this.t : 0;
      const ground = this.s.ground(p.x, p.z) + 0.05;
      p.y = Math.max(ground, p.y + f.y + shake);
      this.m.compose(p, new THREE.Quaternion().setFromEuler(new THREE.Euler(f.r, yaw, shake, 'YXZ')), new THREE.Vector3(1, 1, 1));
      this.planks.setMatrixAt(i, this.m);
    }
    this.planks.instanceMatrix.needsUpdate = true;
  }

  dispose() {
    if (this.state !== 'down') this.s.physics.world.removeRigidBody(this.body);
    this.planks.removeFromParent();
    this.ropes.removeFromParent();
    this.planks.geometry.dispose();
    this.ropes.geometry.dispose();
  }
}
