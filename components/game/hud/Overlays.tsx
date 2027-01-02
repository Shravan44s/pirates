'use client';

import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { commands, type HudState, type Quest } from '@game/ui-bridge/store';
import { ActionGlyph } from '@/components/ui/Glyph';
import { Icon } from '@/components/ui/Icon';
import { trackedQuest, useHud, useHudShallow, useTouchUi, waypointOf } from '../useHud';
import { SPRING, glide } from './Bits';

type Reward = Quest['reward'];

/** Gold, jewels, diamonds and XP as small chips. Zero parts are left out. */
export function RewardChips({ reward, size = 'md' }: { reward: Reward; size?: 'sm' | 'md' | 'lg' }) {
  const parts = [
    { n: reward.gold, icon: 'coin', cls: 'text-gold-bright', label: 'gold' },
    { n: reward.jewels, icon: 'jewel', cls: 'text-jewel', label: 'jewels' },
    { n: reward.diamonds, icon: 'diamond', cls: 'text-diamond', label: 'diamonds' },
    { n: reward.xp, icon: 'star', cls: 'text-foam', label: 'XP' },
  ].filter((p) => p.n > 0);
  const text = size === 'lg' ? 'text-[17px] px-3.5 py-2 gap-2' : size === 'sm' ? 'text-[11px] px-2 py-0.5 gap-1' : 'text-[12.5px] px-2.5 py-1 gap-1.5';
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      {parts.map((p) => (
        <span key={p.label} className={`num flex items-center rounded bg-black/45 font-extrabold text-parchment ring-1 ring-white/10 ${text}`}>
          <span className={p.cls}><Icon name={p.icon} size={size === 'lg' ? 18 : size === 'sm' ? 12 : 14} /></span>
          {p.label === 'XP' ? `${p.n.toLocaleString('en-US')} XP` : p.n.toLocaleString('en-US')}
        </span>
      ))}
    </span>
  );
}

/** The quest the HUD follows: title, the next step, progress and distance. Tap or click to open the log. */
export function TrackedQuest({ brief = false, onOpen }: { brief?: boolean; onOpen: () => void }) {
  const q = useHud(trackedQuest);
  const way = useHudShallow((s) => { const w = waypointOf(s); return { x: w?.x, z: w?.z }; });
  const me = useHud((s) => s.markers.find((m) => m.kind === 'player'));
  const dist = way.x !== undefined && way.z !== undefined && me ? Math.hypot(way.x - me.x, way.z - me.z) : null;
  return (
    <AnimatePresence mode="wait">
      {q && (
        <motion.button
          key={q.id + q.next}
          onClick={onOpen}
          initial={{ opacity: 0, x: -20 }}
          animate={{ opacity: 1, x: 0 }}
          exit={{ opacity: 0, x: -12 }}
          transition={{ duration: 0.6, ease: glide }}
          className={`pointer-events-auto relative block pl-4 text-left ${brief ? 'max-w-[220px]' : 'max-w-[300px]'}`}
        >
          <span className="absolute inset-y-1 left-0 w-[3px] rounded-full bg-gold" />
          <span className="engraved-label block text-[11px] text-gold-bright [text-shadow:0_1px_6px_rgba(0,0,0,.9)]">{q.kind === 'story' ? 'Main quest' : 'Side quest'} · {q.title}</span>
          <NextStep text={q.next} brief={brief} />
          <span className="mt-1.5 flex items-center gap-3 text-[12px] font-bold text-parchment/75 [text-shadow:0_1px_6px_rgba(0,0,0,.9)]">
            {dist !== null && <span className="num flex items-center gap-1 text-gold-bright"><Icon name="compass" size={13} />{dist >= 1000 ? `${(dist / 1000).toFixed(1)} km` : `${Math.round(dist)} m`}</span>}
            {q.progress && <span className="num">{q.progress.done} / {q.progress.of}</span>}
          </span>
        </motion.button>
      )}
    </AnimatePresence>
  );
}

/**
 * The next step of a quest in big capitals, lines balanced. A count at the end, "(1 left)", is set smaller in gold; any
 * other bracket at the end, "(F)", stays glued to the word before it. Neither ever breaks onto a line of its own.
 */
