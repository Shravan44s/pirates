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
 * they are, and the connection. Shown only in a co-op game. Mount it in the HUD layer (top left, under the objective).
 */
export function CoopHud() {
  const coop = useHud((s) => s.coop);
  if (!coop || coop.phase !== 'playing' || coop.players.length < 1) return null;
  return (
    <div className="pointer-events-none absolute right-[max(12px,var(--sa-r))] top-[calc(max(12px,var(--sa-t))+152px*var(--hud-z,1))] z-20 w-[calc(190px*var(--hud-z,1))] space-y-1.5" aria-label="Your crew">
      <div className="flex items-center justify-between px-1 text-[10px] uppercase tracking-[0.2em] text-parchment/55">
        <span>Crew · {coop.code}</span>
        <PingBars ping={coop.ping} />
      </div>
      {coop.players.map((p) => <Card key={p.id} p={p} />)}
    </div>
  );
}

function Card({ p }: { p: CoopPlayer }) {
  const frac = p.maxHp > 0 ? Math.max(0, Math.min(1, p.hp / p.maxHp)) : 0;
  const bar = frac > 0.5 ? '#6fd36a' : frac > 0.25 ? '#e8c04a' : '#e0574a';
  return (
    <div className="glass-soft rounded-xl px-2.5 py-1.5" style={{ borderLeft: `3px solid ${p.colour}` }}>
      <div className="flex items-center gap-1.5 text-[12px] leading-tight">
        <span className="min-w-0 flex-1 truncate font-semibold text-parchment">{p.name}{p.me ? ' (you)' : ''}</span>
        {p.host && <span className="text-[10px] text-gold-bright" title="Host">★</span>}
        <span className={`text-[10px] ${p.where === 'dead' ? 'text-[#ff8f80]' : 'text-parchment/50'}`}>{WHERE[p.where]}</span>
      </div>
      {p.maxHp > 0 && (
        <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-black/50">
          <div className="h-full rounded-full transition-[width] duration-300" style={{ width: `${frac * 100}%`, background: bar }} />
        </div>
      )}
    </div>
  );
}
