'use client';

import Link from 'next/link';
import { motion, useReducedMotion, useScroll, useTransform } from 'motion/react';
import { ISLANDS, SHIPS } from '@game/story/data';
import { CineMedia, Grade } from './CineMedia';

const glide = [0.22, 1, 0.36, 1] as const;

/** A line of type that rises out of a mask, like a title card. */
function Rise({ children, delay, className }: { children: React.ReactNode; delay: number; className?: string }) {
  return (
    <span className="block overflow-hidden pb-[0.04em]">
      <motion.span className={`block ${className ?? ''}`} initial={{ y: '105%' }} animate={{ y: '0%' }} transition={{ duration: 1.2, ease: glide, delay }}>
        {children}
      </motion.span>
    </span>
  );
}

/** `missions`: the story's length, passed in by the page (the operations module pulls in the engine, so it stays on the server). */
export function Hero({ missions }: { missions: number }) {
  const reduce = useReducedMotion();
  const { scrollY } = useScroll();
  const mediaY = useTransform(scrollY, [0, 900], [0, reduce ? 0 : 220]);
  const fade = useTransform(scrollY, [0, 560], [1, 0]);
  const lift = useTransform(scrollY, [0, 560], [0, -70]);

  return (
    <section className="relative h-[100svh] min-h-[620px] w-full overflow-hidden bg-ink">
      <motion.div className="absolute inset-0" style={{ y: mediaY }}>
        <CineMedia kind="hero" img="/media/hero.jpg" video="/media/hero.webm" preload videoOnPhone alt="A pirate sloop under full sail at sunset in the Gilded Reach" />
      </motion.div>

      {/* grade: dark from below and from the words' side, so type always reads */}
      <div className="pointer-events-none absolute inset-0" style={{ background: 'linear-gradient(180deg, rgba(4,6,9,.55) 0%, transparent 22%, transparent 45%, rgba(4,6,9,.75) 78%, #07090c 100%)' }} />
      <div className="pointer-events-none absolute inset-0 max-sm:hidden" style={{ background: 'linear-gradient(90deg, rgba(4,6,9,.78) 0%, rgba(4,6,9,.35) 38%, transparent 62%)' }} />
      <Grade />

      <motion.div style={{ opacity: fade, y: lift }} className="relative z-10 mx-auto flex h-full max-w-[1500px] flex-col justify-end px-5 pb-[max(2rem,env(safe-area-inset-bottom))] sm:px-10 sm:pb-16 lg:px-16 lg:pb-20">
        <motion.p initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 1.2, delay: 0.2 }} className="engraved-label flex items-center gap-3 text-[11px] text-gold-bright sm:text-[13px]">
          <span className="h-px w-8 bg-gold/80" /> A pirate adventure · Free in your browser
        </motion.p>
        <h1 className="headline mt-4 text-[clamp(3.6rem,15.5vw,11.5rem)] text-parchment drop-shadow-[0_8px_30px_rgba(0,0,0,.35)]">
          <Rise delay={0.35}>The Drowned</Rise>
          <Rise delay={0.5} className="text-gilt">Crown</Rise>
        </h1>
        <motion.p initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 1, ease: glide, delay: 1 }} className="mt-5 font-engraved text-[clamp(1.35rem,3.2vw,2.3rem)] font-bold uppercase leading-[1.05] tracking-[0.04em] text-parchment">
          {/* The gold half never splits: on a phone it takes the second line whole. */}
          Sail. Fight. Dig. <span className="whitespace-nowrap text-gold-bright">Become the Pirate King.</span>
        </motion.p>
        <motion.p initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 1, ease: glide, delay: 1.15 }} className="mt-3 max-w-[560px] text-[15px] leading-relaxed text-parchment/80 sm:text-[17px]">
          Captain your own ship across eight islands and blast the Iron Armada at sea. Then row ashore, fight, follow treasure maps and dig up the gold before Admiral Hale does.
        </motion.p>

        <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 1, ease: glide, delay: 1.35 }} className="mt-7 flex flex-col gap-3 sm:mt-9 sm:flex-row sm:items-center sm:gap-6">
          <Link href="/play" className="btn-gold group h-16 px-8 text-[17px] sm:h-[72px] sm:px-11 sm:text-[20px]">
            <svg width="18" height="20" viewBox="0 0 14 16" aria-hidden="true" className="transition-transform duration-300 group-hover:translate-x-0.5"><path d="M1 1.5 L13 8 L1 14.5 Z" fill="currentColor" /></svg>
            Play free in your browser
          </Link>
          <p className="text-center text-[13px] leading-snug text-parchment/70 sm:text-left sm:text-[14px]">
            Works on phone and laptop.<br className="max-sm:hidden" /> No download.
          </p>
        </motion.div>

        <motion.dl initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 1.2, delay: 1.8 }} className="mt-8 hidden gap-10 border-t border-white/10 pt-5 sm:flex lg:absolute lg:bottom-20 lg:right-16 lg:mt-0 lg:border-0 lg:pt-0">
          {[
            [ISLANDS.length, 'Islands'],
            [Object.keys(SHIPS).length, 'Ships to command'],
            [missions, 'Story missions'],
          ].map(([n, l]) => (
            <div key={l as string} className="lg:text-right">
              <dt className="headline text-[40px] text-parchment">{n}</dt>
              <dd className="engraved-label mt-1 text-[11px] text-parchment/60">{l}</dd>
            </div>
          ))}
        </motion.dl>
      </motion.div>

      <motion.div style={{ opacity: fade }} className="pointer-events-none absolute bottom-6 left-1/2 z-10 hidden -translate-x-1/2 flex-col items-center gap-2 lg:flex">
        <span className="engraved-label text-[10px] text-parchment/50">Scroll</span>
        <motion.span animate={reduce ? undefined : { scaleY: [0.3, 1, 0.3], originY: 0 }} transition={{ duration: 2.4, repeat: Infinity, ease: 'easeInOut' }} className="block h-10 w-px bg-gradient-to-b from-gold to-transparent" />
      </motion.div>
    </section>
  );
}
