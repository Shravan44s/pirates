'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import { Icon } from '@/components/ui/Icon';
import { loadLeaderboard, type LeaderboardRow } from './adapter';

const MEDAL = ['#f8dc8e', '#d9dde2', '#d49a6a'];

export function LeaderboardTable() {
  const [rows, setRows] = useState<LeaderboardRow[] | null>(null);
  useEffect(() => {
    void loadLeaderboard(50).then(setRows);
  }, []);

  if (!rows) {
    return (
      <div className="rounded-xl bg-white/[0.035] ring-1 ring-white/[0.08] backdrop-blur-md p-4">
        {Array.from({ length: 6 }, (_, i) => <div key={i} className="my-2 h-12 animate-pulse rounded-xl bg-white/[0.04]" />)}
      </div>
    );
  }
  if (!rows.length) {
    return (
      <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} className="flex flex-col items-center rounded-xl bg-white/[0.035] ring-1 ring-white/[0.08] backdrop-blur-md px-6 py-16 text-center">
        <Icon name="trophy" size={44} className="text-gold" />
        <h2 className="mt-5 headline text-[34px] text-parchment">No captains on the board yet</h2>
        <p className="mt-2 max-w-md text-parchment/65">Plunder, sink and dig your way onto it. Sign in so your name can be carved here.</p>
        <div className="mt-8 flex flex-col gap-3 sm:flex-row">
          <Link href="/play" className="btn-gold h-12 px-8 text-sm">Set sail</Link>
          <Link href="/account" className="btn-ghost h-12 px-6 text-xs">Sign in</Link>
        </div>
      </motion.div>
    );
  }
  return (
    <div className="overflow-hidden rounded-xl bg-white/[0.035] ring-1 ring-white/[0.08] backdrop-blur-md">
      <div className="grid grid-cols-[3rem_1fr_6rem] gap-3 border-b border-white/[0.07] px-5 py-3 text-[10px] font-bold uppercase tracking-[0.18em] text-parchment/45 sm:grid-cols-[3.5rem_1fr_8rem_6rem_5rem]">
        <span>Rank</span><span>Captain</span><span className="text-right">Plunder</span><span className="hidden text-right sm:block">Ships sunk</span><span className="hidden text-right sm:block">Digs</span>
      </div>
      {rows.map((r, i) => (
        <motion.div
          key={`${r.rank}-${r.captainName}`}
          initial={{ opacity: 0, x: -12 }}
          animate={{ opacity: 1, x: 0 }}
          transition={{ duration: 0.5, delay: Math.min(i, 12) * 0.035, ease: [0.22, 1, 0.36, 1] }}
          className={`grid grid-cols-[3rem_1fr_6rem] items-center gap-3 border-b border-white/[0.05] px-5 py-4 last:border-0 sm:grid-cols-[3.5rem_1fr_8rem_6rem_5rem] ${r.rank <= 3 ? 'bg-gradient-to-r from-gold/[0.07] to-transparent' : ''}`}
        >
          <span className="headline num text-[26px]" style={{ color: MEDAL[r.rank - 1] ?? 'rgba(243,234,216,.5)' }}>{r.rank}</span>
          <span className="engraved-label truncate text-[16px] text-parchment">{r.captainName || 'Nameless'}</span>
          <span className="num flex items-center justify-end gap-1.5 font-bold text-gold-bright"><Icon name="coin" size={14} />{r.plunder.toLocaleString('en-US')}</span>
          <span className="num hidden text-right text-parchment/75 sm:block">{r.shipsSunk}</span>
          <span className="num hidden text-right text-parchment/75 sm:block">{r.digs}</span>
        </motion.div>
      ))}
    </div>
  );
}
