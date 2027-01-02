/**
 * Digging up treasure: stand on the site and hold interact to dig (the hole darkens and its rim of spoil grows), the
 * chest rises out of the sand, press interact to open it (camera push-in, golden glow, coins), then the captain lifts
 * it and carries it (slow walk, no weapons) until the game flow takes it with `release()`.
 *
 * The island terrain cannot be cut, so the hole is a decal that follows the ground: a dark pit fading into a raised,
 * lighter rim. The chest comes up through the ground.
 */
import * as THREE from 'three/webgpu';
import { attribute, float, vec3 } from 'three/tsl';
import type { AudioAPI, DigSite, IslandsAPI, VfxAPI } from '../core/types';
import type { Engine } from '../core/engine';
import { hud } from '../ui-bridge/store';
import { Chest } from './chest';
import type { GroundFn } from './character';
import { propGeometry } from './gear';
import type { Player } from './player';
import { keepGBuffer } from '../render/shared';

export type DigPhase = 'none' | 'buried' | 'rising' | 'closed' | 'opening' | 'carried' | 'dropped' | 'porters';
export type Prompt = { text: string; action?: 'interact'; hold?: boolean; progress?: number } | null;

const DIG_TIME = 5.5, REACH = 1.7, HOLE_R = 0.95, RINGS = 7, SEGS = 28;
const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _q = new THREE.Quaternion(), _m = new THREE.Matrix4();
const _x = new THREE.Vector3(), _y = new THREE.Vector3(), _z = new THREE.Vector3();

export interface DigServices {
  engine: Engine;
  vfx: VfxAPI;
  audio: AudioAPI;
  islands?: IslandsAPI;
  ground: GroundFn;
}

export class Dig {
  site: DigSite | null = null;
  phase: DigPhase = 'none';
  /** 0..1 dug. */
  progress = 0;
  prompt: Prompt = null;
  onChestOpened: ((siteId: string) => void) | null = null;
  onCarryChanged: ((on: boolean) => void) | null = null;
  /**
   * The chest is lifted (out of the hole, or off the sand): return true if the crew take it to the boat, false and the
   * captain carries it himself. The game sets this; `portersAt` then says where the chest rides while they carry it.
   */
  onLift: ((at: THREE.Vector3) => boolean) | null = null;
  portersAt: ((out: THREE.Vector3) => number | null) | null = null;
  /** A treasure hunt hides the spot until the player's search finds it (see hunt.ts). */
  hidden = false;
  /** How close the player must stand to dig (wider once a search has found the spot). */
  reach = REACH;

  private chest: Chest;
  private hole: THREE.Mesh;
  private holeGeo: THREE.BufferGeometry;
  private shovel: THREE.Mesh;
  private digging = false;
  private t = 0;
  private lastStrike = 0;
  private rise = 0;
  private shownProgress = -1;
  private camPos = new THREE.Vector3();
  private camLook = new THREE.Vector3();
  /** When the lid came up (fixed-step seconds), or -1. */
  private chestOpening = -1;

  constructor(private s: DigServices, private player: () => Player | null, chestMaterial: THREE.Material, propMaterial: THREE.Material) {
    this.chest = new Chest(chestMaterial);
    this.chest.root.visible = false;
    this.holeGeo = holeGeometry();
    this.hole = new THREE.Mesh(this.holeGeo, holeMaterial());
    this.hole.visible = false;
    this.hole.receiveShadow = true;
    this.hole.renderOrder = 1;
    this.shovel = new THREE.Mesh(propGeometry('shovel'), propMaterial);
    this.shovel.castShadow = true;
    this.shovel.visible = false;
    s.engine.scene.add(this.chest.root, this.hole, this.shovel);
  }

  get carrying() { return this.phase === 'carried'; }

