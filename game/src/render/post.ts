/**
 * Post-processing: a RenderPipeline installed as engine.renderFn.
 *   scene pass at the engine's render scale (MRT normal/velocity only when GTAO or TAAU need them) -> GTAO (high+) ->
 *   TAAU (high+: temporal anti-aliasing that also upscales the scene to the full output) -> bloom -> sun shafts (high) ->
 *   depth of field (when focused) -> underwater tint -> colour grade (by time of day and weather) -> AgX tone mapping ->
 *   FXAA (low/medium) -> contrast-adaptive sharpening -> vignette, film grain, damage pulse, flash, fade.
 * Works on the WebGL2 fallback by skipping GTAO, TAAU and the sun shafts there.
 *
 * Resolution: only the scene pass (and the AO that reads it) follows the render scale, so dynamic resolution never
 * resizes the canvas or the temporal history. Everything measured in pixels is sized from the output instead, so the
 * look is the same at 1080p and 4K: bloom and the sun shafts always run on about 960 x 540 texels (fed by a half-size
 * copy so highlights do not flicker), the depth-of-field blur and the TAAU motion limit scale with the output height.
 *
 *   const post = engine.add(new Post(engine));
 *   post.flash(color, 0.6); post.damage(0.5); post.fade(1); post.setFocus(12) / post.setFocus(null)
 *   post.setCinematic(true); post.dissolve(1.2)   // cutscenes: hold the last frame and cross-dissolve it away
 *
 * Depth of field on and off are two pipelines built once, so pulling focus never recompiles a shader. During cutscenes
 * (and while a dissolve runs) the frame is drawn into a render target and presented from there: a dissolve keeps the
 * previous frame and fades it out over the new shot.
 */
import * as THREE from 'three/webgpu';
import {
  Fn, clamp, unpackRGBToNormal, int, packNormalToRGB, float, hash, length, luminance, max, mix, mrt, normalView, output, pass, pow,
  renderOutput, rtt, sample, screenCoordinate, screenUV, smoothstep, texture, uniform, uv, vec2, vec3, vec4, velocity, If,
} from 'three/tsl';
import type { Node, PassNode, RTTNode } from 'three/webgpu';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { dof } from 'three/addons/tsl/display/DepthOfFieldNode.js';
import { fxaa } from 'three/addons/tsl/display/FXAANode.js';
import { ao } from 'three/addons/tsl/display/GTAONode.js';
import { radialBlur } from 'three/addons/tsl/display/radialBlur.js';
import { taau } from 'three/addons/tsl/display/TAAUNode.js';
import { damp, lerp, smoothstep as smoothstepN } from '../core/math';
import type { Quality, Tickable } from '../core/types';
import { rcas } from './sharpen';
import { U } from './shared';

export interface PostHost {
  renderer: THREE.WebGPURenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  quality: Quality;
  renderFn: () => void;
  stats: { backend: 'webgpu' | 'webgl2' };
  /** Dynamic resolution: draw the scene at this fraction of the output (Engine.renderScale). */
  readonly renderScale?: number;
  /** Set to true here: the post chain applies the render scale itself, so the host keeps the canvas at full size. */
  internalScaling?: boolean;
}

type V3 = Node<'vec3'>;
type V4 = Node<'vec4'>;

/** Bloom and the sun shafts work on about this many texels at any output size (the 1080p look at 4K too). */
const GLOW_PX = 960 * 540;
/** Pixel-sized effects (depth-of-field blur, the TAAU motion limit) are tuned at this output height. */
const REF_HEIGHT = 1080;

/** The nodes whose size follows the render scale or the output size (see fit()). */
interface Sized {
  scene: PassNode;
  beauty: RTTNode | null;
  ao: ReturnType<typeof ao> | null;
  taa: ReturnType<typeof taau> | null;
  bloom: ReturnType<typeof bloom> | null;
  shafts: RTTNode[];
}

export class Post implements Tickable {
  private readonly host: PostHost;
  private quality: Quality;
  private focusOn = false;
  private built: { plain: THREE.RenderPipeline; focused: THREE.RenderPipeline | null } | null = null;
  private disposers: { dispose(): void }[] = [];

