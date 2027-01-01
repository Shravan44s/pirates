/**
 * The treasure chest: oak planks with iron bands, brass corners and lock, a lid on a hinge, and a heaped pile of gold
 * coins, bars and jewels inside that glows when the lid opens (emissive + an additive glow card, no real light).
 */
import * as THREE from 'three/webgpu';
import { float, length, smoothstep, uv, vec3, uniform } from 'three/tsl';
import { damp, Rng } from '../core/math';
import { keepGBuffer } from '../render/shared';
import { GeoBuilder, M, SURF, lathe, slab } from './geo';

const W = 0.62, D = 0.4, H = 0.32, LID = 0.16;

function box(b: GeoBuilder, w: number, h: number, d: number, m: THREE.Matrix4, s: Parameters<GeoBuilder['add']>[2]) {
  b.add(new THREE.BoxGeometry(w, h, d), m, s);
}

function bodyGeometry() {
  const b = new GeoBuilder();
  // Planks: each side made of three boards with small gaps and slight colour variation.
  const rng = new Rng(7);
  const wood = () => ({ ...SURF.wood, color: new THREE.Color(SURF.wood.color).multiplyScalar(rng.range(0.8, 1.15)) });
  for (let i = 0; i < 3; i++) {
    const y = 0.02 + (i + 0.5) * ((H - 0.02) / 3);
    box(b, W, (H - 0.02) / 3 - 0.006, 0.025, M(0, y, D / 2 - 0.0125), wood());
    box(b, W, (H - 0.02) / 3 - 0.006, 0.025, M(0, y, -D / 2 + 0.0125), wood());
    box(b, 0.025, (H - 0.02) / 3 - 0.006, D - 0.05, M(W / 2 - 0.0125, y, 0), wood());
    box(b, 0.025, (H - 0.02) / 3 - 0.006, D - 0.05, M(-W / 2 + 0.0125, y, 0), wood());
  }
  box(b, W - 0.03, 0.02, D - 0.03, M(0, 0.02, 0), SURF.woodDark);
  // Iron bands and brass corners.
  for (const x of [-W * 0.32, W * 0.32]) {
    box(b, 0.04, H + 0.004, 0.008, M(x, H / 2, D / 2 + 0.002), SURF.iron);
    box(b, 0.04, H + 0.004, 0.008, M(x, H / 2, -D / 2 - 0.002), SURF.iron);
    box(b, 0.04, 0.008, D + 0.012, M(x, 0.004, 0), SURF.iron);
  }
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) box(b, 0.05, 0.05, 0.05, M(sx * (W / 2 - 0.02), 0.025, sz * (D / 2 - 0.02)), SURF.brass);
  // Lock plate and hasp.
  box(b, 0.08, 0.09, 0.01, M(0, H - 0.05, D / 2 + 0.006), SURF.brass);
  b.add(new THREE.CylinderGeometry(0.008, 0.008, 0.012, 8), M(0, H - 0.055, D / 2 + 0.012, Math.PI / 2), SURF.black);
  // Rope handles.
  for (const sx of [-1, 1]) b.add(new THREE.TorusGeometry(0.045, 0.009, 6, 12, Math.PI), M(sx * (W / 2 + 0.01), H * 0.62, 0, 0, Math.PI / 2, Math.PI), { color: 0x8a7048, rough: 0.9 });
  return b.build();
}

function lidGeometry() {
  // Hinge at the origin; the lid's barrel top spans z = 0 (back) .. D (front).
  const b = new GeoBuilder();
  const arc = (grow: number) => {
    const sh = new THREE.Shape();
    sh.moveTo(-D / 2 - grow, 0);
    sh.lineTo(D / 2 + grow, 0);
    sh.quadraticCurveTo(D / 2 + grow, LID + grow, 0, LID + grow);
    sh.quadraticCurveTo(-D / 2 - grow, LID + grow, -D / 2 - grow, 0);
    return sh;
  };
  const top = slab(arc(0), W, 0.006, 8);
  top.rotateY(Math.PI / 2);
  b.add(top, M(0, 0, D / 2), SURF.wood);
  for (const x of [-W * 0.32, W * 0.32]) {
    const band = slab(arc(0.006), 0.04, 0, 8);
    band.rotateY(Math.PI / 2);
    b.add(band, M(x, 0, D / 2), SURF.iron);
  }
  box(b, 0.06, 0.07, 0.012, M(0, 0.0, D + 0.004), SURF.brass);
  return b.build();
}