  /** Marks a site as the current dig (the player still has to find it and dig). */
  begin(site: DigSite) {
    this.cancel();
    this.site = site;
    this.phase = 'buried';
    this.progress = 0;
    this.rise = 0;
    this.shownProgress = -1;
    this.hidden = false;
    this.reach = REACH;
    this.hole.position.copy(site.pos);
    this.hole.visible = false;
  }

  /** The search found the spot: the first scrape shows and digging can start from a little further away. */
  reveal() {
    if (!this.site || this.phase !== 'buried') return;
    this.hidden = false;
    this.reach = 2.6;
    this.progress = Math.max(this.progress, 0.05);
  }

  /** Forgets the current site (leaving the island) and puts everything away. */
  cancel() {
    const p = this.player();
    if (this.phase === 'carried' && p) this.setCarry(p, false);
    if (this.digging && p) this.stopDigging(p);
    if (p && this.phase === 'opening') { p.locked = false; p.camera.cinematic = null; hud.set({ cinematic: false }); }
    this.site = null;
    this.phase = 'none';
    this.chest.root.visible = false;
    this.chest.setOpen(0);
    this.hole.visible = false;
    this.prompt = null;
  }

  /** The game flow takes the chest (it is loaded into the boat): the player's hands are free again. */
  release() {
    const p = this.player();
    if (this.phase === 'carried' && p) this.setCarry(p, false);
    this.chest.root.visible = false;
    this.phase = 'none';
    this.site = null;
    this.prompt = null;
  }

  /** The player was hit hard or died: the chest falls where they stand. */
  drop() {
    const p = this.player();
    if (this.phase !== 'carried' || !p) return;
    this.setCarry(p, false);
    this.phase = 'dropped';
    const g = this.s.ground(p.pos.x + Math.sin(p.yaw) * 0.6, p.pos.z + Math.cos(p.yaw) * 0.6);
    this.chest.root.position.set(p.pos.x + Math.sin(p.yaw) * 0.6, g, p.pos.z + Math.cos(p.yaw) * 0.6);
    this.chest.root.rotation.set(0, p.yaw, 0);
  }

  // ---------------------------------------------------------------- rules

  fixed(dt: number) {
    this.t += dt;
    const p = this.player(), input = this.s.engine.input;
    this.prompt = null;
    if (!p || !this.site || this.phase === 'none' || !p.alive) {
      if (p && this.digging) this.stopDigging(p);
      if (this.phase === 'carried' && p && !p.alive) this.drop();
      return;
    }
    const site = this.site.pos;
    const near = Math.hypot(p.pos.x - site.x, p.pos.z - site.z) < (this.phase === 'buried' ? this.reach : REACH);
    switch (this.phase) {
      case 'buried': {
        const can = near && !p.carrying && !p.isSwimming && !this.hidden;
        if (can) this.prompt = { text: 'Dig', action: 'interact', hold: true, progress: this.progress };
        if (can && input.down('interact')) {
          if (!this.digging) this.startDigging(p);
          this.progress = Math.min(1, this.progress + dt / DIG_TIME);
          this.strikes(p);
          if (this.progress >= 1) {
            this.stopDigging(p);
            this.phase = 'rising';
            this.rise = 0;
            this.chest.root.visible = true;
            this.chest.root.position.set(site.x, this.s.ground(site.x, site.z) - 0.6, site.z);
            this.chest.root.rotation.set(0, p.yaw + Math.PI, 0);
            this.s.vfx.emit('dirt', site.clone(), { scale: 1.4, count: 30 });
            this.s.islands?.setDug?.(this.site.id);
          }
        } else if (this.digging) this.stopDigging(p);
        if (!this.hidden) input.consume('interact');
        break;
      }
      case 'rising':
        this.rise = Math.min(1, this.rise + dt / 1.4);
        if (this.rise >= 1) this.phase = 'closed';
        break;
      case 'closed':
        if (near) this.prompt = { text: 'Open the chest', action: 'interact' };
        if (near && input.consume('interact')) this.open(p);
        break;
      case 'opening': {
        const a = p.char.action;
        const k = a && a.clip === 'chestOpen' ? a.progress : 1;
        if (k > 0.42 && !this.chest.isOpen && this.chestOpening < 0) {
          this.chestOpening = this.t;
          this.chest.setOpen(1);
          const top = this.chest.root.position.clone().setY(this.chest.root.position.y + 0.45);
          this.s.vfx.emit('coins', top, { scale: 1, count: 40 });
          this.s.audio.play('chest_open', { pos: top });
          this.s.audio.play('coins', { pos: top });
        }
        // Linger on the gold, then close the lid and lift the chest.
        if (this.chestOpening >= 0 && this.t - this.chestOpening > 2.6) {
          this.chest.setOpen(0);
          p.camera.cinematic = null;
          hud.set({ cinematic: false });
          p.locked = false;
          this.onChestOpened?.(this.site.id);
          this.lift(p);
        }
        break;
      }
      case 'dropped': {
        const c = this.chest.root.position;
        const close = Math.hypot(p.pos.x - c.x, p.pos.z - c.z) < 1.4;
        if (close && !p.carrying) this.prompt = { text: 'Pick up the chest', action: 'interact' };
        if (close && !p.carrying && input.consume('interact')) { p.face(c); this.lift(p); }
        break;
      }
    }
  }

