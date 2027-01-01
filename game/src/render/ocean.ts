/**
 * The sea. A polar grid that follows the camera (rings spaced exponentially: dense at the camera, coarse at the
 * horizon) displaced by the Gerstner waves of waves.ts, shaded in TSL:
 *   fresnel reflection of the sky (the PMREM environment), deep teal body colour, sun-facing subsurface glow through
 *   crests, GGX sun glitter, crest / wake / shore foam, shallow turquoise water over a seabed map, fog at the horizon
 *   and an underside for when the camera dives. One draw call.
 * heightAt() and sample() use the very same waves and phases, so ships float on what is drawn.
 */
import * as THREE from 'three/webgpu';
import {
  Fn, If, abs, cameraPosition, clamp, dot, exp, faceDirection, float, length, max, min, mix, normalize, pmremTexture, pow,
  positionGeometry, positionWorld, reflect, select, sin, smoothstep, texture, uniform, varying, vec2, vec3, vec4,
} from 'three/tsl';
import type { Node } from 'three/webgpu';
import type { OceanAPI, OceanSample, Quality, Tickable } from '../core/types';
import { makeDetailTexture } from './oceanTextures';
import { U, shared } from './shared';
import { WakeMap } from './wake';
import { Waves } from './waves';

const FIXED = 1 / 60;

export interface OceanHost {
  camera: THREE.Camera;
  quality: Quality;
}

/** Colours are linear. */
const DEEP = new THREE.Color(0.002, 0.016, 0.034);
const SCATTER = new THREE.Color(0.012, 0.3, 0.26);
const SHALLOW = new THREE.Color(0.02, 0.34, 0.33);
const SAND = new THREE.Color(0.78, 0.68, 0.5);

export class Ocean implements OceanAPI, Tickable {
  readonly mesh: THREE.Mesh;
  readonly waves: Waves;
  readonly wake: WakeMap;
  /** The camera the grid follows. Set by the constructor from the host, or later by hand. */
  camera: THREE.Camera | null;
  private host: OceanHost | null;
  private readonly material: THREE.MeshBasicNodeMaterial;
  private readonly origin = uniform(new THREE.Vector2());
  private readonly wakeCenter = uniform(new THREE.Vector2());
  private readonly foamLevel = uniform(0.3);
  private readonly detailStrength = uniform(0.25);
  private readonly maxHeight = uniform(0.5);
  private readonly seabedRect = uniform(new THREE.Vector4(0, 0, 0, 0)); // minX, minZ, 1/size, enabled
  private readonly seabedMap = uniform(new THREE.Vector2(1, 0)); // scale, offset
  private readonly seabedNode = texture(new THREE.DataTexture(new Uint8Array(4), 1, 1));
  private readonly detail: THREE.DataTexture;
  private gridKey = '';
  private lastAlpha = 1;

  constructor(scene: THREE.Scene, host?: OceanHost) {
    this.host = host ?? null;
    this.camera = host?.camera ?? null;
    const wd = U.windDir.value;
    this.waves = new Waves(Math.atan2(wd.y, wd.x));
    this.waves.settle(Math.atan2(wd.y, wd.x), U.windSpeed.value, U.storm.value);
    const tier = host?.quality.tier ?? 'high';
    this.wake = new WakeMap(tier === 'low' ? 160 : 256, tier === 'low' ? 2 : 1.5);
    this.detail = makeDetailTexture();
    this.material = this.buildMaterial();
    this.mesh = new THREE.Mesh(new THREE.BufferGeometry(), this.material);
    this.mesh.name = 'ocean';
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = false;
    this.mesh.receiveShadow = false;
    this.rebuildGrid();
    scene.add(this.mesh);
    // the environment map may arrive after us (or be rebuilt): the reflection node is bound to it then
    shared.envListeners.push(() => { this.material.colorNode = this.shade(); this.material.needsUpdate = true; });
  }