  // cutscene frames and the cross-dissolve
  private cinematic = false;
  private readonly xfade = uniform(0);
  private xfadeT = 0;
  private xfadeDur = 0;
  private frameRT: THREE.RenderTarget | null = null;
  private heldRT: THREE.RenderTarget | null = null;
  private readonly frameTex: ReturnType<typeof texture>;
  private readonly heldTex: ReturnType<typeof texture>;
  private readonly present: THREE.RenderPipeline;
  /** The last frame went through frameRT (so it can be held). */
  private fresh = false;
  /** Frames left that also draw the variants not on screen, so their shaders exist before they are needed. */
  private warmFrames = 0;

  // screen effects
  private readonly flashColor = uniform(new THREE.Color(1, 1, 1));
  private readonly flashAmt = uniform(0);
  private readonly damageAmt = uniform(0);
  private readonly fadeAmt = uniform(0);
  private fadeTarget = 0;
  // grade
  private readonly saturation = uniform(1.08);
  private readonly contrast = uniform(1.08);
  private readonly tint = uniform(new THREE.Color(1, 1, 1));
  private readonly lift = uniform(new THREE.Color(0, 0, 0));
  private readonly vignette = uniform(0.32);
  private readonly grain = uniform(0.03);
  /** Split tone: multiplier for the shadows (teal) and the highlights (warm). Strength follows time of day. */
  private readonly shadowTone = uniform(new THREE.Color(0.93, 1.0, 1.06));
  private readonly highTone = uniform(new THREE.Color(1.06, 1.0, 0.9));
  // focus
  private readonly focusDist = uniform(10);
  private readonly focalLength = uniform(6);
  private readonly bokeh = uniform(4);
  // sun shafts
  private readonly sunUV = uniform(new THREE.Vector2(0.5, 0.5));
  private readonly shafts = uniform(0);
  private readonly bloomStrength = uniform(0.22);
  /** RCAS strength in stops (lower is sharper): gentle at full resolution, firmer as the render scale drops. */
  private readonly sharpness = uniform(1.2);
  private sized: Sized | null = null;
  private fitted = { scale: -1, w: 0, h: 0 };

  constructor(host: PostHost) {
    this.host = host;
    this.quality = host.quality;
    // The presenting pass: the finished frame, with the held one mixed over it while a dissolve runs.
    const blank = new THREE.Texture();
    this.frameTex = texture(blank, screenUV);
    this.heldTex = texture(blank, screenUV);
    const frame = this.frameTex as unknown as V4, held = this.heldTex as unknown as V4, xfade = this.xfade;
    this.present = new THREE.RenderPipeline(host.renderer);
    this.present.outputColorTransform = false;
    this.present.outputNode = Fn(() => {
      const c = frame.rgb.toVar();
      If(xfade.greaterThan(0.0005), () => { c.assign(mix(c, held.rgb, xfade)); });
      return vec4(c, 1);
    })() as unknown as V4;
    this.build();
    host.renderFn = () => this.draw();
    host.internalScaling = true;
  }

  /** The pipeline on screen now (plain, or the depth of field one). */
  get pipeline() { return this.focusOn && this.built?.focused ? this.built.focused : this.built!.plain; }

  get webgl() {
    return this.host.stats.backend === 'webgl2';
  }

  /** Rebuild from engine.quality (called automatically when the quality object changes). */
  setQuality() {
    this.quality = this.host.quality;
    this.build();
  }

  /** Depth of field on a subject `distance` metres away (spyglass, cutscene), or null to turn it off. */
  setFocus(distance: number | null) {
    if (distance !== null) this.focusDist.value = distance;
    this.focusOn = distance !== null && this.quality.post.dof;
  }

  /** Brief full-screen flash (explosion, lightning, cannon at the camera). */
  flash(color: THREE.Color | number, amount: number) {
    this.flashColor.value.set(color);
    this.flashAmt.value = Math.max(this.flashAmt.value, amount);
  }

  /** Red pulse at the screen edges when hurt (0..1). */
  damage(amount: number) {
    this.damageAmt.value = Math.min(1, this.damageAmt.value + amount);
  }

