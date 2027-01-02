/**
 * Renderer, scene, camera and the loop. One Engine per page.
 *   - WebGPU first; falls back to WebGL2 automatically (same TSL shaders). `?gl=1` forces WebGL2.
 *   - fixed(dt) at 60 Hz for rules/physics, update(dt, alpha) per drawn frame for visuals.
 *   - Resolution (core/resolution.ts): the canvas gets the display's pixel density up to the chosen pixel budget (Auto:
 *     up to 4K on desktops). Dynamic resolution then keeps the frame rate by drawing the 3D scene at `renderScale` of
 *     that inside the post chain (temporal upscaling rebuilds the full output), driven by the measured GPU time, and
 *     frozen while `holdResolution` is set (cutscenes).
 *   - Bench URL params: `?res=auto|1080p|1440p|4k|native`, `?fixedres` (render scale 1, no scaler), `?scale=0.7` (pinned).
 */
import * as THREE from 'three/webgpu';
import { Input } from './input';
import { Physics } from './physics';
import { TIERS, guessTier, isTouchDevice, qualityFromUrl } from './quality';
import {
  AUTO_BUDGET, BUDGET_STEPS, DynamicResolution, isResolutionChoice, outputPixelRatio, scaleFloor,
  type Display, type ResolutionChoice,
} from './resolution';
import type { Quality, QualityTier, Tickable } from './types';

const FIXED = 1 / 60;
const urlParams = () => (typeof location !== 'undefined' ? new URLSearchParams(location.search) : new URLSearchParams());

export interface EngineOptions {
  canvas: HTMLCanvasElement;
  tier?: QualityTier | 'auto';
  forceWebGL?: boolean;
  /** Target frames per second for the adaptive scaler (30 on phones by default). */
  targetFps?: number;
  /** Output resolution (Settings > Graphics); `?res=` overrides it. */
  resolution?: ResolutionChoice;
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
  /** While true, dynamic resolution changes nothing: no visible steps or resize hitches (set while a cutscene plays). */
  holdResolution = false;

  /** `gpuMs`: GPU time of a frame (0 where the GPU can't be timed). `width`/`height`: the canvas in pixels. */
  readonly stats = {
    fps: 60, frameMs: 16, gpuMs: 0, drawCalls: 0, triangles: 0, pixelRatio: 1, renderScale: 1, width: 0, height: 0,
    backend: 'webgpu' as 'webgpu' | 'webgl2',
  };
  onStats?: (s: Engine['stats']) => void;

  private tickables: Tickable[] = [];
  private acc = 0;
  private last = 0;
  private running = false;
  private resizeObs?: ResizeObserver;
  private statTimer = 0;
  private frames = 0;
  private choice: ResolutionChoice;
  private readonly drs: DynamicResolution;
  /** Auto on desktops: index into BUDGET_STEPS of the output cap now in force (steps down if even the floor is too slow). */
  private autoStep: number;
  /** `?fixedres` / `?scale=`: a fixed render scale and no scaler (screenshots, benchmarks). */
  private readonly pinned: number | null;
  private gpuTimer: THREE.GPUTimer | null = null;
  private gpuBusy = false;
  private gpuLast = 0;
  private outputKey = '';
  private outputPx = 1;
  private internal = false;
  private density: MediaQueryList | null = null;

  private constructor(opts: EngineOptions, webgpu: boolean) {
    this.canvas = opts.canvas;
    const params = urlParams();
    const forced = opts.forceWebGL || params.has('gl');
    this.renderer = new THREE.WebGPURenderer({ canvas: opts.canvas, antialias: false, forceWebGL: forced, powerPreference: 'high-performance' });
    const tier = qualityFromUrl() ?? (opts.tier && opts.tier !== 'auto' ? opts.tier : guessTier(webgpu && !forced));
    this.quality = { ...TIERS[tier] };
    const res = params.get('res');
    this.choice = isResolutionChoice(res) ? res : opts.resolution ?? 'auto';
    this.autoStep = BUDGET_STEPS.indexOf(AUTO_BUDGET[tier]);
    const scale = Number(params.get('scale'));
    this.pinned = scale > 0 ? Math.min(1, Math.max(0.25, scale)) : params.has('fixedres') ? 1 : null;
    this.drs = new DynamicResolution({ targetMs: 1000 / (opts.targetFps ?? (tier === 'low' || tier === 'medium' ? 30 : 60)), floor: 0.5 });
    if (this.pinned !== null) this.drs.scale = this.pinned;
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
    // GPU timestamps (WebGPU 'timestamp-query', or the WebGL timer extension): the scaler then sees real GPU load and
    // headroom even when vsync holds the frame time at 16.7 ms. Dropped after the first empty reading where unsupported.
    if (e.pinned === null) e.gpuTimer = new THREE.GPUTimer(e.renderer);
    e.physics = await Physics.create();
    e.input.attach(opts.canvas);
    e.resize();
    e.resizeObs = new ResizeObserver(() => e.resize());
    e.resizeObs.observe(opts.canvas.parentElement ?? opts.canvas);
    e.watchDensity();
    document.addEventListener('visibilitychange', e.onVisibility);
    return e;
  }

  /** The 3D scene is drawn at this fraction (floor..1) of the canvas resolution. */
  get renderScale() { return this.drs.scale; }

  /**
   * Set by a post chain that draws the scene at `renderScale` inside its own targets and upscales it (render/post.ts).
   * Without one, dynamic resolution scales the canvas itself.
   */
  get internalScaling() { return this.internal; }
  set internalScaling(v: boolean) {
    if (v === this.internal) return;
    this.internal = v;
    this.resize();
  }

