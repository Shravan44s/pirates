'use client';

import Link from 'next/link';
import { useEffect, useRef } from 'react';
import { motion, useMotionValue, useReducedMotion, useScroll, useSpring, useTransform, type MotionValue } from 'motion/react';
import { GalleonArt } from './GalleonArt';

const glide = [0.22, 1, 0.36, 1] as const;

/** One parallax layer: moves with scroll (`depth` of the scroll distance) and a little with the pointer. */
function Layer({ depth, px, py, scroll, className, children }: {
  depth: number; px: MotionValue<number>; py: MotionValue<number>; scroll: MotionValue<number>; className?: string; children: React.ReactNode;
}) {
  const y = useTransform(scroll, (v) => v * depth);
  const x = useTransform(px, (v) => v * depth * 60);
  const y2 = useTransform([y, py] as MotionValue<number>[], ([a, b]: number[]) => a + b * depth * 30);
  return (
    <motion.div className={`absolute inset-0 will-change-transform ${className ?? ''}`} style={{ x, y: y2 }}>
      {children}
    </motion.div>
  );
}

const TITLE = 'The Drowned Crown';

export function Hero() {
  const ref = useRef<HTMLElement>(null);
  const reduce = useReducedMotion();
  const { scrollY } = useScroll();
  const scroll = useTransform(scrollY, (v) => Math.min(v, 1400));
  const mx = useMotionValue(0);
  const my = useMotionValue(0);
  const px = useSpring(mx, { stiffness: 40, damping: 18 });
  const py = useSpring(my, { stiffness: 40, damping: 18 });
  const fadeOut = useTransform(scrollY, [0, 520], [1, 0]);
  const lift = useTransform(scrollY, [0, 520], [0, -80]);

  useEffect(() => {
    if (reduce) return;
    const move = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return;
      mx.set(e.clientX / innerWidth - 0.5);
      my.set(e.clientY / innerHeight - 0.5);
    };
    addEventListener('pointermove', move);
    return () => removeEventListener('pointermove', move);
  }, [mx, my, reduce]);

  return (
    <section ref={ref} className="relative h-[100svh] min-h-[560px] w-full overflow-hidden bg-[#140f24]">
      {/* sky */}
      <Layer depth={0.05} px={px} py={py} scroll={scroll}>
        <div
          className="absolute inset-[-4%]"
          style={{
            background:
              'linear-gradient(180deg, #0d1230 0%, #2a2350 22%, #6b3a5c 42%, #c8604f 56%, #f39a4f 64%, #ffd27a 69%, #ffe3a6 70%)',
          }}
        />
        <div className="absolute inset-x-0 top-0 h-[40%] opacity-60" style={{ backgroundImage: 'radial-gradient(1px 1px at 12% 18%, #fff 50%, transparent 51%), radial-gradient(1px 1px at 28% 8%, #fff 50%, transparent 51%), radial-gradient(1.5px 1.5px at 44% 22%, #ffe9c2 50%, transparent 51%), radial-gradient(1px 1px at 63% 12%, #fff 50%, transparent 51%), radial-gradient(1px 1px at 78% 26%, #fff 50%, transparent 51%), radial-gradient(1.5px 1.5px at 88% 6%, #fff 50%, transparent 51%), radial-gradient(1px 1px at 6% 34%, #fff 50%, transparent 51%), radial-gradient(1px 1px at 54% 4%, #fff 50%, transparent 51%)' }} />
      </Layer>

      {/* sun and its glow */}
      <Layer depth={0.1} px={px} py={py} scroll={scroll}>
        <div className="absolute left-[34%] top-[69%] h-[90vmin] w-[90vmin] -translate-x-1/2 -translate-y-1/2 rounded-full sm:left-[47%]" style={{ background: 'radial-gradient(closest-side, rgba(255,214,140,.55), rgba(255,150,80,.22) 45%, transparent 75%)' }} />
        <div className="absolute left-[34%] top-[69%] h-[17vmin] w-[17vmin] -translate-x-1/2 -translate-y-[62%] rounded-full sm:left-[47%]" style={{ background: 'radial-gradient(circle at 50% 45%, #fffbe8 0%, #ffe6a8 45%, #ffbf66 75%, #ff9a4a 100%)', boxShadow: '0 0 80px 30px rgba(255,190,110,.45)' }} />
      </Layer>

      {/* far clouds, lit from below */}
      <Layer depth={0.14} px={px} py={py} scroll={scroll}>
        <div className="absolute inset-x-[-20%] top-[30%] h-[36%]" style={{ animation: reduce ? undefined : 'drift 60s ease-in-out infinite alternate' }}>
          <svg viewBox="0 0 1600 300" preserveAspectRatio="none" className="h-full w-full">
            <defs>
              <filter id="cl-blur" x="-20%" y="-50%" width="140%" height="200%"><feGaussianBlur stdDeviation="6" /></filter>
              <linearGradient id="cl-fill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#4a2d55" /><stop offset="0.7" stopColor="#a4506a" /><stop offset="1" stopColor="#ffb074" /></linearGradient>
            </defs>
            <g filter="url(#cl-blur)" fill="url(#cl-fill)" opacity="0.85">
              <ellipse cx="260" cy="120" rx="260" ry="22" />
              <ellipse cx="520" cy="96" rx="200" ry="16" />
              <ellipse cx="980" cy="150" rx="340" ry="24" />
              <ellipse cx="1340" cy="84" rx="230" ry="18" />
              <ellipse cx="760" cy="206" rx="300" ry="14" opacity="0.7" />
              <ellipse cx="1500" cy="190" rx="200" ry="12" opacity="0.6" />
            </g>
          </svg>
        </div>
      </Layer>

      {/* distant islands on the horizon */}
      <Layer depth={0.2} px={px} py={py} scroll={scroll}>
        <svg viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid slice" className="absolute inset-0 h-full w-full">
          <g fill="#3c2744" opacity="0.9">
            <path d="M-20 624 C 60 612 110 590 170 596 C 220 600 250 582 300 586 C 360 590 400 612 460 624 Z" />
            <path d="M1040 624 C 1080 618 1110 598 1150 596 L 1160 584 L 1168 596 C 1210 600 1260 560 1320 566 C 1380 572 1420 608 1500 624 Z" />
          </g>
          <g fill="#5a3350" opacity="0.7">
            <path d="M560 624 C 600 620 640 610 680 612 C 720 614 740 620 780 624 Z" />
          </g>
        </svg>
      </Layer>

      {/* the sea */}
      <Layer depth={0.26} px={px} py={py} scroll={scroll}>
        <div className="absolute inset-x-[-4%] bottom-[-6%] top-[69.3%]" style={{ background: 'linear-gradient(180deg, #e49a63 0%, #a85a52 8%, #4a3450 22%, #1d2440 46%, #0b1424 100%)' }} />
        {/* the sun's road on the water */}
        <div className="absolute left-[34%] top-[69.5%] h-[30%] w-[34vmin] -translate-x-1/2 sm:left-[47%]" style={{ maskImage: 'linear-gradient(180deg, #000 0%, transparent 92%)', WebkitMaskImage: 'linear-gradient(180deg, #000 0%, transparent 92%)' }}>
          {Array.from({ length: 22 }, (_, i) => (
            <span
              key={i}
              className="absolute left-1/2 h-[2px] -translate-x-1/2 rounded-full bg-[#ffe1a0]"
              style={{
                top: `${i * 4.5 + (i % 3)}%`,
                width: `${30 + ((i * 37) % 60) + i * 2}%`,
                marginLeft: `${((i * 53) % 30) - 15}%`,
                animation: reduce ? undefined : `glint ${2 + (i % 5) * 0.6}s ease-in-out ${(i % 7) * 0.3}s infinite`,
              }}
            />
          ))}
        </div>
      </Layer>

      {/* the galleon */}
      <Layer depth={0.34} px={px} py={py} scroll={scroll}>
        <div className="absolute bottom-[17%] right-[-18vw] w-[min(108vw,620px)] sm:bottom-[10%] sm:right-[3%] sm:w-[min(52vw,800px)] lg:right-[5%]">
          <div style={{ animation: reduce ? undefined : 'swell 7s ease-in-out infinite', transformOrigin: '50% 90%' }}>
            <GalleonArt className="h-auto w-full drop-shadow-[0_0_30px_rgba(255,170,90,0.15)]" />
          </div>
          {/* the sea laps over the waterline */}
          <svg viewBox="0 0 600 60" preserveAspectRatio="none" className="absolute inset-x-[-6%] bottom-[-1%] h-[13%] w-[112%]">
            <defs>
              <linearGradient id="hero-lap" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#3a3150" /><stop offset="0.5" stopColor="#1f2542" /><stop offset="1" stopColor="#141a31" /></linearGradient>
            </defs>
            <path d="M0 18 C 40 10 80 10 120 16 C 170 24 210 8 260 12 C 320 18 360 26 420 16 C 480 6 540 14 600 12 L600 60 L0 60 Z" fill="url(#hero-lap)">
              <animate attributeName="d" dur="6s" repeatCount="indefinite" values="M0 18 C 40 10 80 10 120 16 C 170 24 210 8 260 12 C 320 18 360 26 420 16 C 480 6 540 14 600 12 L600 60 L0 60 Z;M0 14 C 40 20 80 18 120 12 C 170 6 210 18 260 18 C 320 16 360 8 420 14 C 480 20 540 10 600 16 L600 60 L0 60 Z;M0 18 C 40 10 80 10 120 16 C 170 24 210 8 260 12 C 320 18 360 26 420 16 C 480 6 540 14 600 12 L600 60 L0 60 Z" />
            </path>
            <path d="M20 17 C 60 11 100 12 130 16 M200 11 C 230 9 260 11 290 14 M380 20 C 410 17 440 12 470 11" stroke="#ffc58a" strokeOpacity="0.35" strokeWidth="1.2" fill="none" />
          </svg>
          {/* its reflection */}
          <div className="absolute inset-x-[12%] top-[99%] h-[16%] opacity-30 blur-[2px]" style={{ background: 'linear-gradient(180deg, rgba(12,8,16,.9), transparent)', maskImage: 'repeating-linear-gradient(180deg, #000 0 3px, transparent 3px 7px)', WebkitMaskImage: 'repeating-linear-gradient(180deg, #000 0 3px, transparent 3px 7px)' }} />
        </div>
      </Layer>

      {/* near swell bands */}
      <Layer depth={0.45} px={px} py={py} scroll={scroll}>
        {[
          { b: '12%', h: '10%', c: '#101a30', o: 0.9, s: 38 },
          { b: '4%', h: '12%', c: '#0b1222', o: 0.95, s: 26 },
          { b: '-4%', h: '14%', c: '#070c17', o: 1, s: 18 },
        ].map((w, i) => (
          <div key={i} className="absolute inset-x-0 overflow-hidden" style={{ bottom: w.b, height: w.h, opacity: w.o }}>
            <div className="flex h-full w-[200%]" style={{ animation: reduce ? undefined : `wave-x ${w.s}s linear infinite` }}>
              {[0, 1].map((k) => (
                <svg key={k} viewBox="0 0 1200 100" preserveAspectRatio="none" className="h-full w-1/2">
                  <path d="M0 40 C 100 20 200 20 300 40 C 400 60 500 60 600 40 C 700 20 800 20 900 40 C 1000 60 1100 60 1200 40 L 1200 100 L 0 100 Z" fill={w.c} />
                  <path d="M0 40 C 100 20 200 20 300 40 C 400 60 500 60 600 40 C 700 20 800 20 900 40 C 1000 60 1100 60 1200 40" stroke="#ffb57a" strokeOpacity={0.18 - i * 0.04} strokeWidth="1.5" fill="none" />
                </svg>
              ))}
            </div>
          </div>
        ))}
      </Layer>

      {/* sea mist */}
      <Layer depth={0.5} px={px} py={py} scroll={scroll} className="pointer-events-none">
        <div className="absolute inset-x-[-30%] bottom-[10%] h-[26%] opacity-50 mix-blend-screen" style={{ animation: reduce ? undefined : 'drift 38s ease-in-out infinite alternate', background: 'radial-gradient(40% 50% at 30% 60%, rgba(255,190,160,.35), transparent 70%), radial-gradient(35% 45% at 70% 40%, rgba(200,170,200,.3), transparent 70%)' }} />
        <div className="absolute inset-x-[-30%] bottom-[-2%] h-[20%] opacity-40 mix-blend-screen" style={{ animation: reduce ? undefined : 'drift 52s ease-in-out -12s infinite alternate-reverse', background: 'radial-gradient(45% 60% at 60% 50%, rgba(180,170,210,.35), transparent 70%)' }} />
      </Layer>

      {/* gulls */}
      {!reduce && (
        <div className="pointer-events-none absolute inset-0">
          {[
            { t: '24%', d: '46s', delay: '-8s', s: 1 },
            { t: '30%', d: '58s', delay: '-30s', s: 0.7 },
            { t: '20%', d: '64s', delay: '-44s', s: 0.55 },
          ].map((g, i) => (
            <div key={i} className="absolute left-0" style={{ top: g.t, animation: `gull-fly ${g.d} linear ${g.delay} infinite` }}>
              <svg width={28 * g.s} height={12 * g.s} viewBox="0 0 28 12" className="opacity-70">
                <path d="M0 6 Q7 0 14 7 Q21 0 28 6" stroke="#1d1325" strokeWidth="2" fill="none">
                  <animate attributeName="d" dur="0.9s" repeatCount="indefinite" values="M0 6 Q7 0 14 7 Q21 0 28 6;M0 3 Q7 8 14 7 Q21 8 28 3;M0 6 Q7 0 14 7 Q21 0 28 6" />
                </path>
              </svg>
            </div>
          ))}
        </div>
      )}

      {/* a soft shade behind the words */}
      <div className="pointer-events-none absolute inset-0 sm:hidden" style={{ background: 'linear-gradient(180deg, rgba(10,10,30,.55) 0%, rgba(10,10,30,.25) 38%, transparent 52%, transparent 74%, rgba(4,7,14,.7) 100%)' }} />
      <div className="pointer-events-none absolute inset-0 hidden sm:block" style={{ background: 'radial-gradient(60% 70% at 18% 50%, rgba(12,10,30,.5), transparent 70%)' }} />

      {/* vignette, grain, and the fade into the page */}
      <div className="pointer-events-none absolute inset-0" style={{ background: 'radial-gradient(120% 90% at 50% 45%, transparent 55%, rgba(5,6,12,.65) 100%)' }} />
      <div className="pointer-events-none absolute inset-0 opacity-60 mix-blend-overlay" style={{ backgroundImage: 'var(--grain)' }} />
      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-40 bg-gradient-to-b from-transparent to-ink" />

      {/* title block */}
      <motion.div style={{ opacity: fadeOut, y: lift }} className="relative z-10 mx-auto flex h-full max-w-7xl flex-col justify-between px-6 pb-[max(1.75rem,env(safe-area-inset-bottom))] pt-[max(6rem,calc(env(safe-area-inset-top)+5rem))] sm:justify-center sm:px-10 sm:pb-0 sm:pt-16">
        <div>
        <motion.p
          initial={{ opacity: 0, y: 14, letterSpacing: '0.6em' }}
          animate={{ opacity: 1, y: 0, letterSpacing: '0.42em' }}
          transition={{ duration: 1.4, ease: glide, delay: 0.2 }}
          className="engraved-label text-xs font-semibold text-gold-bright/90 sm:text-sm"
        >
          Pirates
        </motion.p>
        <h1 className="mt-3 max-w-[11ch] font-display text-[clamp(3.1rem,12vw,8.6rem)] leading-[0.86] drop-shadow-[0_4px_30px_rgba(0,0,0,0.45)]">
          {TITLE.split(' ').map((word, wi) => (
            <span key={wi} className="inline-block whitespace-nowrap pr-[0.22em]">
              {word.split('').map((ch, ci) => (
                <motion.span
                  key={ci}
                  className="text-gilt inline-block"
                  initial={{ opacity: 0, y: 40, filter: 'blur(12px)', rotateX: 70 }}
                  animate={{ opacity: 1, y: 0, filter: 'blur(0px)', rotateX: 0 }}
                  transition={{ duration: 1.1, ease: glide, delay: 0.45 + (wi * 6 + ci) * 0.045 }}
                >
                  {ch}
                </motion.span>
              ))}
            </span>
          ))}
        </h1>
        <motion.p
          initial={{ opacity: 0, y: 18 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 1.1, ease: glide, delay: 1.4 }}
          className="mt-4 max-w-md text-[0.95rem] leading-relaxed text-parchment/90 [text-shadow:0_2px_12px_rgba(10,8,30,.8)] sm:mt-7 sm:text-lg"
        >
          Sail the Gilded Reach, break the Iron Armada and dig up the greatest hoard of all, before the Admiral does.
        </motion.p>
        </div>
        <div>
        <motion.div
          initial={{ opacity: 0, y: 18 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 1.1, ease: glide, delay: 1.65 }}
          className="flex flex-col items-stretch gap-3 sm:mt-10 sm:flex-row sm:items-center sm:gap-5"
        >
          <Link href="/play" className="btn-gold px-9 py-4 text-base sm:px-11 sm:py-[1.15rem] sm:text-lg">
            <PlayGlyph /> Play now
          </Link>
          <Link href="/account" className="btn-ghost px-6 py-3 text-[0.72rem] sm:text-xs">
            Sign in to save across devices
          </Link>
        </motion.div>
        <motion.p
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 1.2, delay: 2.1 }}
          className="mt-4 text-center text-xs tracking-wide text-parchment/60 sm:text-left"
        >
          Free · No download · No sign-up · Phone or laptop
        </motion.p>
        </div>
      </motion.div>

      {/* scroll cue */}
      <motion.div
        style={{ opacity: fadeOut }}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ delay: 2.6, duration: 1 }}
        className="absolute bottom-[max(1.5rem,env(safe-area-inset-bottom))] left-1/2 z-10 hidden -translate-x-1/2 flex-col items-center gap-2 text-parchment/60 sm:flex"
      >
        <span className="engraved-label text-[10px]">Scroll</span>
        <motion.span animate={{ y: [0, 8, 0] }} transition={{ duration: 2.2, repeat: Infinity, ease: 'easeInOut' }} className="block h-8 w-px bg-gradient-to-b from-gold to-transparent" />
      </motion.div>
    </section>
  );
}

function PlayGlyph() {
  return (
    <svg width="14" height="16" viewBox="0 0 14 16" aria-hidden="true">
      <path d="M1 1.5 L13 8 L1 14.5 Z" fill="currentColor" />
    </svg>
  );
}