  /** Fade to black: 0 clear .. 1 black. Eases towards the value, or jumps to it with `snap`. */
  fade(v: number, snap = false) {
    this.fadeTarget = Math.min(1, Math.max(0, v));
    if (snap) this.fadeAmt.value = this.fadeTarget;
  }

  /** Cutscene mode: frames go through a render target so that any of them can be held for a dissolve. */
  setCinematic(on: boolean) {
    this.cinematic = on;
  }

  /**
   * Cross-dissolve: holds the frame on screen now and fades it out over `seconds` while the next frames draw under it.
   * Needs the last frame to have gone through the cutscene target (setCinematic a frame earlier); returns false (and
   * does nothing: a plain cut) when it did not.
   */
  dissolve(seconds: number) {
    if (!this.fresh || !this.frameRT || !this.heldRT || seconds <= 0) return false;
    // Swap the targets: the finished frame becomes the held one, the next frame draws into the other.
    const f = this.frameRT;
    this.frameRT = this.heldRT;
    this.heldRT = f;
    this.frameTex.value = this.frameRT.texture;
    this.heldTex.value = this.heldRT.texture;
    this.xfade.value = 1;
    this.xfadeT = 0;
    this.xfadeDur = seconds;
    return true;
  }

  /** A dissolve is on screen. */
  get dissolving() { return this.xfade.value > 0; }

  /** Draws the frame: straight to the screen, or through the cutscene target and the presenting pass. */
  private draw() {
    const b = this.built;
    if (!b) return;
    const main = this.pipeline;
    if (this.warmFrames > 0) { this.warmFrames--; this.warm(main); }
    if (!this.cinematic && this.xfade.value <= 0) { main.render(); this.fresh = false; return; }
    this.targets();
    const r = this.host.renderer, prev = r.getRenderTarget();
    r.setRenderTarget(this.frameRT);
    main.render();
    r.setRenderTarget(prev);
    this.present.render();
    this.fresh = true;
  }

  /**
   * Compiles every variant that is not on screen: both pipelines into the cutscene target, the other one to the
   * screen (drawn over by the real frame straight after) and the presenting pass. Runs on the first frames after a
   * build, so a cutscene or a spyglass never waits for a shader.
   */
  private warm(main: THREE.RenderPipeline) {
    const b = this.built!, r = this.host.renderer, prev = r.getRenderTarget();
    this.targets();
    r.setRenderTarget(this.heldRT);
    b.plain.render();
    b.focused?.render();
    r.setRenderTarget(prev);
    this.present.render();
    if (b.focused && main !== b.focused) b.focused.render();
    if (main !== b.plain) b.plain.render();
  }

  /** The two cutscene targets at the drawing-buffer size (8-bit: they hold finished, display-ready frames). */
  private targets() {
    const size = this.host.renderer.getDrawingBufferSize(_size);
    const w = Math.max(1, size.x), h = Math.max(1, size.y);
    if (!this.frameRT || !this.heldRT) {
      const opts = { type: THREE.UnsignedByteType, depthBuffer: false };
      this.frameRT = new THREE.RenderTarget(w, h, opts);
      this.heldRT = new THREE.RenderTarget(w, h, opts);
      this.frameTex.value = this.frameRT.texture;
      this.heldTex.value = this.heldRT.texture;
      return;
    }
    if (this.frameRT.width !== w || this.frameRT.height !== h) {
      this.frameRT.setSize(w, h);
      this.heldRT.setSize(w, h);
      // A held frame of the old size is meaningless: end any dissolve.
      this.xfade.value = 0;
      this.xfadeDur = 0;
    }
  }

