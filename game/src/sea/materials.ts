/**
 * Node materials for the ships (TSL only). Shared per faction (and per class for the hull), so many ships cost no
 * extra shader compiles. Per-ship animation state (sail set, fill, brace, fallen masts, flag direction) is read from
 * each mesh's `userData` through `userData()` nodes — one material, many ships, each in its own pose.
 */
import * as THREE from 'three/webgpu';
import type { Node } from 'three/webgpu';
import {
  Fn, attribute, bumpMap, cameraPosition, clamp, cos, float, max, mix, normalLocal, normalize, positionLocal,
  positionWorld, pow, sin, smoothstep, step, texture, time, uniform, userData, uv, vec2, vec3,
} from 'three/tsl';
import type { Faction } from '../core/types';
import type { ShipClass } from '../story/data';
import { LIVERIES } from './design';
import { bandTexture, flagTexture, plankTextures, sailTexture } from './textures';
import type { HullShape } from './hull';

type F = Node<'float'>;
type V3 = Node<'vec3'>;
/** Per-object uniforms read from the mesh's userData (typed for TSL). */
const uF = (k: keyof RigPose) => userData(k, 'float') as unknown as F;
const uV3 = (k: keyof RigPose) => userData(k, 'vec3') as unknown as V3;

/** Global ship lighting inputs, updated once per frame by the Naval system from the environment. */
export const shipLight = {
  sunDir: uniform(new THREE.Vector3(0.3, 0.8, 0.5)),
  sunColor: uniform(new THREE.Color(1, 0.95, 0.85)),
  /** 0 by day .. 1 at night: lanterns and stern windows glow. */
  night: uniform(0),
};

/** The per-ship pose fields every ship mesh carries in userData (one shared object per ship). */
export interface RigPose {
  /** 0..3 continuous: how many tiers of sail are set. */
  sailSet: number;
  /** Wind fill of the square sails (-0.4 aback .. 1 full). */
  fillSq: number;
  /** Fill of the fore-and-aft sails, signed by the tack (-1 .. 1). */
  fillFa: number;
  /** Flapping when luffing / in irons (0..1). */
  luff: number;
  /** Yard brace angle (rad). */
  brace: number;
  /** Boom / gaff swing (rad). */
  boom: number;
  /** Fall angle of masts 1..3 (rad). */
  fall: THREE.Vector3;
  /** Flag direction in ship space (yaw, rad). */
  flagYaw: number;
  /** Wind strength 0..1 for flags. */
  wind: number;
  /** 1 = the flags are struck for a white flag (surrender). */
  white: number;
}

export const newPose = (): RigPose => ({ sailSet: 3, fillSq: 1, fillFa: 1, luff: 0, brace: 0, boom: 0, fall: new THREE.Vector3(), flagYaw: Math.PI, wind: 0.6, white: 0 });

/** Rotate a ship-space point / normal by the rig pose: yards brace, booms swing, masts fall. */
function rigTransform(p: V3, n: V3) {
  const rig = attribute('rig', 'vec4');
  const mast = rig.x, kind = rig.y, mz = rig.z, foot = rig.w;
  const brace = uF('brace'), boom = uF('boom'), fall = uV3('fall');
  const isBrace = step(0.5, kind).mul(step(kind, 1.5));
  const isBoom = step(1.5, kind);
  const a = brace.mul(isBrace).add(boom.mul(isBoom));
  const ca = cos(a), sa = sin(a);
  const qz = p.z.sub(mz);
  const x1 = p.x.mul(ca).add(qz.mul(sa));
  const z1 = p.x.mul(sa).negate().add(qz.mul(ca)).add(mz);
  const nx1 = n.x.mul(ca).add(n.z.mul(sa));
  const nz1 = n.x.mul(sa).negate().add(n.z.mul(ca));
  const m1 = step(0.5, mast).mul(step(mast, 1.5)), m2 = step(1.5, mast).mul(step(mast, 2.5)), m3 = step(2.5, mast);
  const f = fall.x.mul(m1).add(fall.y.mul(m2)).add(fall.z.mul(m3));
  const cf = cos(f), sf = sin(f);
  const dy = p.y.sub(foot);
  const x2 = x1.mul(cf).sub(dy.mul(sf));
  const y2 = foot.add(x1.mul(sf)).add(dy.mul(cf));
  const nx2 = nx1.mul(cf).sub(n.y.mul(sf));
  const ny2 = nx1.mul(sf).add(n.y.mul(cf));
  return { p: vec3(x2, y2, z1), n: vec3(nx2, ny2, nz1) };
}

