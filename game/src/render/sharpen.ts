/**
 * Contrast-adaptive sharpening: AMD FidelityFX FSR 1's RCAS (MIT), the same maths as three's SharpenNode, but folded into
 * the pass that reads it so it needs no render target of its own. It restores the crispness that temporal anti-aliasing
 * and a render scale below 1 take away, and its limiter keeps it from ringing on edges that are already hard.
 *
 *   const c = rcas(ldr, sharpness, uv());   // ldr: the display-referred image (0..1) at output resolution
 *
 * `sharpness` is in stops: 0 is the strongest, 1 moderate, 2 gentle, 4+ nearly none.
 */
import { Fn, exp2, float, floor, int, max, min, vec2, vec3 } from 'three/tsl';
import type { Node, TextureNode } from 'three/webgpu';

/** Lobe limit of RCAS: how far one pass may push a pixel past its neighbours. */
const LIMIT = 0.25 - 1 / 16;

export const rcas = (tex: TextureNode, sharpness: Node<'float'>, uvNode: Node<'vec2'>) =>
  Fn(() => {
    const size = vec2(tex.size(int(0)) as Node<'ivec2'>);
    const texel = vec2(1).div(size).toConst();
    // Sample at this pixel's texel centre and its four neighbours' (exact texels under linear filtering). The cross is
    // symmetric, so which way the texture's rows run does not matter.
    const c = floor(uvNode.mul(size)).add(0.5).mul(texel).toConst();
    const e = tex.sample(c).rgb.toConst();
    const b = tex.sample(c.sub(vec2(0, texel.y))).rgb;
    const d = tex.sample(c.sub(vec2(texel.x, 0))).rgb;
    const f = tex.sample(c.add(vec2(texel.x, 0))).rgb;
    const h = tex.sample(c.add(vec2(0, texel.y))).rgb;
    const mn4 = min(min(b, d), min(f, h)).toConst();
    const mx4 = max(max(b, d), max(f, h)).toConst();
    // How much sharpening the local contrast tolerates before clipping at black or white (guarded against 0 / 0).
    const hitMin = min(mn4, e).div(mx4.mul(4).max(1e-4));
    const hitMax = vec3(1).sub(max(mx4, e)).div(mn4.mul(4).sub(4).min(-1e-4));
    const lobeRGB = max(hitMin.negate(), hitMax);
    const lobe = max(float(-LIMIT), min(max(lobeRGB.r, max(lobeRGB.g, lobeRGB.b)), 0)).mul(exp2(sharpness.negate())).toConst();
    return b.add(d).add(f).add(h).mul(lobe).add(e).div(lobe.mul(4).add(1));
  })();