  /** Polar grid: `seg` spokes, rings growing geometrically from 0.4 m out to the view distance. */
  private rebuildGrid() {
    const q = this.host?.quality;
    const detail = q?.oceanDetail ?? 1;
    const radius = q?.viewDistance ?? 4000;
    const key = `${detail}:${radius}`;
    if (key === this.gridKey) return;
    this.gridKey = key;
    const seg = Math.round(96 + 128 * detail);
    const growth = 1 + (1.3 * Math.PI * 2) / seg; // radial step a bit coarser than the tangential one
    const r0 = 0.4;
    const rings = Math.ceil(Math.log(radius / r0) / Math.log(growth));
    const pos = new Float32Array((rings * seg + 1) * 3);
    let v = 3; // vertex 0 is the centre
    for (let r = 0; r < rings; r++) {
      const rad = Math.min(radius, r0 * Math.pow(growth, r));
      for (let s = 0; s < seg; s++) {
        const a = ((s + (r % 2) * 0.5) / seg) * Math.PI * 2; // stagger rings for better triangles
        pos[v++] = Math.cos(a) * rad;
        pos[v++] = 0;
        pos[v++] = Math.sin(a) * rad;
      }
    }
    const idx: number[] = [];
    for (let s = 0; s < seg; s++) idx.push(0, 1 + ((s + 1) % seg), 1 + s);
    for (let r = 0; r < rings - 1; r++) {
      const a0 = 1 + r * seg, b0 = 1 + (r + 1) * seg;
      const odd = r % 2;
      for (let s = 0; s < seg; s++) {
        const s1 = (s + 1) % seg;
        const a = a0 + s, a1 = a0 + s1, b = b0 + s, b1 = b0 + s1;
        if (odd) { idx.push(a, b1, b, a, a1, b1); } else { idx.push(a, a1, b, a1, b1, b); }
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setIndex(idx);
    this.mesh.geometry.dispose();
    this.mesh.geometry = g;
    // spacing grows by (growth - 1) metres per metre of distance: tell the waves where to stop displacing
    this.waves.setGridDensity((growth - 1) * 1.15, r0 * (growth - 1));
  }

  private buildMaterial() {
    const m = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide });
    m.name = 'ocean';
    const gpu = this.waves.gpu();
    const p = positionGeometry.xz.add(this.origin);
    const dist = length(p.sub(cameraPosition.xz));
    const d = gpu.displace(p, dist);
    m.positionNode = vec3(p.x.add(d.x), d.y, p.y.add(d.z));
    this.vP = varying(p, 'vOceanP');
    this.vH = varying(d.y, 'vOceanH');
    m.colorNode = this.shade();
    m.fog = true;
    return m;
  }

  private vP!: Node<'vec2'>;
  private vH!: Node<'float'>;

