/**
 * Everyone on foot who is not the player, and the rules between them: who sees whom, the "attack tokens" that keep
 * melee to two at a time per target, bands of musketeers that fire together, cover spots to load behind, and how
 * often the captain may be shot at (so a firefight is loud, not lethal).
 */
import * as THREE from 'three/webgpu';
import { angleDiff, damp } from '../core/math';
import { hostile, type Fighter, type Team } from './combat';
import { Npc, followSlot, type NpcKind, type SquadServices } from './enemies';

const TOKENS = 2;
/** Seconds between shots that may really hit the captain. */
const HERO_SHOT_GAP = 0.9;

/** A group that fires volleys together (marines under an officer, a line of pirates). */
export class Band {
  readonly members = new Set<Npc>();
  /** When the next volley goes off (fixed-step seconds), or -1. */
  volleyAt = -1;
  private nextVolley: number;

  constructor(readonly team: Team, start: number, private onVolley: (b: Band) => void) { this.nextVolley = start; }

  step(time: number) {
    if (this.volleyAt >= 0 && time > this.volleyAt + 0.5) { this.volleyAt = -1; this.nextVolley = time + 4.5 + Math.random() * 2; }
    if (this.volleyAt >= 0 || time < this.nextVolley) return;
    // Make ready when at least two loaded muskets have someone in range.
    let ready = 0;
    for (const m of this.members) {
      if (!m.alive || m.mode !== 'fight' || !m.gun?.loaded || !m.target || m.act !== 'none') continue;
      const d = m.target.pos.distanceTo(m.pos);
      if (d > 5 && d < (m.gun.kind === 'musket' ? 42 : 16)) ready++;
    }
    if (ready >= 2) { this.volleyAt = time + 1.4; this.onVolley(this); }
    else this.nextVolley = time + 0.5;
  }
}

export class Squad {
  readonly npcs: Npc[] = [];
  /** npcs plus the player (for separation). */
  readonly everyone: Fighter[] = [];
  readonly bands: Band[] = [];
  leader: Fighter | null = null;
  /** How fast the captain goes (m/s, smoothed) and how long he has stood still (s): the crew keep his pace and, while he stands about, find something to do. */
  leaderSpeed = 0;
  leaderStill = 0;
  onKilled: (n: Npc) => void = () => {};
  /** Called when a band makes ready (the officer's shout). */
  onVolley: (b: Band) => void = () => {};
  private tokens = new Map<Fighter, Set<Npc>>();
  private covers: { pos: THREE.Vector3; user: Npc | null }[] = [];
  private seed = 1;
  private time = 0;
  private readonly leaderAt = new THREE.Vector3(NaN, 0, 0);
  private heroShotAt = -10;

  constructor(private s: SquadServices) {}

  spawn(center: THREE.Vector3, count: number, kind: NpcKind, level: number, spread = 1) {
    const out: Npc[] = [];
    for (let i = 0; i < count; i++) {
      const a = (i / Math.max(1, count)) * Math.PI * 2 + 0.4, r = count === 1 ? 0 : (1.6 + (i % 3) * 0.9) * spread;
      const p = new THREE.Vector3(center.x + Math.cos(a) * r, 0, center.z + Math.sin(a) * r);
      if (kind === 'crew' && this.leader) {
        // Fall in behind the captain (as they will when following), or at his side if the sea is behind him.
        const L = this.leader, n0 = this.npcs.filter((n) => n.team === 'crew').length, [row, lat] = followSlot(n0);
        const fx = Math.sin(L.yaw), fz = Math.cos(L.yaw);
        p.set(L.pos.x - fx * row + fz * lat, 0, L.pos.z - fz * row - fx * lat);
        if (this.s.water(p.x, p.z) - this.s.ground(p.x, p.z) > 0.2) p.set(L.pos.x + fx * 0.6 + fz * (lat + row * 0.5 * Math.sign(lat)), 0, L.pos.z + fz * 0.6 - fx * (lat + row * 0.5 * Math.sign(lat)));
      }
      out.push(this.spawnAt(p, kind, level, Math.floor(center.x * 13 + center.z)));
    }
    return out;
  }

