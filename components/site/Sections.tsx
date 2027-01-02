'use client';

import Link from 'next/link';
import { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { SHIPS, UPGRADES, type ShipClass } from '@game/story/data';
import { DeviceTabs, QuickSteps, useLikelyDevice } from '@/components/guide/Quick';
import { TreasureParchment } from '@/components/game/TreasureParchment';
import { sampleTreasureMap } from '@/components/game/sampleMap';
import { Icon } from '@/components/ui/Icon';
import { Rise } from './Panel';

/** "How to play in 30 seconds": the four moves with big key caps, or touch icons on a phone. */
export function HowToPlay() {
  const [device, setDevice] = useLikelyDevice();
  return (
    <section id="how" className="relative bg-ink px-5 py-20 sm:px-10 sm:py-28 lg:px-16">
      <div className="mx-auto max-w-[1500px]">
        <div className="flex flex-col gap-6 md:flex-row md:items-end md:justify-between">
          <Rise>
            <p className="engraved-label flex items-center gap-3 text-[13px] text-gold-bright"><span className="h-px w-8 bg-gold/70" />How to play</p>
            <h2 className="headline mt-4 text-[clamp(2.6rem,6.5vw,5rem)] text-parchment">Learn it in 30 seconds</h2>
          </Rise>
          <Rise delay={0.1}><DeviceTabs device={device} onChange={setDevice} /></Rise>
        </div>
        <Rise delay={0.15} className="mt-10">
          <AnimatePresence mode="wait">
            <motion.div key={device} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.3 }}>
              <QuickSteps device={device} />
            </motion.div>
          </AnimatePresence>
        </Rise>
        <Rise delay={0.2} className="mt-6 flex flex-wrap items-center gap-x-6 gap-y-2 text-[14px] text-parchment/60">
          <span>{device === 'touch' ? 'Left thumb moves, right thumb acts. Drag anywhere else to look.' : device === 'gamepad' ? 'Any standard controller works. Plug it in and press a button.' : 'Move the mouse to look. Esc pauses.'}</span>
          <Link href="/guide" className="engraved-label text-[13px] text-gold-bright hover:text-parchment">Full controls guide →</Link>
        </Rise>
      </div>
    </section>
  );
}

const SHIP_ORDER: ShipClass[] = ['sloop', 'brigantine', 'frigate', 'galleon', 'manowar'];
const MAX = { speed: Math.max(...SHIP_ORDER.map((s) => SHIPS[s].speed)), hull: Math.max(...SHIP_ORDER.map((s) => SHIPS[s].hull)), guns: Math.max(...SHIP_ORDER.map((s) => SHIPS[s].gunsPerSide)), crew: Math.max(...SHIP_ORDER.map((s) => SHIPS[s].crew)) };

/** The five ships, with the numbers that matter, and the upgrade tracks. */
export function ShipPicker() {
  const [id, setId] = useState<ShipClass>('sloop');
  const s = SHIPS[id];
  const stats = [
    { label: 'Speed', v: s.speed / MAX.speed, text: `${Math.round(s.speed * 1.944)} kn` },
    { label: 'Hull', v: s.hull / MAX.hull, text: `${s.hull}` },
    { label: 'Guns a side', v: s.gunsPerSide / MAX.guns, text: `${s.gunsPerSide}` },
    { label: 'Crew', v: s.crew / MAX.crew, text: `${s.crew}` },
  ];
  return (
    <div className="glass w-full rounded-xl p-5 sm:p-7 md:w-[460px]">
      {/* A segmented switch: five equal cells in one row, three and two on a phone, never a ragged wrap. */}
      <div className="grid grid-cols-3 gap-1 rounded-md bg-white/[0.04] p-1 ring-1 ring-white/[0.06] sm:grid-cols-5">
        {SHIP_ORDER.map((k) => (
          <button key={k} onClick={() => setId(k)} aria-pressed={k === id} className={`engraved-label truncate rounded px-1 py-2 text-[11px] tracking-[0.1em] transition-colors ${k === id ? 'bg-parchment text-ink' : 'text-parchment/70 hover:bg-white/[0.05] hover:text-parchment'}`}>
            {SHIPS[k].name}
          </button>
        ))}
      </div>
      <AnimatePresence mode="wait">
        <motion.div key={id} initial={{ opacity: 0, x: 10 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -10 }} transition={{ duration: 0.3 }}>
          <div className="mt-6 flex items-baseline justify-between gap-4">
            <h3 className="headline text-[44px] text-parchment">{s.name}</h3>
            <span className="num flex items-center gap-1.5 text-[15px] font-bold text-gold-bright">{s.price ? <><Icon name="coin" size={16} />{s.price.toLocaleString('en-US')}</> : 'Your first ship'}</span>
          </div>
          <p className="mt-1 text-[14px] text-parchment/70">{s.blurb}</p>
          <dl className="mt-5 space-y-3">
            {stats.map((st) => (
              <div key={st.label} className="grid grid-cols-[6.5rem_1fr_3.5rem] items-center gap-3">
                <dt className="engraved-label text-[11px] text-parchment/60">{st.label}</dt>
                <dd className="h-1.5 overflow-hidden rounded-full bg-white/10">
                  <motion.span className="block h-full rounded-full bg-gradient-to-r from-gold to-gold-bright" initial={{ width: 0 }} animate={{ width: `${Math.max(6, st.v * 100)}%` }} transition={{ duration: 0.7, ease: [0.22, 1, 0.36, 1] }} />
                </dd>
                <dd className="num text-right text-[13px] font-bold text-parchment">{st.text}</dd>
              </div>
            ))}
          </dl>
        </motion.div>
      </AnimatePresence>
      <p className="engraved-label mt-7 text-[11px] text-parchment/50">Upgrade everything</p>
      <ul className="mt-2 flex flex-wrap gap-1.5">
        {Object.values(UPGRADES).map((u) => <li key={u.name} className="rounded bg-white/[0.06] px-2.5 py-1 text-[12px] text-parchment/80">{u.name}</li>)}
      </ul>
    </div>
  );
}

/** A real treasure map, as the game draws it, tilted on the table. */
export function MapCard() {
  const [found, setFound] = useState(false);
  return (
    <div className="relative mx-auto w-full max-w-[560px] md:w-[520px]">
      <motion.div whileHover={{ rotate: 0, scale: 1.02 }} initial={{ rotate: -3 }} animate={{ rotate: -3 }} transition={{ type: 'spring', stiffness: 120, damping: 16 }} className="drop-shadow-[0_30px_50px_rgba(0,0,0,.6)]">
        <TreasureParchment map={sampleTreasureMap(found)} className="h-auto w-full" />
      </motion.div>
      <button onClick={() => setFound((f) => !f)} className="btn-ghost mx-auto mt-5 flex h-10 w-fit px-5 text-[12px]">
        <Icon name="shovel" size={16} /> {found ? 'Bury it again' : 'Dig here'}
      </button>
    </div>
  );
}
