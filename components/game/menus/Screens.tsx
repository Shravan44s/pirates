'use client';

import { CoopButton } from '@/components/lobby/CoopButton';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { commands } from '@game/ui-bridge/store';
import { Controls } from '@/components/guide/Controls';
import { QuickSteps, type Device } from '@/components/guide/Quick';
import { useAccount } from '@/components/account/useAccount';
import { openMenu, useHud, useTouchUi } from '../useHud';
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
      <div className="hud-edge relative flex h-full flex-col items-center justify-center text-center" style={{ zoom: 'var(--ui-z, 1)' }}>
        <motion.div initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 1.2, ease: glide }} className="relative h-[min(30cqh,170px)] w-[min(30cqh,170px)]">
          <div className="absolute -inset-6 rounded-full" style={{ background: 'radial-gradient(closest-side, rgba(232,182,76,.18), transparent)' }} />
          <img src="/emblem.svg" alt="" className="relative h-full w-full" style={{ animation: 'spin-slow 60s linear infinite' }} />
        </motion.div>
        <motion.h1 initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 1, ease: glide, delay: 0.2 }} className="headline mt-[min(4cqh,28px)] text-[clamp(2.2rem,6cqw,4rem)] text-parchment">
          The Drowned Crown
        </motion.h1>
        <div className="mt-[min(5cqh,36px)] w-[min(420px,70cqw)]">
          <div className="relative h-[3px] overflow-hidden rounded-full bg-white/10">
            <motion.div className="absolute inset-y-0 left-0 rounded-full bg-gradient-to-r from-brass via-gold to-gold-bright shadow-[0_0_12px_rgba(232,182,76,.8)]" animate={{ width: `${p * 100}%` }} transition={{ type: 'spring', stiffness: 60, damping: 20 }} />
            <div className="absolute inset-0" style={{ background: 'linear-gradient(90deg, transparent, rgba(255,255,255,.35), transparent)', backgroundSize: '50% 100%', backgroundRepeat: 'no-repeat', animation: 'shimmer 2.2s linear infinite' }} />
          </div>
          <div className="mt-3 flex items-center justify-between text-[12px]">
            <span className="engraved-label text-[10px] font-semibold text-parchment/60">{loading.label}</span>
            <span className="num font-bold text-gold/80">{Math.round(p * 100)}%</span>
          </div>
        </div>
        <div className="mt-[min(6cqh,44px)] h-10 max-w-[min(520px,80cqw)]">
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

const PITCH = [
  ['Sail', 'your ship across eight islands and sink the Iron Armada.'],
  ['Fight', 'ashore, follow treasure maps and dig up the gold.'],
  ['Upgrade', 'your ship and weapons, and find the Drowned Crown before Admiral Hale.'],
];

