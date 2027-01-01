/**
 * Character materials. One material per body is shared by every character; what differs per character (skin tone, hair
 * colour, cloth dyes, leather tone, beard, scar, grime, which gear is showing, the swing of loose parts, the red hit
 * flash) lives in `object.userData.look` and reaches the shader through per-object uniforms, so hundreds of pirates share
 * a handful of pipelines.
 *
 * The shading is physically based (MeshPhysicalNodeMaterial) with a lighting model of its own for people:
 *  - skin: wrap lighting with a red scatter at the terminator (light bleeding through skin), pore-scale normal noise,
 *    roughness that is oilier on the nose and forehead and wet on the lips, warm blood under cheeks, nose and ears,
 *    painted stubble or beards, brows and scars; all placed from the face landmarks measured at build time;
 *  - eyes: wet (very smooth), shadowed under the lid, a catch light, never dead black;
 *  - hair: Kajiya-Kay style strand highlights (a sharp white lobe and a shifted tinted one);
 *  - cloth: sheen, weave and wrinkle normal noise, dust and grime towards the hem; leather with scuffed, uneven shine;
 *    brass and gold that shine with patina in the low spots;
 *  - everything: a soft sky rim so figures separate from the background.
 */
import * as THREE from 'three/webgpu';
import {
  Fn, abs, attribute, cameraViewMatrix, cross, dFdx, dFdy, diffuseColor, dot, exp, exp2, float, floor, length, max, mix, mod, mx_noise_float,
  normalize, normalMap, normalView, positionGeometry, positionLocal, positionView, positionViewDirection, pow, select, sign, smoothstep, sqrt, texture,
  uniform, vec2, vec3, vec4,
} from 'three/tsl';
import type { Node } from 'three/webgpu';
import { U } from '../render/shared';

type F = Node<'float'>;
type V3 = Node<'vec3'>;

/** Per-character appearance, read by the shaders every draw. Mutate in place; never replace the Color / Vector objects. */
export interface Look {
  /** Multiplies the skin texture (1,1,1 = the texture's own tone). */
  skin: THREE.Color;
  /** Target hair colour (linear albedo). Also colours brows, stubble and beards. */
  hair: THREE.Color;
  /** Four cloth dyes (linear albedo). Each outfit part and dyed gear piece picks one by slot. */
  tints: [THREE.Color, THREE.Color, THREE.Color, THREE.Color];
  /** Multiplies undyed texels (leather, trim): (0.35,0.33,0.32) turns brown boots black. */
  leather: THREE.Color;
  /** Bit i set = gear slot i visible (see GearSlot). */
  gearMask: number;
  /** 0..1 red flash when hit. */
  flash: number;
  /** Character-space offset (metres) of the fully swinging parts (hair ends, coat tails, sash tails); secondary motion. */
  sway: THREE.Vector3;
  /** 0 clean-shaven, 0.3 stubble, 0.6 short beard, 1 full beard. */
  beard: number;
  /** 0 none; otherwise a scar over the left (+1) or right (-1) cheek. */
  scar: number;
  /** 0..1 weathering: dust and grime on the clothes, a tanned, ruddier face. */
  grime: number;
  /** 0..1 how heavy the brows are. */
  brows: number;
}

export function createLook(): Look {
  return {
    skin: new THREE.Color(1, 1, 1), hair: new THREE.Color(0.05, 0.03, 0.02),
    tints: [new THREE.Color(0.5, 0.1, 0.08), new THREE.Color(0.1, 0.08, 0.06), new THREE.Color(0.2, 0.12, 0.06), new THREE.Color(0.6, 0.05, 0.04)],
    leather: new THREE.Color(1, 1, 1), gearMask: 1, flash: 0,
    sway: new THREE.Vector3(), beard: 0, scar: 0, grime: 0.3, brows: 0.5,
  };
}

