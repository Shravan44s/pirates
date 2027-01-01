/**
 * The sky dome: three's SkyMesh (Preetham scattering + volumetric cloud slab) wrapped in a TSL node that adds what a
 * game needs around it: twilight after the sun has set, a moonlit night sky with stars and a moon, storm darkening,
 * lightning, and fog that swallows the horizon. A twin mesh in a private scene renders the same sky into the PMREM
 * environment map (image-based light for every PBR material, reflections for the sea, fog colour).
 */
import * as THREE from 'three/webgpu';
import { SkyMesh } from 'three/addons/objects/SkyMesh.js';
import {
  Fn, If, abs, acos, cameraPosition, clamp, cross, dot, exp, float, floor, fract, length, max, mix, normalize, positionWorld,
  pow, sin, smoothstep, time, uniform, vec2, vec3, vec4,
} from 'three/tsl';
import type { Node } from 'three/webgpu';
import { U } from './shared';

type V3 = Node<'vec3'>;
type F = Node<'float'>;

// cheap hashes (sin-free, same on every GPU)
const hash13 = (p: V3): F => {
  const q = fract(p.mul(0.1031)).toVar();
  q.addAssign(dot(q, q.zyx.add(31.32)));
  return fract(q.x.add(q.y).mul(q.z));
};
const hash33 = (p: V3): V3 => {
  const q = fract(p.mul(vec3(0.1031, 0.103, 0.0973))).toVar();
  q.addAssign(dot(q, q.yxz.add(33.33)));
  return fract(q.xxy.add(q.yxx).mul(q.zyx));
};

export class Sky {
  readonly mesh: SkyMesh;
  /** Private scene holding the twin dome, rendered into the environment map. */
  readonly envScene = new THREE.Scene();
  /** Brightness of the Preetham sky (it is in its own units; this maps it onto our sun intensity). */
  readonly gain = uniform(0.11);
  /** 0 day .. 1 night: stars, moon. */
  readonly night = uniform(0);
  /** Post-sunset glow strength and its colour. */
  readonly twilight = uniform(0);
  readonly sunTrue = uniform(new THREE.Vector3(0, 1, 0));
  readonly moonDir = uniform(new THREE.Vector3(0, 1, 0));
  /** 0 clear .. 1 heavy overcast (greys and darkens the dome). */
  readonly overcast = uniform(0);
  /** How much of the dome near the horizon disappears into the fog colour. */
  readonly fogHorizon = uniform(0.05);
  /** 1 while rendering the environment map: below the horizon becomes sea instead of fog. */
  readonly envPass = uniform(0);

  constructor() {
    this.mesh = new SkyMesh();
    this.mesh.name = 'sky';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -10;
    // The dome is drawn at the far plane whatever its size, but it is re-centred on the camera before the camera moves
    // each frame: a 1 m box lets a fast camera (a ship at speed, a cinematic cut) slip outside it and the sky goes black.
    this.mesh.scale.setScalar(2000);
    const s = this.mesh;
    s.rayleigh.value = 1.6;
    s.mieCoefficient.value = 0.004;
    s.mieDirectionalG.value = 0.82;
    s.cloudScale.value = 0.00022;
    s.cloudSpeed.value = 0.00003;
    s.cloudElevation.value = 0.55;
    const mat = s.material as THREE.NodeMaterial;
    mat.colorNode = this.buildNode(s);
    const twin = new THREE.Mesh(s.geometry, mat);
    twin.frustumCulled = false;
    this.envScene.add(twin);
  }

