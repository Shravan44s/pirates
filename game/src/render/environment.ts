/**
 * Sky, sun and moon, time of day, weather, wind, fog and shadows. Implements EnvironmentAPI.
 *   new Environment(scene, engine?)   engine (or anything with camera, renderer, quality) enables the PMREM
 *   environment map, cascaded shadows sized by quality, and exposure control. Without it: hemisphere light only.
 * Keeps the shared TSL uniforms in render/shared.ts up to date (env.uniforms), which the sea, particles and post read.
 */
import * as THREE from 'three/webgpu';
import { CSMShadowNode } from 'three/addons/csm/CSMShadowNode.js';
import { Fn, cameraPosition, exp, float, fog, length, max, mix, normalize, pmremTexture, positionWorld, select, smoothstep, vec3 } from 'three/tsl';
import type { Node } from 'three/webgpu';
import { clamp, damp, lerp, noise2, smooth, smoothstep as smoothstepN } from '../core/math';
import type { EnvironmentAPI, Quality, Tickable, Weather } from '../core/types';
import { Lightning } from './lightning';
import { Rain } from './rain';
import { U, envUniforms, shared } from './shared';
import { Sky } from './sky';

export interface EnvironmentHost {
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGPURenderer;
  quality: Quality;
}

interface WeatherParams {
  cover: number; density: number; vis: number; rain: number; storm: number;
  windLo: number; windHi: number; sunDim: number; overcast: number; fogHorizon: number;
}

const WEATHER: Record<Weather, WeatherParams> = {
  clear: { cover: 0.32, density: 0.45, vis: 9000, rain: 0, storm: 0, windLo: 5, windHi: 9, sunDim: 1, overcast: 0, fogHorizon: 0.05 },
  cloudy: { cover: 0.68, density: 0.62, vis: 5000, rain: 0, storm: 0.15, windLo: 7, windHi: 11, sunDim: 0.45, overcast: 0.35, fogHorizon: 0.12 },
  fog: { cover: 0.6, density: 0.5, vis: 220, rain: 0, storm: 0.05, windLo: 2, windHi: 4.5, sunDim: 0.3, overcast: 0.55, fogHorizon: 1 },
  rain: { cover: 0.9, density: 0.8, vis: 1100, rain: 0.65, storm: 0.5, windLo: 10, windHi: 14, sunDim: 0.15, overcast: 0.75, fogHorizon: 0.45 },
  storm: { cover: 1, density: 1, vis: 520, rain: 1, storm: 1, windLo: 15, windHi: 20, sunDim: 0.05, overcast: 0.95, fogHorizon: 0.7 },
};
const KEYS = Object.keys(WEATHER.clear) as (keyof WeatherParams)[];

/** Sun light by elevation (degrees): linear colour and intensity. */
const SUN_KEYS: [number, number, number, number, number][] = [
  [-3, 1, 0.3, 0.06, 0], [0, 1, 0.36, 0.1, 0.9], [2, 1, 0.46, 0.18, 1.9], [5, 1, 0.56, 0.28, 2.9], [10, 1, 0.7, 0.45, 3.8],
  [20, 1, 0.83, 0.64, 4.6], [40, 1, 0.92, 0.82, 5.1], [90, 1, 0.96, 0.9, 5.4],
];
/**
 * Sky light (ambient) by sun elevation: linear colour times strength. Low suns keep a strong, slightly warm sky fill:
 * the eye (and a film camera) opens up the shade at golden hour, so a beach in the shadow of a hill reads as warm and
 * rich, not charcoal.
 */
const AMB_KEYS: [number, number, number, number][] = [
  [-18, 0.014, 0.02, 0.042], [-8, 0.024, 0.032, 0.066], [-3, 0.09, 0.085, 0.14], [0, 0.26, 0.21, 0.26], [4, 0.42, 0.38, 0.44],
  [12, 0.5, 0.52, 0.64], [30, 0.52, 0.6, 0.78], [90, 0.52, 0.63, 0.84],
];
/** How much brighter the light from the environment map is by sun elevation (the PMREM sky alone reads dim at low sun). */
const ENV_KEYS: [number, number][] = [[-18, 1.3], [-4, 1.5], [2, 2.7], [8, 2.6], [20, 1.9], [45, 1.4], [90, 1.3]];
/** Tone-mapping exposure by sun elevation: golden hour is opened up a little, like a camera would. */
const EXPO_KEYS: [number, number][] = [[-6, 1], [0, 1.18], [6, 1.24], [15, 1.14], [35, 1.03], [90, 1]];

