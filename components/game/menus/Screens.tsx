'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { commands } from '@game/ui-bridge/store';
import { Controls } from '@/components/guide/Controls';
import { useAccount } from '@/components/account/useAccount';
import { openMenu, useHud } from '../useHud';
import { glide } from '../hud/Bits';
import { MenuList, MenuScreen } from './Frame';

const TIPS = [
  'Chain shot shreds sails: a ship that cannot sail cannot run.',
  'Keep the wind on your quarter for the best speed.',
  'The cursed compass grows warm near buried gold.',
  'A chest slows you down. Plan the walk back to the boat.',
  'Cross an enemy\u2019s stern: their guns cannot reach you there.',
  'Grapeshot is cruel at close range. Use it before boarding.',
  'Notoriety brings bigger bounties, and bigger warships.',
];

export function LoadingScreen() {
  const loading = useHud((s) => s.loading);
  const [tip, setTip] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setTip((i) => (i + 1) % TIPS.length), 5200);
    return () => clearInterval(t);
  }, []);
  const p = Math.max(0, Math.min(1, loading.progress));
  return (
    <motion.div initial={{ opacity: 1 }} exit={{ opacity: 0, transition: { duration: 0.9, ease: glide } }} className="pointer-events-auto absolute inset-0 z-50 overflow-hidden bg-[#05090c]">
      <div className="absolute inset-0" style={{ background: 'radial-gradient(70% 60% at 50% 45%, rgba(27,69,80,.55), transparent 70%)' }} />
      <div className="absolute inset-0 opacity-60 mix-blend-overlay" style={{ backgroundImage: 'var(--grain)' }} />
      <div className="hud-edge relative flex h-full flex-col items-center justify-center text-center">
        <motion.div initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 1.2, ease: glide }} className="relative h-[min(30vh,170px)] w-[min(30vh,170px)]">
          <div className="absolute -inset-6 rounded-full" style={{ background: 'radial-gradient(closest-side, rgba(232,182,76,.18), transparent)' }} />
          <img src="/emblem.svg" alt="" className="relative h-full w-full" style={{ animation: 'spin-slow 60s linear infinite' }} />
        </motion.div>
        <motion.h1 initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 1, ease: glide, delay: 0.2 }} className="mt-[min(4vh,28px)] font-display text-[clamp(2.2rem,6vw,4rem)] leading-none text-gilt">
          The Drowned Crown
        </motion.h1>
        <div className="mt-[min(5vh,36px)] w-[min(420px,70vw)]">
          <div className="relative h-[3px] overflow-hidden rounded-full bg-white/10">
            <motion.div className="absolute inset-y-0 left-0 rounded-full bg-gradient-to-r from-brass via-gold to-gold-bright shadow-[0_0_12px_rgba(232,182,76,.8)]" animate={{ width: `${p * 100}%` }} transition={{ type: 'spring', stiffness: 60, damping: 20 }} />
            <div className="absolute inset-0" style={{ background: 'linear-gradient(90deg, transparent, rgba(255,255,255,.35), transparent)', backgroundSize: '50% 100%', backgroundRepeat: 'no-repeat', animation: 'shimmer 2.2s linear infinite' }} />
          </div>
          <div className="mt-3 flex items-center justify-between text-[12px]">
            <span className="engraved-label text-[10px] font-semibold text-parchment/60">{loading.label}</span>
            <span className="num font-bold text-gold/80">{Math.round(p * 100)}%</span>
          </div>
        </div>
        <div className="mt-[min(6vh,44px)] h-10 max-w-[min(520px,80vw)]">
          <AnimatePresence mode="wait">
            <motion.p key={tip} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.6 }} className="text-[13px] italic leading-snug text-parchment/55">
              {TIPS[tip]}
            </motion.p>
          </AnimatePresence>
        </div>
      </div>
    </motion.div>
  );
}