  private buildNode(s: SkyMesh): Node<'vec4'> {
    const skyNode = s.skyNode as unknown as Node<'vec4'>;
    const noiseTex = (s.skyNode as unknown as { _noiseTexture: { sample: (uv: Node<'vec2'>) => { level: (l: F) => Node<'vec4'> } } })._noiseTexture;
    const { gain, night, twilight, sunTrue, moonDir, overcast, fogHorizon, envPass } = this;
    const cloudScale = s.cloudScale, cloudSpeed = s.cloudSpeed, cloudElevation = s.cloudElevation, cloudCoverage = s.cloudCoverage;

    return Fn(() => {
      const dir = normalize(positionWorld.sub(cameraPosition)).toVar();
      const up = max(dir.y, 0).toVar();
      const col = skyNode.rgb.mul(gain).toVar();

      // rough copy of the cloud slab's macro shape, to hide stars and moon behind clouds
      const elev = mix(1.0, 0.1, cloudElevation);
      const shell = float(2).div(dir.y.mul(dir.y).add(0.015).sqrt().add(dir.y));
      const drift = vec2(time.mul(cloudSpeed));
      const cuv = dir.xz.mul(shell.div(elev)).mul(cloudScale).add(drift).mul(600).toVar();
      const n1 = noiseTex.sample(cuv.div(32)).level(float(2)).r;
      const cuv2 = vec2(cuv.x.mul(0.8).add(cuv.y.mul(0.6)), cuv.y.mul(0.8).sub(cuv.x.mul(0.6))).mul(2.08).add(time.mul(cloudSpeed).mul(200));
      const n2 = noiseTex.sample(cuv2.div(32)).level(float(3)).r;
      const macro = n1.mul(0.55).add(n2.mul(0.275)).mul(0.72).add(0.5);
      const cloudMask = smoothstep(float(1).sub(cloudCoverage).sub(0.1), float(1).sub(cloudCoverage).add(0.2), macro.add(0.2)).mul(smoothstep(0, 0.05, dir.y));
      const clearSky = float(1).sub(cloudMask).toVar();

      // twilight: the sun is down but still lights the upper air; orange band towards it, violet-blue above
      If(twilight.greaterThan(0.001), () => {
        const sunAz = normalize(vec3(sunTrue.x, 0, sunTrue.z));
        const toward = dot(normalize(vec3(dir.x, 0, dir.z)), sunAz).mul(0.5).add(0.5);
        const band = exp(up.mul(-7)).mul(pow(toward, 2.5));
        const glow = vec3(1.0, 0.36, 0.12).mul(band.mul(0.9)).add(vec3(0.18, 0.16, 0.42).mul(exp(up.mul(-2.5)).mul(0.35))).add(vec3(0.05, 0.08, 0.2).mul(0.25));
        col.addAssign(glow.mul(twilight).mul(mix(1, 0.35, cloudMask)));
      });

      // night: moonlit blue, stars, the moon
      If(night.greaterThan(0.001), () => {
        const base = mix(vec3(0.012, 0.02, 0.045), vec3(0.002, 0.004, 0.012), pow(up, 0.5));
        col.addAssign(base.mul(night));
        const p = dir.mul(170);
        const cell = floor(p);
        const h = hash33(cell);
        const d = length(fract(p).sub(h.mul(0.6).add(0.2)));
        const mag = pow(hash13(cell.add(17.3)), 22).mul(14).add(pow(hash13(cell.add(3.1)), 6).mul(0.5));
        const twinkle = sin(time.mul(h.y.mul(4).add(2)).add(h.x.mul(40))).mul(0.35).add(0.75);
        const starCol = mix(vec3(0.75, 0.82, 1.0), vec3(1.0, 0.85, 0.65), h.z);
        const stars = starCol.mul(smoothstep(0.16, 0.0, d).mul(mag).mul(twinkle)).mul(smoothstep(0.0, 0.25, dir.y));
        // a faint milky band across the sky
        const band = exp(pow(dot(dir, normalize(vec3(0.3, 0.55, -0.78))), 2).mul(-22));
        const dust = hash13(floor(dir.mul(420))).mul(0.6).add(0.4);
        const milky = vec3(0.025, 0.03, 0.045).mul(band.mul(dust)).mul(smoothstep(0.0, 0.3, dir.y));
        col.addAssign(stars.add(milky).mul(night).mul(clearSky).mul(float(1).sub(overcast)));

        const c = dot(dir, moonDir);
        const ang = acos(clamp(c, -1, 1));
        const r = ang.div(0.0125);
        const mu = normalize(cross(moonDir, vec3(0, 1, 0.001)));
        const mv = cross(mu, moonDir);
        const muv = vec2(dot(dir, mu), dot(dir, mv)).div(0.0125);
        const maria = hash13(floor(vec3(muv.mul(3.5), 1))).mul(0.25).add(hash13(floor(vec3(muv.mul(9), 2))).mul(0.12));
        const limb = pow(clamp(float(1).sub(r.mul(r)), 0, 1), 0.25);
        const disc = smoothstep(1.0, 0.9, r).mul(float(0.82).sub(maria)).mul(limb.mul(0.4).add(0.6));
        const glow = exp(r.mul(-0.22)).mul(0.05).add(exp(r.mul(-1.2)).mul(0.12));
        const moon = vec3(0.95, 0.96, 1.0).mul(disc.mul(5).add(glow)).mul(mix(clearSky, 1, 0.25)).mul(smoothstep(-0.02, 0.03, dir.y));
        col.addAssign(moon.mul(night).mul(float(1).sub(overcast.mul(0.8))));
      });

      // overcast and storms: grey, flatten and darken the dome
      const lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col.assign(mix(col, vec3(lum).mul(vec3(0.92, 0.96, 1.05)), overcast.mul(0.55)).mul(float(1).sub(overcast.mul(0.3)).sub(U.storm.mul(0.4))));
      // lightning lights the cloud deck from inside
      col.addAssign(vec3(0.75, 0.8, 1.0).mul(U.lightning.mul(mix(0.6, 2.5, cloudMask)).mul(smoothstep(-0.05, 0.2, dir.y))));

      // fog at the horizon; below it, fog in the view and sea in the environment map
      // in thick fog (visibility of a few hundred metres) the whole dome is lost in it, a little brighter overhead
      const thick = smoothstep(0.0015, 0.0045, U.fogDensity).mul(float(0.97).sub(up.mul(0.25)));
      const fogK = max(clamp(fogHorizon.mul(exp(up.mul(-9).div(max(fogHorizon, 0.05)))), 0, 1), thick);
      col.assign(mix(col, U.fogColor, fogK));
      If(dir.y.lessThan(0), () => {
        const sea = vec3(0.004, 0.03, 0.05).mul(U.ambient).add(U.fogColor.mul(0.15));
        const below = mix(U.fogColor, sea, smoothstep(0.0, 0.25, abs(dir.y)).mul(envPass));
        col.assign(mix(col, below, smoothstep(0, -0.02, dir.y)));
      });
      return vec4(col, 1);
    })() as unknown as Node<'vec4'>;
  }
}