const interp = <T extends number[]>(keys: T[], x: number, out: number[]) => {
  let i = 0;
  while (i < keys.length - 2 && x > keys[i + 1][0]) i++;
  const a = keys[i], b = keys[i + 1];
  const t = clamp((x - a[0]) / (b[0] - a[0]), 0, 1);
  for (let k = 1; k < a.length; k++) out[k - 1] = lerp(a[k], b[k], t);
  return out;
};

export class Environment implements EnvironmentAPI, Tickable {
  timeOfDay = 10;
  timeScale = 0;
  weather: Weather = 'clear';
  readonly windDir = new THREE.Vector2(0.8, 0.6).normalize();
  windSpeed = 7;
  readonly sunDir = new THREE.Vector3();
  daylight = 1;
  storminess = 0;
  readonly sun = new THREE.DirectionalLight(0xffffff, 4);
  readonly hemi = new THREE.HemisphereLight(0xbcd8ff, 0x20303a, 0.35);
  readonly sky = new Sky();
  readonly rain: Rain;
  readonly lightning: Lightning;
  readonly uniforms = envUniforms;
  onLightning?: (distance: number) => void;
  /** Tone mapping exposure the environment asks for (applied to the renderer when there is one). */
  exposure = 1;

  private readonly scene: THREE.Scene;
  private readonly host: EnvironmentHost | null;
  private readonly cur: WeatherParams = { ...WEATHER.clear };
  private from: WeatherParams = { ...WEATHER.clear };
  private to: WeatherParams = { ...WEATHER.clear };
  private blend = 1;
  private blendRate = 1;
  /** Real direction of the sun (the light switches to the moon at night). */
  private readonly trueSun = new THREE.Vector3();
  private readonly moon = new THREE.Vector3();
  private clock = 0;
  private windAngle = Math.atan2(0.6, 0.8);
  private pmrem: THREE.PMREMGenerator | null = null;
  private envTarget: THREE.CubeRenderTarget | null = null;
  private envTimer = 0;
  private envDirty = true;
  private csm: CSMShadowNode | null = null;
  private shadowKey = '';
  private readonly tmp: number[] = [0, 0, 0, 0];

  constructor(scene: THREE.Scene, host?: EnvironmentHost) {
    this.scene = scene;
    this.host = host ?? null;
    this.rain = new Rain(host ? Math.round(4000 + 8000 * host.quality.density) : 6000);
    this.lightning = new Lightning();
    scene.add(this.sky.mesh, this.sun, this.sun.target, this.hemi, this.rain.mesh, this.lightning.mesh);
    this.sun.castShadow = true;
    this.installFog();
    if (host) {
      this.pmrem = new THREE.PMREMGenerator(host.renderer);
      this.configureShadows();
    } else {
      this.sun.shadow.mapSize.set(2048, 2048);
      const c = this.sun.shadow.camera;
      c.left = c.bottom = -60; c.right = c.top = 60; c.near = 1; c.far = 600;
    }
    this.setTimeOfDay(this.timeOfDay);
    this.apply(0);
    if (this.pmrem) this.refreshEnvMap();
  }

  // ------------------------------------------------------------------ API

  setTimeOfDay(h: number) {
    const next = ((h % 24) + 24) % 24;
    // a jump (not the clock ticking) re-renders the environment map on the next frame
    if (Math.abs(next - this.timeOfDay) > 0.2) this.envTimer = Infinity;
    this.timeOfDay = next;
    const a = ((this.timeOfDay - 6) / 12) * Math.PI; // 0 at sunrise, PI at sunset
    // the sun climbs to about 70 degrees, passing to the south
    this.trueSun.set(Math.cos(a), Math.sin(a) * 0.94, -0.34).normalize();
    // a full moon rides opposite the sun, a little higher so nights always have one
    this.moon.set(-this.trueSun.x * 0.9, Math.max(-this.trueSun.y, -0.2) * 0.85 + 0.18, 0.42).normalize();
    this.envDirty = true;
  }

