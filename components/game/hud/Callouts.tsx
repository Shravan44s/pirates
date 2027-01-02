'use client';

import { AnimatePresence, motion } from 'motion/react';
import { ActionGlyph } from '@/components/ui/Glyph';
import { Icon } from '@/components/ui/Icon';
import { useSettings } from '../settings';
import { useHud } from '../useHud';
import { Bar, Caption, Ring, SPRING, glide } from './Bits';

/** The current objective, with distance when the game gives a position. */
export function Objective({ brief = false }: { brief?: boolean }) {
  const o = useHud((s) => s.objective);
  const me = useHud((s) => s.markers.find((m) => m.kind === 'player'));
  const dist = o && o.x !== undefined && o.z !== undefined && me ? Math.hypot(o.x - me.x, o.z - me.z) : null;
  return (
    <AnimatePresence mode="wait">
      {o && (
        <motion.div
          key={o.title}
          initial={{ opacity: 0, x: -24, filter: 'blur(6px)' }}
          animate={{ opacity: 1, x: 0, filter: 'blur(0px)' }}
          exit={{ opacity: 0, x: -16, filter: 'blur(6px)' }}
          transition={{ duration: 0.7, ease: glide }}
          className={`relative pl-3.5 ${brief ? 'max-w-[200px]' : 'max-w-[260px]'}`}
        >
          <span className="absolute inset-y-0.5 left-0 w-[2px] rounded-full bg-gradient-to-b from-gold to-gold/0" />
          <Caption className="text-gold/90">Objective</Caption>
          <p className="mt-0.5 font-engraved text-[15px] font-bold leading-tight text-parchment [text-shadow:0_1px_8px_rgba(0,0,0,.8)]">{o.title}</p>
          {!brief && <p className="mt-0.5 text-[12px] leading-snug text-parchment/70 [text-shadow:0_1px_6px_rgba(0,0,0,.9)]">{o.detail}</p>}
          {dist !== null && <p className="num mt-1 text-[11px] font-bold text-gold/80">{dist >= 1000 ? `${(dist / 1000).toFixed(1)} km` : `${Math.round(dist)} m`}</p>}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/** Context prompt with the right key, button or touch icon, and a ring for hold actions. */
export function Prompt() {
  const p = useHud((s) => s.prompt);
  const device = useHud((s) => s.device);
  return (
    <AnimatePresence>
      {p && (
        <motion.div
          key={p.text}
          initial={{ opacity: 0, y: 12, scale: 0.94 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 8, scale: 0.96 }}
          transition={SPRING}
          className="glass flex items-center gap-3 rounded-full py-1.5 pl-1.5 pr-5"
        >
          {p.hold ? (
            <Ring value={p.progress ?? 0} size={40} stroke={3}>
              {p.action ? <ActionGlyph action={p.action} device={device} size={26} /> : <Icon name="hand" size={18} />}
            </Ring>
          ) : (
            <span className="grid h-10 w-10 place-items-center">
              {p.action ? <ActionGlyph action={p.action} device={device} size={28} /> : <Icon name="hand" size={18} />}
            </span>
          )}
          <span className="font-engraved text-[17px] font-bold uppercase tracking-[0.12em] text-parchment">
            {p.hold && device !== 'touch' ? <span className="mr-1.5 text-parchment/50">Hold</span> : null}
            {p.text}
          </span>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

const TOAST_STYLE = {
  info: { ring: 'ring-parchment/15', icon: 'flag', color: 'text-parchment' },
  loot: { ring: 'ring-gold/50', icon: 'coin', color: 'text-gold-bright' },
  warn: { ring: 'ring-blood/60', icon: 'skull', color: 'text-[#ff9a8a]' },
  story: { ring: 'ring-foam/30', icon: 'book', color: 'text-foam' },
} as const;

/**
 * The toast stack. Each toast sits in a wrapper whose height opens and closes, so the others slide up by plain layout when
 * one leaves: a `layout` animation would be measured in screen pixels but applied inside the HUD's CSS zoom, and overshoot.
 */
export function Toasts({ align = 'end' }: { align?: 'end' | 'center' }) {
  const toasts = useHud((s) => s.toasts);
  return (
    <div className={`flex flex-col ${align === 'center' ? 'items-center' : 'items-end'}`}>
      <AnimatePresence initial={false}>
        {toasts.map((t) => {
          const st = TOAST_STYLE[t.kind];
          const loot = t.kind === 'loot';
          return (
            <motion.div
              key={t.id}
              initial={{ height: 0 }}
              animate={{ height: 'auto', transition: { duration: 0.3, ease: glide } }}
              exit={{ height: 0, transition: { duration: 0.3, ease: glide, delay: 0.2 } }}
              className={`flex w-full ${align === 'center' ? 'justify-center' : 'justify-end'}`}
            >
              <motion.div
                initial={align === 'center' ? { opacity: 0, y: -16, scale: 0.9 } : { opacity: 0, x: 40, scale: 0.9 }}
                animate={{ opacity: 1, x: 0, y: 0, scale: 1 }}
                exit={{ opacity: 0, x: align === 'center' ? 0 : 30, transition: { duration: 0.25 } }}
                transition={SPRING}
                className="pb-2"
              >
                <div className={`glass relative flex max-w-[300px] items-center gap-2.5 overflow-hidden rounded-2xl px-3.5 py-2 ring-1 ${st.ring}`}>
                  {loot && <span className="pointer-events-none absolute inset-0 bg-gradient-to-r from-gold/15 to-transparent" />}
                  <span className={`relative shrink-0 ${st.color}`}><Icon name={st.icon} size={16} /></span>
                  <span className={`relative text-[13px] font-semibold leading-snug ${loot ? 'text-gold-bright' : 'text-parchment'}`}>{t.text}</span>
                </div>
              </motion.div>
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
}

export function Subtitle() {
  const sub = useHud((s) => s.subtitle);
  const on = useSettings((s) => s.subtitles);
  return (
    <AnimatePresence mode="wait">
      {sub && on && (
        <motion.p
          key={sub.speaker + sub.line}
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -4 }}
          transition={{ duration: 0.45, ease: glide }}
          className="max-w-[min(760px,80cqw)] text-balance rounded-md bg-black/50 px-4 py-2 text-center text-[16px] leading-snug text-parchment backdrop-blur-sm"
        >
          <span className="mr-2 font-engraved font-bold uppercase tracking-[0.1em] text-gold-bright">{sub.speaker}</span>
          {sub.line}
        </motion.p>
      )}
    </AnimatePresence>
  );
}

export function BossBar() {
  const b = useHud((s) => s.boss);
  return (
    <AnimatePresence>
      {b && (
        <motion.div
          initial={{ opacity: 0, y: -14, scaleX: 0.6 }}
          animate={{ opacity: 1, y: 0, scaleX: 1 }}
          exit={{ opacity: 0, y: -10 }}
          transition={{ duration: 0.8, ease: glide }}
          className="w-[min(560px,56cqw)] text-center"
        >
          <p className="font-display text-[22px] leading-none text-parchment [text-shadow:0_2px_12px_rgba(0,0,0,.9)]">{b.name}</p>
          <div className="relative mt-1.5">
            <Bar value={b.hp} max={b.maxHp} color="linear-gradient(90deg,#5e130c,#c0392b,#e0574a)" glow="rgba(192,57,43,.6)" height={9} danger={0} />
            <span className="absolute -left-2 top-1/2 h-2.5 w-2.5 -translate-y-1/2 rotate-45 bg-gold" />
            <span className="absolute -right-2 top-1/2 h-2.5 w-2.5 -translate-y-1/2 rotate-45 bg-gold" />
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export function Reticle() {
  const aiming = useHud((s) => s.aiming);
  return (
    <AnimatePresence>
      {aiming && (
        <motion.div initial={{ opacity: 0, scale: 1.6 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 1.3 }} transition={SPRING} className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2">
          {/* Sized with the HUD scale (--hud-z) so the sight reads the same on a laptop and a 4K screen. */}
          <svg className="block" viewBox="0 0 44 44" style={{ width: 'calc(44px * var(--hud-z, 1))', height: 'calc(44px * var(--hud-z, 1))' }}>
            <circle cx="22" cy="22" r="14" fill="none" stroke="rgba(241,228,198,.85)" strokeWidth="1.5" strokeDasharray="6 5" />
            <circle cx="22" cy="22" r="1.8" fill="var(--color-gold)" />
          </svg>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export function Fps() {
  const on = useSettings((s) => s.showFps);
  const st = useHud((s) => s.stats);
  if (!on) return null;
  return (
    <span className="num rounded-md bg-black/60 px-2 py-0.5 font-mono text-[10px] text-foam">
      {Math.round(st.fps)} fps · {st.backend || '—'} · {st.tier || '—'}
    </span>
  );
}

/** The enemy the guns are laid on at sea: name, hull, range, and which key fires at her. Hidden while a boss bar shows. */
export function TargetBar() {
  const t = useHud((s) => s.shipTarget);
  const boss = useHud((s) => !!s.boss);
  const device = useHud((s) => s.device);
  const show = t && !boss;
  const key = t?.side === 'left' ? 'fireLeft' : t?.side === 'right' ? 'fireRight' : 'board';
  return (
    <AnimatePresence>
      {show && (
        <motion.div initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.35, ease: glide }} className="w-[min(340px,48cqw)] text-center">
          <p className="flex items-center justify-center gap-2 font-engraved text-[13px] font-semibold uppercase tracking-[0.14em] text-parchment [text-shadow:0_2px_10px_rgba(0,0,0,.9)]">
            <span className="truncate">{t.name}</span>
            <span className="text-parchment/55">{Math.round(t.dist)} m</span>
            <span className={t.ready ? 'flex items-center gap-1 text-gold-bright' : 'flex items-center gap-1 text-parchment/40'}>
              <ActionGlyph action={key} device={device} size={20} />
              {t.side === 'ahead' ? 'bow guns' : t.ready ? 'fire!' : 'loading'}
            </span>
          </p>
          <div className="mt-1">
            <Bar value={t.hull} max={t.maxHull} color="linear-gradient(90deg,#6b1d12,#c0392b)" glow="rgba(192,57,43,.45)" height={5} danger={0} />
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/** A short, punchy marker in the centre when a shot lands: the damage, CRITICAL, or SUNK. */
export function HitMarker() {
  const h = useHud((s) => s.hitMarker);
  return (
    <AnimatePresence>
      {h && (
        <motion.div
          key={h.id}
          initial={{ opacity: 0, scale: 1.6 }}
          animate={{ opacity: [0, 1, 1, 0], scale: 1 }}
          transition={{ duration: 0.9, times: [0, 0.1, 0.6, 1], ease: 'easeOut' }}
          className="pointer-events-none absolute left-1/2 top-[42%] -translate-x-1/2 text-center font-display leading-none [text-shadow:0_2px_14px_rgba(0,0,0,.9)]"
        >
          <span className={h.kill ? 'text-[length:calc(40px*var(--hud-z,1))] text-gold-bright' : h.crit ? 'text-[length:calc(34px*var(--hud-z,1))] text-[#ff8a4c]' : 'text-[length:calc(26px*var(--hud-z,1))] text-parchment'}>
            {h.kill ? 'SUNK!' : `${h.crit ? 'CRITICAL ' : ''}-${Math.round(h.damage)}`}
          </span>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
