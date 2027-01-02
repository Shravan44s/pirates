/**
 * Chart geometry shared by the website map, the minimap and the full-screen map. The world is laid out with x east and
 * z SOUTH (north is -Z: world/layouts.ts), so on a chart x goes right and z goes down, exactly as seen from above.
 * Headings in the game are yaws (forward = (sin yaw, cos yaw)); `bearingOf` turns one into a compass bearing.
 */
import { ISLANDS, type IslandDef } from '@game/story/data';

/** The sea the chart shows, in world metres, with a margin round the islands. */
export const WORLD = (() => {
  const pad = 650;
  const xs = ISLANDS.flatMap((i) => [i.x - i.radius, i.x + i.radius]);
  const zs = ISLANDS.flatMap((i) => [i.z - i.radius, i.z + i.radius]);
  return { minX: Math.min(...xs) - pad, maxX: Math.max(...xs) + pad, minZ: Math.min(...zs) - pad, maxZ: Math.max(...zs) + pad };
})();

function hash(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return ((h ^= h >>> 16) >>> 0) / 4294967296;
  };
}

/** Compass bearing (0 north, clockwise seen from above) of a yaw. */
export const bearingOf = (yaw: number) => Math.PI - yaw;
/** Compass bearing of the direction (dx, dz). */
export const bearingTo = (dx: number, dz: number) => Math.atan2(dx, -dz);

/** A coastline for an island: points round its centre, in world metres relative to the centre (x east, z south). */
export function coastline(island: Pick<IslandDef, 'id' | 'radius'>, n = 36): [number, number][] {
  const rnd = hash(island.id);
  const k1 = rnd() * 6.28, k2 = rnd() * 6.28, k3 = rnd() * 6.28;
  const a1 = 0.16 + rnd() * 0.12, a2 = 0.08 + rnd() * 0.08, a3 = 0.05 + rnd() * 0.05;
  const stretch = 0.75 + rnd() * 0.4, tilt = rnd() * Math.PI;
  const pts: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    const t = (i / n) * Math.PI * 2;
    const r = island.radius * 0.78 * (1 + a1 * Math.sin(2 * t + k1) + a2 * Math.sin(3 * t + k2) + a3 * Math.sin(7 * t + k3));
    const x = Math.cos(t) * r, z = Math.sin(t) * r * stretch;
    pts.push([x * Math.cos(tilt) - z * Math.sin(tilt), x * Math.sin(tilt) + z * Math.cos(tilt)]);
  }
  return pts;
}

/** Smooth closed SVG path through points already in chart units. */
export function smoothPath(pts: [number, number][]) {
  const n = pts.length;
  let d = '';
  for (let i = 0; i < n; i++) {
    const p0 = pts[(i - 1 + n) % n], p1 = pts[i], p2 = pts[(i + 1) % n], p3 = pts[(i + 2) % n];
    if (i === 0) d += `M${p1[0].toFixed(1)} ${p1[1].toFixed(1)}`;
    const c1x = p1[0] + (p2[0] - p0[0]) / 6, c1y = p1[1] + (p2[1] - p0[1]) / 6;
    const c2x = p2[0] - (p3[0] - p1[0]) / 6, c2y = p2[1] - (p3[1] - p1[1]) / 6;
    d += `C${c1x.toFixed(1)} ${c1y.toFixed(1)} ${c2x.toFixed(1)} ${c2y.toFixed(1)} ${p2[0].toFixed(1)} ${p2[1].toFixed(1)}`;
  }
  return d + 'Z';
}

/** Trace the same smooth outline on a 2D canvas. */
export function traceSmooth(ctx: CanvasRenderingContext2D, pts: [number, number][]) {
  const n = pts.length;
  ctx.beginPath();
  for (let i = 0; i < n; i++) {
    const p0 = pts[(i - 1 + n) % n], p1 = pts[i], p2 = pts[(i + 1) % n], p3 = pts[(i + 2) % n];
    if (i === 0) ctx.moveTo(p1[0], p1[1]);
    ctx.bezierCurveTo(p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6, p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6, p2[0], p2[1]);
  }
  ctx.closePath();
}

export const BIOME_TINT: Record<IslandDef['biome'], string> = {
  tropical: '#6f9a4a',
  jungle: '#3f7a3c',
  volcanic: '#5b4a44',
  fort: '#8a8170',
  reef: '#79a79a',
  mangrove: '#58744a',
  storm: '#5d6470',
};
