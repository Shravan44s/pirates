/**
 * Loads the character GLBs, the shared animation GLB and the outfit atlas once, builds the shared materials, and makes
 * a female copy of every clip (the clips are retargeted to the male rig; the female rig's bones sit at slightly different
 * rest angles, so each rotation is corrected by the difference in rest pose and the hips are scaled to her legs).
 */
import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { CLIPS, type ClipName } from './clips';
import { characterMaterial, propMaterial, type FaceFrame, type SourceMaps } from './materials';

export type Sex = 'male' | 'female';

export interface BodyAsset {
  sex: Sex;
  scene: THREE.Group;
  meshes: Record<string, THREE.SkinnedMesh>;
  /** Outfit part names in _COVER bit order. */
  parts: string[];
  /** The one material of every character of this body (see characterMaterial). */
  material: THREE.Material;
  clips: Map<ClipName, THREE.AnimationClip>;
  /** Root motion: forward metres per frame of the clips that travel (sword combo). */
  travel: Partial<Record<ClipName, number[]>>;
}

export interface CharacterAssets {
  bodies: Record<Sex, BodyAsset>;
  prop: THREE.Material;
}

let pending: Promise<CharacterAssets> | null = null;

/** Loads everything once; later calls return the same promise. */
export function loadCharacterAssets(base = '/assets/characters/', onProgress?: (p: number) => void): Promise<CharacterAssets> {
  pending ??= load(base, onProgress);
  return pending;
}

async function load(base: string, onProgress?: (p: number) => void): Promise<CharacterAssets> {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  let done = 0;
  const tick = <T>(p: Promise<T>) => p.then((v) => { onProgress?.(++done / 6); return v; });
  const tex = (name: string, srgb: boolean) => tick(new THREE.TextureLoader().loadAsync(base + name).then((t) => {
    t.flipY = false;
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.anisotropy = 4;
    return t;
  }));
  const [male, female, anims, color, orm, normal] = await Promise.all([
    tick(loader.loadAsync(base + 'male.glb')), tick(loader.loadAsync(base + 'female.glb')), tick(loader.loadAsync(base + 'anims.glb')),
    tex('outfit_color.webp', true), tex('outfit_orm.webp', false), tex('outfit_normal.webp', false),
  ]);
  const clips = new Map<ClipName, THREE.AnimationClip>();
  for (const c of anims.animations) if ((CLIPS as readonly string[]).includes(c.name)) clips.set(c.name as ClipName, c);
  const maleRest = restPose(anims.scene);
  const travel = (anims.scene.userData.travel ?? {}) as Partial<Record<ClipName, number[]>>;
  const body = (gltf: { scene: THREE.Group }, sex: Sex): BodyAsset => {
    const meshes: Record<string, THREE.SkinnedMesh> = {};
    gltf.scene.traverse((o) => { if ((o as THREE.SkinnedMesh).isSkinnedMesh) meshes[o.name] = o as THREE.SkinnedMesh; });
    const src = (name: string): SourceMaps => {
      const m = meshes[name].material as THREE.MeshStandardMaterial;
      return { map: m.map, normalMap: m.normalMap, roughnessMap: m.roughnessMap };
    };
    const parts = (meshes.body.geometry.userData.parts ?? meshes.body.userData.parts ?? []) as string[];
    return {
      sex, scene: gltf.scene, meshes, parts,
      material: characterMaterial(src('body'), src('hair'), src('eyes'), { color, orm, normal }, faceFrame(gltf.scene, sex)),
      clips: sex === 'male' ? clips : adaptClips(clips, maleRest, restPose(gltf.scene)),
      travel,
    };
  };
  return {
    bodies: { male: body(male, 'male'), female: body(female, 'female') },
    prop: propMaterial(),
  };
}

/** Face landmarks written by the build (tools/characters/face.mjs); measured fallbacks for older files. */
function faceFrame(scene: THREE.Object3D, sex: Sex): FaceFrame {
  const f = scene.userData.face as FaceFrame | undefined;
  if (f) return f;
  return sex === 'male'
    ? { eyeL: [0.0304, 1.6856, 0.0675], eyeR: [-0.0304, 1.6856, 0.0675], eyeRadius: 0.0146, mouthY: 1.6271, lipZ: 0.0956, cornerX: 0.0298 }
    : { eyeL: [0.0327, 1.6107, 0.0196], eyeR: [-0.0327, 1.6107, 0.0196], eyeRadius: 0.016, mouthY: 1.56, lipZ: 0.0548, cornerX: 0.0294 };
}

interface Rest { world: Map<string, THREE.Quaternion>; parent: Map<string, string>; legLength: number }

/** World-space rest rotations (relative to the scene) of every bone, plus parents and leg length. */
function restPose(scene: THREE.Object3D): Rest {
  scene.updateMatrixWorld(true);
  const world = new Map<string, THREE.Quaternion>(), parent = new Map<string, string>();
  const inv = scene.quaternion.clone().invert();
  const pos = new Map<string, THREE.Vector3>();
  scene.traverse((o) => {
    if (!(o as THREE.Bone).isBone && o.name !== 'root') return;
    world.set(o.name, inv.clone().multiply(o.getWorldQuaternion(new THREE.Quaternion())));
    pos.set(o.name, o.getWorldPosition(new THREE.Vector3()));
    if (o.parent) parent.set(o.name, o.parent.name);
  });
  const d = (a: string, b: string) => (pos.get(a) && pos.get(b) ? pos.get(a)!.distanceTo(pos.get(b)!) : 0);
  return { world, parent, legLength: d('thigh_l', 'calf_l') + d('calf_l', 'foot_l') };
}

/** local' = C(parent)^-1 * local * C(bone), with C = restWorldSrc^-1 * restWorldDst. */
function adaptClips(src: Map<ClipName, THREE.AnimationClip>, from: Rest, to: Rest) {
  const out = new Map<ClipName, THREE.AnimationClip>();
  const corr = new Map<string, THREE.Quaternion>();
  const C = (name: string | undefined) => {
    if (!name || !from.world.has(name) || !to.world.has(name)) return new THREE.Quaternion();
    if (!corr.has(name)) corr.set(name, from.world.get(name)!.clone().invert().multiply(to.world.get(name)!));
    return corr.get(name)!;
  };
  const hips = to.legLength / (from.legLength || 1);
  const q = new THREE.Quaternion();
  for (const [name, clip] of src) {
    const tracks = clip.tracks.map((t) => {
      const [bone, prop] = t.name.split('.');
      if (prop === 'quaternion') {
        const cb = C(bone), cpInv = C(from.parent.get(bone)).clone().invert(), v = t.values.slice();
        for (let i = 0; i < v.length; i += 4) {
          q.fromArray(v, i).premultiply(cpInv).multiply(cb).normalize();
          q.toArray(v, i);
        }
        return new THREE.QuaternionKeyframeTrack(t.name, t.times, v);
      }
      if (prop === 'position') return new THREE.VectorKeyframeTrack(t.name, t.times, t.values.map((x) => x * hips));
      return t.clone();
    });
    out.set(name, new THREE.AnimationClip(name, clip.duration, tracks));
  }
  return out;
}