const lookOf = (o: THREE.Object3D | null | undefined) => o?.userData.look as Look | undefined;
const objColor = (get: (l: Look) => THREE.Color, init = new THREE.Color(1, 1, 1)) =>
  uniform(init).onObjectUpdate(({ object }) => { const l = lookOf(object); return l ? get(l) : undefined; });
const objFloat = (get: (l: Look) => number) => uniform(0).onObjectUpdate(({ object }) => { const l = lookOf(object); return l ? get(l) : undefined; });
const objVec = (get: (l: Look) => THREE.Vector3) =>
  uniform(new THREE.Vector3()).onObjectUpdate(({ object }) => { const l = lookOf(object); return l ? get(l) : undefined; });

const LUMA = vec3(0.299, 0.587, 0.114);
const flashNode = () => vec3(0.45, 0.05, 0.02).mul(objFloat((l) => l.flash * l.flash));

/** Four per-object dye uniforms and a picker by slot number (0..3). */
function dyes() {
  const t = [0, 1, 2, 3].map((i) => objColor((l) => l.tints[i], new THREE.Color(0.5, 0.5, 0.5)));
  return (slot: F) => select(slot.lessThan(0.5), t[0], select(slot.lessThan(1.5), t[1], select(slot.lessThan(2.5), t[2], t[3])));
}

export interface SourceMaps { map: THREE.Texture | null; normalMap: THREE.Texture | null; roughnessMap: THREE.Texture | null }
export interface OutfitMaps { color: THREE.Texture; orm: THREE.Texture; normal: THREE.Texture }
/** Face landmarks of a body in bind space (metres), written by tools/characters/face.mjs. */
export interface FaceFrame { eyeL: number[]; eyeR: number[]; eyeRadius: number; mouthY: number; lipZ: number; cornerX: number }

/** What a vertex of the merged character mesh is (tags.x). Brows and lashes are hair-coloured but shaded flat. */
export const PART = { skin: 0, hair: 1, brows: 1.25, eyes: 2, cloth: 3, gear: 4 } as const;

/** Smooth 2D bump: 1 at the centre, 0 outside an ellipse of half sizes (rx, ry). */
const blob = (p: Node<'vec2'>, c: Node<'vec2'>, rx: number, ry: number) => {
  const d = p.sub(c).div(vec2(rx, ry));
  return exp(dot(d, d).negate());
};

/** Distance from p to the segment a-b (2D). */
const segment = (p: Node<'vec2'>, a: Node<'vec2'>, b: Node<'vec2'>) => {
  const pa = p.sub(a), ba = b.sub(a);
  const h = dot(pa, ba).div(dot(ba, ba)).clamp(0, 1);
  return length(pa.sub(ba.mul(h)));
};

/** Bends a view-space normal by the screen-space slope of a height field (Mikkelsen's bump mapping). */
const bump = (n: V3, h: F) => {
  const dpx = dFdx(positionView), dpy = dFdy(positionView);
  const dhx = dFdx(h), dhy = dFdy(h);
  const r1 = cross(dpy, n), r2 = cross(n, dpx);
  const det = dot(dpx, r1);
  const grad = sign(det).mul(r1.mul(dhx).add(r2.mul(dhy)));
  return normalize(abs(det).mul(n).sub(grad));
};

/**
 * The lighting model for people: the standard physical model plus skin scatter (wrap lighting tinted red where the light
 * turns away) and strand highlights on hair. `skin` and `hair` are 0..1 masks evaluated per fragment.
 */
class PeopleLighting extends THREE.PhysicalLightingModel {
  constructor(private readonly skin: F, private readonly hair: F, sheen: boolean) {
    super(false, sheen);
  }

