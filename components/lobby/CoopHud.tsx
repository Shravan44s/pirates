'use client';

import { useHud } from '@/components/game/useHud';
import type { CoopPlayer } from '@game/ui-bridge/store';

/** Four bars, green to red by round trip; grey until measured. */
export function PingBars({ ping }: { ping: number | null }) {
  const level = ping === null ? 0 : ping < 80 ? 4 : ping < 150 ? 3 : ping < 250 ? 2 : 1;
  const colour = level >= 4 ? '#6fd36a' : level === 3 ? '#b8d85a' : level === 2 ? '#e8c04a' : level === 1 ? '#e0574a' : 'rgba(241,228,198,.25)';
  return (
    <span className="inline-flex items-end gap-[2px]" title={ping === null ? 'Measuring…' : `${ping} ms`} aria-label={ping === null ? 'Ping unknown' : `Ping ${ping} milliseconds`}>
      {[0, 1, 2, 3].map((i) => (
        <span key={i} className="w-[3px] rounded-sm" style={{ height: 4 + i * 3, background: i < level ? colour : 'rgba(241,228,198,.18)' }} />
      ))}
      {ping !== null && <span className="num ml-1 text-[10px] text-parchment/50">{ping}</span>}
    </span>
  );
}

const WHERE: Record<CoopPlayer['where'], string> = { lobby: 'in the lobby', title: 'in port', sea: 'at sea', land: 'ashore', port: 'docked', dead: 'down!' };

/**
 * The crew while playing: one small card per captain with their colour, name, health (on foot) or hull (at sea), where
 * they are, and the connection. Shown only in a co-op game, inside the HUD (so it moves with the HUD's scale and never sits
 * on the toasts): in the right column under the rank, or on phones (`compact`) as a row of rings under the quest, clear of
 * the thumb buttons on the right.
 */
export function CoopHud({ compact = false }: { compact?: boolean }) {
  const coop = useHud((s) => s.coop);
  if (!coop || coop.phase !== 'playing' || coop.players.length < 1) return null;
  if (compact) {
    return (
      <div className="pointer-events-none flex items-center gap-1.5" aria-label="Your crew">
        {coop.players.map((p) => <Chip key={p.id} p={p} />)}
        <span className="ml-1"><PingBars ping={coop.ping} /></span>
      </div>
    );
  }
  return (
    <div className="pointer-events-none w-[220px] space-y-1.5" aria-label="Your crew">
      <div className="flex items-center justify-between gap-2 px-1 text-[10px] uppercase tracking-[0.2em] text-parchment/55">
        <span className="truncate">Crew · {coop.code}</span>
        <PingBars ping={coop.ping} />
      </div>
      {coop.players.map((p) => <Card key={p.id} p={p} />)}
    </div>
  );
}

const health = (p: CoopPlayer) => (p.maxHp > 0 ? Math.max(0, Math.min(1, p.hp / p.maxHp)) : 0);
const healthColour = (f: number) => (f > 0.5 ? '#6fd36a' : f > 0.25 ? '#e8c04a' : '#e0574a');

function Card({ p }: { p: CoopPlayer }) {
  const frac = health(p);
  return (
    <div className="glass-soft rounded-xl px-2.5 py-1.5" style={{ borderLeft: `3px solid ${p.colour}` }}>
      <div className="flex items-center gap-1.5 text-[12px] leading-tight">
        {/* The name gives way first; "(you)" and the place always show. */}
        <span className="min-w-0 truncate font-semibold text-parchment">{p.name}</span>
        {p.me && <span className="shrink-0 text-[11px] text-parchment/55">(you)</span>}
        {p.host && <span className="shrink-0 text-[10px] text-gold-bright" title="Host">★</span>}
        <span className={`ml-auto shrink-0 whitespace-nowrap pl-1 text-[10px] ${p.where === 'dead' ? 'text-[#ff8f80]' : 'text-parchment/50'}`}>{WHERE[p.where]}</span>
      </div>
      {p.maxHp > 0 && (
        <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-black/50">
          <div className="h-full rounded-full transition-[width] duration-300" style={{ width: `${frac * 100}%`, background: healthColour(frac) }} />
        </div>
      )}
    </div>
  );
}

/** One captain as a ring in their colour: the initial inside, health as the ring's fill, a cross when down. */
function Chip({ p }: { p: CoopPlayer }) {
  const frac = health(p);
  const down = p.where === 'dead';
  const c = 2 * Math.PI * 12;
  return (
    <span
      className={`relative grid h-8 w-8 place-items-center rounded-full bg-black/55 font-engraved text-[13px] font-bold leading-none ${down ? 'text-[#ff8f80]' : 'text-parchment'} ${p.me ? 'ring-1 ring-parchment/50 ring-offset-1 ring-offset-black/40' : ''}`}
      title={`${p.name}${p.me ? ' (you)' : ''}: ${WHERE[p.where]}`}
      aria-label={`${p.name}${p.me ? ' (you)' : ''}, ${WHERE[p.where]}`}
    >
      <svg viewBox="0 0 32 32" className="absolute inset-0 -rotate-90" aria-hidden>
        <circle cx="16" cy="16" r="12" fill="none" stroke={p.colour} strokeOpacity=".3" strokeWidth="3" />
        {p.maxHp > 0 && <circle cx="16" cy="16" r="12" fill="none" stroke={p.colour} strokeWidth="3" strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - frac)} className="transition-[stroke-dashoffset] duration-300" />}
      </svg>
      <span className="relative">{down ? '✕' : (p.name.trim()[0] ?? '?').toUpperCase()}</span>
    </span>
  );
}
