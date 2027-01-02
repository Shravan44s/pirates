/**
 * Terrain splat material (TSL). Per-vertex weights (attribute `splat` = grass, rock, dirt, heat; sand is the rest) are
 * sharpened with the textures' height channels so layers interlock like real ground instead of cross-fading.
 * Sand / grass / dirt are projected from above; rock is triplanar so cliffs don't smear. Macro noise breaks tiling.
 * Wet sand darkens and turns glossy near the waterline. Volcanic ground glows where `heat` is set.
 */
import * as THREE from 'three/webgpu';
import {
  abs, attribute, cameraViewMatrix, clamp, float, max, mix, normalWorldGeometry, normalize, positionWorld,
  smoothstep, sin, texture, time, vec2, vec3, vec4,
} from 'three/tsl';
import type { Biome, QualityTier } from '../core/types';
import { noiseTexture, texSet, type TexName } from './textures';

type N = THREE.Node<'float'>;
type V2 = THREE.Node<'vec2'>;
type V3 = THREE.Node<'vec3'>;
type V4 = THREE.Node<'vec4'>;

interface Look {
  sand: TexName; sandTint: [number, number, number];
  grass: TexName; grassTint: [number, number, number];
  grass2: TexName; grass2Tint: [number, number, number];
  rock: TexName; rockTint: [number, number, number];
  dirt: TexName; dirtTint: [number, number, number];
  lava?: boolean;
}

const LOOKS: Record<Biome, Look> = {
  tropical: { sand: 'sand', sandTint: [1.38, 1.2, 0.92], grass: 'grass', grassTint: [0.85, 1.12, 0.55], grass2: 'forest', grass2Tint: [0.8, 0.85, 0.7], rock: 'rock', rockTint: [0.95, 0.92, 0.88], dirt: 'mud', dirtTint: [3.0, 2.7, 2.35] },
  jungle: { sand: 'sand', sandTint: [1.3, 1.12, 0.84], grass: 'forest', grassTint: [0.75, 0.85, 0.6], grass2: 'grass', grass2Tint: [0.75, 0.95, 0.65], rock: 'rock', rockTint: [0.85, 0.9, 0.8], dirt: 'mud', dirtTint: [2.4, 2.1, 1.8] },
  mangrove: { sand: 'sand', sandTint: [0.82, 0.76, 0.62], grass: 'grass', grassTint: [0.8, 0.85, 0.55], grass2: 'mud', grass2Tint: [1.7, 1.6, 1.35], rock: 'rock', rockTint: [0.8, 0.8, 0.75], dirt: 'mud', dirtTint: [1.6, 1.5, 1.3] },
  volcanic: { sand: 'sand', sandTint: [0.2, 0.19, 0.19], grass: 'grass', grassTint: [0.7, 0.72, 0.5], grass2: 'forest', grass2Tint: [0.55, 0.5, 0.45], rock: 'basalt', rockTint: [1.7, 1.65, 1.6], dirt: 'basalt', dirtTint: [1.0, 0.9, 0.85], lava: true },
  fort: { sand: 'sand', sandTint: [1.3, 1.15, 0.9], grass: 'grass', grassTint: [0.85, 1.05, 0.6], grass2: 'forest', grass2Tint: [0.8, 0.85, 0.7], rock: 'rock', rockTint: [0.9, 0.9, 0.9], dirt: 'mud', dirtTint: [3.0, 2.75, 2.4] },
  reef: { sand: 'sand', sandTint: [1.45, 1.32, 1.08], grass: 'grass', grassTint: [0.85, 1.1, 0.6], grass2: 'forest', grass2Tint: [0.85, 0.85, 0.7], rock: 'rock', rockTint: [1.15, 1.1, 1.05], dirt: 'mud', dirtTint: [3.0, 2.75, 2.4] },
  storm: { sand: 'sand', sandTint: [0.72, 0.7, 0.66], grass: 'grass', grassTint: [0.65, 0.78, 0.6], grass2: 'forest', grass2Tint: [0.6, 0.65, 0.55], rock: 'basalt', rockTint: [2.4, 2.4, 2.45], dirt: 'mud', dirtTint: [1.9, 1.8, 1.7] },
};