  private build() {
    for (const d of this.disposers) d.dispose();
    this.disposers = [];
    if (this.built) { this.built.plain.dispose(); this.built.focused?.dispose(); }
    const { scene, camera } = this.host;
    const q = this.quality.post;
    const gl = this.webgl;
    const useTaa = q.aa === 'traa' && !gl;
    const useAO = q.ao && !gl;
    const useShafts = q.godrays && !gl;

    const scenePass = pass(scene, camera);
    this.disposers.push(scenePass);
    if (useTaa || useAO) {
      const outputs: Record<string, Node> = { output };
      if (useAO) outputs.normal = packNormalToRGB(normalView);
      if (useTaa) outputs.velocity = velocity;
      // see-through effects write alpha 0 here (shared.keepGBuffer): blend so they leave the opaque surface's data
      const targets = mrt(outputs);
      if (useAO) targets.setBlendMode('normal', new THREE.BlendMode(THREE.MaterialBlending));
      scenePass.setMRT(targets);
      if (useAO) scenePass.getTexture('normal').type = THREE.UnsignedByteType;
      if (useTaa) {
        const v = scenePass.getTexture('velocity');
        v.type = THREE.HalfFloatType;
        v.format = THREE.RGFormat;
      }
    }
    const depth = scenePass.getTextureNode('depth');
    let color: V4 = scenePass.getTextureNode('output') as unknown as V4;
    const sized: Sized = { scene: scenePass, beauty: null, ao: null, taa: null, bloom: null, shafts: [] };

    if (useAO) {
      const normalTex = scenePass.getTextureNode('normal');
      const normal = sample((uv: Node<'vec2'>) => unpackRGBToNormal(normalTex.sample(uv)));
      const aoPass = ao(depth, normal, camera);
      aoPass.resolutionScale = 0.5;
      aoPass.radius.value = 0.6;
      aoPass.thickness.value = 1.2;
      aoPass.samples.value = 12;
      aoPass.useTemporalFiltering = useTaa;
      this.disposers.push(aoPass);
      sized.ao = aoPass;
      const occ = aoPass.getTextureNode().sample(screenUV).r;
      color = vec4(color.rgb.mul(mix(float(1), occ, 0.85)), color.a);
      if (useTaa) {
        // TAAU reads its input texel by texel at the scene's resolution, so the shaded colour gets a target of that size.
        const lit = rtt(color);
        this.disposers.push(lit);
        sized.beauty = lit;
        color = lit as unknown as V4;
      }
    }
    if (useTaa) {
      const t = taau(color as unknown as RTTNode, depth, scenePass.getTextureNode('velocity'), camera);
      this.disposers.push(t);
      sized.taa = t;
      color = t as unknown as V4;
    }

    let hdr: V3 = color.rgb;
    if (q.bloom) {
      // A half-size copy (an exact 2x2 average) first: at 4K the bloom reads it at a quarter size without skipping texels.
      const half = rtt(color, null, null, { resolutionScale: 0.5 });
      const b = bloom(half as unknown as V4, 0.22, 0.55, 0.9);
      b.strength = this.bloomStrength;
      this.disposers.push(half, b);
      sized.bloom = b;
      hdr = hdr.add(b.rgb);
    }
    if (useShafts) {
      // bright sky pixels near the sun, smeared towards it at half resolution
      const sunUV = this.sunUV;
      const mask = Fn(() => {
        const sky = depth.sample(screenUV).r.greaterThanEqual(0.99999).toFloat();
        const c = color.rgb;
        const near = smoothstep(0.75, 0.0, length(screenUV.sub(sunUV).mul(vec2(1.6, 1))));
        return vec4(c.div(max(luminance(c), 0.001)).mul(clamp(luminance(c).sub(0.8), 0, 1.2)).mul(sky).mul(near), 1);
      })();
      const maskTex = rtt(mask, null, null, { resolutionScale: 0.5 });
      const rays = rtt(radialBlur(maskTex, { center: sunUV, weight: float(0.9), decay: float(0.94), count: int(24), exposure: float(1.2) }), null, null, { resolutionScale: 0.5 });
      this.disposers.push(maskTex, rays);
      sized.shafts.push(maskTex, rays);
      hdr = hdr.add(rays.sample(screenUV).rgb.mul(this.shafts));
    }
    const pipe = (out: V4) => {
      const p = new THREE.RenderPipeline(this.host.renderer, out);
      p.outputColorTransform = false;
      return p;
    };
    const plain = pipe(this.finish(hdr));
    let focused: THREE.RenderPipeline | null = null;
    if (q.dof) {
      const d = dof(vec4(hdr, 1), scenePass.getViewZNode(), this.focusDist, this.focalLength, this.bokeh);
      this.disposers.push(d);
      focused = pipe(this.finish((d as unknown as V4).rgb));
    }
    this.built = { plain, focused };
    this.sized = sized;
    this.fitted.scale = -1;
    this.fit();
    if (!q.dof) this.focusOn = false;
    this.warmFrames = 1;
  }

