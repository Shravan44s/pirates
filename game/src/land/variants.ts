/**
 * Who wears what. A variant (player captain, crew, navy marine, officer, rival pirate, townsfolk) picks outfit parts,
 * code-made gear and a colour palette. Each distinct combination becomes a template (merged meshes built once); every
 * character made from it shares the geometry and differs only in its Look (skin, hair, dyes).
 */
import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Rng } from '../core/math';
import type { BodyAsset, CharacterAssets, Sex } from './assets';
import { BodyFit } from './fit';
import { buildGear, GearSlot, type GearSpec, type RigInfo } from './gear';
import { createLook, PART, type Look } from './materials';

export type Variant = 'captain' | 'captainF' | 'crew' | 'crewF' | 'marine' | 'officer' | 'rival' | 'rivalF' | 'townsman' | 'townswoman';
export const VARIANTS: Variant[] = ['captain', 'captainF', 'crew', 'crewF', 'marine', 'officer', 'rival', 'rivalF', 'townsman', 'townswoman'];

/** _COVER bit order, as written by tools/characters/bodies.mjs. */
const PARTS = [
  'Peasant_Arms', 'Peasant_Body', 'Peasant_Feet', 'Peasant_Legs',
  'Ranger_Arms', 'Ranger_Arms_Bracer', 'Ranger_Body', 'Ranger_Body_Belts', 'Ranger_Feet_Boots', 'Ranger_Feet_KneePads',
  'Ranger_Head_Hood', 'Ranger_Legs', 'Ranger_Acc_Pauldron',
];

/** [outfit part, dye slot]. */
type PartList = [string, number][];

export interface Outfit {
  sex: Sex;
  parts: PartList;
  hair: boolean;
  gear: GearSpec;
}

const hex = (h: number) => new THREE.Color(h);
/** Skin multipliers in linear space (kept close to grey so darker skin does not turn orange). */
const SKIN = [[1, 1, 1], [0.9, 0.84, 0.8], [0.76, 0.66, 0.58], [0.62, 0.5, 0.42], [0.44, 0.33, 0.27], [0.29, 0.21, 0.17]].map(([r, g, b]) => new THREE.Color().setRGB(r, g, b, THREE.LinearSRGBColorSpace));
const HAIR = [0x120d0a, 0x24160c, 0x3c2414, 0x5a2610, 0x9a7240, 0x7a7470, 0x7a3010].map(hex);

const RANGER: PartList = [['Ranger_Body', 0], ['Ranger_Arms', 0], ['Ranger_Legs', 1], ['Ranger_Feet_Boots', 2]];
/** Leather bracers and gloves: detailed but heavy (6k triangles), so only the player captain wears them. */
const BRACERS: PartList = [['Ranger_Arms_Bracer', 2]];
const PEASANT: PartList = [['Peasant_Body', 0], ['Peasant_Legs', 1], ['Peasant_Feet', 2], ['Peasant_Arms', 0]];

