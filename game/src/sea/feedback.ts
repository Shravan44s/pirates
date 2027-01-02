/**
 * Readable hits: floating damage numbers over the ship that was struck (world sprites, so they work in every view and
 * without the React HUD), and the lock ring on the water round the ship the guns are laid on. Pooled: nothing is
 * allocated after the constructor.
 */
import * as THREE from 'three/webgpu';
import { float, length, smoothstep, sub, texture, uv, uniform } from 'three/tsl';
import { clamp } from '../core/math';
import { keepGBuffer } from '../render/shared';
import type { Ship } from './ship';

const POOL = 10;
const LIFE = 1.3;

interface Num { sprite: THREE.Sprite; mat: THREE.SpriteNodeMaterial; fade: THREE.UniformNode<'float', number>; tex: THREE.CanvasTexture; ctx: CanvasRenderingContext2D; t: number; big: number; pos: THREE.Vector3 }

export class HitFeedback {
  private readonly nums: Num[] = [];
  private next = 0;
  private readonly ring: THREE.Mesh;
  private readonly ringColor = uniform(new THREE.Color(1, 0.35, 0.15));
  private readonly ringPulse = uniform(0);
  private ringT = 0;
  private lockT = 0;

  private readonly tags = new Map<Ship, { sprite: THREE.Sprite; mat: THREE.SpriteNodeMaterial; tex: THREE.CanvasTexture }>();

