/**
 * Character materials. One material per kind is shared by every character; what differs per character (skin tone, hair
 * colour, cloth dyes, leather tone, which gear is showing, the red hit flash) lives in `object.userData.look` and reaches
 * the shader through per-object uniforms, so hundreds of pirates share a handful of pipelines.
 */
import * as THREE from 'three/webgpu';
import {
  attribute, dot, exp2, float, floor, mix, mod, mx_noise_float, normalMap, normalView, positionGeometry, positionLocal, select, texture, uniform, vec3,
} from 'three/tsl';

/** Per-character appearance, read by the shaders every draw. Mutate in place; never replace the Color objects. */
export interface Look {
  /** Multiplies the skin texture (1,1,1 = the texture's own tone). */
  skin: THREE.Color;
  /** Target hair colour (linear albedo). */
  hair: THREE.Color;
  /** Four cloth dyes (linear albedo). Each outfit part and dyed gear piece picks one by slot. */
  tints: [THREE.Color, THREE.Color, THREE.Color, THREE.Color];
  /** Multiplies undyed texels (leather, trim): (0.35,0.33,0.32) turns brown boots black. */
  leather: THREE.Color;
  /** Bit i set = gear slot i visible (see GearSlot). */
  gearMask: number;
  /** 0..1 red flash when hit. */
  flash: number;
}

export function createLook(): Look {
  return {
    skin: new THREE.Color(1, 1, 1), hair: new THREE.Color(0.05, 0.03, 0.02),
    tints: [new THREE.Color(0.5, 0.1, 0.08), new THREE.Color(0.1, 0.08, 0.06), new THREE.Color(0.2, 0.12, 0.06), new THREE.Color(0.6, 0.05, 0.04)],
    leather: new THREE.Color(1, 1, 1), gearMask: 1, flash: 0,
  };
}

const lookOf = (o: THREE.Object3D | null | undefined) => o?.userData.look as Look | undefined;
const objColor = (get: (l: Look) => THREE.Color, init = new THREE.Color(1, 1, 1)) =>
  uniform(init).onObjectUpdate(({ object }) => { const l = lookOf(object); return l ? get(l) : undefined; });
const objFloat = (get: (l: Look) => number) => uniform(0).onObjectUpdate(({ object }) => { const l = lookOf(object); return l ? get(l) : undefined; });

const LUMA = vec3(0.299, 0.587, 0.114);
const flashNode = () => vec3(0.45, 0.05, 0.02).mul(objFloat((l) => l.flash * l.flash));

/** Four per-object dye uniforms and a picker by slot number (0..3). */
function dyes() {
  const t = [0, 1, 2, 3].map((i) => objColor((l) => l.tints[i], new THREE.Color(0.5, 0.5, 0.5)));
  return (slot: THREE.Node<'float'>) => select(slot.lessThan(0.5), t[0], select(slot.lessThan(1.5), t[1], select(slot.lessThan(2.5), t[2], t[3])));
}

export interface SourceMaps { map: THREE.Texture | null; normalMap: THREE.Texture | null; roughnessMap: THREE.Texture | null }
export interface OutfitMaps { color: THREE.Texture; orm: THREE.Texture; normal: THREE.Texture }

/** What a vertex of the merged character mesh is (tags.x). */
export const PART = { skin: 0, hair: 1, eyes: 2, cloth: 3, gear: 4 } as const;

/**
 * One material for the whole character (skin, hair, eyes, clothes and code-made gear are one mesh, so a character is a
 * single draw plus its shadow). `tags` = (part, cloth dye slot, gear slot); the part picks the shading:
 *  - skin: the body texture times the skin tone; soft roughness (the source reads glossy under a low sun).
 *  - hair: recoloured by brightness, so the strands and shading stay and the colour comes from the look.
 *  - cloth: the outfit atlas; ORM red says how much of a texel is dyed cloth, tags.y which dye.
 *  - gear: vertex colour; `pbr` = (roughness, metalness, glow, dye slot + 1 or 0); tags.z is the gear slot, and hidden
 *    slots collapse to a point.
 */