/** Picks the outfit (which template) and fills the look (which colours) for one character of a variant. */
export function dress(variant: Variant, seed: number | string, look = createLook()): { outfit: Outfit; look: Look } {
  const rng = new Rng(seed);
  const set = (c: THREE.Color, list: number[]) => c.set(rng.pick(list));
  look.skin.copy(rng.pick(SKIN));
  look.hair.copy(rng.pick(HAIR));
  look.leather.setRGB(1, 1, 1);
  let outfit: Outfit;
  switch (variant) {
    case 'captain':
    case 'captainF':
      // Crimson long coat with gold lace and buttons over a gold waistcoat, lace at the throat, a baldric for the sword.
      outfit = { sex: variant === 'captain' ? 'male' : 'female', parts: [...RANGER, ...BRACERS], hair: true, gear: {
        hat: 'tricornGold', feather: true, coat: true, coatTrim: true, coatButtons: true, vest: 0x8a6420, vestTrim: true, cravat: true,
        baldric: true, earrings: 1, sash: true, belt: true, wideBelt: true, sword: true, pistol: true, shovel: true, bomb: true,
      } };
      set(look.tints[0], [0x740c12]); set(look.tints[1], [0x17110d]); set(look.tints[2], [0x2e1c10]); set(look.tints[3], [0x1a1a1a]);
      look.leather.setRGB(0.55, 0.45, 0.4);
      break;
    case 'crew':
    case 'crewF': {
      // A few crew roles, each with its own look (a handful of outfits keeps the template count, and load hitches, low).
      const role = rng.pick(['deckhand', 'deckhand', 'gunner', 'bosun', 'swab'] as const);
      const male = variant === 'crew', pistol = rng.chance(0.4);
      const VESTS = [0x5a1414, 0x1f3a2a, 0x1c2a4a];
      const gear: GearSpec = role === 'deckhand' ? { bandana: true, sash: true, belt: true, earrings: 1, sword: true, pistol }
        : role === 'gunner' ? { hat: 'none', vest: rng.pick(VESTS), wideBelt: true, belt: true, baldric: true, sword: true, pistol }
        : role === 'bosun' ? { hat: 'tricorn', vest: rng.pick(VESTS), sash: true, belt: true, baldric: true, earrings: 2, sword: true, pistol: true }
        : { bandana: true, eyepatch: male, wideBelt: true, belt: true, sash: true, sword: true, pistol };
      outfit = { sex: male ? 'male' : 'female', parts: PEASANT, hair: !gear.bandana, gear };
      set(look.tints[0], [0xd8cfb8, 0xc9c2b0, 0x7d92a8, 0xa89a80, 0x9a4a3a, 0xb8a070]);
      set(look.tints[1], [0x5a4030, 0x2e3a50, 0x7a6448, 0x4a4a48, 0x3a2a20]);
      set(look.tints[3], [0x9a1a14, 0x1e3e8a, 0x2a5a30, 0x181818, 0xb08a20, 0x6a1a5a]);
      look.leather.setRGB(rng.range(0.6, 1), rng.range(0.55, 0.9), rng.range(0.5, 0.85));
      break;
    }
    case 'marine':
      outfit = { sex: 'male', parts: RANGER, hair: true, gear: { hat: 'shako', crossBelts: true, belt: true, coat: true, sword: true, pistol: true } };
      set(look.tints[0], [0x1a2c66]); set(look.tints[1], [0xe4e0d4]); set(look.tints[2], [0x1a1a1a]); set(look.tints[3], [0x9a1a14]);
      look.leather.setRGB(0.3, 0.29, 0.29);
      break;
    case 'officer':
      outfit = { sex: 'male', parts: RANGER, hair: true, gear: { hat: 'tricornGold', epaulettes: true, sash: true, belt: true, coat: true, coatTrim: true, coatButtons: true, cravat: true, sword: true, pistol: true } };
      set(look.tints[0], [0x141f4a]); set(look.tints[1], [0xe8e4d8]); set(look.tints[2], [0x141414]); set(look.tints[3], [0xa0141a]);
      look.leather.setRGB(0.28, 0.27, 0.27);
      break;
    case 'rival':
    case 'rivalF': {
      // Cut-throats: hooded skirmishers, or coats and waistcoats with stolen gold.
      const hood = rng.chance(0.3), coat = !hood && rng.chance(0.55);
      outfit = {
        sex: variant === 'rival' ? 'male' : 'female',
        parts: hood ? [...RANGER, ['Ranger_Head_Hood', 0], ['Ranger_Acc_Pauldron', 2]] : [...RANGER, ['Ranger_Body_Belts', 2]],
        hair: !hood, gear: {
          hat: hood ? 'none' : rng.pick(['tricorn', 'none'] as const), bandana: false, eyepatch: rng.chance(0.3), sash: true, belt: true, wideBelt: !coat,
          coat, coatButtons: coat, vest: coat ? rng.pick([0x3a0a0a, 0x2a1a30]) : undefined, baldric: !hood, earrings: hood ? undefined : 2, sword: true, pistol: true,
        },
      };
      set(look.tints[0], [0x1c1c1c, 0x1e3a24, 0x3a1010, 0x2c2238]);
      set(look.tints[1], [0x1e1812, 0x2a2420, 0x3a3028]);
      set(look.tints[3], [0x4a1a5a, 0x8a1010, 0x1a1a1a, 0x8a6a10]);
      look.leather.setRGB(0.5, 0.45, 0.42);
      break;
    }
    default: {
      const female = variant === 'townswoman';
      outfit = { sex: female ? 'female' : 'male', parts: PEASANT, hair: true, gear: { hat: !female && rng.chance(0.3) ? 'tricorn' : 'none', sash: rng.chance(0.3), belt: !female } };
      set(look.tints[0], [0xe0d8c4, 0xb8b0a0, 0x8aa0b0, 0xa0806a, 0x6a7a5a]);
      set(look.tints[1], [0x6a5040, 0x4a4a52, 0x7a6a50]);
      set(look.tints[3], [0x8a3a2a, 0x3a5a7a, 0x6a6a3a]);
    }
  }
  // Faces and wear: drawn last so the outfits and colours above stay the same for a given seed.
  const male = outfit.sex === 'male';
  const FACE: Record<Variant, [number[], number, number]> = {
    // [beard choices, scar chance, grime]
    captain: [[0.45], 1, 0.35], captainF: [[0], 0, 0.3], crew: [[0, 0.3, 0.3, 0.6, 0.8, 1], 0.2, 0.65], crewF: [[0], 0.1, 0.55],
    marine: [[0, 0, 0.25], 0.1, 0.15], officer: [[0, 0.2], 0, 0.05], rival: [[0.3, 0.6, 1, 1], 0.4, 0.6], rivalF: [[0], 0.3, 0.5],
    townsman: [[0, 0.3, 0.6, 1], 0, 0.3], townswoman: [[0], 0, 0.25],
  };
  const [beards, scarChance, grime] = FACE[variant];
  look.beard = male ? rng.pick(beards) : 0;
  look.scar = rng.chance(scarChance) ? (rng.chance(0.5) ? 1 : -1) : 0;
  look.grime = THREE.MathUtils.clamp(grime + rng.range(-0.1, 0.1), 0, 1);
  look.brows = male ? rng.range(0.45, 0.95) : rng.range(0.2, 0.5);
  look.gearMask = (1 << GearSlot.always) | (outfit.gear.sword ? 1 << GearSlot.swordHip : 0) | (outfit.gear.pistol ? 1 << GearSlot.pistolHip : 0) | (outfit.gear.shovel ? 1 << GearSlot.shovelBack : 0);
  return { outfit, look };
}