  /** Crew take the chest if they can, else the captain. */
  private lift(p: Player) {
    if (this.onLift?.(this.chest.root.position)) { this.phase = 'porters'; this.chest.root.visible = true; return; }
    this.setCarry(p, true);
    this.phase = 'carried';
  }

  /** The captain hands the chest he carries to the crew: it goes down at his feet and they pick it up. */
  handOff(at: (out: THREE.Vector3) => boolean) {
    const p = this.player();
    if (this.phase !== 'carried' || !p) return false;
    const x = p.pos.x + Math.sin(p.yaw) * 0.7, z = p.pos.z + Math.cos(p.yaw) * 0.7;
    this.chest.root.position.set(x, this.s.ground(x, z), z);
    if (!at(this.chest.root.position)) return false;
    this.setCarry(p, false);
    this.chest.root.rotation.set(0, p.yaw, 0);
    this.phase = 'porters';
    return true;
  }

  /** The porters set the chest down (one fell): it waits on the sand to be picked up. */
  dropAt(at: THREE.Vector3, yaw: number) {
    if (this.phase !== 'porters') return;
    this.phase = 'dropped';
    this.chest.root.position.set(at.x, this.s.ground(at.x, at.z), at.z);
    this.chest.root.rotation.set(0, yaw, 0);
  }

  private open(p: Player) {
    this.phase = 'opening';
    this.chestOpening = -1;
    const c = this.chest.root.position;
    // Stand in front of the chest, facing it.
    const fx = Math.sin(this.chest.root.rotation.y), fz = Math.cos(this.chest.root.rotation.y);
    _v.set(c.x + fx * 0.75, p.pos.y, c.z + fz * 0.75);
    _v.y = this.s.ground(_v.x, _v.z);
    p.slideTo(_v);
    p.face(c);
    p.locked = true;
    p.char.play('chestOpen', { speed: 1.1, fade: 0.2, blendOut: 0.4 });
    // Camera high over the captain's shoulder, looking down into the open chest.
    const sx = -fz, sz = fx;
    this.camPos.set(c.x + sx * 1.1 + fx * 1.7, c.y + 1.75, c.z + sz * 1.1 + fz * 1.7);
    this.camPos.y = Math.max(this.camPos.y, this.s.ground(this.camPos.x, this.camPos.z) + 0.8);
    this.camLook.set(c.x, c.y + 0.3, c.z);
    p.camera.cinematic = { pos: this.camPos, look: this.camLook };
    hud.set({ cinematic: true });
  }