  /** One fighter at a point. */
  spawnAt(p: THREE.Vector3, kind: NpcKind, level: number, salt = 0) {
    p.y = this.s.ground(p.x, p.z);
    const seed = this.seed++ * 7919 + salt;
    const n = new Npc(this.s.makeChar(kind, seed), kind, level, p.clone(), this.s, seed);
    n.squad = this;
    this.s.engine.scene.add(n.char.root);
    this.s.combat.add(n);
    this.npcs.push(n);
    this.everyone.push(n);
    return n;
  }

  /** A band of fighters who fire together. */
  band(team: Team, members: Npc[]) {
    const b = new Band(team, this.time + 1 + Math.random() * 1.5, (x) => this.onVolley(x));
    for (const m of members) { b.members.add(m); m.band = b; }
    this.bands.push(b);
    return b;
  }

  /** Cover spots (crates, rocks, barricades) people load behind. */
  addCover(points: THREE.Vector3[]) { for (const p of points) this.covers.push({ pos: p.clone(), user: null }); }

  /** The nearest free cover spot within reach, on the side away from `threat`; null if none. */
  takeCover(n: Npc, threat: THREE.Vector3) {
    this.leaveCover(n);
    let best: { pos: THREE.Vector3; user: Npc | null } | null = null, bd = 12;
    for (const c of this.covers) {
      if (c.user && c.user.alive) continue;
      const d = c.pos.distanceTo(n.pos);
      if (d < bd && c.pos.distanceTo(threat) > 5) { bd = d; best = c; }
    }
    if (!best) return null;
    best.user = n;
    // Stand behind it: a step further from the threat.
    const away = new THREE.Vector3().subVectors(best.pos, threat).setY(0).normalize();
    return best.pos.clone().addScaledVector(away, 0.9);
  }

  leaveCover(n: Npc) {
    for (const c of this.covers) if (c.user === n) c.user = null;
    n.cover = null;
  }

  /** Removes foes (or everyone). */
  clear(all = false) {
    for (let i = this.npcs.length - 1; i >= 0; i--) {
      const n = this.npcs[i];
      if (!all && n.team === 'crew') continue;
      this.remove(i);
    }
    this.bands.length = 0;
    this.covers.length = 0;
  }

  private remove(i: number) {
    const n = this.npcs[i];
    this.release(n);
    this.leaveCover(n);
    n.band?.members.delete(n);
    this.s.combat.remove(n);
    n.char.root.removeFromParent();
    n.dispose();
    this.npcs.splice(i, 1);
    this.everyone.splice(this.everyone.indexOf(n), 1);
  }

  /** The first opponent `n` can see (cone, range, line of sight) or hear close by. */
  spot(n: Npc): Fighter | null {
    const st = n.stats;
    for (const f of this.s.combat.fighters) {
      if (!hostile(f.team, n.team) || !f.alive) continue;
      const dx = f.pos.x - n.pos.x, dz = f.pos.z - n.pos.z, d = Math.hypot(dx, dz);
      if (d > st.sight) continue;
      if (n.team === 'crew') {
        // The crew join a fight near the captain, or defend him; they do not charge off on their own.
        const L = this.leader;
        const fighting = f instanceof Npc && (f.mode === 'fight' || f.mode === 'alert');
        if (L && L.pos.distanceTo(f.pos) < (fighting ? 24 : 9)) return f;
        continue;
      }
      const inCone = Math.abs(angleDiff(Math.atan2(dx, dz), n.yaw)) < 1.0;
      if (d < 5 || (inCone && this.sees(n, f))) return f;
    }
    return null;
  }