const woodCache = new Map<Faction, THREE.MeshStandardNodeMaterial>();

/** Everything wooden, painted, iron, brass and rope on a ship: tint by vertex colour, surface by the `surf` attribute. */
export function woodMaterial(f: Faction) {
  let m = woodCache.get(f);
  if (m) return m;
  const { color: woodTex, height } = plankTextures();
  m = new THREE.MeshStandardNodeMaterial();
  const surf = attribute('surf', 'vec3');
  const grain = surf.z;
  const wood = texture(woodTex, uv()).rgb.mul(1.55);
  m.colorNode = attribute('color', 'vec3').mul(mix(vec3(1), wood, grain));
  m.roughnessNode = surf.x;
  m.metalnessNode = surf.y;
  m.normalNode = bumpMap(texture(height, uv()).r.mul(grain), float(0.6));
  m.positionNode = Fn(() => {
    const r = rigTransform(positionLocal, normalLocal);
    normalLocal.assign(r.n);
    return r.p;
  })();
  woodCache.set(f, m);
  return m;
}

const hullCache = new Map<string, THREE.MeshStandardNodeMaterial>();

/**
 * The outer planking: paint bands by depth below the sheer (from a 1D band texture), antifouling / copper below the
 * waterline, wet grime at the waterline, and charring + holes from the per-vertex `damage` attribute.
 */