/** The title: what the game is in three lines, the controls for this device, then Set sail. */
export function TitleScreen({ onGuide }: { onGuide: () => void }) {
  const hasSave = useHud((s) => s.hasSave);
  const device = useHud((s) => s.device);
  const touch = useTouchUi();
  const account = useAccount();
  const shown: Device = touch ? 'touch' : device;
  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: { duration: 0.6 } }} transition={{ duration: 1 }} className="pointer-events-auto absolute inset-0 z-30">
      <div className="absolute inset-0" style={{ background: 'linear-gradient(90deg, rgba(4,6,9,.9) 0%, rgba(4,6,9,.62) 45%, rgba(4,6,9,.35) 75%), linear-gradient(0deg, rgba(4,6,9,.75), transparent 45%)' }} />
      <div className="film-grain" />
      <div className="hud-edge relative mx-auto grid h-full max-w-[1400px] grid-cols-1 content-center items-center gap-[min(5cqh,40px)] pl-[max(clamp(36px,3cqw,48px),calc(var(--sa-l)+8px))] pr-[max(clamp(36px,3cqw,48px),calc(var(--sa-r)+8px))] gmd:grid-cols-[minmax(0,1fr)_minmax(0,440px)] short:grid-cols-[minmax(0,1fr)_minmax(0,380px)] short:gap-5" style={{ zoom: 'var(--ui-z, 1)' }}>
        <div className="min-w-0">
          <motion.p initial={{ opacity: 0, letterSpacing: '0.7em' }} animate={{ opacity: 1, letterSpacing: '0.35em' }} transition={{ duration: 1.6, ease: glide, delay: 0.2 }} className="engraved-label text-[12px] text-gold-bright short:text-[10px]">
            Pirates
          </motion.p>
          <motion.h1
            initial={{ opacity: 0, y: 24, filter: 'blur(10px)' }}
            animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
            transition={{ duration: 1.3, ease: glide, delay: 0.3 }}
            className="headline mt-2 text-[clamp(2.6rem,10cqh,6.6rem)] text-parchment drop-shadow-[0_6px_30px_rgba(0,0,0,.5)] short:text-[clamp(1.75rem,9cqh,2.6rem)]"
          >
            The Drowned <span className="text-gilt">Crown</span>
          </motion.h1>
          {/* On a phone on its side there is room for the name and the menu only: the controls card says the rest. */}
          <ul className="mt-[min(3cqh,22px)] max-w-[520px] space-y-1.5 short:hidden">
            {PITCH.map(([verb, rest], i) => (
              <motion.li key={verb} initial={{ opacity: 0, x: -14 }} animate={{ opacity: 1, x: 0 }} transition={{ duration: 0.8, ease: glide, delay: 0.7 + i * 0.12 }} className="text-balance text-[clamp(13px,2.1cqh,16px)] leading-snug text-parchment/80 short:text-[12px]">
                <b className="font-engraved text-[1.1em] font-bold uppercase tracking-[0.1em] text-gold-bright">{verb}</b> {rest}
              </motion.li>
            ))}
          </ul>
          {/* The menu's labels line up with the headline; the gold focus mark hangs in the margin to their left. */}
          <div className="-ml-7 mt-[min(4cqh,30px)] short:mt-3">
            {/* Play with friends opens the co-op lobby (and opens by itself for an invite link, /play?room=CODE). */}
            <CoopButton
              render={(openCoop, coopLabel) => (
                <MenuList
                  items={[
                    ...(hasSave ? [{ id: 'continue', label: 'Continue', onSelect: () => commands.emit({ type: 'start' }) }] : []),
                    { id: 'new', label: hasSave ? 'New game' : 'Set sail', onSelect: () => commands.emit({ type: hasSave ? 'newGame' : 'start' }) },
                    { id: 'coop', label: coopLabel, onSelect: openCoop },
                    { id: 'settings', label: 'Settings', onSelect: () => openMenu('settings') },
                    { id: 'guide', label: 'All controls', onSelect: onGuide },
                  ]}
                />
              )}
            />
          </div>
        </div>
        <motion.aside initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 1, ease: glide, delay: 1 }} className="hud-panel rounded-xl p-4 gnarrow:hidden short:!block short:p-3">
          <p className="engraved-label mb-3 flex items-center justify-between text-[12px] text-parchment/60 short:mb-2 short:text-[10px]">
            <span>Your controls</span>
            <span className="text-gold-bright">{shown === 'touch' ? 'Touch' : shown === 'gamepad' ? 'Gamepad' : 'Keyboard and mouse'}</span>
          </p>
          <QuickSteps device={shown} dense />
        </motion.aside>
      </div>
      <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 1.2, duration: 1 }} className="absolute bottom-[max(14px,var(--sa-b))] left-[max(20px,var(--sa-l))] right-[max(20px,var(--sa-r))] flex items-center justify-between gap-4 text-[12px] text-parchment/50 short:hidden" style={{ zoom: 'var(--ui-z, 1)' }}>
        <span>
          {account.user ? <>Signed in as <b className="text-parchment/80">{account.user.email ?? "your account"}</b></> : <>Playing as a guest. <Link href="/account" className="hit-slop relative text-gold underline-offset-4 [--slop:-12px_-8px] hover:underline">Sign in</Link> to keep your progress on every device.</>}
        </span>
        <Link href="/" className="hit-slop relative hidden shrink-0 [--slop:-12px_-8px] hover:text-parchment gsm:block">Back to the website</Link>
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
      <div className="hud-edge relative flex h-full flex-col items-center justify-center text-center" style={{ zoom: 'var(--ui-z, 1)' }}>
        <motion.h2 initial={{ opacity: 0, scale: 1.15, letterSpacing: '0.2em' }} animate={{ opacity: 1, scale: 1, letterSpacing: '0.02em' }} transition={{ duration: 2.4, ease: glide, delay: 0.4 }} className="headline text-[clamp(3rem,10cqw,7rem)] text-[#e0574a] drop-shadow-[0_0_30px_rgba(192,57,43,.5)]">
          Sent to the depths
        </motion.h2>
        <motion.p initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 1.4, duration: 1 }} className="mt-4 max-w-md text-[15px] text-parchment/70">
          {death?.cause ?? 'Davy Jones takes another soul.'}
        </motion.p>
        <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 2, duration: 0.8 }} className="mt-10">
          <button disabled={left > 0} onClick={() => commands.emit({ type: 'respawn' })} className="btn-gold px-10 py-3.5 text-[14px] disabled:opacity-40 disabled:grayscale thumb:min-h-11">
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
  const caption = useHud((s) => !!s.caption);
  const bars = cinematic || caption;
  return (
    <>
      {/* The bars slide in with a transform, not a height change, so a cutscene starting costs no layout work per frame. */}
      <motion.div className="pointer-events-none absolute inset-x-0 top-0 z-[45] h-[11cqh] origin-top bg-black" initial={false} animate={{ scaleY: bars ? 1 : 0 }} transition={{ duration: 1.1, ease: glide }} />
      <motion.div className="pointer-events-none absolute inset-x-0 bottom-0 z-[45] h-[11cqh] origin-bottom bg-black" initial={false} animate={{ scaleY: bars ? 1 : 0 }} transition={{ duration: 1.1, ease: glide }} />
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

