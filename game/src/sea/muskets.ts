/**
 * Close-range small arms: when two hostile ships are within ~75 m, their crews line the rail and fire muskets and the
 * swivel guns, a crackle of flashes and puffs down the side with hits twinkling on the other ship. Automatic for every
 * ship (the player's too), so close fights always crackle. Hurts crews (slower reloads, sooner surrender) and
 * scratches the hull a little.
 */
import * as THREE from 'three/webgpu';
import { Rng } from '../core/math';
import { hostile } from './ai';
import type { NavalContext, Ship } from './ship';

export const MUSKET_RANGE = 75;

interface Pop { t: number; ship: Ship; target: Ship; z: number; swivel: boolean }

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _d = new THREE.Vector3();

export class Muskets {
  private readonly pops: Pop[] = [];
  private readonly next = new Map<Ship, number>();
  private readonly rng = new Rng('muskets');
  /** Called on each hit (damage to the hull, for the HUD numbers). */
  onHit?: (target: Ship, shooter: Ship, pos: THREE.Vector3, damage: number) => void;

  constructor(private ctx: NavalContext) {}

  fixed(dt: number, ships: readonly Ship[]) {
    for (const s of ships) {
      if (!s.alive || s.surrendered) continue;
      let t = (this.next.get(s) ?? this.rng.range(0, 1)) - dt;
      if (t <= 0) {
        t = this.rng.range(0.8, 1.4);
        const foe = this.closest(s, ships);
        if (foe) this.volley(s, foe);
      }
      this.next.set(s, t);
    }
    for (let i = this.pops.length - 1; i >= 0; i--) {
      const p = this.pops[i];
      p.t -= dt;
      if (p.t > 0) continue;
      this.pops.splice(i, 1);
      this.pop(p);
    }
  }

  forget(ship: Ship) {
    this.next.delete(ship);
    for (let i = this.pops.length - 1; i >= 0; i--) if (this.pops[i].ship === ship || this.pops[i].target === ship) this.pops.splice(i, 1);
  }

  private closest(s: Ship, ships: readonly Ship[]) {
    let best: Ship | null = null, bd = MUSKET_RANGE;
    for (const o of ships) {
      if (!o.alive || o.surrendered || !hostile(s, o)) continue;
      const d = o.position.distanceTo(s.position) - (o.design.B + s.design.B) * 0.5;
      if (d < bd) { bd = d; best = o; }
    }
    return best;
  }

  private volley(s: Ship, foe: Ship) {
    const n = Math.max(2, Math.min(9, Math.round(s.crew * 0.35)));
    for (let i = 0; i < n; i++) {
      this.pops.push({ t: this.rng.range(0, 0.7), ship: s, target: foe, z: this.rng.range(-0.38, 0.38), swivel: i === 0 });
    }
  }

  private pop(p: Pop) {
    const { ship: s, target } = p;
    if (!s.alive || !target.alive) return;
    const { vfx, audio } = this.ctx;
    const kit = s.model.kit;
    const side = Math.sign(s.bearingTo(target.position)) || 1;
    const z = p.z * kit.design.L;
    s.worldPoint(_a.set(side * kit.shape.halfWidthAt(z, kit.shape.deckY(z)) * 1.02, kit.shape.deckY(z) + 1.2, z), _a);
    _d.subVectors(target.position, _a).setY(0).normalize();
    vfx.emit('muzzle', _a, { dir: _d, scale: p.swivel ? 0.45 : 0.22, count: p.swivel ? 6 : 3 });
    audio.play(p.swivel ? 'pistol_fire' : 'musket_fire', { pos: _a, volume: p.swivel ? 0.9 : 0.6, rate: p.swivel ? 0.75 : 1 });
    // Most balls find something at this range.
    const dist = _a.distanceTo(target.position);
    if (!this.rng.chance(0.85 - dist / 400)) return;
    const tk = target.model.kit;
    const tz = this.rng.range(-0.35, 0.35) * tk.design.L;
    const tside = -Math.sign(target.bearingTo(s.position)) || 1;
    target.worldPoint(_b.set(-tside * tk.shape.halfWidthAt(tz, tk.shape.deckY(tz)), tk.shape.deckY(tz) + this.rng.range(0.2, 1.6), tz), _b);
    vfx.emit(p.swivel ? 'splinters' : 'sparks', _b, { scale: p.swivel ? 0.5 : 0.35, dir: _d });
    const crewHit = (p.swivel ? 0.9 : 0.35) * target.damageTakenMul * (s.arcade ? 1.5 : 1);
    target.crew = Math.max(0, target.crew - crewHit);
    const hull = (p.swivel ? 2.5 : 0.6) * target.damageTakenMul * (s.arcade ? 1.6 : 1);
    target.hull = Math.max(0, target.hull - hull);
    target.lastAttacker = s;
    if (s.faction === 'player') { target.truce = false; if (target.faction !== 'player') target.playerCredit += hull; }
    if (p.swivel) audio.play('wood_crack', { pos: _b, volume: 0.5 });
    this.onHit?.(target, s, _b, hull);
  }
}