export function TitleScreen({ onGuide }: { onGuide: () => void }) {
  const hasSave = useHud((s) => s.hasSave);
  const account = useAccount();
  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: { duration: 0.6 } }} transition={{ duration: 1 }} className="pointer-events-auto absolute inset-0 z-30">
      <div className="absolute inset-0" style={{ background: 'linear-gradient(90deg, rgba(4,7,10,.88) 0%, rgba(4,7,10,.55) 42%, transparent 75%), linear-gradient(0deg, rgba(4,7,10,.7), transparent 40%)' }} />
      <div className="hud-edge relative flex h-full flex-col justify-center">
        <div className="max-w-[560px] pl-[clamp(0px,4vw,60px)]">
          <motion.p initial={{ opacity: 0, letterSpacing: '0.7em' }} animate={{ opacity: 1, letterSpacing: '0.42em' }} transition={{ duration: 1.6, ease: glide, delay: 0.2 }} className="engraved-label pl-7 text-[11px] font-semibold text-gold-bright/85">
            Pirates
          </motion.p>
          <motion.h1
            initial={{ opacity: 0, y: 20, filter: 'blur(10px)' }}
            animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
            transition={{ duration: 1.4, ease: glide, delay: 0.35 }}
            className="mb-[min(4vh,32px)] mt-2 pl-7 font-display text-[clamp(3rem,9vh,6.2rem)] leading-[0.86] text-gilt drop-shadow-[0_4px_24px_rgba(0,0,0,.6)]"
          >
            The Drowned<br />Crown
          </motion.h1>
          <MenuList
            items={[
              ...(hasSave ? [{ id: 'continue', label: 'Continue', onSelect: () => commands.emit({ type: 'start' }) }] : []),
              { id: 'new', label: hasSave ? 'New game' : 'Set sail', onSelect: () => commands.emit({ type: hasSave ? 'newGame' : 'start' }) },
              { id: 'settings', label: 'Settings', onSelect: () => openMenu('settings') },
              { id: 'guide', label: 'Controls', onSelect: onGuide },
            ]}
          />
        </div>
      </div>
      <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 1.2, duration: 1 }} className="absolute bottom-[max(14px,var(--sa-b))] left-[max(20px,var(--sa-l))] right-[max(20px,var(--sa-r))] flex items-center justify-between gap-4 text-[12px] text-parchment/50">
        <span>
          {account.user ? <>Signed in as <b className="text-parchment/80">{account.user.email ?? "your account"}</b></> : <>Playing as a guest. <Link href="/account" className="text-gold underline-offset-4 hover:underline">Sign in</Link> to keep your progress on every device.</>}
        </span>
        <Link href="/" className="hidden hover:text-parchment sm:block">Back to the website</Link>
      </motion.div>
    </motion.div>
  );
}

export function DeadScreen() {
  const death = useHud((s) => s.death);
  const [left, setLeft] = useState(death?.wait ?? 3);
  useEffect(() => {
    setLeft(death?.wait ?? 3);
    const t = setInterval(() => setLeft((v) => Math.max(0, v - 1)), 1000);
    return () => clearInterval(t);
  }, [death?.wait]);
  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 1.6, ease: glide }} className="pointer-events-auto absolute inset-0 z-40">
      <div className="absolute inset-0 backdrop-grayscale-[.7]" style={{ background: 'radial-gradient(80% 70% at 50% 50%, rgba(40,0,0,.35), rgba(8,0,0,.92))' }} />
      <div className="hud-edge relative flex h-full flex-col items-center justify-center text-center">
        <motion.h2 initial={{ opacity: 0, scale: 1.15, letterSpacing: '0.2em' }} animate={{ opacity: 1, scale: 1, letterSpacing: '0.02em' }} transition={{ duration: 2.4, ease: glide, delay: 0.4 }} className="font-display text-[clamp(3rem,10vw,7rem)] leading-none text-[#e0574a] drop-shadow-[0_0_30px_rgba(192,57,43,.5)]">
          Sent to the depths
        </motion.h2>
        <motion.p initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 1.4, duration: 1 }} className="mt-4 max-w-md text-[15px] text-parchment/70">
          {death?.cause ?? 'Davy Jones takes another soul.'}
        </motion.p>
        <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 2, duration: 0.8 }} className="mt-10">
          <button disabled={left > 0} onClick={() => commands.emit({ type: 'respawn' })} className="btn-gold px-10 py-3.5 text-[14px] disabled:opacity-40 disabled:grayscale">
            {left > 0 ? `Rise again in ${left}` : 'Rise again'}
          </button>
        </motion.div>
      </div>
    </motion.div>
  );
}

/** Letterbox bars for cutscenes and the fade-to-black layer for transitions. */
export function CinemaLayer() {
  const cinematic = useHud((s) => s.cinematic);
  const fade = useHud((s) => s.fade);
  return (
    <>
      <motion.div className="pointer-events-none absolute inset-x-0 top-0 z-[45] bg-black" initial={false} animate={{ height: cinematic ? '11vh' : '0vh' }} transition={{ duration: 1.1, ease: glide }} />
      <motion.div className="pointer-events-none absolute inset-x-0 bottom-0 z-[45] bg-black" initial={false} animate={{ height: cinematic ? '11vh' : '0vh' }} transition={{ duration: 1.1, ease: glide }} />
      <motion.div className="pointer-events-none absolute inset-0 z-[60] bg-black" initial={false} animate={{ opacity: fade }} transition={{ duration: 0.25, ease: 'linear' }} />
    </>
  );
}

export function GuideOverlay({ onClose, initial }: { onClose: () => void; initial: 'keyboard' | 'gamepad' | 'touch' }) {
  return (
    <MenuScreen title="Controls" kicker="How to play" onClose={onClose} wide={false}>
      <Controls initial={initial} />
    </MenuScreen>
  );
}