export function hullMaterial(cls: ShipClass, f: Faction, shape: HullShape) {
  const key = `${cls}:${f}`;
  let m = hullCache.get(key);
  if (m) return m;
  const lv = LIVERIES[f];
  const d = shape.d;
  const range = shape.sheerMid + shape.D;
  const bands: { from: number; to: number; color: THREE.Color; metal?: number }[] = [];
  bands.push({ from: 0, to: 0.13, color: lv.trim, metal: f === 'navy' ? 1 : 0 });
  const rowsDepth = d.gunRows.map((y) => shape.sheerMid - y);
  rowsDepth.forEach((dep, i) => {
    bands.push({ from: dep - 0.55, to: dep + 0.48, color: lv.ports });
    bands.push({ from: dep + 0.48, to: dep + 0.82, color: lv.wale });
    if (f === 'navy' && i === 0) bands.push({ from: dep - 0.7, to: dep - 0.6, color: lv.trim, metal: 1 });
  });
  const lowest = Math.max(...rowsDepth) + 0.82;
  bands.push({ from: 0.13, to: Math.min(...rowsDepth) - 0.55, color: lv.upper });
  bands.push({ from: lowest, to: range + 1, color: lv.lower });
  // Fill gaps between rows with the upper colour.
  bands.push({ from: 0, to: range + 1, color: lv.upper });
  const bandTex = bandTexture(bands, range);
  const { color: woodTex, height } = plankTextures();
  const band = attribute('band', 'vec2');
  const y = band.x;
  const depthBelowSheer = band.y;
  const paint = texture(bandTex, vec2(0.5, clamp(depthBelowSheer.div(range), 0, 1)));
  const wood = texture(woodTex, uv()).rgb.mul(1.55);
  const seams = texture(height, uv()).r;
  const dmg = attribute('damage', 'float');
  m = new THREE.MeshStandardNodeMaterial();
  const colorFn = Fn(() => {
    const base = paint.rgb.mul(mix(vec3(1), wood, float(lv.grain))).mul(mix(float(0.6), float(1), seams)).toVar();
    // Waterline: wobbly edge between topside paint and the bottom.
    const wob = sin(positionLocal.z.mul(1.7)).mul(0.04).add(sin(positionLocal.z.mul(5.3)).mul(0.02));
    const below = smoothstep(0.16, 0.08, y.add(wob));
    base.assign(mix(base, vec3(lv.bottom.r, lv.bottom.g, lv.bottom.b).mul(mix(vec3(1), wood, float(0.35))), below));
    // Wet, grimy band just above the water.
    const wet = smoothstep(0.9, 0.1, y).mul(smoothstep(-0.2, 0.1, y));
    base.assign(base.mul(mix(float(1), float(0.62), wet)).add(vec3(0.0, 0.012, 0.006).mul(wet)));
    // Char and holes.
    const char = smoothstep(0.05, 0.55, dmg);
    base.assign(mix(base, vec3(0.025, 0.02, 0.018), char));
    base.assign(mix(base, vec3(0.004, 0.003, 0.003), smoothstep(0.75, 0.95, dmg)));
    return base;
  });
  m.colorNode = colorFn();
  const below = smoothstep(0.16, 0.08, y);
  const metal = max(paint.a, below.mul(lv.bottomMetal));
  m.metalnessNode = metal.mul(float(1).sub(smoothstep(0.1, 0.5, dmg)));
  m.roughnessNode = mix(mix(float(0.62 + (1 - lv.grain) * -0.08 + 0.12 * lv.grain), float(0.4), metal), float(0.95), smoothstep(0.05, 0.5, dmg));
  m.normalNode = bumpMap(seams, float(0.9));
  hullCache.set(key, m);
  return m;
}

const sailCache = new Map<Faction, THREE.MeshStandardNodeMaterial>();

/**
 * Sails: each vertex carries its furled position (`furl`), its full-belly offset (`billow`, at fill 1) and the belly
 * normal (`bnrm`). The shader blends furled -> set by the ship's sail level (per sail tier), fills with the wind,
 * flutters when luffing, then applies the rig pose. Sunlight glows through the canvas when backlit.
 */
export function sailMaterial(f: Faction) {
  let m = sailCache.get(f);
  if (m) return m;
  const tex = sailTexture(f);
  m = new THREE.MeshStandardNodeMaterial({ side: THREE.DoubleSide });
  m.alphaTest = 0.5;
  const info = attribute('sailInfo', 'vec2');
  const tier = info.x, kind = info.y;
  m.positionNode = Fn(() => {
    const sailSet = uF('sailSet');
    const s0 = clamp(sailSet.sub(tier.sub(1)), 0, 1);
    const s = s0.mul(s0).mul(float(3).sub(s0.mul(2)));
    const fill = mix(uF('fillSq'), uF('fillFa'), kind);
    const luff = uF('luff');
    const bil = attribute('billow', 'vec3');
    const uvs = uv();
    const breathe = float(1).add(sin(time.mul(1.7).add(uvs.y.mul(2.0)).add(uvs.x)).mul(0.05));
    const flutter = sin(time.mul(11).add(uvs.x.mul(9)).add(uvs.y.mul(6))).mul(luff).mul(0.5);
    const amount = fill.mul(breathe).add(flutter).mul(s);
    const p = mix(attribute('furl', 'vec3'), positionLocal, s).add(bil.mul(amount));
    const n = normalize(mix(normalLocal, attribute('bnrm', 'vec3'), clamp(amount, -1, 1)));
    const r = rigTransform(p, n);
    normalLocal.assign(r.n);
    return r.p;
  })();
  const t = texture(tex, uv());
  m.colorNode = t.rgb;
  m.opacityNode = t.a;
  m.roughnessNode = float(0.88);
  // Light through the canvas when the sun is behind it.
  const view = normalize(positionWorld.sub(cameraPosition));
  const back = pow(max(view.dot(shipLight.sunDir), 0), 3).mul(f === 'pirate' ? 0.25 : 0.55);
  m.emissiveNode = t.rgb.mul(shipLight.sunColor).mul(back).mul(float(1).sub(shipLight.night));
  sailCache.set(f, m);
  return m;
}

