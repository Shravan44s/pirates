'use client';

import { useEffect, useRef } from 'react';
import { ISLANDS } from '@game/story/data';
import { hudStore, type HudState, type MapMarker } from '@game/ui-bridge/store';
import { BIOME_TINT, bearingOf, coastline, traceSmooth } from '../mapGeo';
import { waypointOf } from '../useHud';

const COAST = ISLANDS.map((i) => ({ i, pts: coastline(i, 28) }));

/** Marker styles shared by the minimap and the big map. */
export const MARKER_STYLE: Record<MapMarker['kind'], { color: string; r: number }> = {
  player: { color: '#f8dc8e', r: 6 },
  ship: { color: '#bfe6e2', r: 4 },
  enemyShip: { color: '#e0574a', r: 5 },
  merchant: { color: '#e8c14a', r: 4 },
  island: { color: '#d9c8a2', r: 3 },
  objective: { color: '#f8dc8e', r: 6 },
  dig: { color: '#ff8a3d', r: 5 },
  enemy: { color: '#e0574a', r: 3.5 },
  camp: { color: '#c98f2c', r: 4 },
  port: { color: '#4fd1a5', r: 5 },
};

function drawMarker(ctx: CanvasRenderingContext2D, m: MapMarker, x: number, y: number, rot: number, k: number, t: number) {
  const st = MARKER_STYLE[m.kind];
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = st.color;
  ctx.strokeStyle = 'rgba(8,10,14,.85)';
  ctx.lineWidth = 1.5 * k;
  const r = st.r * k;
  if (m.kind === 'player' || m.kind === 'ship' || m.kind === 'enemyShip' || m.kind === 'merchant') {
    // Ships point the way they sail. Canvas y grows down and the chart is turned by `rot`.
    ctx.rotate(bearingOf(m.heading ?? 0) + rot);
    ctx.beginPath();
    ctx.moveTo(0, -r * 1.5);
    ctx.lineTo(r, r);
    ctx.lineTo(0, r * 0.45);
    ctx.lineTo(-r, r);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  } else if (m.kind === 'objective' || m.kind === 'dig') {
    const pulse = 1 + 0.25 * Math.sin(t * 4);
    ctx.globalAlpha = 0.35;
    ctx.beginPath();
    ctx.arc(0, 0, r * 1.9 * pulse, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.lineWidth = 2.4 * k;
    ctx.strokeStyle = st.color;
    ctx.beginPath();
    ctx.moveTo(-r * 0.8, -r * 0.8);
    ctx.lineTo(r * 0.8, r * 0.8);
    ctx.moveTo(r * 0.8, -r * 0.8);
    ctx.lineTo(-r * 0.8, r * 0.8);
    ctx.stroke();
  } else {
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
}

/**
 * Round minimap, drawn on a 2D canvas: the player in the middle, the chart turned so the camera's view is up, islands from
 * ISLANDS and markers from hud.markers. Redraws only while something changes (and gently for pulsing markers).
 */
export function Minimap({ size = 150, range = 900 }: { size?: number; range?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const north = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const cv = ref.current!;
    const ctx = cv.getContext('2d')!;
    let raf = 0;
    let last = 0;
    let fitted = -1e9;
    // One backing pixel per screen pixel: the HUD zoom, the display density and moving to another screen all change that
    // without a React render, so it is checked once a second (up to 4x the CSS size, the map is drawn in its units).
    const fit = () => {
      const px = Math.round(Math.max(size, Math.min(size * 4, cv.getBoundingClientRect().width * (devicePixelRatio || 1))));
      if (cv.width !== px) cv.width = cv.height = px;
    };

    const draw = (t: number) => {
      raf = requestAnimationFrame(draw);
      if (t - last < 66) return; // ~15 fps is plenty for a map
      last = t;
      if (t - fitted > 1000) { fitted = t; fit(); }
      const s: HudState = hudStore.getState();
      const me = s.markers.find((m) => m.kind === 'player') ?? { x: 0, z: 0 };
      const W = cv.width, k = W / size, c = W / 2, scale = (W / 2) / range;
      const rot = -bearingOf(s.compass); // turn the chart so the camera looks up the map
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, W, W);
      ctx.save();
      ctx.beginPath();
      ctx.arc(c, c, c, 0, Math.PI * 2);
      ctx.clip();
      const sea = ctx.createRadialGradient(c, c, 0, c, c, c);
      sea.addColorStop(0, '#1b5561');
      sea.addColorStop(1, '#0a232b');
      ctx.fillStyle = sea;
      ctx.fillRect(0, 0, W, W);
      // World to canvas: x east -> right, z south -> down (as seen from above), then the camera turn.
      ctx.translate(c, c);
      ctx.rotate(rot);
      ctx.scale(scale, scale);
      ctx.translate(-me.x, -me.z);
      // grid
      ctx.strokeStyle = 'rgba(191,230,226,.07)';
      ctx.lineWidth = 1 / scale;
      const g = 250, gx = Math.floor((me.x - range * 1.5) / g) * g, gz = Math.floor((me.z - range * 1.5) / g) * g;
      ctx.beginPath();
      for (let x = gx; x < me.x + range * 1.5; x += g) { ctx.moveTo(x, me.z - range * 1.5); ctx.lineTo(x, me.z + range * 1.5); }
      for (let z = gz; z < me.z + range * 1.5; z += g) { ctx.moveTo(me.x - range * 1.5, z); ctx.lineTo(me.x + range * 1.5, z); }
      ctx.stroke();
      for (const { i, pts } of COAST) {
        if (Math.abs(i.x - me.x) > range * 1.6 + i.radius || Math.abs(i.z - me.z) > range * 1.6 + i.radius) continue;
        const real = s.coasts?.[i.id];
        const p = real ?? pts.map(([x, z]) => [i.x + x, i.z + z] as [number, number]);
        ctx.fillStyle = 'rgba(127,196,190,.22)';
        traceSmooth(ctx, p.map(([x, z]) => [i.x + (x - i.x) * 1.12, i.z + (z - i.z) * 1.12] as [number, number]));
        ctx.fill();
        ctx.fillStyle = BIOME_TINT[i.biome];
        traceSmooth(ctx, p);
        ctx.fill();
        ctx.strokeStyle = '#e9d8ae';
        ctx.lineWidth = 2 / scale;
        ctx.stroke();
      }
      ctx.restore();
      // markers, drawn upright in screen space
      const cos = Math.cos(rot), sin = Math.sin(rot);
      const way = waypointOf(s);
      for (const m of way ? [...s.markers, { id: 'waypoint', kind: 'objective' as const, x: way.x, z: way.z }] : s.markers) {
        if (m.kind === 'island') continue;
        const dx = (m.x - me.x) * scale, dy = (m.z - me.z) * scale;
        let x = dx * cos - dy * sin, y = dx * sin + dy * cos;
        const d = Math.hypot(x, y), edge = c - 7 * k;
        const off = d > edge;
        if (off) {
          if (m.kind !== 'objective' && m.kind !== 'enemyShip' && m.kind !== 'dig') continue;
          x *= edge / d;
          y *= edge / d;
        }
        drawMarker(ctx, m, c + x, c + y, rot, k * (off ? 0.8 : 1), t / 1000);
      }
      // rim shading
      const rim = ctx.createRadialGradient(c, c, c * 0.7, c, c, c);
      rim.addColorStop(0, 'rgba(0,0,0,0)');
      rim.addColorStop(1, 'rgba(0,0,0,.45)');
      ctx.fillStyle = rim;
      ctx.beginPath();
      ctx.arc(c, c, c, 0, Math.PI * 2);
      ctx.fill();
      // north pip follows the rim
      if (north.current) {
        const a = rot - Math.PI / 2;
        const rr = size / 2 - 1;
        north.current.style.transform = `translate(${size / 2 + Math.cos(a) * rr}px, ${size / 2 + Math.sin(a) * rr}px) translate(-50%, -50%)`;
      }
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [size, range]);

  // The brass rim is part of the box (not hung outside it), so the map lines up with the HUD edge like everything else.
  // Rim and north pip follow the map's size, which the HUD sets from its scale.
  const rim = Math.max(4, Math.round(size / 29));
  const pip = Math.max(16, Math.round(size / 8));
  return (
    <div className="relative rounded-full bg-gradient-to-b from-[#f4d98f] via-[#a8721f] to-[#5a3c10] p-[1.5px] shadow-[0_10px_30px_-8px_rgba(0,0,0,.8)]" style={{ width: size + rim * 2, height: size + rim * 2 }}>
      <div className="h-full w-full rounded-full bg-[#0a1216]" />
      <div className="absolute" style={{ inset: rim, width: size, height: size }}>
        <canvas ref={ref} className="relative block rounded-full" style={{ width: size, height: size }} />
        <span ref={north} className="absolute left-0 top-0 grid place-items-center rounded-full bg-blood font-engraved font-bold leading-none text-parchment ring-1 ring-black/60" style={{ width: pip, height: pip, fontSize: Math.round(pip * 0.56) }}>
          N
        </span>
      </div>
    </div>
  );
}