  private sees(n: Npc, f: Fighter) {
    const a = new THREE.Vector3(n.pos.x, n.pos.y + 1.6, n.pos.z);
    const d = new THREE.Vector3(f.pos.x - a.x, f.pos.y + 1.4 - a.y, f.pos.z - a.z);
    const len = d.length();
    d.divideScalar(len);
    return !this.s.engine.physics.ray(a.x, a.y, a.z, d.x, d.y, d.z, len, (c) => !c.isSensor() && c.parent()?.userData !== 'fighter');
  }

  /** Nearest opponent of `n`; the crew prefer whoever is near the captain. */
  nearestFoe(n: Npc, max: number) {
    if (n.team === 'crew' && this.leader) {
      const f = this.s.combat.nearestFoe(this.leader, 14);
      if (f && f.pos.distanceTo(n.pos) < max) return f;
    }
    return this.s.combat.nearestFoe(n, max);
  }

  /** A shot or an explosion: everyone idle within `radius` comes to look. */
  noise(pos: THREE.Vector3, radius: number, from: Fighter | null) {
    for (const n of this.npcs) {
      if (n.mode !== 'idle' || n.pos.distanceTo(pos) > radius || (from && !hostile(from.team, n.team))) continue;
      n.target = from;
      n.alarm(this);
    }
  }

  /** May this shot at the captain really hit? One every HERO_SHOT_GAP seconds; the rest whistle past. */
  permitShot() {
    if (this.time - this.heroShotAt < HERO_SHOT_GAP) return false;
    this.heroShotAt = this.time;
    return true;
  }

  /** Asks for one of the (few) turns to close in on the target. */
  request(n: Npc) {
    if (!n.target) return;
    let set = this.tokens.get(n.target);
    if (!set) this.tokens.set(n.target, (set = new Set()));
    for (const o of set) if (!o.alive || o.target !== n.target) set.delete(o);
    if (set.size < TOKENS) { set.add(n); n.hasToken = true; }
  }

  /** Keeps the token while swinging. */
  hold(n: Npc) { if (n.target && !n.hasToken) this.request(n); }

  release(n: Npc) {
    for (const s of this.tokens.values()) s.delete(n);
    n.hasToken = false;
  }

  fixed(dt: number) {
    this.time += dt;
    const L = this.leader;
    if (L) {
      // A jump of several metres in one step is a teleport (boarding, a cutscene), not speed.
      const d = Math.hypot(L.pos.x - this.leaderAt.x, L.pos.z - this.leaderAt.z);
      this.leaderSpeed = damp(this.leaderSpeed, d < 2 ? d / dt : 0, 8, dt);
      this.leaderStill = this.leaderSpeed < 0.3 ? this.leaderStill + dt : 0;
      this.leaderAt.copy(L.pos);
    }
    for (const b of this.bands) b.step(this.time);
    for (const n of this.npcs) n.fixed(dt, this);
    // The dead sink into the sand after a while.
    for (let i = this.npcs.length - 1; i >= 0; i--) {
      const n = this.npcs[i];
      if (n.mode === 'dead' && n.deadT > 12) {
        n.char.root.position.y -= dt * 0.25;
        if (n.deadT > 16) this.remove(i);
      }
    }
  }

  update(dt: number, alpha: number) {
    const cam = this.s.engine.camera;
    for (const n of this.npcs) {
      if (n.mode === 'dead' && n.deadT > 12) { n.char.update(dt); continue; }
      n.update(dt, alpha, cam);
    }
  }

  /** The officer leading the fight against the player, for the boss bar. */
  boss(): Npc | null {
    let best: Npc | null = null, bd = 30;
    for (const n of this.npcs) {
      if (n.kind !== 'officer' || n.mode !== 'fight' || !n.alive || !this.leader) continue;
      const d = n.pos.distanceTo(this.leader.pos);
      if (d < bd) { bd = d; best = n; }
    }
    return best;
  }
}
