'use client';

import { useRef } from 'react';
import { motion, useReducedMotion, useScroll, useTransform } from 'motion/react';
import { CineMedia, Grade } from './CineMedia';
import type { SceneKind } from './Painted';

const glide = [0.22, 1, 0.36, 1] as const;

/** Rises into place the first time it is on screen. */
export function Rise({ children, delay = 0, className, y = 36 }: { children: React.ReactNode; delay?: number; className?: string; y?: number }) {
  return (
    <motion.div className={className} initial={{ opacity: 0, y }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, amount: 0.25 }} transition={{ duration: 1.1, ease: glide, delay }}>
      {children}
    </motion.div>
  );
}

/**
 * One chapter of the landing page: a full-screen frame from the game with parallax, a grade towards the words, and the
 * words themselves (chapter number, kicker, a huge headline, a short pitch). `aside` sits opposite the words on wide
 * screens and under them on phones.
 */
export function Panel({ id, n, kicker, title, body, kind, img, video, position, align = 'left', facts, aside, tall = false }: {
  id: string; n: string; kicker: string; title: React.ReactNode; body: React.ReactNode; kind: SceneKind; img: string | string[]; video?: string;
  position?: string; align?: 'left' | 'right'; facts?: { icon?: React.ReactNode; label: string }[]; aside?: React.ReactNode; tall?: boolean;
}) {
  const ref = useRef<HTMLElement>(null);
  const reduce = useReducedMotion();
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start end', 'end start'] });
  const y = useTransform(scrollYProgress, [0, 1], reduce ? ['0%', '0%'] : ['-9%', '9%']);
  const right = align === 'right';

  return (
    <section id={id} ref={ref} className={`relative flex w-full overflow-hidden bg-ink ${tall ? 'min-h-[110svh]' : 'min-h-[100svh]'}`}>
      <motion.div className="absolute inset-x-0 -inset-y-[10%]" style={{ y }}>
        <CineMedia kind={kind} img={img} video={video} position={position} />
      </motion.div>
      <div className="pointer-events-none absolute inset-0" style={{ background: 'linear-gradient(180deg, #07090c 0%, rgba(7,9,12,.2) 18%, transparent 35%, rgba(7,9,12,.55) 70%, #07090c 100%)' }} />
      <div
        className="pointer-events-none absolute inset-0 max-md:hidden"
        style={{ background: `linear-gradient(${right ? 270 : 90}deg, rgba(5,7,10,.88) 0%, rgba(5,7,10,.5) 35%, transparent 60%)` }}
      />
      <Grade />

      <div className={`relative z-10 mx-auto flex w-full max-w-[1500px] flex-col justify-end gap-10 px-5 pb-16 pt-32 sm:px-10 md:flex-row md:items-end md:justify-between md:pb-24 lg:px-16 ${right ? 'md:flex-row-reverse' : ''}`}>
        <div className="max-w-[620px]">
          <Rise>
            <p className="engraved-label flex items-center gap-3 text-[12px] text-gold-bright sm:text-[13px]">
              <span className="num text-parchment/50">{n}</span>
              <span className="h-px w-8 bg-gold/70" />
              {kicker}
            </p>
          </Rise>
          <Rise delay={0.08}>
            <h2 className="headline mt-4 text-[clamp(3rem,9.5vw,7.4rem)] text-parchment [text-shadow:0_4px_30px_rgba(0,0,0,.5)]">{title}</h2>
          </Rise>
          <Rise delay={0.16}>
            <div className="mt-5 max-w-[520px] text-[15px] leading-relaxed text-parchment/80 sm:text-[17px]">{body}</div>
          </Rise>
          {facts && (
            <Rise delay={0.24}>
              {/* Always two by two: a wrapping row left one fact alone on a second line at some widths. */}
              <ul className="mt-7 grid w-fit grid-cols-2 gap-x-6 gap-y-3 sm:gap-x-10">
                {facts.map((f) => (
                  <li key={f.label} className="flex items-center gap-2.5 text-[13px] font-semibold text-parchment/85">
                    {f.icon && <span className="text-gold-bright">{f.icon}</span>}
                    {f.label}
                  </li>
                ))}
              </ul>
            </Rise>
          )}
        </div>
        {aside && <Rise delay={0.2} className="w-full md:w-auto">{aside}</Rise>}
      </div>
    </section>
  );
}
