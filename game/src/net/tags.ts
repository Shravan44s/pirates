/**
 * A name tag over each remote captain: their name and a health bar on a small canvas, drawn as a sprite that keeps the
 * same size on screen at any distance and shows through walls and sails (you always know where your friends are).
 * The canvas is redrawn only when the name, health or colour changes.
 */
import * as THREE from 'three/webgpu';
import { keepGBuffer } from '../render/shared';

const W = 256, H = 64;
/** The canvas has this many pixels per layout unit: the tag is about 100 px tall on a 4K screen. */
const DENSITY = 2;
/** Screen height of the tag, as a fraction of the view height. */
const SIZE = 0.05;

export const TAG_COLOURS = ['#f2c14e', '#5ec8e5', '#e57a5e', '#9be55e'];

export class NameTag {
  readonly sprite: THREE.Sprite;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly tex: THREE.CanvasTexture;
  private readonly mat: THREE.SpriteNodeMaterial;
  private key = '';

  constructor(scene: THREE.Scene) {
    this.canvas = document.createElement('canvas');
    this.canvas.width = W * DENSITY;
    this.canvas.height = H * DENSITY;
    this.ctx = this.canvas.getContext('2d')!;
    this.ctx.scale(DENSITY, DENSITY);
    this.tex = new THREE.CanvasTexture(this.canvas);
    this.tex.colorSpace = THREE.SRGBColorSpace;
    this.mat = new THREE.SpriteNodeMaterial({ map: this.tex, transparent: true, depthTest: false, depthWrite: false, sizeAttenuation: false, fog: false });
    this.mat.mrtNode = keepGBuffer();
    this.sprite = new THREE.Sprite(this.mat);
    this.sprite.center.set(0.5, 0);
    this.sprite.scale.set(SIZE * (W / H), SIZE, 1);
    this.sprite.renderOrder = 10;
    this.sprite.frustumCulled = false;
    scene.add(this.sprite);
  }

  /** Redraws when something changed. `hp` 0..1, or null to hide the bar. */
  set(name: string, hp: number | null, colour: string, note = '') {
    const key = `${name}|${hp === null ? '' : Math.round(hp * 40)}|${colour}|${note}`;
    if (key === this.key) return;
    this.key = key;
    const c = this.ctx;
    c.clearRect(0, 0, W, H);
    c.font = '600 26px system-ui, -apple-system, Segoe UI, sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    const label = note ? `${name} · ${note}` : name;
    const tw = Math.min(W - 8, c.measureText(label).width + 28);
    c.fillStyle = 'rgba(6,10,14,0.62)';
    roundRect(c, (W - tw) / 2, 2, tw, 36, 12);
    c.fill();
    c.fillStyle = colour;
    c.fillText(label, W / 2, 21, W - 20);
    if (hp !== null) {
      const bw = 120, bx = (W - bw) / 2;
      c.fillStyle = 'rgba(6,10,14,0.7)';
      roundRect(c, bx - 2, 44, bw + 4, 12, 5);
      c.fill();
      c.fillStyle = hp > 0.5 ? '#6fd36a' : hp > 0.25 ? '#e8c04a' : '#e0574a';
      roundRect(c, bx, 46, Math.max(0, Math.min(1, hp)) * bw, 8, 4);
      c.fill();
    }
    this.tex.needsUpdate = true;
  }

  place(x: number, y: number, z: number, visible = true) {
    this.sprite.position.set(x, y, z);
    this.sprite.visible = visible;
  }

  dispose() {
    this.sprite.removeFromParent();
    this.mat.dispose();
    this.tex.dispose();
  }
}

function roundRect(c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  c.beginPath();
  c.moveTo(x + r, y);
  c.arcTo(x + w, y, x + w, y + h, r);
  c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r);
  c.arcTo(x, y, x + w, y, r);
  c.closePath();
}