  constructor(private scene: THREE.Scene, private camera: THREE.Camera) {
    for (let i = 0; i < POOL; i++) {
      const canvas = document.createElement('canvas');
      // drawn at twice the 256 x 96 layout: a critical hit stands about 200 px tall on a 4K screen
      canvas.width = 512; canvas.height = 192;
      const ctx = canvas.getContext('2d')!;
      ctx.scale(2, 2);
      const tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      const mat = new THREE.SpriteNodeMaterial({ transparent: true, depthWrite: false, depthTest: false, fog: false });
      // Bright enough to read through the grade and the bloom.
      const fade = uniform(1);
      const t = texture(tex);
      mat.colorNode = t.rgb.mul(2.2);
      mat.opacityNode = t.a.mul(fade);
      mat.mrtNode = keepGBuffer();
      const sprite = new THREE.Sprite(mat);
      sprite.visible = false;
      sprite.renderOrder = 20;
      sprite.frustumCulled = false;
      scene.add(sprite);
      this.nums.push({ sprite, mat, fade, tex, ctx, t: LIFE, big: 1, pos: new THREE.Vector3() });
    }
    // Lock ring: a soft glowing band on the water (flat disc, the band drawn in TSL).
    const rm = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, fog: false, side: THREE.DoubleSide });
    const d = length(uv().sub(0.5)).mul(2);
    const band = smoothstep(0.8, 0.9, d).mul(sub(1, smoothstep(0.93, 1, d)));
    const ticks = smoothstep(0.6, 0.62, d).mul(sub(1, smoothstep(0.66, 0.68, d))).mul(0.5);
    rm.colorNode = this.ringColor.mul(float(1.6).add(this.ringPulse));
    rm.opacityNode = band.add(ticks).mul(float(0.85).add(this.ringPulse.mul(0.15)));
    rm.mrtNode = keepGBuffer();
    this.ring = new THREE.Mesh(new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2), rm);
    this.ring.visible = false;
    this.ring.renderOrder = 4;
    this.ring.frustumCulled = false;
    scene.add(this.ring);
  }

  /** A floating number at `pos`: damage dealt (gold), taken (red), critical (big, orange) or a word ('SUNK'). */
  number(pos: THREE.Vector3, text: string, kind: 'dealt' | 'taken' | 'crit' | 'word') {
    const n = this.nums[this.next];
    this.next = (this.next + 1) % POOL;
    const c = n.ctx;
    c.clearRect(0, 0, 256, 96);
    c.font = `900 ${kind === 'crit' || kind === 'word' ? 64 : 52}px Georgia, 'Times New Roman', serif`;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.lineJoin = 'round';
    c.lineWidth = 10;
    c.strokeStyle = 'rgba(20,10,5,0.9)';
    c.strokeText(text, 128, 50);
    c.fillStyle = kind === 'taken' ? '#ff5a45' : kind === 'crit' ? '#ff9a2a' : kind === 'word' ? '#fff2c8' : '#ffd766';
    c.fillText(text, 128, 50);
    n.tex.needsUpdate = true;
    n.pos.copy(pos);
    n.t = 0;
    n.big = kind === 'crit' || kind === 'word' ? 1.5 : 1;
    n.sprite.visible = true;
  }

  /** Show the lock ring round `target` (null hides it); `ready` = a loaded broadside bears on it. */
  lock(target: { readonly position: THREE.Vector3; readonly alive: boolean } | null, size: number, ready: boolean) {
    if (!target || !target.alive) { this.ring.visible = false; return; }
    this.ring.visible = true;
    const r = size * 0.75 + 6;
    this.ring.position.set(target.position.x, 0.35, target.position.z);
    this.ring.scale.setScalar(r * (1 + 0.03 * Math.sin(this.lockT * 6)));
    this.ringColor.value.setRGB(ready ? 1 : 0.9, ready ? 0.3 : 0.75, ready ? 0.12 : 0.45);
  }

  /** A name tag that rides above a ship's mastheads (a rival captain); null text removes it. */
  tag(ship: Ship, text: string | null) {
    const old = this.tags.get(ship);
    if (old) { old.sprite.removeFromParent(); old.mat.dispose(); old.tex.dispose(); this.tags.delete(ship); }
    if (!text) return;
    const canvas = document.createElement('canvas');
    canvas.width = 512; canvas.height = 96;
    const c = canvas.getContext('2d')!;
    c.font = "700 italic 50px Georgia, 'Times New Roman', serif";
    c.textAlign = 'center'; c.textBaseline = 'middle'; c.lineJoin = 'round'; c.lineWidth = 9;
    c.strokeStyle = 'rgba(20,8,4,0.9)'; c.strokeText(text, 256, 50);
    c.fillStyle = '#ffcf70'; c.fillText(text, 256, 50);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.SpriteNodeMaterial({ transparent: true, depthWrite: false, fog: false });
    const t = texture(tex);
    mat.colorNode = t.rgb.mul(1.8);
    mat.opacityNode = t.a;
    mat.mrtNode = keepGBuffer();
    const sprite = new THREE.Sprite(mat);
    sprite.renderOrder = 19;
    sprite.frustumCulled = false;
    this.scene.add(sprite);
    this.tags.set(ship, { sprite, mat, tex });
  }

  /** Flash the lock ring (a hit). */
  pulse() { this.ringT = 1; }

  update(dt: number) {
    this.lockT += dt;
    this.ringT = Math.max(0, this.ringT - dt * 3);
    this.ringPulse.value = this.ringT;
    const cam = this.camera.position;
    for (const [ship, t] of this.tags) {
      if (!ship.model.root.parent || ship.sunk) { this.tag(ship, null); continue; }
      const top = ship.model.kit.top;
      t.sprite.position.set(ship.model.root.position.x, ship.model.root.position.y + top + 4, ship.model.root.position.z);
      const d = t.sprite.position.distanceTo(cam);
      const sc = clamp(d * 0.14, 10, 90);
      t.sprite.scale.set(sc, sc * 0.1875, 1);
    }
    for (const n of this.nums) {
      if (!n.sprite.visible) continue;
      n.t += dt;
      if (n.t >= LIFE) { n.sprite.visible = false; continue; }
      const k = n.t / LIFE;
      n.sprite.position.set(n.pos.x, n.pos.y + 3 + n.t * 5, n.pos.z);
      // Constant size on screen; a quick pop at the start.
      const d = n.sprite.position.distanceTo(cam);
      const pop = 1 + Math.max(0, 0.5 - n.t * 4);
      const s = d * 0.19 * n.big * pop;
      n.sprite.scale.set(s, s * 0.375, 1);
      n.fade.value = k < 0.7 ? 1 : 1 - (k - 0.7) / 0.3;
    }
  }

  dispose() {
    for (const n of this.nums) { n.sprite.removeFromParent(); n.mat.dispose(); n.tex.dispose(); }
    for (const s of [...this.tags.keys()]) this.tag(s, null);
    this.ring.removeFromParent();
    this.ring.geometry.dispose();
  }
}
