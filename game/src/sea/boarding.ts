/**
 * Boarding as a short scene (about 2.8 s): grappling lines fly from the player's rail, the two hulls are hauled
 * together side by side, the crew roars, a white flash, and then `done(info)` hands over to the game flow (which can
 * start a fight on deck). The ships stay lashed together until `release()` (or either ship goes away).
 */
import * as THREE from 'three/webgpu';
import { clamp, Rng } from '../core/math';
import type { NavalContext, Ship } from './ship';

/** What the game flow needs to put fighters on the boarded ship's deck. */
export interface BoardingInfo {
  ship: Ship;
  /** World centre of the boarded ship's main deck, now (y = deck height). */
  deck: THREE.Vector3;
  /** World centre of the player's deck. */
  playerDeck: THREE.Vector3;
  /** The boarded ship's heading (rad); her deck runs along it. */
  heading: number;
  /** Deck size (m). */
  length: number;
  beam: number;
  /** Which side of her the player's ship lies on (+1 = her port side). */
  side: 1 | -1;
  /** Her crew left standing (a fair number of deck enemies is about crew / 3). */
  crew: number;
}

export const BOARD_TIME = 2.8;
const LINES = 4;

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);

export class Boarding {
  target: Ship | null = null;
  player: Ship | null = null;
  t = 0;
  /** True while the scene plays (controls are off). */
  playing = false;
  private side: 1 | -1 = 1;
  private readonly lines: THREE.InstancedMesh;
  private readonly rng = new Rng('boarding');
  private readonly z = new Float32Array(LINES);
  private readonly tz = new Float32Array(LINES);
  private flashed = false;
  /** Called at the flash; the game can start the deck fight. */
  done?: (info: BoardingInfo) => void;
  flash?: () => void;

  constructor(private ctx: NavalContext) {
    const mat = new THREE.MeshStandardNodeMaterial({ color: 0x5a4430, roughness: 0.95 });
    // A unit rope along +Y (scaled to length), thin.
    this.lines = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.06, 0.06, 1, 4, 1).translate(0, 0.5, 0), mat, LINES);
    this.lines.count = 0;
    this.lines.frustumCulled = false;
    ctx.engine.scene.add(this.lines);
  }

  start(player: Ship, target: Ship) {
    this.player = player;
    this.target = target;
    this.t = 0;
    this.playing = true;
    this.flashed = false;
    this.side = player.bearingTo(target.position) > 0 ? 1 : -1;
    for (let i = 0; i < LINES; i++) {
      this.z[i] = (i / (LINES - 1) - 0.5) * 0.6 + this.rng.range(-0.05, 0.05);
      this.tz[i] = (i / (LINES - 1) - 0.5) * 0.6;
    }
    target.boarded = true;
    player.throttle = 0;
    player.sailLevel = 0;
    const { audio } = this.ctx;
    audio.play('crowd_cheer', { pos: player.position, volume: 0.9 });
    audio.play('rope_creak', { pos: player.position });
  }

  /** Let the ships go (after the deck fight, or to sail away). */
  release() {
    this.target = null;
    this.player = null;
    this.playing = false;
    this.lines.count = 0;
  }

  /** Haul the hulls together: a spring pulling the target alongside, headings matched, relative motion damped. */
  fixed(dt: number) {
    const p = this.player, s = this.target;
    if (!p || !s) return;
    if (!p.alive || s.sunk || !s.model.root.parent || !p.model.root.parent) { this.release(); return; }
    this.t += dt;
    const h = p.heading;
    const gap = (p.design.B + s.design.B) * 0.5 + 4;
    // Slot beside the player's ship on the side the target lies.
    _a.set(p.position.x + Math.cos(h) * this.side * gap, 0, p.position.z - Math.sin(h) * this.side * gap);
    const pull = clamp((this.t - 0.5) / 1.2, 0, 1);
    if (pull <= 0) return;
    const m = s.mass;
    const lv = s.body.linvel(), pv = p.body.linvel();
    const k = 2.4 * pull, c = 3.6 * pull;
    s.body.addForce({ x: ((_a.x - s.position.x) * k - (lv.x - pv.x) * c) * m, y: 0, z: ((_a.z - s.position.z) * k - (lv.z - pv.z) * c) * m }, true);
    // Match headings (yaw torque), so the rails line up.
    let dh = h - s.heading;
    while (dh > Math.PI) dh -= Math.PI * 2;
    while (dh < -Math.PI) dh += Math.PI * 2;
    if (Math.abs(dh) > Math.PI / 2) dh += dh > 0 ? -Math.PI : Math.PI; // either end forward will do
    const av = s.body.angvel();
    s.body.addTorque({ x: 0, y: (dh * 2.5 - av.y * 2) * s.mass * s.design.L * s.design.L * 0.08 * pull, z: 0 }, true);
    // Both ships lose way (the player's at once: she has let go her sheets and thrown the grapples).
    p.body.addForce({ x: -pv.x * p.mass * 2.5, y: 0, z: -pv.z * p.mass * 2.5 }, true);
    const pav = p.body.angvel();
    p.body.addTorque({ x: 0, y: -pav.y * p.mass * p.design.L * p.design.L * 0.15, z: 0 }, true);
    if (this.playing && this.t > BOARD_TIME - 0.3 && !this.flashed) { this.flashed = true; this.flash?.(); }
    if (this.playing && this.t >= BOARD_TIME) {
      this.playing = false;
      this.done?.(this.info(p, s));
    }
  }

  info(p: Ship, s: Ship): BoardingInfo {
    const kit = s.model.kit;
    const deck = s.worldPoint(_c.set(0, kit.shape.deckY(0), 0), new THREE.Vector3());
    const playerDeck = p.worldPoint(_c.set(0, p.model.kit.shape.deckY(0), 0), new THREE.Vector3());
    return { ship: s, deck, playerDeck, heading: s.heading, length: kit.design.L * 0.8, beam: kit.design.B, side: s.bearingTo(p.position) > 0 ? 1 : -1, crew: Math.round(s.crew) };
  }

  /** Draw the grappling lines: they fly out over the first 0.6 s, then stay taut between the rails. */
  update() {
    const p = this.player, s = this.target;
    if (!p || !s) { this.lines.count = 0; return; }
    const fly = clamp(this.t / 0.6, 0, 1);
    const pk = p.model.kit, sk = s.model.kit;
    const sSide = s.bearingTo(p.position) > 0 ? 1 : -1;
    for (let i = 0; i < LINES; i++) {
      const zp = this.z[i] * pk.design.L, zs = this.tz[i] * sk.design.L;
      p.model.root.localToWorld(_a.set(this.side * pk.shape.halfWidthAt(zp, pk.shape.deckY(zp)), pk.shape.deckY(zp) + 1, zp));
      s.model.root.localToWorld(_b.set(sSide * sk.shape.halfWidthAt(zs, sk.shape.deckY(zs)), sk.shape.deckY(zs) + 0.8, zs));
      // The grapple's flight: an arc from the rail to the other rail.
      _b.lerpVectors(_a, _b, fly);
      _b.y += Math.sin(fly * Math.PI) * 4;
      _c.subVectors(_b, _a);
      const len = _c.length() || 0.01;
      _q.setFromUnitVectors(_up, _c.multiplyScalar(1 / len));
      _m.compose(_a, _q, _s.set(1, len, 1));
      this.lines.setMatrixAt(i, _m);
    }
    this.lines.count = LINES;
    this.lines.instanceMatrix.needsUpdate = true;
  }

  dispose() {
    this.lines.removeFromParent();
    this.lines.dispose();
  }
}