  /** The resolution setting in force. */
  get resolution() { return this.choice; }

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
    this.autoStep = BUDGET_STEPS.indexOf(AUTO_BUDGET[tier]);
    this.reframe();
  }

  /** Output resolution (Settings > Graphics > Resolution). Keeps about the same number of scene pixels across the change. */
  setResolution(choice: ResolutionChoice) {
    if (urlParams().has('res') || choice === this.choice) return;
    this.choice = choice;
    this.autoStep = BUDGET_STEPS.indexOf(AUTO_BUDGET[this.quality.tier]);
    this.reframe();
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

  /** The page moving to a screen of another density (or being zoomed) changes no layout size, so listen for it. */
  private watchDensity() {
    this.density?.removeEventListener('change', this.onDensity);
    this.density = matchMedia(`(resolution: ${devicePixelRatio || 1}dppx)`);
    this.density.addEventListener('change', this.onDensity);
  }

  private onDensity = () => {
    this.watchDensity();
    this.resize();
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
    const timer = this.gpuBusy ? null : this.gpuTimer;
    if (timer) timer.begin();
    try {
      this.renderFn();
    } finally {
      if (timer) this.readGpu(timer);
    }
    this.input.endFrame();
    this.measure(raw);
  };

  /** One reading in flight at a time: a fresh GPU time every few frames is plenty for the scaler. */
  private readGpu(timer: THREE.GPUTimer) {
    this.gpuBusy = true;
    timer.end().then((r) => {
      this.gpuBusy = false;
      if (r === null) { if (this.gpuTimer === timer) this.gpuTimer = null; }
      else if (r.delta > 0) this.gpuLast = r.delta;
    }, () => { this.gpuBusy = false; });
  }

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
      this.stats.gpuMs = this.gpuLast;
      this.stats.pixelRatio = this.renderer.getPixelRatio();
      this.stats.renderScale = this.drs.scale;
      this.stats.width = this.canvas.width;
      this.stats.height = this.canvas.height;
      this.onStats?.(this.stats);
    }
    if (this.pinned !== null) return;
    const gpu = this.gpuTimer !== null;
    if (gpu && this.gpuLast <= 0) return; // the first reading is still on its way
    const r = this.drs.update(raw, gpu ? this.gpuLast : ms, gpu, this.holdResolution, this.autoUpRatio());
    if (r.changed && !this.internal) this.resize();
    if (r.output !== 0) this.stepAuto(r.output);
  }

  /** The canvas as the display and the resolution setting want it (without dynamic resolution). */
  private display(): Display {
    const parent = this.canvas.parentElement;
    return {
      cssW: Math.max(1, parent?.clientWidth ?? innerWidth), cssH: Math.max(1, parent?.clientHeight ?? innerHeight),
      dpr: devicePixelRatio || 1, touch: isTouchDevice(),
    };
  }

  private outputRatio(d: Display, step = this.autoStep) {
    return outputPixelRatio(d, this.choice, this.quality, BUDGET_STEPS[step]);
  }

  /** Auto on a desktop below its tier's cap: how many times more pixels the next output step would draw (0: none). */
  private autoUpRatio() {
    if (this.choice !== 'auto' || isTouchDevice() || this.autoStep >= BUDGET_STEPS.indexOf(AUTO_BUDGET[this.quality.tier])) return 0;
    const d = this.display();
    const k = (this.outputRatio(d, this.autoStep + 1) / this.outputRatio(d)) ** 2;
    return k > 1.05 ? k : 0;
  }

  /** Auto moves its output cap one step (never while held), keeping about the same number of scene pixels. */
  private stepAuto(dir: -1 | 1) {
    if (this.holdResolution || this.choice !== 'auto' || isTouchDevice()) return;
    const next = Math.max(0, Math.min(BUDGET_STEPS.indexOf(AUTO_BUDGET[this.quality.tier]), this.autoStep + dir));
    if (next === this.autoStep) return;
    this.autoStep = next;
    this.reframe();
  }

  /**
   * The output changes (setting, tier, Auto step): resize, and carry the scene's pixel count over to the new output, or
   * more of them when the GPU has room, so a bigger output starts sharp instead of climbing there step by step.
   */
  private reframe() {
    const scenePx = this.outputPx * this.drs.scale ** 2;
    const room = Math.max(1, this.drs.headroom);
    this.resize();
    if (this.pinned === null) this.drs.restart(Math.sqrt(scenePx / this.outputPx) * room);
  }

  resize() {
    const d = this.display();
    const out = this.outputRatio(d);
    this.outputPx = d.cssW * d.cssH * out * out;
    this.drs.floor = this.pinned ?? scaleFloor(this.quality.tier, this.outputPx);
    if (this.drs.scale < this.drs.floor) this.drs.set(this.drs.floor, 0);
    const pr = this.internal ? out : out * this.drs.scale;
    const key = `${d.cssW}x${d.cssH}@${pr}`;
    if (key !== this.outputKey) {
      this.outputKey = key;
      this.renderer.setDrawingBufferSize(d.cssW, d.cssH, pr);
    }
    this.camera.aspect = d.cssW / d.cssH;
    this.camera.updateProjectionMatrix();
  }

  dispose() {
    this.stop();
    this.resizeObs?.disconnect();
    this.density?.removeEventListener('change', this.onDensity);
    document.removeEventListener('visibilitychange', this.onVisibility);
    for (const t of this.tickables) t.dispose?.();
    this.tickables = [];
    this.input.detach();
    this.physics.dispose();
    this.renderer.dispose();
  }
}