  /**
   * Sizes everything to the render scale and the output: the scene pass and the AO on it follow the scale, the rest keeps
   * its look in screen terms. Only what changed is touched, and a resize happens inside the nodes on the next frame.
   */
  private fit() {
    const sz = this.sized;
    if (!sz) return;
    const scale = this.host.renderScale ?? 1;
    const buf = this.host.renderer.getDrawingBufferSize(_size);
    const f = this.fitted;
    if (scale === f.scale && buf.x === f.w && buf.y === f.h) return;
    f.scale = scale;
    f.w = buf.x;
    f.h = buf.y;
    sz.scene.setResolutionScale(scale);
    sz.beauty?.setResolutionScale(scale);
    if (sz.ao) sz.ao.resolutionScale = 0.5 * scale;
    const px = Math.max(1, buf.x * buf.y);
    const glow = Math.min(0.5, Math.max(0.125, Math.sqrt(GLOW_PX / px)));
    sz.bloom?.setResolutionScale(glow);
    for (const r of sz.shafts) r.setResolutionScale(glow);
    const k = Math.min(buf.x, buf.y) / REF_HEIGHT;
    if (sz.taa) sz.taa.maxVelocityLength = 128 * Math.max(0.5, k * scale);
    this.bokeh.value = 4 * k;
    // a lower render scale leaves a softer picture behind: sharpen harder, up to FSR's recommended 0.2 stops
    this.sharpness.value = lerp(1.2, 0.2, Math.min(1, Math.max(0, (1 - scale) / 0.5)));
  }

  /** Underwater, grade, tone map, AA and the screen overlays. */
  private finish(hdrIn: V3): V4 {
    const q = this.quality.post;
    const graded = Fn(() => {
      const c = hdrIn.toVar();
      // under the surface: green-blue, light falls off fast
      c.assign(mix(c, c.mul(vec3(0.25, 0.7, 0.78)).add(vec3(0.0, 0.015, 0.02)), U.underwater));
      c.assign(c.mul(this.tint).add(this.lift));
      const lum = luminance(c);
      c.assign(max(mix(vec3(lum), c, this.saturation), vec3(0)));
      // contrast in log space around mid grey keeps highlights and shadows balanced; below mid grey it eases off so
      // the shadows keep their detail instead of crushing to black
      const graded = pow(c.div(0.18).add(1e-5), vec3(this.contrast)).mul(0.18);
      c.assign(mix(c, graded, smoothstep(0.0, 0.12, lum).mul(0.6).add(0.4)));
      // cinematic split tone: shadows lean teal, highlights warm orange, each normalised to keep its brightness
      const k = smoothstep(0.03, 0.55, luminance(c));
      const split = mix(this.shadowTone, this.highTone, k);
      c.assign(c.mul(split.div(luminance(split))));
      return vec4(c, 1);
    })();
    let out: V4 = renderOutput(graded) as unknown as V4;
    if (q.aa === 'fxaa' || (q.aa === 'traa' && this.webgl)) out = fxaa(out) as unknown as V4;
    // Sharpen the display-referred picture (8 bits is what the screen gets anyway), before the grain so that stays soft.
    const ldr = rtt(out, null, null, { type: THREE.UnsignedByteType });
    this.disposers.push(ldr);
    const src = rcas(ldr, this.sharpness, uv());
    return Fn(() => {
      const c = src.toVar();
      const uv = screenUV;
      const r = length(uv.sub(0.5).mul(vec2(1.25, 1)));
      c.mulAssign(float(1).sub(smoothstep(0.42, 1.05, r).mul(this.vignette)));
      const edge = smoothstep(0.3, 0.9, r);
      c.assign(mix(c, vec3(0.5, 0.02, 0.02), edge.mul(this.damageAmt).mul(0.75)));
      c.addAssign(this.flashColor.mul(this.flashAmt));
      const n = hash(screenCoordinate.x.add(screenCoordinate.y.mul(4099)).add(U.time.mul(977).floor().mul(131)));
      c.addAssign(n.sub(0.5).mul(this.grain));
      c.mulAssign(float(1).sub(this.fadeAmt));
      return vec4(c, 1);
    })() as unknown as V4;
  }

