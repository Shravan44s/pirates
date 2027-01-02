'use client';

import { motion } from 'motion/react';
import { ISLANDS } from '@game/story/data';
import { commands, type Operation } from '@game/ui-bridge/store';
import { Icon } from '@/components/ui/Icon';
import { resume, useHud } from '../useHud';
import { glide } from '../hud/Bits';
import { MenuScreen } from './Frame';

const KIND_ICON: Record<string, string> = {
  hunt: 'chest', raid: 'cannon', blockade: 'ship', siege: 'flag', boarding: 'swords', rescue: 'crew', bounty: 'skull', defend: 'block', salvage: 'anchor',
};

function Notice({ op, i }: { op: Operation; i: number }) {
  const island = ISLANDS.find((x) => x.id === op.island);
  const locked = op.status === 'locked', done = op.status === 'done', active = op.status === 'active';
  // Each notice hangs a little crooked, like paper pinned to a board.
  const tilt = ((i * 37) % 5) - 2;
  return (
    <motion.article
      initial={{ opacity: 0, y: 24, rotate: tilt * 2 }}
      animate={{ opacity: 1, y: 0, rotate: tilt * 0.6 }}
      whileHover={locked ? undefined : { rotate: 0, y: -4, transition: { type: 'spring', stiffness: 300, damping: 20 } }}
      transition={{ duration: 0.7, ease: glide, delay: i * 0.06 }}
      className={`parchment relative flex flex-col rounded-[6px] p-5 pt-6 ${locked ? 'opacity-55 grayscale-[.6]' : ''}`}
    >
      {/* the nail */}
      <span className="absolute left-1/2 top-2 h-3 w-3 -translate-x-1/2 rounded-full bg-gradient-to-b from-[#c9a062] to-[#4a3010] shadow-[0_2px_3px_rgba(0,0,0,.5)]" />
      <div className="flex items-start justify-between gap-3">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full border-2 border-[#6b4a22]/60 text-[#5a3c10]">
          <Icon name={locked ? 'lock' : KIND_ICON[op.kind ?? ''] ?? 'flag'} size={20} />
        </span>
        <div className="flex gap-0.5 pt-1 text-[#8a2b1d]" aria-label={`Danger ${op.danger} of 5`}>
          {Array.from({ length: 5 }, (_, k) => <Icon key={k} name="skull" size={14} className={k < op.danger ? '' : 'opacity-20'} />)}
        </div>
      </div>
      <h3 className="mt-3 font-display text-[28px] leading-[0.95] text-[#2b1d0e]">{op.title}</h3>
      <p className="engraved-label mt-1.5 text-[10px] font-bold text-[#6b4a22]">{island?.name ?? op.island}</p>
      <p className="mt-2 text-[13px] leading-snug text-[#3b2812]/85">{op.blurb}</p>
      <div className="mt-auto pt-4">
        <div className="flex items-center gap-2 border-t border-dashed border-[#6b4a22]/40 pt-3 text-[12.5px] font-bold text-[#5a3c10]">
          <Icon name="coin" size={15} /> {op.reward}
        </div>
        <div className="mt-3">
          {op.status === 'available' && (
            <button onClick={() => commands.emit({ type: 'startOperation', id: op.id })} className="w-full rounded-full bg-[#2b1d0e] py-2.5 font-engraved text-[12px] font-bold tracking-[0.16em] text-gold-bright transition thumb:min-h-11 hover:bg-[#3b2812] active:scale-[.98]">
              SET SAIL
            </button>
          )}
          {active && <p className="engraved-label rounded-full bg-[#8a2b1d]/15 py-2 text-center text-[11px] font-bold text-[#8a2b1d]">Under way</p>}
          {locked && <p className="text-center text-[12px] italic text-[#5a3c10]">Sealed, for now.</p>}
        </div>
      </div>
      {done && (
        <span className="pointer-events-none absolute bottom-5 right-5 rotate-[-12deg] rounded-md border-[3px] border-[#8a2b1d]/75 px-3 py-1 font-engraved text-[20px] font-black tracking-[0.2em] text-[#8a2b1d]/80">
          DONE
        </span>
      )}
    </motion.article>
  );
}

export function OperationsMenu() {
  const ops = useHud((s) => s.operations);
  return (
    <MenuScreen title="Operations" kicker="The tavern board" onClose={resume}>
      {ops && ops.length ? (
        <div className="grid gap-5 px-1 pt-2 gsm:grid-cols-2 gxl:grid-cols-3">
          {ops.map((op, i) => <Notice key={op.id} op={op} i={i} />)}
        </div>
      ) : (
        <p className="pt-16 text-center font-engraved text-lg text-parchment/60">The board is empty. Come back after the next tide.</p>
      )}
    </MenuScreen>
  );
}