export interface Template {
  key: string;
  outfit: Outfit;
  body: BodyAsset;
  /** Root (Armature + bones + meshes), cloned per character. */
  root: THREE.Object3D;
  rig: RigInfo;
  /** Height of the eyes in the rest pose (for the camera and head look-at). */
  eyeHeight: number;
}

const templates = new Map<string, Template>();

/** The template for an outfit, built on first use. */
export function template(assets: CharacterAssets, outfit: Outfit): Template {
  const key = JSON.stringify(outfit);
  let t = templates.get(key);
  if (!t) templates.set(key, (t = buildTemplate(assets, outfit, key)));
  return t;
}

/** Copies a geometry with de-interleaved attributes (meshopt data arrives interleaved) so it can be merged. */
function plain(g: THREE.BufferGeometry, keep: string[]) {
  const out = new THREE.BufferGeometry();
  for (const name of keep) {
    const a = g.getAttribute(name);
    if (!a) continue;
    const arr = new Float32Array(a.count * a.itemSize);
    for (let i = 0; i < a.count; i++) for (let k = 0; k < a.itemSize; k++) arr[i * a.itemSize + k] = a.getComponent(i, k);
    out.setAttribute(name, name === 'skinIndex' ? new THREE.Uint16BufferAttribute(arr, a.itemSize) : new THREE.BufferAttribute(arr, a.itemSize));
  }
  const idx = g.getIndex();
  if (idx) out.setIndex(Array.from({ length: idx.count }, (_, i) => idx.getX(i)));
  return out;
}