  update(dt: number) {
    if (this.host.quality !== this.quality) this.setQuality();
    this.fit();
    const k = 1 - Math.exp(-dt * 6);
    // The dissolve advances by at most a thirtieth of a second a frame: a hitch holds the blend instead of skipping it.
    if (this.xfadeDur > 0) {
      this.xfadeT += Math.min(dt, 1 / 30);
      const u = Math.min(1, this.xfadeT / this.xfadeDur);
      this.xfade.value = u >= 1 ? 0 : 1 - u * u * (3 - 2 * u);
      if (u >= 1) this.xfadeDur = 0;
    }
    this.flashAmt.value *= 1 - Math.min(1, dt * 7);
    this.damageAmt.value = Math.max(0, this.damageAmt.value - dt * 0.9);
    this.fadeAmt.value = damp(this.fadeAmt.value, this.fadeTarget, 4, dt);

    // grade by time of day and weather
    const day = U.daylight.value, storm = U.storm.value;
    const sunY = U.sunDir.value.y;
    const golden = day > 0 ? smoothstepN(0.45, 0.05, sunY) * smoothstepN(-0.05, 0.04, sunY) : 0;
    const night = 1 - smoothstepN(0.0, 0.25, day);
    const tr = lerp(1, 1.07, golden) * lerp(1, 0.86, night);
    const tg = lerp(1, 1.0, golden) * lerp(1, 0.96, night);
    const tb = lerp(1, 0.9, golden) * lerp(1, 1.16, night);
    this.tint.value.setRGB(lerp(this.tint.value.r, tr, k), lerp(this.tint.value.g, tg, k), lerp(this.tint.value.b, tb, k));
    this.saturation.value = lerp(this.saturation.value, lerp(lerp(1.1, 1.2, golden), 0.72, Math.max(night * 0.8, storm * 0.6)), k);
    this.contrast.value = lerp(this.contrast.value, lerp(1.06, 1.12, storm) + golden * 0.03, k);
    this.lift.value.setRGB(0.0004 * night, 0.0008 * night, 0.0018 * night);
    // teal-orange strongest by day and at golden hour, gentler (and cooler) at night and in storms
    const tone = (1 - night * 0.6) * (1 - storm * 0.5) * (0.75 + golden * 0.35);
    this.shadowTone.value.setRGB(1 - 0.07 * tone, 1 + 0.005 * tone, 1 + 0.06 * tone);
    this.highTone.value.setRGB(1 + 0.06 * tone, 1 + 0.004 * tone, 1 - 0.09 * tone);
    this.bloomStrength.value = lerp(0.2, 0.32, night) + U.lightning.value * 0.3;
    this.vignette.value = 0.3 + 0.2 * U.underwater.value;

    // sun shafts: strongest with a low sun in front of the camera
    const cam = this.host.camera;
    _v.copy(U.sunDir.value).multiplyScalar(1000).add(cam.position).project(cam);
    const facing = cam.getWorldDirection(_f).dot(U.sunDir.value);
    this.sunUV.value.set(_v.x * 0.5 + 0.5, 0.5 - _v.y * 0.5); // screenUV is top-down
    const onScreen = facing > 0 ? smoothstepN(1.4, 0.9, Math.max(Math.abs(_v.x), Math.abs(_v.y))) : 0;
    this.shafts.value = onScreen * (0.35 + 0.65 * golden) * (1 - storm) * day * 0.9;
  }

  dispose() {
    for (const d of this.disposers) d.dispose();
    this.built?.plain.dispose();
    this.built?.focused?.dispose();
    this.present.dispose();
    this.frameRT?.dispose();
    this.heldRT?.dispose();
  }
}

const _v = new THREE.Vector3();
const _f = new THREE.Vector3();
const _size = new THREE.Vector2();