function treasureGeometry() {
  const b = new GeoBuilder(), rng = new Rng(11);
  // A heap: coins on a mound, a few bars, goblets and gems.
  const mound = new THREE.SphereGeometry(1, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2);
  b.add(mound, M(0, H - 0.07, 0, 0, 0, 0, W / 2 - 0.04, 0.13, D / 2 - 0.04), { ...SURF.gold, glow: 0.15 });
  for (let i = 0; i < 90; i++) {
    const a = rng.range(0, Math.PI * 2), r = Math.sqrt(rng.next());
    const x = Math.cos(a) * r * (W / 2 - 0.06), z = Math.sin(a) * r * (D / 2 - 0.06), y = H - 0.07 + 0.13 * Math.sqrt(Math.max(0, 1 - r * r)) + rng.range(-0.005, 0.01);
    b.add(new THREE.CylinderGeometry(0.018, 0.018, 0.004, 10), M(x, y, z, rng.range(-0.6, 0.6), rng.range(0, 3), rng.range(-0.6, 0.6)), { ...SURF.gold, glow: 0.25 });
  }
  for (let i = 0; i < 3; i++) box(b, 0.11, 0.025, 0.045, M(rng.range(-0.15, 0.15), H + 0.03, rng.range(-0.08, 0.08), 0.2, rng.range(0, 3), 0.1), { ...SURF.gold, glow: 0.2 });
  b.add(lathe([[0, 0], [0.03, 0.005], [0.012, 0.02], [0.01, 0.06], [0.035, 0.08], [0.04, 0.12], [0, 0.11]], 12), M(0.16, H + 0.01, -0.06, 0.3, 0, 0.2), { ...SURF.gold, glow: 0.2 });
  const gems = [0x10a040, 0xc01020, 0x2050d0, 0xf0f0ff];
  for (let i = 0; i < 14; i++) {
    const c = rng.pick(gems);
    b.add(new THREE.OctahedronGeometry(0.016), M(rng.range(-0.22, 0.22), H + 0.04 + rng.range(0, 0.03), rng.range(-0.12, 0.12), rng.range(0, 3), rng.range(0, 3), 0), { color: c, rough: 0.05, metal: 0.2, glow: 0.35 });
  }
  b.add(new THREE.TorusGeometry(0.05, 0.008, 6, 20), M(-0.14, H + 0.05, 0.05, 1.2, 0.3, 0), { ...SURF.gold, glow: 0.2 });
  return b.build();
}

let shared: { body: THREE.BufferGeometry; lid: THREE.BufferGeometry; gold: THREE.BufferGeometry } | null = null;

function glowMaterial(strength: THREE.UniformNode<"float", number>) {
  const m = new THREE.SpriteNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
  const d = length(uv().sub(0.5)).mul(2);
  m.colorNode = vec3(1.0, 0.72, 0.28).mul(smoothstep(1, 0, d).pow(3)).mul(strength);
  m.opacityNode = float(1);
  m.mrtNode = keepGBuffer();
  return m;
}

export class Chest {
  readonly root = new THREE.Group();
  readonly lid: THREE.Mesh;
  readonly gold: THREE.Mesh;
  private glow: THREE.Sprite;
  private hinge = new THREE.Group();
  private glowStrength = uniform(0);
  private open = 0;
  private openTarget = 0;

  constructor(material: THREE.Material) {
    if (!shared) shared = { body: bodyGeometry(), lid: lidGeometry(), gold: treasureGeometry() };
    const body = new THREE.Mesh(shared.body, material);
    body.castShadow = body.receiveShadow = true;
    this.gold = new THREE.Mesh(shared.gold, material);
    this.lid = new THREE.Mesh(shared.lid, material);
    this.lid.castShadow = true;
    this.hinge.position.set(0, H, -D / 2);
    this.hinge.add(this.lid);
    this.glow = new THREE.Sprite(glowMaterial(this.glowStrength));
    this.glow.position.set(0, H + 0.08, 0.02);
    this.glow.scale.setScalar(0.9);
    this.glow.visible = false;
    this.root.add(body, this.gold, this.hinge, this.glow);
  }

  /** 0 closed .. 1 fully open; animates towards it in update(). */
  setOpen(v: number) { this.openTarget = v; }

  get isOpen() { return this.open > 0.5; }

  update(dt: number, time: number) {
    this.open = damp(this.open, this.openTarget, 5, dt);
    this.hinge.rotation.x = -this.open * 1.9;
    const g = this.open * (0.85 + 0.15 * Math.sin(time * 5) * Math.sin(time * 3.1));
    this.glowStrength.value = g * 0.8;
    this.glow.visible = g > 0.01;
    this.glow.scale.setScalar(0.6 + g * 0.35);
  }

  dispose() { this.root.removeFromParent(); }
}

export const CHEST_SIZE = { width: W, depth: D, height: H + LID };
