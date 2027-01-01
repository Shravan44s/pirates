/**
 * The shape of each ship class (proportions, decks, gun rows, masts and sails) and the faction liveries.
 * Only the numbers that are not in story/data.ts (length, masts, guns per side come from SHIPS).
 */
import * as THREE from 'three/webgpu';
import type { Faction } from '../core/types';
import { SHIPS, type ShipClass, type ShipSpec } from '../story/data';

export interface MastDesign {
  /** Position along the hull (m, +bow). */
  z: number;
  /** Height of the masthead above the waterline (m). */
  top: number;
  /** Square sails from the top down: 0..3 (topgallant, topsail, course). */
  square: number;
  /** Fore-and-aft sail on this mast: a gaff mainsail (with boom) or a spanker. */
  gaff: boolean;
  /** Yard length multiplier. */
  yard: number;
}

export interface ShipDesign {
  spec: ShipSpec;
  L: number;
  /** Maximum beam (m). */
  B: number;
  /** Draft: keel depth below the waterline (m). */
  D: number;
  /** Weather deck height above the waterline at midships (m). */
  deckY: number;
  /** Bulwark height above the deck (m). */
  bulwark: number;
  /** Rise of the sheer line at the bow and the stern (m). */
  bowRise: number;
  sternRise: number;
  /** Raised decks: quarterdeck (aft of z0) and forecastle (forward of z0), with their height step. */
  quarter: { z0: number; h: number } | null;
  poop: { z0: number; h: number } | null;
  forecastle: { z0: number; h: number } | null;
  /** Centre heights of each row of gunports (m above waterline). The last row may be on the weather deck. */
  gunRows: number[];
  gunsPerRow: number[];
  /** Gun-barrel length (m). */
  gun: number;
  masts: MastDesign[];
  bowsprit: { len: number; angle: number };
  jibs: number;
  /** Stern gallery (balcony) and how many windows across the transom. */
  gallery: boolean;
  windows: number;
  /** Stern lanterns. */
  lanterns: number;
}

function design(id: ShipClass): ShipDesign {
  const spec = SHIPS[id];
  const L = spec.length;
  const rows = (n: number, ys: number[]) => {
    const per = Math.ceil(spec.gunsPerSide / n);
    const out: number[] = [];
    let left = spec.gunsPerSide;
    for (let i = 0; i < n; i++) { const k = Math.min(per, left); out.push(k); left -= k; }
    return { gunRows: ys.slice(0, n), gunsPerRow: out };
  };
  switch (id) {
    case 'sloop':
      return {
        spec, L, B: L * 0.3, D: 1.9, deckY: 1.25, bulwark: 0.95, bowRise: 0.9, sternRise: 0.7,
        quarter: { z0: -L * 0.28, h: 0.55 }, poop: null, forecastle: null,
        ...rows(1, [1.25 + 0.5]), gun: 1.5,
        masts: [{ z: L * 0.1, top: L * 1.15, square: 1, gaff: true, yard: 0.9 }],
        bowsprit: { len: L * 0.36, angle: 0.24 }, jibs: 2, gallery: false, windows: 3, lanterns: 1,
      };
    case 'brigantine':
      return {
        spec, L, B: L * 0.28, D: 2.5, deckY: 1.6, bulwark: 1.0, bowRise: 1.1, sternRise: 0.9,
        quarter: { z0: -L * 0.26, h: 0.9 }, poop: null, forecastle: { z0: L * 0.33, h: 0.6 },
        ...rows(1, [1.6 + 0.55]), gun: 1.8,
        masts: [
          { z: L * 0.22, top: L * 1.0, square: 3, gaff: false, yard: 0.92 },
          { z: -L * 0.1, top: L * 1.06, square: 0, gaff: true, yard: 1 },
        ],
        bowsprit: { len: L * 0.32, angle: 0.24 }, jibs: 3, gallery: false, windows: 4, lanterns: 1,
      };
    case 'frigate':
      return {
        spec, L, B: L * 0.27, D: 3.6, deckY: 3.6, bulwark: 1.15, bowRise: 1.2, sternRise: 1.1,
        quarter: { z0: -L * 0.2, h: 0.4 }, poop: null, forecastle: { z0: L * 0.3, h: 0.35 },
        ...rows(1, [2.1]), gun: 2.2,
        masts: [
          { z: L * 0.27, top: L * 0.92, square: 3, gaff: false, yard: 0.9 },
          { z: -L * 0.02, top: L * 1.0, square: 3, gaff: false, yard: 1 },
          { z: -L * 0.3, top: L * 0.74, square: 2, gaff: true, yard: 0.72 },
        ],
        bowsprit: { len: L * 0.28, angle: 0.26 }, jibs: 3, gallery: true, windows: 6, lanterns: 3,
      };
    case 'galleon':
      return {
        spec, L, B: L * 0.31, D: 4.2, deckY: 5.3, bulwark: 1.1, bowRise: 1.6, sternRise: 1.3,
        quarter: { z0: -L * 0.14, h: 1.9 }, poop: { z0: -L * 0.32, h: 1.8 }, forecastle: { z0: L * 0.28, h: 1.9 },
        ...rows(2, [2.2, 4.2]), gun: 2.3,
        masts: [
          { z: L * 0.27, top: L * 0.82, square: 2, gaff: false, yard: 0.9 },
          { z: -L * 0.02, top: L * 0.9, square: 3, gaff: false, yard: 1 },
          { z: -L * 0.27, top: L * 0.66, square: 1, gaff: true, yard: 0.7 },
        ],
        bowsprit: { len: L * 0.26, angle: 0.32 }, jibs: 2, gallery: true, windows: 7, lanterns: 3,
      };
    case 'manowar':
      return {
        spec, L, B: L * 0.28, D: 5.2, deckY: 7.5, bulwark: 1.2, bowRise: 1.4, sternRise: 1.4,
        quarter: { z0: -L * 0.16, h: 0.4 }, poop: { z0: -L * 0.36, h: 1.6 }, forecastle: { z0: L * 0.3, h: 0.35 },
        ...rows(3, [2.2, 4.3, 6.4]), gun: 2.6,
        masts: [
          { z: L * 0.27, top: L * 0.92, square: 3, gaff: false, yard: 0.9 },
          { z: -L * 0.02, top: L * 1.0, square: 3, gaff: false, yard: 1 },
          { z: -L * 0.29, top: L * 0.74, square: 2, gaff: true, yard: 0.72 },
        ],
        bowsprit: { len: L * 0.27, angle: 0.27 }, jibs: 3, gallery: true, windows: 8, lanterns: 3,
      };
  }
}