  private shade(): Node<'vec4'> {
    const gpu = this.waves.gpu();
    const det = texture(this.detail);
    const wakeTex = texture(this.wake.texture);
    const envMap = shared.envMap;
    const { vP, vH } = this;
    const seabedRect = this.seabedRect, seabedMap = this.seabedMap, seabedTex = this.seabedNode;
    const wakeCenter = this.wakeCenter, wakeSpan = this.wake.span, wakeCell = this.wake.span / this.wake.texture.image.width;
    const foamLevel = this.foamLevel, detailStrength = this.detailStrength, maxH = this.maxHeight;

    return Fn(() => {
      const toCam = cameraPosition.sub(positionWorld).toVar();
      const dist = length(toCam).toVar();
      const V = toCam.div(dist).toVar();
      const L = U.sunDir;
      const t = U.time;
      const wind = U.windDir;

      // ---- normal: analytic Gerstner normal + two scrolling ripple layers (faded with distance)
      const nj = gpu.normal(vP, dist, float(70)).toVar();
      const uv1 = vP.mul(1 / 11).add(wind.mul(t.mul(0.04)));
      const uv2 = vec2(vP.x.mul(0.8).sub(vP.y.mul(0.6)), vP.x.mul(0.6).add(vP.y.mul(0.8))).mul(1 / 3.9).sub(wind.mul(t.mul(0.06)));
      const s1 = det.sample(uv1), s2 = det.sample(uv2);
      const ripple = s1.xy.mul(2).sub(1).add(s2.xy.mul(2).sub(1).mul(0.75)).toVar();
      const nearFade = float(1).sub(smoothstep(40, 900, dist));
      const rs = detailStrength.mul(mix(0.35, 1, nearFade));
      const N = normalize(vec3(nj.x.add(ripple.x.mul(rs)), nj.y, nj.z.add(ripple.y.mul(rs)))).mul(faceDirection).toVar();
      // glitter uses stronger ripples: the sun path breaks into sparkles
      const Ns = normalize(vec3(nj.x.add(ripple.x.mul(rs).mul(1.8)), nj.y, nj.z.add(ripple.y.mul(rs).mul(1.8)))).toVar();

      const NdV = max(dot(N, V), 0.001).toVar();
      const fres = float(0.02).add(float(0.98).mul(pow(float(1).sub(NdV), 5))).toVar();

      // ---- reflection of the sky
      const R = reflect(V.negate(), N).toVar();
      R.y.assign(max(R.y, 0.015));
      const rough = clamp(dist.div(2600).add(0.04).add(U.storm.mul(0.06)), 0.04, 0.35);
      const sky = envMap
        ? pmremTexture(envMap, R, rough)
        : mix(U.fogColor, U.ambient.mul(1.4), pow(R.y, 0.5));
      const refl = vec3(sky).mul(mix(1, 0.75, U.storm)).toVar();

      // ---- water body: deep colour lit by the sky, plus light scattered through the crests towards the sun
      const sunUp = max(L.y, 0);
      const ambientL = U.ambient as unknown as Node<'vec3'>;
      const sunC = U.sunColor as unknown as Node<'vec3'>;
      const depth = float(200).toVar();
      const seabedOn = seabedRect.w.greaterThan(0.5);
      const sbUV = positionWorld.xz.sub(seabedRect.xy).mul(seabedRect.z);
      If(seabedOn.and(sbUV.x.greaterThan(0)).and(sbUV.y.greaterThan(0)).and(sbUV.x.lessThan(1)).and(sbUV.y.lessThan(1)), () => {
        const ground = seabedTex.sample(sbUV).r.mul(seabedMap.x).add(seabedMap.y);
        depth.assign(max(positionWorld.y.sub(ground), 0));
      });
      const shallowK = float(1).sub(smoothstep(1, 22, depth));
      const bodyCol = mix(vec3(DEEP.r, DEEP.g, DEEP.b), vec3(SHALLOW.r, SHALLOW.g, SHALLOW.b).mul(0.55), shallowK);
      const body = bodyCol.mul(ambientL.add(sunC.mul(sunUp.mul(0.18)))).toVar();
      const crest = clamp(vH.div(max(maxH, 0.1)).mul(0.5).add(0.5), 0, 1);
      const towardSun = pow(clamp(dot(V.negate().xz.normalize(), L.xz.normalize()), 0, 1), 3).mul(smoothstep(-0.05, 0.25, L.y).mul(smoothstep(0.9, 0.1, L.y)).add(0.25));
      const thin = pow(clamp(float(0.5).sub(dot(L, N).mul(0.5)).add(0.1), 0, 1), 3);
      const sss = vec3(SCATTER.r, SCATTER.g, SCATTER.b).mul(sunC).mul(crest.mul(crest).mul(crest).mul(towardSun).mul(thin).mul(1.2).add(pow(NdV, 2).mul(0.012)));
      body.addAssign(sss);

      // shallow water: see the sand through the water, tinted by absorption, with caustics
      If(depth.lessThan(30), () => {
        const path = depth.mul(float(1).add(float(0.75).div(max(NdV, 0.2))));
        const trans = exp(vec3(0.42, 0.085, 0.06).mul(path).negate());
        const caustUV = positionWorld.xz.mul(1 / 4.5).add(N.xz.mul(1.2)).add(vec2(t.mul(0.05), t.mul(0.03)));
        const caust = pow(det.sample(caustUV).b, 2).mul(det.sample(caustUV.mul(0.63).sub(t.mul(0.04))).b).mul(2.5).mul(smoothstep(0.2, 3, depth));
        const sandLit = vec3(SAND.r, SAND.g, SAND.b).mul(ambientL.mul(0.8).add(sunC.mul(sunUp.mul(0.32).mul(float(1).add(caust)))));
        const inscatter = vec3(SHALLOW.r, SHALLOW.g, SHALLOW.b).mul(ambientL.add(sunC.mul(sunUp.mul(0.12))));
        body.assign(mix(body, sandLit.mul(trans).add(inscatter.mul(vec3(1).sub(trans))), smoothstep(30, 8, depth)));
      });

      const col = mix(body, refl, fres).toVar();

      // ---- sun glitter (GGX)
      const H = normalize(L.add(V));
      const NdH = max(dot(Ns, H), 0);
      const a = mix(float(0.025), float(0.12), clamp(dist.div(1800), 0, 1)).add(U.storm.mul(0.04));
      const a2 = a.mul(a);
      const dd = NdH.mul(NdH).mul(a2.sub(1)).add(1);
      const D = a2.div(dd.mul(dd).mul(3.14159));
      const NdL = max(dot(Ns, L), 0);
      const specF = float(0.02).add(float(0.98).mul(pow(float(1).sub(max(dot(V, H), 0)), 5)));
      const spec = D.mul(specF).mul(NdL).div(max(NdV, 0.15).mul(4)).mul(smoothstep(-0.02, 0.04, L.y).add(0.0));
      col.addAssign(sunC.mul(min(spec, 60)).mul(float(1).sub(U.storm.mul(0.7))));

      // ---- foam: squeezed crests, wakes, shore
      const jac = nj.w;
      const fuv = vP.mul(1 / 6.2).add(wind.mul(t.mul(0.12)));
      const pat = det.sample(fuv).b.mul(0.6).add(det.sample(vP.mul(1 / 2.3).sub(wind.mul(t.mul(0.08)))).b.mul(0.5)).toVar();
      const crestFoam = smoothstep(foamLevel.add(0.25), foamLevel.sub(0.3), jac).mul(float(1).sub(smoothstep(300, 1400, dist).mul(0.6)));
      const wuv = positionWorld.xz.div(wakeCell).add(0.5).div(wakeSpan / wakeCell);
      const wOff = abs(positionWorld.xz.sub(wakeCenter));
      const wFade = float(1).sub(smoothstep(wakeSpan * 0.38, wakeSpan * 0.48, max(wOff.x, wOff.y)));
      const wakeFoam = wakeTex.sample(wuv).r.mul(wFade);
      const shore = smoothstep(1.6, 0.15, depth).mul(smoothstep(0.55, 0.95, pat.add(sin(depth.mul(4.5).sub(t.mul(1.3))).mul(0.3))));
      const foamAmt = clamp(
        max(crestFoam.mul(1.4).sub(float(1).sub(pat).mul(0.9)), wakeFoam.mul(1.25).sub(float(1).sub(pat).mul(wakeFoam.mul(0.5).add(0.35))))
          .add(shore.mul(0.9)).add(smoothstep(0.5, 0.05, depth).mul(0.5)),
        0, 1,
      ).toVar();
      const foamLit = vec3(0.9, 0.95, 0.95).mul(ambientL.mul(1.1).add(sunC.mul(max(dot(N, L), 0).mul(0.85).add(0.05))));
      col.assign(mix(col, foamLit, foamAmt.mul(0.85)));

      // rain dimples roughen and dull the surface
      col.assign(mix(col, col.mul(0.85).add(ambientL.mul(0.03)), U.wetness.mul(0.5)));

      // ---- seen from below: a bright Snell's window straight up, dark total reflection elsewhere
      const below = faceDirection.lessThan(0);
      const snell = smoothstep(0.55, 0.75, NdV);
      const under = mix(vec3(SCATTER.r, SCATTER.g, SCATTER.b).mul(ambientL).mul(0.35), U.fogColor.mul(0.9).add(sunC.mul(0.05)), snell);
      return vec4(select(below, under, col), 1);
    })() as unknown as Node<'vec4'>;
  }

