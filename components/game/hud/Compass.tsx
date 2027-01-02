'use client';

import { useEffect, useRef } from 'react';
import { motion, useSpring, useTransform } from 'motion/react';
import { useHud, useHudShallow, waypointOf } from '../useHud';
import { bearingOf, bearingTo } from '../mapGeo';

const SPAN = 180; // degrees visible across the strip
const LABELS: Record<number, string> = { 0: 'N', 45: 'NE', 90: 'E', 135: 'SE', 180: 'S', 225: 'SW', 270: 'W', 315: 'NW' };
const deg = (rad: number) => (rad * 180) / Math.PI;

/** Keeps an angle continuous (no jump from 359 to 0) so the spring glides the short way round. */
function useUnwrapped(target: number) {
  const last = useRef(target);
  const diff = ((((target - last.current) % 360) + 540) % 360) - 180;
  last.current += diff;
  return last.current;
}

/**
 * Compass strip: headings slide under a fixed needle as the camera turns. Pips mark the objective and the wind.
 * hud.compass is the camera's yaw; north is -Z and east +X (world/layouts.ts), so the heading is its compass bearing.
 */
export function Compass({ narrow = false }: { narrow?: boolean }) {
  const yaw = useHud((s) => s.compass);
  const wind = useHudShallow((s) => ({ dir: s.wind.dir, speed: s.wind.speed }));
  const objective = useHudShallow((s) => { const w = waypointOf(s); return { x: w?.x, z: w?.z, title: w?.label }; });
  const player = useHud((s) => s.markers.find((m) => m.kind === 'player'));
  const heading = useUnwrapped(deg(bearingOf(yaw)));
  const h = useSpring(heading, { stiffness: 120, damping: 24 });
  useEffect(() => h.set(heading), [h, heading]);

  // The strip is drawn for 0..720 degrees plus a margin; shifting it by the heading keeps the needle on the right bearing.
  const x = useTransform(h, (v) => `${-((((v % 360) + 360) % 360) + 180) / (720 + 360) * 100}%`);

  const bearing = (to: number) => {
    const d = ((((to - heading) % 360) + 540) % 360) - 180;
    return Math.abs(d) > SPAN / 2 ? null : 50 + (d / SPAN) * 100;
  };
  // The waypoint never leaves the strip: behind you, it waits at the nearer edge as an arrow.
  const objDeg = objective.x !== undefined && objective.z !== undefined && player ? ((((deg(bearingTo(objective.x - player.x, objective.z - player.z)) - heading) % 360) + 540) % 360) - 180 : null;
  const obj = objDeg === null ? null : Math.abs(objDeg) > SPAN / 2 - 12 ? (objDeg < 0 ? 14 : 86) : 50 + (objDeg / SPAN) * 100;
  const objEdge = objDeg !== null && Math.abs(objDeg) > SPAN / 2 - 12 ? (objDeg < 0 ? 'left' : 'right') : null;
  const windAt = bearing(deg(bearingOf(wind.dir)));
  const windRel = deg(bearingOf(wind.dir)) - heading;

  const ticks: React.ReactNode[] = [];
  for (let d = -180; d <= 900; d += 15) {
    const n = ((d % 360) + 360) % 360;
    const left = `${((d + 180) / (720 + 360)) * 100}%`;
    const label = LABELS[n];
    ticks.push(
      <div key={d} className="absolute top-0 flex -translate-x-1/2 flex-col items-center" style={{ left }}>
        <span className={`block w-px ${label ? 'h-2.5 bg-parchment/80' : 'h-1.5 bg-parchment/35'}`} />
        {label && (
          <span className={`mt-0.5 font-engraved text-[11px] font-bold leading-none ${n === 0 ? 'text-blood drop-shadow-[0_0_6px_rgba(192,57,43,.7)]' : label.length === 1 ? 'text-parchment' : 'text-parchment/55 text-[9px]'}`}>
            {label}
          </span>
        )}
      </div>,
    );
  }

  // The wind dial hangs off the right end, out of the flow, so the strip's needle is at the true centre of the screen and
  // whatever stacks under the compass (warnings, the target, the hunt) centres on it too.
  return (
    <div className="relative">
      <div
        className={`glass-soft relative h-9 overflow-hidden rounded-full ${narrow ? 'w-[min(300px,30cqw)]' : 'w-[min(460px,32cqw)]'}`}
        style={{ maskImage: 'linear-gradient(90deg, transparent, #000 18%, #000 82%, transparent)', WebkitMaskImage: 'linear-gradient(90deg, transparent, #000 18%, #000 82%, transparent)' }}
      >
        <motion.div className="absolute inset-y-0 top-1.5" style={{ left: '50%', width: `${((720 + 360) / SPAN) * 100}%`, x }}>
          {ticks}
        </motion.div>
        {obj !== null && (
          <span className="absolute top-0.5 -translate-x-1/2 text-gold drop-shadow-[0_0_6px_rgba(232,182,76,.9)]" style={{ left: `${obj}%` }} title={objective.title}>
            {objEdge ? (
              <svg width="14" height="14" viewBox="0 0 14 14" className={objEdge === 'left' ? 'rotate-180' : ''}><path d="M3 2 11 7 3 12z" fill="currentColor" /></svg>
            ) : (
              <svg width="12" height="12" viewBox="0 0 12 12"><path d="M6 11 1 3.5a5 5 0 1 1 10 0Z" fill="currentColor" /><circle cx="6" cy="4.5" r="1.6" fill="#1a1205" /></svg>
            )}
          </span>
        )}
        {windAt !== null && (
          <span className="absolute bottom-0 h-1 w-3 -translate-x-1/2 rounded-full bg-foam/70" style={{ left: `${windAt}%` }} />
        )}
        {/* needle */}
        <span className="absolute left-1/2 top-0 -translate-x-1/2">
          <svg width="10" height="7" viewBox="0 0 10 7"><path d="M0 0h10L5 7z" fill="var(--color-gold)" /></svg>
        </span>
        <span className="absolute bottom-0 left-1/2 h-1.5 w-px -translate-x-1/2 bg-gold/70" />
      </div>
      {/* wind dial: the arrow and the speed in one pill, on the strip's line */}
      <div className="glass-soft absolute left-[calc(100%+10px)] top-0 flex h-9 items-center gap-1 rounded-full pl-1.5 pr-2.5" title={`Wind ${Math.round(wind.speed * 1.944)} knots`}>
        <motion.svg width="22" height="22" viewBox="0 0 22 22" animate={{ rotate: windRel }} transition={{ type: 'spring', stiffness: 90, damping: 18 }}>
          <path d="M11 2 L15 12 L11 10 L7 12 Z" fill="var(--color-foam)" />
          <path d="M11 10 V20" stroke="var(--color-foam)" strokeWidth="1.6" strokeLinecap="round" opacity=".7" />
        </motion.svg>
        <span className="num whitespace-nowrap text-[11px] font-bold leading-none text-foam/85">{Math.round(wind.speed * 1.944)}<span className="ml-px text-[9px] text-foam/60">kn</span></span>
      </div>
    </div>
  );
}