  setWeather(w: Weather, transitionSeconds = 20) {
    this.weather = w;
    this.from = { ...this.cur };
    this.to = { ...WEATHER[w] };
    this.blend = transitionSeconds <= 0 ? 1 : 0;
    this.blendRate = transitionSeconds <= 0 ? 1 : 1 / transitionSeconds;
    if (transitionSeconds <= 0) {
      Object.assign(this.cur, this.to);
      this.windSpeed = (this.to.windLo + this.to.windHi) / 2;
      this.envTimer = Infinity;
    }
    this.envDirty = true;
  }

  // ------------------------------------------------------------------ setup

  /** Distance fog coloured by the blurred sky at the horizon in each view direction, so distant sea melts into it. */
  private installFog() {
    const envMap = () => shared.envMap;
    const build = () => {
      const factor = Fn(() => {
        const d = length(positionWorld.sub(cameraPosition));
        const k = d.mul(U.fogDensity);
        const f = float(1).sub(exp(k.mul(k).mul(-3)));
        const edge = smoothstep(U.viewDistance.mul(0.55), U.viewDistance.mul(0.97), d);
        const under = float(1).sub(exp(d.mul(-0.045)));
        return select(U.underwater.greaterThan(0.5), under, max(f, edge));
      })() as unknown as Node<'float'>;
      const color = Fn(() => {
        const dir = normalize(positionWorld.sub(cameraPosition));
        const map = envMap();
        const sky = (map ? pmremTexture(map, normalize(vec3(dir.x, 0.035, dir.z)), float(0.45)) : U.fogColor) as unknown as Node<'vec3'>;
        const air = mix(sky, U.fogColor, smoothstep(0.0008, 0.004, U.fogDensity));
        const water = vec3(0.006, 0.05, 0.065).mul(U.ambient.mul(2).add(U.sunColor.mul(0.05)));
        const flash = vec3(0.7, 0.75, 0.9).mul(U.lightning.mul(0.5));
        return select(U.underwater.greaterThan(0.5), water, air.add(flash));
      })() as unknown as Node<'vec3'>;
      this.scene.fogNode = fog(color, factor);
    };
    build();
    shared.envListeners.push(build);
  }

  private configureShadows() {
    const q = this.host!.quality;
    const key = `${q.shadowMapSize}:${q.shadowCascades}:${q.shadowDistance}`;
    if (key === this.shadowKey) return;
    this.shadowKey = key;
    const light = this.sun;
    if (this.csm) { this.csm.dispose(); this.csm = null; }
    const fresh = light.shadow.clone();
    light.shadow.dispose();
    light.shadow = fresh;
    light.shadow.mapSize.set(q.shadowMapSize, q.shadowMapSize);
    light.shadow.bias = -0.0004;
    light.shadow.normalBias = 0.04;
    const c = light.shadow.camera;
    c.near = 1;
    c.far = 1200;
    if (q.shadowCascades >= 2) {
      this.csm = new CSMShadowNode(light, { cascades: q.shadowCascades, maxFar: q.shadowDistance, mode: 'practical', lightMargin: 250 });
      this.csm.fade = true;
      light.shadow.shadowNode = this.csm;
    } else {
      const half = q.shadowDistance * 0.5;
      c.left = c.bottom = -half; c.right = c.top = half;
    }
    c.updateProjectionMatrix();
  }

  private refreshEnvMap() {
    if (!this.pmrem) return;
    const s = this.sky;
    const disc = s.mesh.showSunDisc.value;
    const flash = U.lightning.value;
    s.mesh.showSunDisc.value = 0;
    U.lightning.value = 0;
    s.envPass.value = 1;
    const first = !this.envTarget;
    this.envTarget = this.pmrem.fromScene(s.envScene, 0, 0.1, 100, { size: 256, renderTarget: this.envTarget }) as THREE.CubeRenderTarget;
    s.envPass.value = 0;
    U.lightning.value = flash;
    s.mesh.showSunDisc.value = disc;
    if (first) {
      shared.envMap = this.envTarget.texture;
      this.scene.environment = this.envTarget.texture;
      for (const f of shared.envListeners) f(this.envTarget.texture);
    }
    this.envDirty = false;
    this.envTimer = 0;
  }

  // ------------------------------------------------------------------ frame