function NextStep({ text, brief }: { text: string; brief: boolean }) {
  const m = /^(.*?)(\S+)\s*\(([^()]+)\)$/.exec(text);
  const count = m && /^\d/.test(m[3]);
  return (
    <span className={`mt-1 block text-balance font-engraved font-bold uppercase leading-[1.08] tracking-[0.04em] text-parchment [text-shadow:0_2px_10px_rgba(0,0,0,.85)] ${brief ? 'text-[16px]' : 'text-[19px]'}`}>
      {m ? (
        <>
          {m[1]}
          <span className="whitespace-nowrap">
            {m[2]}
            {count ? <span className="ml-[0.4em] text-[0.78em] tracking-[0.08em] text-gold-bright">{m[3]}</span> : ` (${m[3]})`}
          </span>
        </>
      ) : text}
    </span>
  );
}

/** Rank emblem with the XP bar to the next rank. */
export function RankBadge({ compact = false }: { compact?: boolean }) {
  const r = useHud((s) => s.rank);
  if (!r) return null;
  const k = r.next ? Math.max(0, Math.min(1, (r.xp - r.from) / Math.max(1, r.next - r.from))) : 1;
  return (
    <div className="flex items-center gap-2.5" aria-label={`Rank ${r.rank}: ${r.title}`} title={r.next ? `${(r.next - r.xp).toLocaleString('en-US')} XP to the next rank` : 'Highest rank'}>
      {!compact && (
        <div className="text-right">
          <p className="engraved-label text-[11px] leading-none text-parchment [text-shadow:0_1px_6px_rgba(0,0,0,.9)]">{r.title}</p>
          <div className="mt-1.5 h-[3px] w-28 overflow-hidden rounded-full bg-white/15">
            <motion.div className="h-full rounded-full bg-gradient-to-r from-gold to-gold-bright" initial={false} animate={{ width: `${k * 100}%` }} transition={{ duration: 0.9, ease: glide }} />
          </div>
        </div>
      )}
      <span className="relative grid h-10 w-10 place-items-center">
        <svg viewBox="0 0 40 40" className="absolute inset-0 -rotate-90">
          <circle cx="20" cy="20" r="17" fill="rgba(6,9,12,.6)" stroke="rgba(255,255,255,.14)" strokeWidth="2.5" />
          <motion.circle cx="20" cy="20" r="17" fill="none" stroke="var(--color-gold)" strokeWidth="2.5" strokeLinecap="round" strokeDasharray={106.8} initial={false} animate={{ strokeDashoffset: 106.8 * (1 - k) }} transition={{ duration: 0.9, ease: glide }} />
        </svg>
        <span className="headline relative text-[17px] text-gold-bright">{r.rank}</span>
      </span>
    </div>
  );
}

const HAZARD: Record<NonNullable<HudState['hazard']>['kind'], { icon: string; tone: string }> = {
  reef: { icon: 'warn', tone: 'from-[#8a5a12]/90' },
  storm: { icon: 'wind', tone: 'from-[#2b4a66]/90' },
  fort: { icon: 'cannon', tone: 'from-[#7a1d12]/90' },
  trap: { icon: 'skull', tone: 'from-[#7a1d12]/90' },
  rival: { icon: 'swords', tone: 'from-[#5a1a3a]/90' },
  escape: { icon: 'warn', tone: 'from-[#9a2410]/95' },
};

