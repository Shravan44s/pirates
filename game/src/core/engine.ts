/**
 * Renderer, scene, camera and the loop. One Engine per page.
 *   - WebGPU first; falls back to WebGL2 automatically (same TSL shaders). `?gl=1` forces WebGL2.
 *   - fixed(dt) at 60 Hz for rules/physics, update(dt, alpha) per drawn frame for visuals.
 *   - Adaptive resolution keeps the frame time on target by lowering the pixel ratio first.
 */
import * as THREE from 'three/webgpu';
import { Input } from './input';
import { Physics } from './physics';
import { TIERS, guessTier, qualityFromUrl } from './quality';
import type { Quality, QualityTier, Tickable } from './types';

const FIXED = 1 / 60;

export interface EngineOptions {
  canvas: HTMLCanvasElement;
  tier?: QualityTier | 'auto';
  forceWebGL?: boolean;
  /** Target frames per second for the adaptive scaler (30 on phones by default). */
  targetFps?: number;
}

export class Engine {
  readonly renderer: THREE.WebGPURenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(60, 1, 0.1, 4000);
  readonly input = new Input();
  physics!: Physics;
  quality: Quality;
  readonly canvas: HTMLCanvasElement;

  /** Seconds since start (game time; stops while paused). */
  elapsed = 0;
  paused = false;
  /** Slow motion / hit-stop: 1 = normal. */
  timeScale = 1;
  /** Replaced by the post-processing pipeline once it exists. */
  renderFn: () => void;

  readonly stats = { fps: 60, frameMs: 16, drawCalls: 0, triangles: 0, pixelRatio: 1, backend: 'webgpu' as 'webgpu' | 'webgl2' };
  onStats?: (s: Engine['stats']) => void;

  private tickables: Tickable[] = [];
  private acc = 0;
  private last = 0;
  private scale = 1; // adaptive resolution factor on top of maxPixelRatio
  private slowFor = 0;
  private fastFor = 0;
  private targetMs: number;
  private running = false;
  private resizeObs?: ResizeObserver;
  private statTimer = 0;
  /** `?fixedres` turns the adaptive scaler off (screenshots, benchmarks). */
  private fixedRes = typeof location !== 'undefined' && new URLSearchParams(location.search).has('fixedres');
  private frames = 0;

  private constructor(opts: EngineOptions, webgpu: boolean) {
    this.canvas = opts.canvas;
    const forced = opts.forceWebGL || (typeof location !== 'undefined' && new URLSearchParams(location.search).has('gl'));
    this.renderer = new THREE.WebGPURenderer({ canvas: opts.canvas, antialias: false, forceWebGL: forced, powerPreference: 'high-performance' });
    const tier = qualityFromUrl() ?? (opts.tier && opts.tier !== 'auto' ? opts.tier : guessTier(webgpu && !forced));
    this.quality = { ...TIERS[tier] };
    this.targetMs = 1000 / (opts.targetFps ?? (tier === 'low' || tier === 'medium' ? 30 : 60));
    this.renderFn = () => this.renderer.render(this.scene, this.camera);
  }