  update(dt: number) {
    this.clock += dt;
    if (this.timeScale) this.setTimeOfDay(this.timeOfDay + dt * this.timeScale);
    if (this.blend < 1) {
      this.blend = Math.min(1, this.blend + dt * this.blendRate);
      const t = smooth(this.blend);
      for (const k of KEYS) this.cur[k] = lerp(this.from[k], this.to[k], t);
      this.envDirty = true;
    }
    this.apply(dt);
    if (this.host) {
      this.configureShadows();
      this.envTimer += dt;
      const interval = this.blend < 1 || this.timeScale > 0.02 ? 0.5 : 2.5;
      if (this.envTimer > interval && (this.envDirty || this.envTimer > 6)) this.refreshEnvMap();
    }
  }

  /** Everything that follows from time, weather and wind. */
  private apply(dt: number) {
    const w = this.cur;
    const t = this.clock;
    const host = this.host;

    // wind: slow drift in direction and gusty speed around the weather's range
    this.windAngle += dt * 0.004 * noise2(t * 0.01, 3.7);
    const gust = noise2(t * 0.07, 11.1) * 0.5 + 0.5;
    const target = lerp(w.windLo, w.windHi, gust);
    this.windSpeed = dt > 0 ? damp(this.windSpeed, target, 0.3, dt) : target;
    this.windDir.set(Math.cos(this.windAngle), Math.sin(this.windAngle));
    this.storminess = w.storm;

    const sunElev = Math.asin(this.trueSun.y) * (180 / Math.PI);
    const sunOn = smoothstepN(-3, 1, sunElev); // the light belongs to the sun above this, the moon below
    const moonOn = 1 - smoothstepN(-9, -3, sunElev);
    const useMoon = sunElev < -3;
    this.daylight = clamp(smoothstepN(-6, 30, sunElev), 0, 1);
    this.sunDir.copy(useMoon ? this.moon : this.trueSun);

    // direct light: sun colour by elevation, dimmed by cloud; moonlight is cool and dim
    const sc = interp(SUN_KEYS, sunElev, this.tmp);
    const cloudDim = lerp(1, w.sunDim, smoothstepN(0.3, 1, w.cover) * 0.6 + w.overcast * 0.4);
    const col = this.sun.color;
    if (useMoon) {
      col.setRGB(0.55, 0.68, 1.0);
      this.sun.intensity = 0.8 * moonOn * lerp(1, 0.45, w.overcast);
    } else {
      col.setRGB(sc[0], sc[1], sc[2]);
      this.sun.intensity = sc[3] * sunOn * cloudDim;
    }
    U.sunDir.value.copy(this.sunDir);
    U.sunColor.value.copy(col).multiplyScalar(this.sun.intensity);

    // sky light: by sun elevation, greyer and (in storms) darker under cloud
    const ac = interp(AMB_KEYS, sunElev, this.tmp);
    const amb = U.ambient.value.setRGB(ac[0], ac[1], ac[2]);
    const grey = (ac[0] + ac[1] + ac[2]) / 3;
    const ov = w.overcast;
    amb.setRGB(lerp(ac[0], grey * 0.95, ov * 0.7), lerp(ac[1], grey, ov * 0.7), lerp(ac[2], grey * 1.08, ov * 0.7));
    amb.multiplyScalar(lerp(1, 0.75, w.storm) * (1 + ov * 0.25));

    // fog colour for thick fog / rain (the clear-sky fog colour comes from the environment map instead)
    U.fogColor.value.copy(amb).multiplyScalar(1.35).lerp(_grey.setRGB(0.55, 0.6, 0.66).multiplyScalar(this.daylight * 0.9 + 0.03), 0.3).multiplyScalar(1 - 0.5 * w.storm);
    U.fogDensity.value = 1 / w.vis;
    U.wetness.value = dt > 0 ? damp(U.wetness.value, w.rain > 0.05 ? 1 : 0, w.rain > 0.05 ? 0.15 : 0.02, dt) : w.rain;
    U.windDir.value.copy(this.windDir);
    U.windSpeed.value = this.windSpeed;
    U.time.value = t;
    U.storm.value = w.storm;
    U.daylight.value = this.daylight;
    if (host) U.viewDistance.value = host.camera.far;

    // the dome
    const s = this.sky;
    const night = 1 - smoothstepN(-14, -4, sunElev);
    s.mesh.sunPosition.value.copy(useMoon ? this.moon : this.trueSun);
    s.mesh.showSunDisc.value = useMoon ? 0 : 1;
    s.gain.value = useMoon ? 0.11 * 0.012 * moonOn : 0.11;
    s.night.value = night;
    s.twilight.value = smoothstepN(-16, -1, sunElev) * (1 - smoothstepN(-1, 5, sunElev)) * 0.09;
    s.sunTrue.value.copy(this.trueSun);
    s.moonDir.value.copy(this.moon);
    s.overcast.value = ov;
    s.fogHorizon.value = w.fogHorizon;
    s.mesh.cloudCoverage.value = w.cover;
    s.mesh.cloudDensity.value = w.density;
    s.mesh.cloudSpeed.value = 0.00002 + this.windSpeed * 0.000004;
    s.mesh.mieCoefficient.value = lerp(0.004, 0.02, ov);

    // hemisphere fill: sky colour above, a warm sand / sea bounce below; lightning floods it
    this.hemi.color.copy(amb).multiplyScalar(1 / Math.max(0.05, Math.max(amb.r, amb.g, amb.b)));
    // at a low sun the light in the shade is warmed by the sunlit sand, rock and sky around it
    const warmth = smoothstepN(25, 4, sunElev) * sunOn * (1 - w.overcast);
    this.hemi.color.lerp(_grey.setRGB(1, 0.78, 0.58), warmth * 0.55);
    const bounce = this.daylight * (1 - w.storm * 0.6);
    this.hemi.groundColor.setRGB(lerp(0.06, 0.32, bounce), lerp(0.08, 0.22, bounce), lerp(0.1, 0.14, bounce));
    const flash = this.lightning.update(dt, w.storm, host?.camera ?? null, this.onLightning);
    U.lightning.value = flash;
    const envOn = !!this.envTarget;
    const hemiBase = (envOn ? 0.55 + warmth * 0.5 : 1.4) * Math.max(amb.r, amb.g, amb.b);
    this.hemi.intensity = hemiBase + flash * 4;
    this.scene.environmentIntensity = interp(ENV_KEYS, sunElev, this.tmp)[0] * lerp(1, 0.85, w.storm);

    this.rain.setAmount(w.rain);

    // exposure: nights brighter so they stay readable (clouded nights more so), storms a touch brighter too
    const golden = interp(EXPO_KEYS, sunElev, this.tmp)[0];
    this.exposure = golden * lerp(1, 2.5, night) * lerp(1, 1.25, w.storm * this.daylight) * lerp(1, 1.6, w.overcast * night);
    if (host) host.renderer.toneMappingExposure = this.exposure;

    // the light and the dome follow the camera
    if (host) {
      const cam = host.camera.position;
      s.mesh.position.copy(cam);
      if (this.csm) {
        this.sun.target.position.copy(cam);
        this.sun.position.copy(cam).addScaledVector(this.sunDir, 400);
      } else {
        // single map: centre it ahead of the camera and snap to texels so shadow edges do not crawl
        const q = host.quality;
        host.camera.getWorldDirection(_fwd);
        _fwd.y = 0;
        _fwd.normalize();
        const texel = q.shadowDistance / q.shadowMapSize;
        const cx = Math.round((cam.x + _fwd.x * q.shadowDistance * 0.35) / texel) * texel;
        const cz = Math.round((cam.z + _fwd.z * q.shadowDistance * 0.35) / texel) * texel;
        this.sun.target.position.set(cx, 0, cz);
        this.sun.position.set(cx, 0, cz).addScaledVector(this.sunDir, 400);
      }
    } else {
      this.sun.target.position.set(0, 0, 0);
      this.sun.position.copy(this.sunDir).multiplyScalar(300);
    }
  }

  dispose() {
    this.scene.remove(this.sky.mesh, this.sun, this.sun.target, this.hemi, this.rain.mesh, this.lightning.mesh);
    this.csm?.dispose();
    this.envTarget?.dispose();
    this.pmrem?.dispose();
    this.rain.dispose();
    this.lightning.dispose();
    this.sky.mesh.dispose();
    if (this.scene.environment === shared.envMap) this.scene.environment = null;
    shared.envMap = null;
    this.scene.fogNode = null;
  }
}

const _fwd = new THREE.Vector3();
const _grey = new THREE.Color();