const cache = new Map<ShipClass, ShipDesign>();
export function shipDesign(id: ShipClass): ShipDesign {
  let d = cache.get(id);
  if (!d) { d = design(id); cache.set(id, d); }
  return d;
}

export interface Livery {
  /** Hull paint from the sheer downwards. */
  upper: THREE.Color;
  /** Band along each row of gunports. */
  ports: THREE.Color;
  wale: THREE.Color;
  /** Between the lowest wale and the waterline. */
  lower: THREE.Color;
  /** Below the waterline: tar, white stuff or copper. */
  bottom: THREE.Color;
  bottomMetal: number;
  trim: THREE.Color;
  /** Inside of the bulwarks, port lids. */
  inner: THREE.Color;
  deck: THREE.Color;
  /** Masts and spars. */
  spar: THREE.Color;
  rope: THREE.Color;
  /** How much bare wood grain shows through the hull paint (0..1). */
  grain: number;
  /** Lantern / stern-window glow colour. */
  glow: THREE.Color;
}

const C = (hex: number) => new THREE.Color(hex);

export const LIVERIES: Record<Faction, Livery> = {
  player: {
    upper: C(0x6b5845), ports: C(0x4a3b2d), wale: C(0x1d1915), lower: C(0x7a6650), bottom: C(0x2a2420), bottomMetal: 0,
    trim: C(0x9a7a3c), inner: C(0x6e4f33), deck: C(0xb09a7a), spar: C(0x5e4630), rope: C(0x4a3c2a), grain: 1, glow: C(0xffb35c),
  },
  navy: {
    upper: C(0x14244a), ports: C(0xc79a3b), wale: C(0x0b0d12), lower: C(0x1a2b52), bottom: C(0x8a5a32), bottomMetal: 0.85,
    trim: C(0xd4aa48), inner: C(0x8a2a1c), deck: C(0xc2ab86), spar: C(0x6b4f34), rope: C(0x3a2f22), grain: 0.35, glow: C(0xffc070),
  },
  pirate: {
    upper: C(0x141212), ports: C(0x6a1410), wale: C(0x060606), lower: C(0x1c1816), bottom: C(0x0f0d0c), bottomMetal: 0,
    trim: C(0x8a1c14), inner: C(0x3a1512), deck: C(0x8c7a62), spar: C(0x2e241c), rope: C(0x2a231b), grain: 0.5, glow: C(0xff7a3c),
  },
  merchant: {
    upper: C(0x8a6a48), ports: C(0x2f4f3c), wale: C(0x241c16), lower: C(0x9a7a56), bottom: C(0xd8d0bc), bottomMetal: 0,
    trim: C(0xb08a4a), inner: C(0x7a5c3c), deck: C(0xc4ae8a), spar: C(0x7a5a3a), rope: C(0x554631), grain: 1, glow: C(0xffc078),
  },
};