const tint = (c: [number, number, number]) => vec3(c[0], c[1], c[2]);

/** Texture-space (GL) normal to a world-space offset for a projection whose u/v run along world axes a/b. */
const unpack = (n: V4) => n.xy.mul(2).sub(1);

export function terrainMaterial(biome: Biome, tier: QualityTier) {
  const look = LOOKS[biome];
  const hi = tier === 'high' || tier === 'ultra';
  const S = texSet(look.sand), G = texSet(look.grass), G2 = texSet(look.grass2), R = texSet(look.rock), D = texSet(look.dirt);
  const noise = noiseTexture();
  const mat = new THREE.MeshStandardNodeMaterial();
  mat.name = `terrain-${biome}`;

  const splat = attribute<'vec4'>('splat', 'vec4');
  const wp = positionWorld;
  const xz = wp.xz;
  const Ng = normalWorldGeometry;

  // Plain node graph (no Fn): the builder caches any node used more than once, so shared samples are read once.
  {
    const macro = texture(noise, xz.mul(1 / 210));
    const meso = texture(noise, xz.mul(1 / 47));
    // Two scales of each ground texture, blended by slow noise, so no repeat reads from the air.
    const rot = (p: V2, s: number) => vec2(p.x.mul(0.8).sub(p.y.mul(0.6)), p.x.mul(0.6).add(p.y.mul(0.8))).mul(s);
    const two = (set: { d: THREE.Texture; n: THREE.Texture }, s1: number, s2: number, k: N) => {
      const uvA = xz.mul(s1);
      const dA = texture(set.d, uvA), nA = texture(set.n, uvA);
      if (!hi) return { d: dA, n: nA };
      const uvB = rot(xz, s2);
      const dB = texture(set.d, uvB), nB = texture(set.n, uvB);
      return { d: mix(dA, dB, k), n: mix(nA, nB, k) };
    };
    const kMix = smoothstep(0.35, 0.65, meso.g);
    const sand = two(S, 1 / 13, 1 / 31, kMix);
    const grassA = two(G, 1 / 4.5, 1 / 13, kMix);
    // Ultra's extra shadow cascade takes a sampler; WebGPU allows 16 per stage, so the second grass shares the first's normals.
    const grassB = texture(G2.d, xz.mul(1 / 5)), grassBn = tier === 'ultra' ? grassA.n : texture(G2.n, xz.mul(1 / 5));
    const dirtD = texture(D.d, xz.mul(1 / 5)), dirtN = texture(D.n, xz.mul(1 / 5));

    // Grass layer is itself a patchwork of two ground covers.
    const g2w = smoothstep(0.42, 0.62, macro.b.add(meso.r.mul(0.3)).sub(0.1));
    const grassD = mix(grassA.d.mul(vec4(tint(look.grassTint), 1)), grassB.mul(vec4(tint(look.grass2Tint), 1)), g2w);
    const grassN = mix(grassA.n, grassBn, g2w);

    // Rock: triplanar with sharpened blend weights.
    const bw0 = abs(Ng).pow(vec3(4));
    const bw = bw0.div(bw0.x.add(bw0.y).add(bw0.z));
    const rs = 1 / 9;
    const rX = texture(R.d, wp.zy.mul(rs)), rY = texture(R.d, wp.xz.mul(rs)), rZ = texture(R.d, wp.xy.mul(rs));
    const rnX = texture(R.n, wp.zy.mul(rs)), rnY = texture(R.n, wp.xz.mul(rs)), rnZ = texture(R.n, wp.xy.mul(rs));
    const rockD = rX.mul(bw.x).add(rY.mul(bw.y)).add(rZ.mul(bw.z));
    const rockR = rnX.a.mul(bw.x).add(rnY.a.mul(bw.y)).add(rnZ.a.mul(bw.z));
    const tX = unpack(rnX), tY = unpack(rnY), tZ = unpack(rnZ);
    const rockBump = vec3(0, tX.y.negate(), tX.x).mul(bw.x)
      .add(vec3(tY.x, 0, tY.y.negate()).mul(bw.y))
      .add(vec3(tZ.x, tZ.y.negate(), 0).mul(bw.z));

    // Height-blended weights.
    const wG = splat.x, wR = splat.y, wD = splat.z;
    const wS = clamp(float(1).sub(wG).sub(wR).sub(wD), 0, 1);
    const jitter = meso.r.sub(0.5).mul(0.35);
    const aS = wS.add(sand.d.a.mul(0.35)).add(jitter);
    const aG = wG.add(grassD.a.mul(0.5)).sub(jitter);
    const aR = wR.add(rockD.a.mul(0.6));
    const aD = wD.add(dirtD.a.mul(0.4)).add(jitter.mul(0.5));
    const top = max(max(aS, aG), max(aR, aD)).sub(0.22);
    const bS = max(aS.sub(top), 0), bG = max(aG.sub(top), 0), bR = max(aR.sub(top), 0), bD = max(aD.sub(top), 0);
    const inv = float(1).div(bS.add(bG).add(bR).add(bD).add(1e-4));

    // Wet sand band at the waterline (wobbles with noise so it is not a ruler line).
    const y = wp.y;
    const wetEdge = meso.g.sub(0.5).mul(0.5).add(0.9);
    // A slow swash makes the wettest band creep up and down a little.
    const swash = smoothstep(0.25, 0.0, y.sub(sin(time.mul(0.35).add(xz.x.mul(0.05))).mul(0.18).add(0.2)));
    const wet = max(smoothstep(wetEdge, wetEdge.sub(0.75), y), swash);

    const sandCol = sand.d.rgb.mul(tint(look.sandTint)).mul(mix(float(1), float(0.52), wet));
    const col = sandCol.mul(bS)
      .add(grassD.rgb.mul(bG))
      .add(rockD.rgb.mul(tint(look.rockTint)).mul(bR))
      .add(dirtD.rgb.mul(tint(look.dirtTint)).mul(bD))
      .mul(inv);
    const macroTint = macro.r.mul(0.5).add(macro.g.mul(0.5)).sub(0.5).mul(0.32).add(1);
    const underwater = smoothstep(0.0, -3.0, y);
    const albedo = col.mul(macroTint).mul(mix(vec3(1), vec3(0.78, 0.9, 0.88), underwater));

    const rough = sand.n.a.mul(bS).mul(mix(float(1), float(0.35), wet))
      .add(grassN.a.mul(bG)).add(rockR.mul(bR)).add(dirtN.a.mul(0.8).mul(bD))
      .mul(inv);

    const sB = unpack(sand.n), gB = unpack(grassN), dB = unpack(dirtN);
    const topBump = vec2(sB.mul(bS.mul(0.45)).add(gB.mul(bG)).add(dB.mul(bD)).mul(inv));
    const bump = vec3(topBump.x, 0, topBump.y.negate()).add(rockBump.mul(bR.mul(inv)));
    const nW = normalize(Ng.add(bump.mul(0.9)));

    let emissive: V3 = vec3(0);
    if (look.lava) {
      const heat = splat.w;
      const cracks = smoothstep(0.55, 0.15, rockD.a.add(meso.r.mul(0.3)));
      const pulse = sin(time.mul(1.3).add(xz.x.mul(0.07)).add(xz.y.mul(0.05))).mul(0.25).add(0.85);
      emissive = vec3(4.0, 0.9, 0.12).mul(heat.mul(heat)).mul(cracks.mul(0.85).add(0.15)).mul(pulse);
    }
    mat.colorNode = vec4(albedo, 1);
    mat.roughnessNode = clamp(rough, 0.08, 1);
    mat.metalnessNode = float(0);
    mat.normalNode = cameraViewMatrix.mul(vec4(nW, 0)).xyz;
    if (look.lava) mat.emissiveNode = emissive;
  }
  return mat;
}