  // ------------------------------------------------------------------ API

  heightAt(x: number, z: number) {
    return this.waves.heightAt(x, z);
  }

  sample(x: number, z: number, out: OceanSample = { height: 0, normal: new THREE.Vector3() }) {
    out.height = this.waves.sample(x, z, out.normal);
    return out;
  }

  addWake(x: number, z: number, dirX: number, dirZ: number, speed: number, width: number) {
    this.wake.addWake(x, z, dirX, dirZ, speed, width);
  }

  addImpact(x: number, z: number, strength: number) {
    this.wake.addImpact(x, z, strength);
  }

  setSeabed(tex: THREE.Texture, minX: number, minZ: number, size: number, heightScale = 1, heightOffset = 0) {
    this.seabedNode.value = tex;
    this.seabedRect.value.set(minX, minZ, 1 / size, 1);
    this.seabedMap.value.set(heightScale, heightOffset);
  }

  // ------------------------------------------------------------------ loop

  fixed(dt: number) {
    const wd = U.windDir.value;
    this.waves.step(dt, Math.atan2(wd.y, wd.x), U.windSpeed.value, U.storm.value);
  }

  update(dt: number, alpha: number) {
    this.lastAlpha = alpha;
    if (this.host) this.rebuildGrid();
    const cam = this.camera;
    if (cam) {
      cam.getWorldPosition(_cam);
      this.waves.camX = _cam.x;
      this.waves.camZ = _cam.z;
      // snap the grid to half a metre so vertices near the camera do not swim over the waves
      this.origin.value.set(Math.round(_cam.x * 2) / 2, Math.round(_cam.z * 2) / 2);
      const h = this.waves.heightAt(_cam.x, _cam.z);
      U.underwater.value = _cam.y < h - 0.05 ? 1 : 0;
      this.wake.update(dt, _cam.x, _cam.z);
      this.wakeCenter.value.copy(this.wake.center);
    } else {
      this.wake.update(dt, 0, 0);
    }
    this.waves.upload((1 - this.lastAlpha) * FIXED);
    this.maxHeight.value = this.waves.maxHeight;
    const storm = U.storm.value;
    // foam appears on squeezed crests: rarely in a breeze, everywhere in a gale
    const e = Math.min(1, Math.max((U.windSpeed.value - 4) / 14, storm));
    this.foamLevel.value = 0.3 * e * e;
    this.detailStrength.value = 0.16 + 0.2 * e;
  }

  dispose() {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.material.dispose();
    this.detail.dispose();
    this.wake.texture.dispose();
  }
}

const _cam = new THREE.Vector3();