  direct(input: Parameters<THREE.PhysicalLightingModel['direct']>[0], builder: THREE.NodeBuilder) {
    super.direct(input, builder);
    const L = input.lightDirection as V3, lightColor = input.lightColor as V3;
    const reflectedLight = input.reflectedLight as unknown as { directDiffuse: V3; directSpecular: V3 };
    const ndl = dot(normalView, L);
    // Skin: light wraps past the terminator and comes back out red (scattered under the skin).
    const wrap = ndl.add(0.5).div(1.5).clamp(0, 1);
    const scatter = wrap.mul(wrap).sub(ndl.clamp(0, 1)).max(0).mul(vec3(0.55, 0.16, 0.08)).add(ndl.clamp(0, 1).mul(vec3(0.04, -0.01, -0.02)));
    reflectedLight.directDiffuse.addAssign(scatter.mul(lightColor).mul(diffuseColor.rgb).mul(1 / Math.PI).mul(this.skin));
    // Hair: highlights run across the strands (Kajiya-Kay); strands are taken to hang down over the head.
    const down = normalize(cameraViewMatrix.mul(vec4(0, -1, 0, 0)).xyz);
    const T = normalize(down.sub(normalView.mul(dot(normalView, down))));
    const H = normalize(L.add(positionViewDirection));
    const strand = (shift: number, power: number) => {
      const t = normalize(T.add(normalView.mul(shift)));
      const th = dot(t, H);
      return pow(sqrt(float(1).sub(th.mul(th)).max(0)), power);
    };
    const spec = strand(0.08, 160).mul(0.35).add(strand(-0.12, 28).mul(diffuseColor.rgb).mul(1.6));
    reflectedLight.directSpecular.addAssign(spec.mul(lightColor).mul(ndl.clamp(0, 1)).mul(this.hair));
  }
}

class PeopleMaterial extends THREE.MeshPhysicalNodeMaterial {
  skinMask: F = float(0);
  hairMask: F = float(0);

  setupLightingModel() {
    return new PeopleLighting(this.skinMask, this.hairMask, this.useSheen) as unknown as THREE.PhysicalLightingModel;
  }
}

/**
 * One material for the whole character (skin, hair, eyes, clothes and code-made gear are one mesh, so a character is a
 * single draw plus its shadow). `tags` = (part, cloth dye slot, gear slot, swing weight); the part picks the shading:
 *  - skin: the body texture times the skin tone, with the face painted from the landmarks (see the header);
 *  - hair: recoloured by brightness, so the strands and shading stay and the colour comes from the look;
 *  - cloth: the outfit atlas; ORM red says how much of a texel is dyed cloth, tags.y which dye;
 *  - gear: vertex colour; `pbr` = (roughness, metalness, glow, dye slot + 1 or 0); tags.z is the gear slot, and hidden
 *    slots collapse to a point.
 * tags.w is how freely a vertex swings (0 fixed .. 1 a free end): it follows `look.sway`.
 */