const flagCache = new Map<Faction, THREE.MeshStandardNodeMaterial>();

/** Flags wave from the hoist (`pivot` attribute) and turn downwind by the ship's `flagYaw`. */
export function flagMaterial(f: Faction) {
  let m = flagCache.get(f);
  if (m) return m;
  const tex = flagTexture(f);
  m = new THREE.MeshStandardNodeMaterial({ side: THREE.DoubleSide });
  m.alphaTest = 0.5;
  m.positionNode = Fn(() => {
    const pivot = attribute('pivot', 'vec3');
    const q = positionLocal.sub(pivot).toVar();
    const u = uv().x;
    const wind = uF('wind');
    const len = q.z;
    const wave = sin(time.mul(float(7).add(wind.mul(5))).sub(u.mul(7)).add(uv().y.mul(1.3))).mul(u).mul(len.mul(0.12).add(0.05));
    const droop = len.mul(float(0.55).sub(wind.mul(0.5)));
    const x0 = q.x.add(wave);
    const y0 = q.y.sub(droop.mul(u));
    const z0 = q.z;
    const a = uF('flagYaw');
    const ca = cos(a), sa = sin(a);
    const x1 = x0.mul(ca).add(z0.mul(sa));
    const z1 = x0.mul(sa).negate().add(z0.mul(ca));
    return rigTransform(vec3(x1, y0, z1).add(pivot), normalLocal).p;
  })();
  const t = texture(tex, uv());
  const white = uF('white');
  m.colorNode = mix(t.rgb, vec3(0.9, 0.9, 0.86), white);
  m.opacityNode = max(t.a, white);
  m.roughnessNode = float(0.85);
  flagCache.set(f, m);
  return m;
}

const glowCache = new Map<Faction, THREE.MeshStandardNodeMaterial>();

/** Lantern glass and stern windows: dim glass by day, warm glow (through bloom) at night. */
export function glowMaterial(f: Faction) {
  let m = glowCache.get(f);
  if (m) return m;
  const c = LIVERIES[f].glow;
  m = new THREE.MeshStandardNodeMaterial();
  m.colorNode = vec3(0.08, 0.07, 0.05);
  m.roughnessNode = float(0.15);
  const flicker = sin(time.mul(13)).mul(0.04).add(sin(time.mul(7.3)).mul(0.05)).add(1);
  m.emissiveNode = vec3(c.r, c.g, c.b).mul(shipLight.night.mul(3.2).add(0.35)).mul(flicker);
  glowCache.set(f, m);
  return m;
}

let cannonMat: THREE.MeshStandardNodeMaterial | null = null;
/** Cast-iron guns (instanced). */
export function cannonMaterial() {
  if (cannonMat) return cannonMat;
  cannonMat = new THREE.MeshStandardNodeMaterial({ color: 0x1b1c1e, roughness: 0.42, metalness: 0.75 });
  cannonMat.colorNode = attribute('color', 'vec3');
  return cannonMat;
}

/** Update the shared lighting uniforms from the environment (call once per frame). */
export function updateShipLighting(sunDir: THREE.Vector3, sunColor: THREE.Color, daylight: number) {
  shipLight.sunDir.value.copy(sunDir);
  shipLight.sunColor.value.copy(sunColor);
  shipLight.night.value = THREE.MathUtils.clamp(1 - daylight * 2.5, 0, 1);
}

