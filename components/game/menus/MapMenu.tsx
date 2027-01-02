'use client';

import { useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ISLANDS, type IslandDef } from '@game/story/data';
import { commands, type MapMarker } from '@game/ui-bridge/store';
import { Icon } from '@/components/ui/Icon';
import { resume, useHud } from '../useHud';
import { BIOME_TINT, WORLD, coastline, smoothPath } from '../mapGeo';
import { MARKER_STYLE } from '../hud/Minimap';
import { glide } from '../hud/Bits';
import { Backdrop } from './Frame';

const BIOME_NAME: Record<IslandDef['biome'], string> = { tropical: 'Tropical', jungle: 'Jungle', volcanic: 'Volcanic', fort: 'Fortress', reef: 'Reef', mangrove: 'Mangrove', storm: 'Storm' };
const FULL = { x: WORLD.minX, y: WORLD.minZ, w: WORLD.maxX - WORLD.minX, h: WORLD.maxZ - WORLD.minZ };

function MarkerGlyph({ m, k }: { m: MapMarker; k: number }) {
  const st = MARKER_STYLE[m.kind];
  const r = st.r * 9 * k;
  const ship = m.kind === 'player' || m.kind === 'ship' || m.kind === 'enemyShip' || m.kind === 'merchant';
  if (ship) {
    const deg = ((Math.PI - (m.heading ?? 0)) * 180) / Math.PI; // yaw to compass bearing
    return (
      <g transform={`translate(${m.x} ${m.z}) rotate(${deg})`}>
        {m.kind === 'player' && <circle r={r * 2.6} fill="#c8861f" opacity=".25"><animate attributeName="r" values={`${r * 1.8};${r * 3};${r * 1.8}`} dur="2.4s" repeatCount="indefinite" /></circle>}
        <path d={`M0 ${-r * 1.6} L${r} ${r} L0 ${r * 0.4} L${-r} ${r} Z`} fill={m.kind === 'player' ? '#c8861f' : st.color} stroke="#1a1208" strokeWidth={r * 0.25} />
      </g>
    );
  }
  if (m.kind === 'objective' || m.kind === 'dig') {
    return (
      <g transform={`translate(${m.x} ${m.z})`}>
        <circle r={r * 2.2} fill={st.color} opacity=".22"><animate attributeName="opacity" values=".1;.35;.1" dur="2s" repeatCount="indefinite" /></circle>
        <path d={`M${-r} ${-r} L${r} ${r} M${r} ${-r} L${-r} ${r}`} stroke="#8a2b1d" strokeWidth={r * 0.55} strokeLinecap="round" />
      </g>
    );
  }
  return <circle cx={m.x} cy={m.z} r={r * 0.8} fill={st.color} stroke="#1a1208" strokeWidth={r * 0.2} />;
}

/** The full chart: islands, markers, tap the sea to set a course, tap an island for details. Drag to pan, wheel or buttons to zoom. */
const MAP_KEYS = ['KeyM'];