export function characterMaterial(skin: SourceMaps, hair: SourceMaps, eyes: SourceMaps, outfit: OutfitMaps, face: FaceFrame) {
  const m = new PeopleMaterial({ side: THREE.DoubleSide });
  const tags = attribute<'vec4'>('tags', 'vec4'), part = tags.x;
  const is = (k: number) => part.lessThan(k + 0.5);
  const isSkin = part.lessThan(0.5), isHair = part.greaterThan(0.5).and(part.lessThan(1.5)), isEyes = part.greaterThan(1.5).and(part.lessThan(2.5));
  const isCloth = part.greaterThan(2.5).and(part.lessThan(3.5)), isGear = part.greaterThan(3.5);
  const isBrows = abs(part.sub(PART.brows)).lessThan(0.1), notBrows = float(1).sub(isBrows.toFloat());
  const pick = dyes();
  const q = positionGeometry;
  // Fine detail fades out with distance (it would only shimmer) and never costs anything far away.
  const near = smoothstep(6, 1.2, positionView.z.negate());
  const beard = objFloat((l) => l.beard), scar = objFloat((l) => l.scar), grime = objFloat((l) => l.grime), brows = objFloat((l) => l.brows);
  const hairTone = objColor((k) => k.hair);

  // ---------------------------------------------------------------- skin and face
  const eyeY = face.eyeL[1], eyeZ = face.eyeL[2], eyeX = face.eyeL[0], mouthY = face.mouthY, lipZ = face.lipZ, cornerX = face.cornerX;
  const ax = abs(q.x);
  const xy = vec2(ax, q.y);
  // The face: in front of the ears and above the jaw line.
  const front = smoothstep(eyeZ - 0.07, eyeZ - 0.03, q.z).mul(smoothstep(eyeY - 0.13, eyeY - 0.1, q.y)).mul(smoothstep(eyeY + 0.09, eyeY + 0.06, q.y));
  const lips = smoothstep(1, 0.55, length(vec2(q.x.div(cornerX * 1.02), q.y.sub(mouthY).div(0.0075)))).mul(smoothstep(lipZ - 0.02, lipZ - 0.008, q.z)).mul(front);
  const blush = blob(xy, vec2(eyeX * 1.15, eyeY - 0.032), 0.02, 0.016).mul(0.8).add(blob(vec2(q.x, q.y), vec2(0, eyeY - 0.038), 0.012, 0.01))
    .mul(smoothstep(eyeZ - 0.01, eyeZ + 0.01, q.z)).add(smoothstep(0.07, 0.085, ax).mul(smoothstep(eyeY - 0.05, eyeY - 0.02, q.y)).mul(smoothstep(eyeY + 0.035, eyeY + 0.01, q.y)).mul(0.6)).clamp(0, 1);
  // Beard: cheeks below the cheekbones, chin, jaw and moustache; not on the lips.
  const cheekLine = mix(float(eyeY - 0.03), float(mouthY + 0.013), smoothstep(cornerX * 1.5, cornerX * 0.6, ax));
  const beardZone = smoothstep(cheekLine.add(0.004), cheekLine.sub(0.006), q.y).mul(smoothstep(eyeZ - 0.085, eyeZ - 0.055, q.z))
    .mul(smoothstep(eyeY - 0.155, eyeY - 0.12, q.y)).mul(float(1).sub(lips.mul(1.4)).clamp(0, 1)).mul(smoothstep(0.085, 0.07, ax));
  const bristle = mx_noise_float(q.mul(vec3(520, 260, 520))).mul(0.5).add(0.5);
  const strands = mx_noise_float(q.mul(vec3(140, 40, 140))).mul(0.5).add(0.5);
  const beardCover = beardZone.mul(smoothstep(0.0, 0.35, beard)).mul(mix(bristle, strands.mul(0.6).add(0.55), smoothstep(0.35, 1, beard)).mul(smoothstep(0.0, 0.5, beard).add(beard.mul(0.6))).clamp(0, 1));
  // Brows: a soft dark band under the brow hairs, heavier on some faces.
  const bu = ax.sub(0.012).div(0.042).clamp(0, 1);
  const browY = float(eyeY + 0.021).add(bu.mul(2.2).sin().mul(0.006)).sub(smoothstep(0.65, 1, bu).mul(0.004));
  const browBand = smoothstep(0.006, 0.002, abs(q.y.sub(browY))).mul(smoothstep(0.009, 0.016, ax)).mul(smoothstep(0.058, 0.048, ax)).mul(front);
  // Scar: a pale seam from the brow down over the cheek, on one side.
  const sgn = sign(scar);
  const scarD = segment(vec2(q.x.mul(sgn), q.y), vec2(eyeX + 0.012, eyeY + 0.028), vec2(eyeX - 0.004, eyeY - 0.045)).add(mx_noise_float(q.mul(300)).mul(0.0006));
  const scarMask = smoothstep(0.0022, 0.0007, scarD).mul(abs(scar)).mul(smoothstep(eyeZ - 0.01, eyeZ + 0.005, q.z)).mul(float(1).sub(smoothstep(0.02, 0.012, q.distance(vec3(face.eyeL[0], eyeY, eyeZ).mul(vec3(sgn, 1, 1))))));

  const skinTex = texture(skin.map!).rgb.mul(objColor((l) => l.skin));
  const mottle = mx_noise_float(q.mul(38)).mul(0.06).add(mx_noise_float(q.mul(170)).mul(0.035)).add(1);
  let skinCol: V3 = skinTex.mul(mottle);
  skinCol = skinCol.mul(mix(vec3(1), vec3(1.1, 0.8, 0.76), blush.mul(0.55).add(grime.mul(0.12)).mul(front.add(0.15).clamp(0, 1))));
  skinCol = mix(skinCol, skinCol.mul(vec3(1.18, 0.72, 0.7)), lips.mul(0.55));
  // Short stubble reads as a dark shadow under the skin; a grown beard shows the hair colour.
  skinCol = mix(skinCol, mix(hairTone.mul(0.35).add(skinCol.mul(0.25)), hairTone.mul(0.6), smoothstep(0.35, 0.8, beard)), beardCover.mul(0.92));
  skinCol = mix(skinCol, hairTone.mul(0.8), browBand.mul(brows).mul(0.6));
  skinCol = mix(skinCol, skinCol.mul(vec3(1.25, 0.95, 0.92)).add(0.02), scarMask.mul(0.8));
  const pores = mx_noise_float(q.mul(900)).mul(0.5).add(mx_noise_float(q.mul(2300)).mul(0.5));
  const tZone = blob(vec2(q.x, q.y), vec2(0, eyeY + 0.03), 0.03, 0.03).add(blob(vec2(q.x, q.y), vec2(0, eyeY - 0.03), 0.012, 0.025)).mul(front).clamp(0, 1);
  const skinRoughBase = skin.roughnessMap ? texture(skin.roughnessMap).g.mul(0.3).add(0.5) : float(0.62);
  const skinRough = mix(skinRoughBase.sub(tZone.mul(0.14)).add(pores.mul(0.06)), float(0.32), lips.mul(0.8)).add(beardCover.mul(0.3)).clamp(0.25, 0.9);
  const skinHeight = pores.mul(0.00012).sub(scarMask.mul(0.0005)).add(beardCover.mul(bristle).mul(0.0005)).mul(near);

  // ---------------------------------------------------------------- hair
  const hairTex = texture(hair.map!).rgb;
  const hairCol = hairTone.mul(dot(hairTex, LUMA).div(0.055).clamp(0, 2.2)).mul(mix(float(0.75), float(1), notBrows));

  // ---------------------------------------------------------------- eyes
  const eyeTex = texture(eyes.map!).rgb;
  // No dead black: the darkest iris and pupil texels keep a little colour; the white is not paper white.
  const eyeCol = max(eyeTex.mul(0.78), vec3(0.012, 0.01, 0.009));
  const eyeC = vec3(sign(q.x).mul(eyeX), eyeY, eyeZ);
  const lidShade = smoothstep(0.1, 0.85, q.y.sub(eyeY).div(face.eyeRadius));
  const eyeShaded = eyeCol.mul(mix(float(1), float(0.45), lidShade)).mul(smoothstep(face.eyeRadius * 1.02, face.eyeRadius * 0.6, length(q.xy.sub(eyeC.xy))).mul(0.25).add(0.75));

  // ---------------------------------------------------------------- cloth (outfit atlas)
  const col = texture(outfit.color), orm = texture(outfit.orm);
  const lum = dot(col.rgb, LUMA);
  // Dye brightness follows the texture's shading around its own average (peasant linen is pale, ranger cloth dark).
  const ref = select(attribute<'vec2'>('uv', 'vec2').x.lessThan(0.5), float(0.42), float(0.13));
  const dyeCol = pick(tags.y);
  const dyed = dyeCol.mul(lum.div(ref).clamp(0.15, 1.8));
  const leatherCol = col.rgb.mul(objColor((l) => l.leather));
  const wear = mx_noise_float(q.mul(9)).mul(0.5).add(0.5);
  const scuff = mx_noise_float(q.mul(vec3(80, 18, 80))).mul(0.5).add(0.5);
  // Dust climbs from the ground: boots and hems carry most of it.
  const dust = smoothstep(0.75, 0.05, q.y).mul(wear.mul(0.7).add(0.3)).mul(grime.mul(0.9).add(0.15)).clamp(0, 1);
  const DUST = vec3(0.34, 0.27, 0.19);
  let clothCol: V3 = mix(leatherCol.mul(mix(float(0.78), float(1.12), scuff)), dyed.mul(wear.mul(0.16).add(0.92)), orm.r);
  clothCol = mix(clothCol, clothCol.mul(0.6).add(DUST.mul(0.45)), dust.mul(0.55));
  const weave = mx_noise_float(q.mul(vec3(700, 90, 700))).mul(0.5).add(mx_noise_float(q.mul(vec3(90, 700, 90))).mul(0.5));
  const wrinkles = mx_noise_float(q.mul(vec3(14, 5, 14))).mul(0.0022).add(mx_noise_float(q.mul(vec3(40, 12, 40))).mul(0.0008));
  const clothRough = mix(orm.g.mul(0.8).add(0.18).add(scuff.mul(0.18).sub(0.1)), orm.g.mul(0.35).add(0.62), orm.r).add(dust.mul(0.15)).clamp(0.2, 1);
  const clothHeight = wrinkles.add(weave.mul(0.00012).mul(orm.r).mul(near));

  // ---------------------------------------------------------------- code-made gear
  const vc = attribute<'vec3'>('color', 'vec3'), pbr = attribute<'vec4'>('pbr', 'vec4');
  const grain = mx_noise_float(q.mul(90)).mul(0.1).add(mx_noise_float(q.mul(11)).mul(0.08)).add(1);
  const metal = pbr.y;
  const gearDyed = pbr.w.greaterThan(0.5);
  const gearBase = select(gearDyed, pick(pbr.w.sub(1)).mul(vc.x), vc);
  // Brass and gold: brighter, with darker patina in the low spots; leather and wood get grain and scuffs.
  const patina = smoothstep(0.55, 0.85, wear).mul(0.5);
  const metalCol = mix(gearBase.mul(1.12), gearBase.mul(vec3(0.5, 0.52, 0.42)), patina);
  let gearCol: V3 = select(metal.greaterThan(0.5), metalCol, gearBase.mul(grain).mul(mix(float(0.8), float(1.1), scuff)));
  gearCol = mix(gearCol, gearCol.mul(0.6).add(DUST.mul(0.45)), dust.mul(float(1).sub(metal)).mul(0.5));
  const gearRough = select(metal.greaterThan(0.5), pbr.x.mul(0.7).add(patina.mul(0.35)).add(scuff.mul(0.08)), pbr.x.mul(mix(float(1), grain, 0.5)).add(scuff.mul(0.25).sub(0.12))).clamp(0.08, 1);
  const gearHeight = select(gearDyed, wrinkles.mul(0.6).add(weave.mul(0.0001).mul(near)), scuff.mul(0.00025).mul(near));

  // ---------------------------------------------------------------- assemble
  m.colorNode = select(is(PART.skin), skinCol, select(is(PART.hair), hairCol, select(is(PART.eyes), eyeShaded, select(is(PART.cloth), clothCol, gearCol))));
  m.roughnessNode = select(is(PART.skin), skinRough, select(is(PART.hair), mix(float(0.8), float(0.42), notBrows), select(is(PART.eyes), float(0.04), select(is(PART.cloth), clothRough, gearRough))));
  m.metalnessNode = select(isCloth, orm.b, select(isGear, metal, float(0)));
  m.iorNode = select(isSkin, float(1.4), select(isEyes, float(1.38), float(1.5)));
  // Fabric sheen: a soft lighter rim on dyed cloth and dyed gear (sashes, coat skirts, bandanas).
  // Felt and undyed cloth gear (hats, sash knots) are soft too; they lose most of their mirror-like reflection.
  const felt = isGear.toFloat().mul(float(1).sub(gearDyed.toFloat())).mul(smoothstep(0.8, 0.88, pbr.x)).mul(float(1).sub(metal));
  const clothish = isCloth.toFloat().mul(orm.r).add(isGear.toFloat().mul(gearDyed.toFloat()));
  m.sheenNode = mix(dyeCol, vec3(1), 0.35).mul(0.55).mul(clothish).add(mix(vec3(gearBase), vec3(0.6), 0.6).mul(0.5).mul(felt));
  m.specularIntensityNode = float(1).sub(felt.mul(0.6)).sub(clothish.mul(0.3)).sub(beardCover.mul(isSkin.toFloat()).mul(0.5));
  m.sheenRoughnessNode = float(0.5);
  const flat = normalView;
  const base = select(is(PART.skin), skin.normalMap ? normalMap(texture(skin.normalMap)) : flat,
    select(is(PART.hair), hair.normalMap ? normalMap(texture(hair.normalMap)) : flat, select(is(PART.cloth), select(is(PART.eyes), flat, normalMap(texture(outfit.normal))), flat)));
  const height = select(is(PART.skin), skinHeight, select(is(PART.hair), float(0), select(is(PART.eyes), float(0), select(is(PART.cloth), clothHeight, gearHeight))));
  m.normalNode = bump(base, height);
  m.skinMask = isSkin.toFloat().mul(float(1).sub(beardCover.mul(0.6)));
  m.hairMask = isHair.toFloat().mul(notBrows).add(isSkin.toFloat().mul(beardCover).mul(0.12));

  // Rim: sky light caught at grazing angles (plus the sun when it is behind the figure), so people read against the set.
  const rim = Fn(() => {
    const f = pow(float(1).sub(dot(normalView, positionViewDirection).clamp(0, 1)), 5);
    const sunView = normalize(cameraViewMatrix.mul(vec4(U.sunDir, 0)).xyz);
    const back = smoothstep(0.0, 0.8, dot(sunView, positionViewDirection.negate()));
    return f.mul(U.ambient.mul(0.35).add(U.sunColor.mul(back).mul(0.045)));
  })();
  // Eyes: a catch light from a soft key above the camera, scaled with the light around.
  const catchDir = normalize(vec3(0.3, 0.45, 1));
  const catchLight = smoothstep(0.972, 0.99, dot(normalView, catchDir)).mul(U.ambient.mul(1.2).add(U.sunColor.mul(0.05))).mul(isEyes.toFloat());
  const glow = select(isGear, vc.mul(pbr.z).mul(4), vec3(0));
  m.emissiveNode = glow.add(rim.mul(mix(vec3(1), m.colorNode as V3, 0.5)).mul(float(1).sub(isEyes.toFloat())).mul(notBrows)).add(catchLight).add(flashNode());

  const visible = mod(floor(objFloat((l) => l.gearMask).div(exp2(tags.z))), 2);
  m.positionNode = positionLocal.add(objVec((l) => l.sway).mul(tags.w)).mul(visible);
  return m;
}

/** Code-made props that are not worn (chest, thrown bomb, the shovel while digging): vertex colour and `pbr`, no dyes. */
export function propMaterial() {
  const m = new THREE.MeshStandardNodeMaterial();
  const vc = attribute<'vec3'>('color', 'vec3'), pbr = attribute<'vec4'>('pbr', 'vec4');
  const grain = mx_noise_float(positionGeometry.mul(60)).mul(0.1).add(mx_noise_float(positionGeometry.mul(7)).mul(0.08)).add(1);
  const wear = mx_noise_float(positionGeometry.mul(9)).mul(0.5).add(0.5);
  const patina = smoothstep(0.55, 0.85, wear).mul(0.45).mul(pbr.y);
  m.colorNode = mix(vc.mul(mix(grain, float(1), pbr.y)).mul(mix(float(1), float(1.1), pbr.y)), vc.mul(vec3(0.5, 0.52, 0.42)), patina);
  m.roughnessNode = pbr.x.mul(mix(float(1), grain, 0.5)).add(patina.mul(0.3));
  m.metalnessNode = pbr.y;
  m.emissiveNode = vc.mul(pbr.z).mul(4);
  return m;
}