export function characterMaterial(skin: SourceMaps, hair: SourceMaps, eyes: SourceMaps, outfit: OutfitMaps) {
  const m = new THREE.MeshStandardNodeMaterial({ side: THREE.DoubleSide });
  const tags = attribute<'vec4'>('tags', 'vec4'), part = tags.x;
  const is = (k: number) => part.lessThan(k + 0.5);
  const pick = dyes();

  const skinCol = texture(skin.map!).rgb.mul(objColor((l) => l.skin));
  const skinRough = skin.roughnessMap ? texture(skin.roughnessMap).g.mul(0.35).add(0.52) : float(0.65);

  const hairTex = texture(hair.map!).rgb;
  const hairCol = objColor((k) => k.hair).mul(dot(hairTex, LUMA).div(0.055).clamp(0, 2.2));

  const eyeCol = texture(eyes.map!).rgb.mul(0.8);

  const col = texture(outfit.color), orm = texture(outfit.orm);
  const lum = dot(col.rgb, LUMA);
  // Dye brightness follows the texture's shading around its own average (peasant linen is pale, ranger cloth dark).
  const ref = select(attribute<'vec2'>('uv', 'vec2').x.lessThan(0.5), float(0.42), float(0.13));
  const dyed = pick(tags.y).mul(lum.div(ref).clamp(0.15, 1.8));
  const clothCol = mix(col.rgb.mul(objColor((l) => l.leather)), dyed, orm.r);

  const vc = attribute<'vec3'>('color', 'vec3'), pbr = attribute<'vec4'>('pbr', 'vec4');
  const grain = mx_noise_float(positionGeometry.mul(90)).mul(0.1).add(mx_noise_float(positionGeometry.mul(11)).mul(0.08)).add(1);
  const gearBase = select(pbr.w.greaterThan(0.5), pick(pbr.w.sub(1)).mul(vc.x), vc);
  const gearCol = gearBase.mul(mix(grain, float(1), pbr.y));

  m.colorNode = select(is(PART.skin), skinCol, select(is(PART.hair), hairCol, select(is(PART.eyes), eyeCol, select(is(PART.cloth), clothCol, gearCol))));
  m.roughnessNode = select(is(PART.skin), skinRough, select(is(PART.hair), float(0.5), select(is(PART.eyes), float(0.12), select(is(PART.cloth), orm.g.mul(0.8).add(0.18), pbr.x.mul(mix(float(1), grain, 0.5))))));
  m.metalnessNode = select(is(PART.cloth), select(is(PART.eyes), float(0), orm.b), select(is(PART.gear), pbr.y, float(0)));
  const flat = normalView;
  m.normalNode = select(is(PART.skin), skin.normalMap ? normalMap(texture(skin.normalMap)) : flat,
    select(is(PART.hair), hair.normalMap ? normalMap(texture(hair.normalMap)) : flat, select(is(PART.cloth), select(is(PART.eyes), flat, normalMap(texture(outfit.normal))), flat)));
  m.emissiveNode = select(is(PART.cloth), vec3(0), vc.mul(pbr.z).mul(4)).add(flashNode());
  const visible = mod(floor(objFloat((l) => l.gearMask).div(exp2(tags.z))), 2);
  m.positionNode = positionLocal.mul(visible);
  return m;
}

/** Code-made props that are not worn (chest, thrown bomb, the shovel while digging): vertex colour and `pbr`, no dyes. */
export function propMaterial() {
  const m = new THREE.MeshStandardNodeMaterial();
  const vc = attribute<'vec3'>('color', 'vec3'), pbr = attribute<'vec4'>('pbr', 'vec4');
  const grain = mx_noise_float(positionGeometry.mul(60)).mul(0.1).add(mx_noise_float(positionGeometry.mul(7)).mul(0.08)).add(1);
  m.colorNode = vc.mul(mix(grain, float(1), pbr.y));
  m.roughnessNode = pbr.x.mul(mix(float(1), grain, 0.5));
  m.metalnessNode = pbr.y;
  m.emissiveNode = vc.mul(pbr.z).mul(4);
  return m;
}