export function MapMenu() {
  const markers = useHud((s) => s.markers);
  const objective = useHud((s) => s.objective);
  const svg = useRef<SVGSVGElement>(null);
  const [vb, setVb] = useState(FULL);
  const [course, setCourse] = useState<{ x: number; z: number; n: number } | null>(null);
  const [pick, setPick] = useState<IslandDef | null>(null);
  const drag = useRef<{ id: number; sx: number; sy: number; moved: boolean; last: DOMPoint } | null>(null);
  const zoom = FULL.w / vb.w;
  const k = 1 / Math.sqrt(zoom);
  const player = markers.find((m) => m.kind === 'player');
  const coasts = useHud((s) => s.coasts);
  const shapes = useMemo(() => ISLANDS.map((i) => {
    // The real coastline once the game has traced it, else a rough outline.
    const pts = coasts?.[i.id] ?? coastline(i).map(([x, z]) => [i.x + x, i.z + z] as [number, number]);
    return { i, d: smoothPath(pts), shoal: smoothPath(pts.map(([x, z]) => [i.x + (x - i.x) * 1.2, i.z + (z - i.z) * 1.2] as [number, number])) };
  }), [coasts]);

  /** Screen point to chart units. getScreenCTM includes CSS transforms, so this is right even when the game layer is turned. */
  const toChart = (cx: number, cy: number) => {
    const m = svg.current?.getScreenCTM();
    return m ? new DOMPoint(cx, cy).matrixTransform(m.inverse()) : new DOMPoint();
  };

  const clamp = (v: typeof vb) => {
    const w = Math.min(FULL.w, Math.max(FULL.w / 5, v.w)), h = (w / FULL.w) * FULL.h;
    return { w, h, x: Math.min(FULL.x + FULL.w - w, Math.max(FULL.x, v.x)), y: Math.min(FULL.y + FULL.h - h, Math.max(FULL.y, v.y)) };
  };
  const zoomAt = (f: number, at?: DOMPoint) => {
    setVb((v) => {
      const p = at ?? new DOMPoint(v.x + v.w / 2, v.y + v.h / 2);
      const w = v.w / f, h = v.h / f;
      return clamp({ w, h, x: p.x - ((p.x - v.x) / v.w) * w, y: p.y - ((p.y - v.y) / v.h) * h });
    });
  };

  const onDown = (e: React.PointerEvent) => {
    (e.target as Element).setPointerCapture?.(e.pointerId);
    drag.current = { id: e.pointerId, sx: e.clientX, sy: e.clientY, moved: false, last: toChart(e.clientX, e.clientY) };
  };
  const onMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    if (Math.hypot(e.clientX - d.sx, e.clientY - d.sy) > 8) d.moved = true;
    if (!d.moved || zoom <= 1.01) return;
    const p = toChart(e.clientX, e.clientY);
    const dx = p.x - d.last.x, dy = p.y - d.last.y;
    setVb((v) => clamp({ ...v, x: v.x - dx, y: v.y - dy }));
  };
  const onUp = (e: React.PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    if (!d || d.moved) return;
    const p = toChart(e.clientX, e.clientY);
    const x = p.x, z = p.y;
    const hit = ISLANDS.find((i) => Math.hypot(i.x - x, i.z - z) < i.radius * 0.95);
    if (hit) {
      setPick(hit);
      return;
    }
    setPick(null);
    setCourse((c) => ({ x, z, n: (c?.n ?? 0) + 1 }));
    commands.emit({ type: 'setCourse', x, z });
  };

  const courseTo = (i: IslandDef) => {
    // Aim for the nearest shore, not the middle of the island.
    const from = player ?? { x: 0, z: 0 };
    const d = Math.hypot(i.x - from.x, i.z - from.z) || 1;
    const x = i.x - ((i.x - from.x) / d) * i.radius * 1.15, z = i.z - ((i.z - from.z) / d) * i.radius * 1.15;
    setCourse((c) => ({ x, z, n: (c?.n ?? 0) + 1 }));
    commands.emit({ type: 'setCourse', x, z });
    setPick(null);
  };

  return (
    <Backdrop onClose={resume} tone="warm" closeKeys={MAP_KEYS}>
      <motion.div
        initial={{ opacity: 0, scale: 0.96, rotateX: 8 }}
        animate={{ opacity: 1, scale: 1, rotateX: 0 }}
        exit={{ opacity: 0, scale: 0.97, transition: { duration: 0.25 } }}
        transition={{ duration: 0.7, ease: glide }}
        className="hud-edge relative flex h-full items-center justify-center"
        style={{ perspective: 1200 }}
      >
        <div className="parchment relative h-full max-h-full w-full max-w-[1400px] overflow-hidden rounded-[18px]">
          <svg
            ref={svg}
            viewBox={`${vb.x} ${vb.y} ${vb.w} ${vb.h}`}
            preserveAspectRatio="xMidYMid meet"
            className="absolute inset-0 h-full w-full cursor-crosshair touch-none"
            onPointerDown={onDown}
            onPointerMove={onMove}
            onPointerUp={onUp}
            onWheel={(e) => zoomAt(e.deltaY < 0 ? 1.25 : 0.8, toChart(e.clientX, e.clientY))}
          >
            <g stroke="#6b4a22" strokeWidth={5 * k} opacity="0.12">
              {Array.from({ length: 24 }, (_, n) => {
                const x = FULL.x + (n / 24) * FULL.w;
                return <path key={`v${n}`} d={`M${x} ${FULL.y} V${FULL.y + FULL.h}`} />;
              })}
              {Array.from({ length: 16 }, (_, n) => {
                const y = FULL.y + (n / 16) * FULL.h;
                return <path key={`h${n}`} d={`M${FULL.x} ${y} H${FULL.x + FULL.w}`} />;
              })}
            </g>
            {shapes.map(({ i, d, shoal }) => (
              <g key={i.id} className="cursor-pointer">
                <path d={shoal} fill="#7fb3a8" fillOpacity=".25" stroke="#4f7d78" strokeWidth={5 * k} strokeDasharray={`${8 * k} ${18 * k}`} opacity=".8" />
                <path d={d} fill={BIOME_TINT[i.biome]} fillOpacity={pick?.id === i.id ? 0.85 : 0.6} stroke="#3b2812" strokeWidth={(pick?.id === i.id ? 16 : 10) * k} />
                {i.port && <circle cx={i.x} cy={i.z} r={34 * k} fill="#4fd1a5" stroke="#1a1208" strokeWidth={8 * k} />}
                <text x={i.x} y={i.z + i.radius + 110 * k} textAnchor="middle" fontFamily="var(--font-fell)" fontWeight="700" fontSize={92 * k} fill="#2b1d0e" letterSpacing={5 * k}>
                  {i.name}
                </text>
              </g>
            ))}
            {player && course && (
              <path d={`M${player.x} ${player.z} L${course.x} ${course.z}`} stroke="#8a2b1d" strokeWidth={12 * k} strokeDasharray={`${4 * k} ${34 * k}`} strokeLinecap="round" fill="none" />
            )}
            {course && (
              <g key={course.n} transform={`translate(${course.x} ${course.z})`}>
                <circle r={40 * k} fill="none" stroke="#8a2b1d" strokeWidth={8 * k}>
                  <animate attributeName="r" from={`${20 * k}`} to={`${180 * k}`} dur="0.9s" fill="freeze" />
                  <animate attributeName="opacity" from="1" to="0" dur="0.9s" fill="freeze" />
                </circle>
                <path d={`M${-40 * k} ${-40 * k} L${40 * k} ${40 * k} M${40 * k} ${-40 * k} L${-40 * k} ${40 * k}`} stroke="#8a2b1d" strokeWidth={16 * k} strokeLinecap="round" />
              </g>
            )}
            {markers.filter((m) => m.kind !== 'player' && m.kind !== 'island').map((m) => <MarkerGlyph key={m.id} m={m} k={k} />)}
            {player && <MarkerGlyph m={player} k={k * 1.2} />}
          </svg>

          {/* chart furniture */}
          <div className="pointer-events-none absolute left-5 top-4 gsm:left-7 gsm:top-6">
            <p className="font-display text-[28px] leading-none text-[#2b1d0e] gsm:text-[40px]">The Gilded Reach</p>
            <p className="engraved-label mt-1 text-[9px] font-bold text-[#6b4a22] gsm:text-[10px]">Tap the sea to set a course</p>
          </div>
          {objective && (
            <div className="pointer-events-none absolute bottom-4 left-5 max-w-[260px] rounded-xl bg-[#2b1d0e]/10 px-3 py-2 gsm:left-7">
              <p className="engraved-label text-[9px] font-bold text-[#8a2b1d]">Objective</p>
              <p className="font-engraved text-[14px] font-bold leading-tight text-[#2b1d0e]">{objective.title}</p>
            </div>
          )}
          <div className="absolute right-3 top-3 flex flex-col gap-2 gsm:right-5 gsm:top-5">
            <button onClick={resume} aria-label="Close map" className="grid h-11 w-11 place-items-center rounded-full bg-[#2b1d0e] text-gold-bright shadow-lg transition active:scale-95"><Icon name="close" size={20} /></button>
            <button onClick={() => zoomAt(1.5)} aria-label="Zoom in" className="grid h-11 w-11 place-items-center rounded-full bg-[#2b1d0e]/85 font-bold text-parchment shadow-lg active:scale-95">+</button>
            <button onClick={() => zoomAt(1 / 1.5)} aria-label="Zoom out" className="grid h-11 w-11 place-items-center rounded-full bg-[#2b1d0e]/85 font-bold text-parchment shadow-lg active:scale-95">−</button>
          </div>
          {/* legend */}
          <div className="pointer-events-none absolute bottom-4 right-4 hidden flex-col gap-1 rounded-xl bg-[#2b1d0e]/10 px-3 py-2 text-[11px] font-semibold text-[#3b2812] gmd:flex">
            {([['player', 'You'], ['enemyShip', 'Armada'], ['merchant', 'Merchant'], ['port', 'Harbour'], ['objective', 'Objective']] as const).map(([kind, label]) => (
              <span key={kind} className="flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-full ring-1 ring-black/40" style={{ background: MARKER_STYLE[kind].color }} /> {label}</span>
            ))}
          </div>

          <AnimatePresence>
            {pick && (
              <motion.div
                key={pick.id}
                initial={{ opacity: 0, y: 20, scale: 0.96 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 12 }}
                transition={{ type: 'spring', stiffness: 260, damping: 26 }}
                className="glass absolute bottom-4 left-1/2 w-[min(380px,calc(100%-2rem))] -translate-x-1/2 rounded-[20px] p-4"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="engraved-label text-[9px] font-bold text-gold/85">{BIOME_NAME[pick.biome]}{pick.port ? ' · Harbour' : ''}</p>
                    <h3 className="font-display text-[28px] leading-none text-parchment">{pick.name}</h3>
                  </div>
                  <div className="flex gap-0.5 pt-1 text-blood">{Array.from({ length: 5 }, (_, n) => <Icon key={n} name="skull" size={14} className={n < pick.danger ? '' : 'opacity-20'} />)}</div>
                </div>
                <p className="mt-1.5 text-[13px] leading-snug text-parchment/70">{pick.blurb}</p>
                <div className="mt-3 flex gap-2">
                  <button onClick={() => courseTo(pick)} className="btn-gold flex-1 py-2.5 text-[11px] thumb:min-h-11">Set course</button>
                  {pick.port && (
                    <button onClick={() => { commands.emit({ type: 'fastTravel', islandId: pick.id }); setPick(null); }} className="btn-ghost flex-1 py-2.5 text-[11px] thumb:min-h-11">Fast travel</button>
                  )}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </motion.div>
    </Backdrop>
  );
}