const SKINNED = ['position', 'normal', 'uv', 'skinIndex', 'skinWeight'];

/**
 * Gives a piece the full attribute set of the merged character mesh (WebGPU allows 8 vertex buffers, so the small
 * per-vertex tags share one): `tags` = (part, cloth dye slot, gear slot, swing); gear keeps its `color` and `pbr`.
 * `swing` (0..1) is how freely the vertex follows the character's secondary-motion sway.
 */
function tag(g: THREE.BufferGeometry, part: number, swing?: (i: number) => number) {
  const n = g.getAttribute('position').count;
  const fill = (name: string, size: number, v: number) => {
    if (!g.getAttribute(name)) g.setAttribute(name, new THREE.BufferAttribute(new Float32Array(n * size).fill(v), size));
  };
  fill('uv', 2, 0);
  fill('color', 3, 1);
  fill('pbr', 4, 0);
  const meta = new Float32Array(n * 4), slot = g.getAttribute('slot'), gslot = g.getAttribute('gslot');
  for (let i = 0; i < n; i++) {
    meta[i * 4] = part;
    meta[i * 4 + 1] = slot ? slot.getX(i) : 0;
    meta[i * 4 + 2] = gslot ? gslot.getX(i) : 0;
    meta[i * 4 + 3] = swing ? swing(i) : 0;
  }
  g.deleteAttribute('slot');
  g.deleteAttribute('gslot');
  g.setAttribute('tags', new THREE.BufferAttribute(meta, 4));
  if (!g.getIndex()) g.setIndex(Array.from({ length: n }, (_, i) => i));
  return g;
}

function buildTemplate(assets: CharacterAssets, outfit: Outfit, key: string): Template {
  const body = assets.bodies[outfit.sex];
  const src = body.meshes.body;
  const skeleton = src.skeleton;
  const bones = skeleton.bones;
  const index: Record<string, number> = {};
  bones.forEach((b, i) => (index[b.name] = i));
  const rest = skeleton.boneInverses.map((m) => m.clone().invert());
  const rig: RigInfo = { index, rest };

  // Body: drop the triangles hidden under every worn part and tuck the covered skin in a little.
  const partBits = body.parts.length ? body.parts : PARTS;
  let mask = 0;
  for (const [p] of outfit.parts) mask |= 1 << partBits.indexOf(p);
  const bodyGeo = plain(src.geometry, SKINNED);
  const cover = src.geometry.getAttribute('_cover');
  const pos = bodyGeo.getAttribute('position'), nrm = bodyGeo.getAttribute('normal');
  const covered = (i: number) => cover && (cover.getX(i) & mask) !== 0;
  for (let i = 0; i < pos.count; i++) {
    if (!covered(i)) continue;
    pos.setXYZ(i, pos.getX(i) - nrm.getX(i) * 0.008, pos.getY(i) - nrm.getY(i) * 0.008, pos.getZ(i) - nrm.getZ(i) * 0.008);
  }
  const bi = bodyGeo.getIndex()!, keep: number[] = [];
  for (let i = 0; i < bi.count; i += 3) {
    const a = bi.getX(i), b = bi.getX(i + 1), c = bi.getX(i + 2);
    if (covered(a) && covered(b) && covered(c)) continue;
    keep.push(a, b, c);
  }
  bodyGeo.setIndex(keep);

  // Clothes: one mesh, each part tagged with its dye slot.
  const parts = outfit.parts.map(([name, slot]) => {
    const g = plain(body.meshes[name].geometry, SKINNED);
    g.setAttribute('slot', new THREE.BufferAttribute(new Float32Array(g.getAttribute('position').count).fill(slot), 1));
    return g;
  });
  const clothes = parts.length ? mergeGeometries(parts) : null;

  const faceGeo = plain(body.meshes.face.geometry, SKINNED);
  const hairGeo = outfit.hair ? plain(body.meshes.hair.geometry, SKINNED) : null;
  const eyesGeo = plain(body.meshes.eyes.geometry, SKINNED);

  const arms = new Set(['upperarm_l', 'lowerarm_l', 'hand_l', 'upperarm_r', 'lowerarm_r', 'hand_r'].map((n) => index[n]));
  for (const b of bones) if (/_0\d_[lr]$|leaf/.test(b.name)) arms.add(index[b.name]);
  const surfaces = [bodyGeo, ...(clothes ? [clothes] : []), ...(outfit.hair ? [plain(body.meshes.hair.geometry, SKINNED)] : [])];
  const fit = new BodyFit(surfaces, eyesGeo, index.Head, arms);
  const gearGeo = buildGear(outfit.gear, fit, rig);

  const root = new THREE.Group();
  root.name = `character:${outfit.sex}`;
  const armature = cloneBones(body.scene);
  root.add(armature);
  const newBones = bones.map((b) => armature.getObjectByName(b.name) as THREE.Bone);
  const sk = new THREE.Skeleton(newBones, skeleton.boneInverses.map((m) => m.clone()));
  // Everything in one skinned mesh with one material: a character is one draw and one shadow draw.
  const pieces = [tag(bodyGeo, PART.skin), ...(hairGeo ? [tag(hairGeo, PART.hair, hairSwing(hairGeo))] : []), tag(faceGeo, PART.brows), tag(eyesGeo, PART.eyes), ...(clothes ? [tag(clothes, PART.cloth)] : []),
    tag(gearGeo, PART.gear, gearSwing(gearGeo, rig))];
  const mesh = new THREE.SkinnedMesh(mergeGeometries(pieces), body.material);
  mesh.name = 'character';
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.bind(sk, src.bindMatrix);
  root.add(mesh);
  const eyeHeight = (fit.eyeL.y + fit.eyeR.y) / 2 || 1.65;
  return { key, outfit, body, root, rig, eyeHeight };
}