  static async create(opts: EngineOptions) {
    const webgpu = typeof navigator !== 'undefined' && 'gpu' in navigator;
    const e = new Engine(opts, webgpu);
    await e.renderer.init();
    e.stats.backend = (e.renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend ? 'webgpu' : 'webgl2';
    e.renderer.toneMapping = THREE.AgXToneMapping;
    e.renderer.toneMappingExposure = 1;
    e.renderer.outputColorSpace = THREE.SRGBColorSpace;
    e.renderer.shadowMap.enabled = true;
    e.renderer.shadowMap.type = THREE.PCFShadowMap;
    e.camera.far = e.quality.viewDistance;
    e.camera.updateProjectionMatrix();
    e.physics = await Physics.create();
    e.input.attach(opts.canvas);
    e.resize();
    e.resizeObs = new ResizeObserver(() => e.resize());
    e.resizeObs.observe(opts.canvas.parentElement ?? opts.canvas);
    document.addEventListener('visibilitychange', e.onVisibility);
    return e;
  }

  add<T extends Tickable>(t: T): T {
    this.tickables.push(t);
    return t;
  }

  remove(t: Tickable) {
    const i = this.tickables.indexOf(t);
    if (i >= 0) this.tickables.splice(i, 1);
  }

  setQuality(tier: QualityTier) {
    this.quality = { ...TIERS[tier] };
    this.camera.far = this.quality.viewDistance;
    this.camera.updateProjectionMatrix();
    this.scale = 1;
    this.resize();
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.last = performance.now();
    this.renderer.setAnimationLoop(this.frame);
  }

  stop() {
    this.running = false;
    this.renderer.setAnimationLoop(null);
  }

  /** Advance the simulation without drawing (robot tests). */
  simulate(seconds: number) {
    const steps = Math.round(seconds / FIXED);
    for (let i = 0; i < steps; i++) this.fixedStep();
    for (const t of this.tickables) t.update?.(FIXED, 1);
  }

  private onVisibility = () => {
    if (document.hidden) this.stop();
    else this.start();
  };

  private fixedStep() {
    this.input.poll(FIXED);
    for (let i = 0; i < this.tickables.length; i++) this.tickables[i].fixed?.(FIXED);
    this.physics.step();
    this.elapsed += FIXED;
  }

  private frame = (now: number) => {
    const raw = Math.min((now - this.last) / 1000, 0.1);
    this.last = now;
    const dt = this.paused ? 0 : raw * this.timeScale;
    this.input.poll(raw);
    if (!this.paused) {
      this.acc += dt;
      let steps = 0;
      while (this.acc >= FIXED && steps < 5) {
        for (let i = 0; i < this.tickables.length; i++) this.tickables[i].fixed?.(FIXED);
        this.physics.step();
        this.elapsed += FIXED;
        this.acc -= FIXED;
        steps++;
      }
      if (steps === 5) this.acc = 0;
    }
    const alpha = this.acc / FIXED;
    for (let i = 0; i < this.tickables.length; i++) this.tickables[i].update?.(dt, alpha);
    this.renderFn();
    this.input.endFrame();
    this.measure(raw);
  };

  private measure(raw: number) {
    const ms = raw * 1000;
    this.stats.frameMs = this.stats.frameMs * 0.9 + ms * 0.1;
    this.frames++;
    this.statTimer += raw;
    if (this.statTimer >= 0.5) {
      this.stats.fps = Math.round(this.frames / this.statTimer);
      this.frames = 0;
      this.statTimer = 0;
      const info = this.renderer.info.render as unknown as { drawCalls?: number; calls?: number; triangles: number };
      this.stats.drawCalls = info.drawCalls ?? info.calls ?? 0;
      this.stats.triangles = info.triangles;
      this.stats.pixelRatio = this.renderer.getPixelRatio();
      this.onStats?.(this.stats);
    }
    // Adaptive resolution: drop quickly when slow, climb back slowly when there is headroom.
    if (this.stats.frameMs > this.targetMs * 1.2) { this.slowFor += raw; this.fastFor = 0; }
    else if (this.stats.frameMs < this.targetMs * 0.75) { this.fastFor += raw; this.slowFor = 0; }
    else { this.slowFor = 0; this.fastFor = 0; }
    if (this.fixedRes) return;
    if (this.slowFor > 1.5 && this.scale > 0.5) { this.scale = Math.max(0.5, this.scale - 0.1); this.slowFor = 0; this.resize(); }
    if (this.fastFor > 6 && this.scale < 1) { this.scale = Math.min(1, this.scale + 0.1); this.fastFor = 0; this.resize(); }
  }

  resize() {
    const parent = this.canvas.parentElement;
    const w = Math.max(1, parent?.clientWidth ?? innerWidth), h = Math.max(1, parent?.clientHeight ?? innerHeight);
    const pr = Math.min(devicePixelRatio || 1, this.quality.maxPixelRatio) * this.scale;
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  dispose() {
    this.stop();
    this.resizeObs?.disconnect();
    document.removeEventListener('visibilitychange', this.onVisibility);
    for (const t of this.tickables) t.dispose?.();
    this.tickables = [];
    this.input.detach();
    this.physics.dispose();
    this.renderer.dispose();
  }
}