/** A warning banner across the top centre; a timed escape counts down in big numbers. */
export function HazardBanner() {
  const h = useHud((s) => s.hazard);
  const [left, setLeft] = useState<number | null>(null);
  useEffect(() => {
    if (h?.timer === undefined) return setLeft(null);
    const end = performance.now() + h.timer * 1000;
    const tick = () => setLeft(Math.max(0, (end - performance.now()) / 1000));
    tick();
    const t = setInterval(tick, 200);
    return () => clearInterval(t);
  }, [h?.timer]);
  const st = h ? HAZARD[h.kind] : null;
  return (
    <AnimatePresence>
      {h && st && (
        <motion.div
          key={h.kind + h.text}
          initial={{ opacity: 0, scaleX: 0.4, y: -8 }}
          animate={{ opacity: 1, scaleX: 1, y: 0 }}
          exit={{ opacity: 0, scaleX: 0.6 }}
          transition={{ duration: 0.5, ease: glide }}
          className={`flex items-center gap-3 rounded bg-gradient-to-r ${st.tone} to-transparent py-2 pl-3 pr-8 text-parchment`}
          role="alert"
        >
          <motion.span animate={{ opacity: [1, 0.4, 1] }} transition={{ duration: 1, repeat: Infinity }}><Icon name={st.icon} size={20} /></motion.span>
          <span className="font-engraved text-[16px] font-bold uppercase tracking-[0.1em]">{h.text}</span>
          {left !== null && <span className={`headline num ml-2 text-[30px] ${left < 10 ? 'text-[#ffb09a]' : 'text-parchment'}`}>{Math.floor(left / 60)}:{String(Math.floor(left % 60)).padStart(2, '0')}</span>}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

const CELEBRATE_KICKER = { rank: 'Rank up', chapter: 'Chapter complete', quest: 'Quest complete' } as const;

/** The big moment: rank up, chapter or quest done. A burst of light, the title slamming in, the reward counting out. */
export function Celebrate() {
  const c = useHud((s) => s.celebrate);
  // Never over a menu or a cutscene: the game is paused behind a menu, so the card waits and shows when it closes.
  const hidden = useHud((s) => !!s.menu || s.mode === 'cutscene');
  return (
    <AnimatePresence>
      {c && !hidden && (
        <motion.div key={c.kind + c.title} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: { duration: 0.6 } }} className="pointer-events-none absolute inset-0 z-[47] grid place-items-center">
          <div className="absolute inset-0" style={{ background: 'radial-gradient(60% 50% at 50% 50%, rgba(0,0,0,.55), transparent 75%)' }} />
          {/* light burst */}
          <motion.div
            className="absolute h-[70cqmin] w-[70cqmin] rounded-full"
            style={{ background: 'conic-gradient(from 0deg, transparent, rgba(248,220,142,.35), transparent 12%, transparent 25%, rgba(248,220,142,.3), transparent 37%, transparent 50%, rgba(248,220,142,.35), transparent 62%, transparent 75%, rgba(248,220,142,.3), transparent 87%)', maskImage: 'radial-gradient(closest-side, #000 20%, transparent)', WebkitMaskImage: 'radial-gradient(closest-side, #000 20%, transparent)' }}
            initial={{ scale: 0.2, rotate: 0, opacity: 0 }}
            animate={{ scale: 1.2, rotate: 60, opacity: 1 }}
            transition={{ duration: 2.4, ease: glide }}
          />
          {Array.from({ length: 14 }, (_, i) => {
            const a = (i / 14) * Math.PI * 2;
            return (
              <motion.span
                key={i}
                className="absolute h-2 w-2 rotate-45 bg-gold-bright shadow-[0_0_10px_rgba(248,220,142,.9)]"
                initial={{ x: 0, y: 0, opacity: 1, scale: 1 }}
                animate={{ x: Math.cos(a) * 260, y: Math.sin(a) * 180, opacity: 0, scale: 0.4 }}
                transition={{ duration: 1.4, ease: 'easeOut', delay: 0.25 }}
              />
            );
          })}
          <div className="relative text-center" style={{ zoom: 'var(--ui-z, 1)' }}>
            <motion.p initial={{ opacity: 0, letterSpacing: '0.8em' }} animate={{ opacity: 1, letterSpacing: '0.35em' }} transition={{ duration: 1, ease: glide, delay: 0.1 }} className="engraved-label text-[14px] text-gold-bright">
              {CELEBRATE_KICKER[c.kind]}
            </motion.p>
            <motion.h2 initial={{ opacity: 0, scale: 1.8, filter: 'blur(12px)' }} animate={{ opacity: 1, scale: 1, filter: 'blur(0px)' }} transition={{ type: 'spring', stiffness: 220, damping: 18, delay: 0.2 }} className="headline mt-2 text-[clamp(3rem,9cqw,7rem)] text-gilt drop-shadow-[0_6px_30px_rgba(0,0,0,.6)]">
              {c.title}
            </motion.h2>
            {c.sub && <motion.p initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.7, duration: 0.6 }} className="mt-2 text-[16px] font-semibold text-parchment/85 [text-shadow:0_2px_10px_rgba(0,0,0,.9)]">{c.sub}</motion.p>}
            {c.reward && (
              <motion.div initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 1, ...SPRING }} className="mt-5 flex justify-center">
                <RewardChips reward={c.reward} size="lg" />
              </motion.div>
            )}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/** A split-second combat cue near the centre ("Dodge!", "Parry!") with the button that answers it. */
export function CombatCue() {
  const c = useHud((s) => s.cue);
  const device = useHud((s) => s.device);
  const touch = useTouchUi();
  return (
    <AnimatePresence>
      {c && (
        <motion.div
          key={c.text + c.action}
          initial={{ opacity: 0, scale: 1.6 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.92, transition: { duration: 0.18 } }}
          transition={{ type: 'spring', stiffness: 520, damping: 26 }}
          className="flex items-center gap-3"
          role="status"
        >
          <ActionGlyph action={c.action} device={touch ? 'touch' : device} size={40} />
          <span className="headline text-[46px] text-[#ffd36a] [text-shadow:0_3px_18px_rgba(0,0,0,.85)]">{c.text}</span>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/** Ashore in a battle: how many are still standing on your side and on theirs. */
export function BattleTally() {
  const crew = useHud((s) => s.battle?.crew ?? -1);
  const navy = useHud((s) => s.battle?.navy ?? 0);
  const rival = useHud((s) => s.battle?.rival ?? 0);
  if (crew < 0) return null;
  const side = (n: number, icon: string, tone: string, label: string) => (
    <span className={`flex items-center gap-1.5 ${n ? tone : 'text-parchment/30'}`} title={label} aria-label={`${label}: ${n}`}>
      <Icon name={icon} size={15} />
      <span className="num text-[14px] font-bold leading-none text-parchment">{n}</span>
    </span>
  );
  return (
    <motion.div initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4, ease: glide }} className="glass-soft flex h-8 items-center gap-3 rounded-full px-3.5">
      {side(crew, 'crew', 'text-jewel', 'Your crew')}
      <span className="font-engraved text-[11px] font-bold uppercase tracking-[0.16em] text-parchment/45">vs</span>
      {navy > 0 && side(navy, 'flag', 'text-[#8fb8ff]', 'Armada')}
      {rival > 0 && side(rival, 'skull', 'text-coral', 'Rivals')}
      {!navy && !rival && side(0, 'skull', 'text-coral', 'Enemies')}
    </motion.div>
  );
}

/** Hot or cold: how close the chest is, while searching a map's circle. */
export function HuntGauge() {
  const h = useHud((s) => s.hunt);
  return (
    <AnimatePresence>
      {h && (
        <motion.div initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.5, ease: glide }} className="flex flex-col items-center gap-1.5">
          <div className="flex items-center gap-2.5">
            <span className="text-[#8fd3ff]"><Icon name="wind" size={16} /></span>
            <div className="relative h-2.5 w-[min(300px,34cqw)] overflow-hidden rounded-full ring-1 ring-white/15" style={{ background: 'linear-gradient(90deg, #1f5f8a, #4fa3c8 30%, #e8b64c 65%, #ff6b2a 88%, #ff3b1a)' }}>
              <motion.div className="absolute inset-y-0 right-0 bg-black/70" initial={false} animate={{ width: `${(1 - h.heat) * 100}%` }} transition={{ type: 'spring', stiffness: 90, damping: 20 }} />
            </div>
            <motion.span animate={h.heat > 0.75 ? { scale: [1, 1.3, 1] } : { scale: 1 }} transition={{ duration: 0.6, repeat: Infinity }} className={h.heat > 0.5 ? 'text-ember' : 'text-parchment/40'}>
              <Icon name="fire" size={18} />
            </motion.span>
          </div>
          <motion.span key={h.label} initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} className="font-engraved text-[15px] font-bold uppercase tracking-[0.16em] [text-shadow:0_1px_8px_rgba(0,0,0,.9)]" style={{ color: h.heat > 0.66 ? '#ffb07a' : h.heat > 0.33 ? '#f8dc8e' : '#bfe6e2' }}>
            {h.label}
          </motion.span>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/** A one-line tutorial hint with the keys, buttons or touch icons to press. */
export function Hint() {
  const h = useHud((s) => s.hint);
  const device = useHud((s) => s.device);
  const touch = useTouchUi();
  return (
    <AnimatePresence mode="wait">
      {h && (
        <motion.div key={h.text} initial={{ opacity: 0, x: -14 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -10 }} transition={{ duration: 0.5, ease: glide }} className="flex max-w-[340px] items-center gap-3 rounded-md bg-black/55 py-2 pl-2.5 pr-4 ring-1 ring-white/10 backdrop-blur-md">
          {h.actions?.length ? (
            <span className="flex shrink-0 items-center gap-1">{h.actions.map((a) => <ActionGlyph key={a} action={a} device={touch ? 'touch' : device} size={28} />)}</span>
          ) : <span className="text-gold-bright"><Icon name="book" size={20} /></span>}
          <span className="text-balance text-[14px] font-semibold leading-snug text-parchment">{h.text}</span>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/** The cutscene title card: a big title between the letterbox bars. */
export function CaptionCard() {
  const c = useHud((s) => s.caption);
  return (
    <AnimatePresence>
      {c && (
        <motion.div key={c.title} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: { duration: 0.8 } }} className="pointer-events-none absolute inset-0 z-[46] grid place-items-center">
          <div className="text-center" style={{ zoom: 'var(--ui-z, 1)' }}>
            <motion.span initial={{ scaleX: 0 }} animate={{ scaleX: 1 }} transition={{ duration: 1.2, ease: glide }} className="mx-auto mb-4 block h-px w-40 bg-gradient-to-r from-transparent via-gold to-transparent" />
            <motion.h2 initial={{ opacity: 0, letterSpacing: '0.3em', filter: 'blur(10px)' }} animate={{ opacity: 1, letterSpacing: '0.04em', filter: 'blur(0px)' }} transition={{ duration: 1.8, ease: glide }} className="headline text-[clamp(3rem,10cqw,8rem)] text-parchment drop-shadow-[0_6px_40px_rgba(0,0,0,.7)]">
              {c.title}
            </motion.h2>
            {c.sub && <motion.p initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.9, duration: 0.9 }} className="engraved-label mt-3 text-[clamp(13px,1.6cqw,18px)] text-gold-bright">{c.sub}</motion.p>}
            <motion.span initial={{ scaleX: 0 }} animate={{ scaleX: 1 }} transition={{ duration: 1.2, ease: glide, delay: 0.2 }} className="mx-auto mt-5 block h-px w-40 bg-gradient-to-r from-transparent via-gold to-transparent" />
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/** Skip, during cutscenes: a button in the lower letterbox bar, plus Enter or the pad's A. */
export function SkipCutscene() {
  const mode = useHud((s) => s.mode);
  const device = useHud((s) => s.device);
  const touch = useTouchUi();
  const on = mode === 'cutscene';
  useEffect(() => {
    if (!on) return;
    const key = (e: KeyboardEvent) => {
      if (e.code === 'Enter' || e.code === 'NumpadEnter') commands.emit({ type: 'skipCutscene' });
    };
    let raf = 0, was = false;
    const poll = () => {
      const a = [...(navigator.getGamepads?.() ?? [])].some((p) => p?.buttons[0]?.pressed);
      if (a && !was) commands.emit({ type: 'skipCutscene' });
      was = a;
      raf = requestAnimationFrame(poll);
    };
    addEventListener('keydown', key);
    raf = requestAnimationFrame(poll);
    return () => {
      removeEventListener('keydown', key);
      cancelAnimationFrame(raf);
    };
  }, [on]);
  return (
    <AnimatePresence>
      {on && (
        <motion.button
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ delay: 1.2, duration: 0.6 }}
          onClick={() => commands.emit({ type: 'skipCutscene' })}
          // Centred in the lower letterbox bar (11cqh tall); on a short phone screen, a slimmer button that still fits in it,
          // with an invisible margin that takes the tap.
          className="hit-slop pointer-events-auto absolute bottom-[max(8px,var(--sa-b),calc(5.5cqh-20px))] right-[max(18px,var(--sa-r))] z-[48] flex items-center gap-2.5 rounded bg-white/[0.08] px-4 py-2.5 text-parchment/85 ring-1 ring-white/20 backdrop-blur-md transition [--slop:-6px] hover:bg-white/15 hover:text-parchment short:bottom-[max(6px,var(--sa-b),calc(5.5cqh-16px))] short:py-1.5"
        >
          {device === 'keyboard' && !touch && <kbd className="rounded border border-parchment/40 px-1.5 text-[11px] font-bold">Enter</kbd>}
          {device === 'gamepad' && <span className="grid h-5 w-5 place-items-center rounded-full text-[11px] font-extrabold text-[#5cc26b] ring-1 ring-[#5cc26b]">A</span>}
          <span className="engraved-label text-[13px]">Skip</span>
          <Icon name="skip" size={16} />
        </motion.button>
      )}
    </AnimatePresence>
  );
}