/** Hair swings more towards its ends (the lower it hangs below the crown). */
function hairSwing(g: THREE.BufferGeometry) {
  const pos = g.getAttribute('position');
  let top = -Infinity;
  for (let i = 0; i < pos.count; i++) top = Math.max(top, pos.getY(i));
  return (i: number) => Math.pow(THREE.MathUtils.clamp((top - 0.06 - pos.getY(i)) / 0.22, 0, 1), 1.5) * 0.7;
}

/**
 * Gear below the belt that is not held rigidly by the hands, the spine or the head (coat skirts, sash tails, the
 * scabbard and holster) swings more the lower it hangs.
 */
function gearSwing(g: THREE.BufferGeometry, rig: RigInfo) {
  const pos = g.getAttribute('position'), si = g.getAttribute('skinIndex'), sw = g.getAttribute('skinWeight');
  const beltY = rig.rest[rig.index.spine_01].elements[13] - 0.065;
  const fixed = new Set(['hand_l', 'hand_r', 'spine_03', 'Head'].map((n) => rig.index[n]));
  return (i: number) => {
    if (sw.getX(i) > 0.999 && fixed.has(si.getX(i))) return 0;
    return Math.pow(THREE.MathUtils.clamp((beltY - pos.getY(i)) / (beltY - 0.45), 0, 1), 1.4);
  };
}

/** A copy of the Armature node and its bones (no meshes). */
function cloneBones(scene: THREE.Object3D) {
  const arm = scene.getObjectByName('Armature') ?? scene.children.find((c) => c.getObjectByName('root'))!;
  const copy = (o: THREE.Object3D): THREE.Object3D => {
    const c = (o as THREE.Bone).isBone ? new THREE.Bone() : new THREE.Object3D();
    c.name = o.name;
    c.position.copy(o.position);
    c.quaternion.copy(o.quaternion);
    c.scale.copy(o.scale);
    for (const ch of o.children) if (!(ch as THREE.Mesh).isMesh) c.add(copy(ch));
    return c;
  };
  return copy(arm);
}