  private startDigging(p: Player) {
    this.digging = true;
    this.lastStrike = this.t;
    p.locked = true;
    // Step up to the edge of the hole, facing its centre.
    const h = this.site!.pos, dx = p.pos.x - h.x, dz = p.pos.z - h.z, d = Math.hypot(dx, dz) || 1;
    _v.set(h.x + (dx / d) * 0.7, p.pos.y, h.z + (dz / d) * 0.7);
    p.slideTo(_v);
    p.face(h);
    p.setWeapon('cutlass');
    p.char.setGear('swordHand', false);
    p.char.setGear('swordHip', true);
    p.char.setGear('shovelBack', false);
    p.char.play('dig', { fade: 0.25 });
    this.hole.visible = true;
    this.shovel.visible = true;
  }

  private stopDigging(p: Player) {
    this.digging = false;
    p.locked = false;
    p.char.stop(0.3);
    p.char.setGear('shovelBack', true);
    p.setWeapon(p.weapon);
    this.shovel.visible = false;
  }

  /** Dirt and the shovel sound once per dig cycle, when the blade bites. */
  private strikes(p: Player) {
    const a = p.char.action;
    if (!a || a.clip !== 'dig') return;
    const phase = a.time / a.duration;
    if (phase > 0.45 && this.t - this.lastStrike > a.duration * 0.6) {
      this.lastStrike = this.t;
      _v.copy(this.site!.pos);
      _v.y = this.s.ground(_v.x, _v.z) + 0.1;
      this.s.vfx.emit('dirt', _v.clone(), { scale: 0.6 + this.progress * 0.4, count: 14 });
      this.s.audio.play('dig_shovel', { pos: _v, rate: 0.9 + Math.random() * 0.2 });
    }
  }

  private setCarry(p: Player, on: boolean) {
    p.setCarrying(on);
    this.chest.root.visible = true;
    this.onCarryChanged?.(on);
  }

  // ---------------------------------------------------------------- visuals

  update(dt: number, time: number) {
    const p = this.player();
    if (this.site && this.phase !== 'none' && this.progress > 0 && Math.abs(this.progress - this.shownProgress) > 0.01) {
      this.shownProgress = this.progress;
      this.shapeHole();
      this.hole.visible = true;
    }
    if (this.phase === 'rising' && this.site) {
      const g = this.s.ground(this.site.pos.x, this.site.pos.z);
      const k = 1 - Math.pow(1 - this.rise, 3);
      this.chest.root.position.y = g - 0.6 + k * 0.62;
      this.chest.root.rotation.z = Math.sin(time * 9) * 0.03 * (1 - k);
    }
    if (this.phase === 'porters') {
      const yaw = this.portersAt?.(_v);
      if (yaw !== null && yaw !== undefined) { this.chest.root.position.copy(_v); this.chest.root.rotation.set(0, yaw, 0); }
    }
    if (this.phase === 'carried' && p) {
      // In the arms, in front of the chest, lid up.
      p.char.handsPoint(_v);
      _w.set(Math.sin(p.char.root.rotation.y), 0, Math.cos(p.char.root.rotation.y));
      this.chest.root.position.set(_v.x + _w.x * 0.14, _v.y - 0.16, _v.z + _w.z * 0.14);
      this.chest.root.rotation.set(0, p.char.root.rotation.y, 0);
    }
    if (this.digging && p && this.site) this.placeShovel(p);
    if (this.chest.root.visible) this.chest.update(dt, time);
  }

  /** The dig clip is a generic two-handed pull, so the shovel is placed each frame: blade in the hole, shaft through the right hand. */
  private placeShovel(p: Player) {
    const hand = p.char.bones.hand_r;
    hand.getWorldPosition(_v);
    // The blade follows the hands (scooping up and out), never deeper than the hole.
    const h = this.site!.pos;
    _w.set(h.x + (_v.x - h.x) * 0.3, 0, h.z + (_v.z - h.z) * 0.3);
    _w.y = Math.max(this.s.ground(_w.x, _w.z) - 0.12 - this.progress * 0.25, _v.y - 1.2);
    _y.subVectors(_v, _w).normalize();
    // Blade faces the digger.
    _z.set(Math.sin(p.yaw), 0, Math.cos(p.yaw)).negate();
    _x.crossVectors(_y, _z).normalize();
    _z.crossVectors(_x, _y);
    _m.makeBasis(_x, _y, _z);
    _q.setFromRotationMatrix(_m);
    this.shovel.quaternion.copy(_q);
    // Blade tip (shovel y = -0.82) in the ground; the hand then holds the shaft wherever it meets it.
    this.shovel.position.copy(_w).addScaledVector(_y, 0.82);
  }

  /** Follows the ground: a dark pit in the middle, a raised ring of spoil around it, fading out at the edge. */
  private shapeHole() {
    const pos = this.holeGeo.getAttribute('position') as THREE.BufferAttribute;
    const col = this.holeGeo.getAttribute('color') as THREE.BufferAttribute;
    const o = this.hole.position, k = this.progress;
    const pit = 0.25 + 0.75 * k;
    for (let i = 0; i < pos.count; i++) {
      const r = Math.floor(i / SEGS) / RINGS, a = ((i % SEGS) / SEGS) * Math.PI * 2;
      const wob = 1 + 0.08 * Math.sin(a * 3 + 1.3) + 0.05 * Math.sin(a * 5);
      const x = Math.cos(a) * r * HOLE_R * wob, z = Math.sin(a) * r * HOLE_R * wob;
      const inner = r < 0.5 * pit;
      const mound = Math.max(0, Math.sin(((r - 0.45 * pit) / (1 - 0.45 * pit)) * Math.PI)) * 0.12 * k;
      const y = this.s.ground(o.x + x, o.z + z) - o.y + 0.025 + (inner ? 0 : mound);
      pos.setXYZ(i, x, y, z);
      // Colour: near-black wet sand in the pit, darker towards the centre; dug-up sand on the rim; fades at the edge.
      const depth = inner ? 1 - r / (0.5 * pit) : 0;
      const dark = inner ? 0.12 + 0.18 * (1 - depth) : 0.55 + 0.35 * Math.min(1, (r - 0.5 * pit) * 4);
      const alpha = r >= 0.999 ? 0 : inner ? Math.min(1, k * 3) : Math.min(1, k * 2) * (1 - Math.pow(r, 4));
      col.setXYZW(i, dark, dark * 0.86, dark * 0.66, alpha);
    }
    pos.needsUpdate = col.needsUpdate = true;
    this.holeGeo.computeVertexNormals();
  }

  dispose() {
    this.cancel();
    this.chest.dispose();
    this.hole.removeFromParent();
    this.shovel.removeFromParent();
    this.holeGeo.dispose();
  }
}

/** A polar grid (rings x segments); positions and colours are filled by shapeHole(). */
function holeGeometry() {
  const n = (RINGS + 1) * SEGS;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
  g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 4), 4));
  const idx: number[] = [];
  for (let r = 0; r < RINGS; r++) {
    for (let s = 0; s < SEGS; s++) {
      const a = r * SEGS + s, b = r * SEGS + ((s + 1) % SEGS), c = a + SEGS, d = b + SEGS;
      idx.push(a, b, c, b, d, c);
    }
  }
  g.setIndex(idx);
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), HOLE_R * 1.4);
  return g;
}

function holeMaterial() {
  const m = new THREE.MeshStandardNodeMaterial({ transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const c = attribute<'vec4'>('color', 'vec4');
  // Sand albedo tinted by the per-vertex shade (pit dark, rim light).
  m.colorNode = vec3(0.78, 0.66, 0.48).mul(c.xyz);
  m.opacityNode = c.w;
  m.roughnessNode = float(0.95);
  // See-through: keep it out of the post pipeline's normal buffer, or ambient occlusion draws it as solid shards.
  m.mrtNode = keepGBuffer();
  return m;
}
