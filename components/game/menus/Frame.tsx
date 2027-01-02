'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { motion, useIsPresent } from 'motion/react';
import { Icon } from '@/components/ui/Icon';
import { glide } from '../hud/Bits';

/** The dark, blurred backdrop every menu sits on. */
export function Backdrop({ children, onClose, tone = 'dark', closeKeys }: { children: React.ReactNode; onClose?: () => void; tone?: 'dark' | 'warm'; /** Keys that also close it (the key that opened it: M for the map). */ closeKeys?: string[] }) {
  // A menu on its way out keeps no hold on the keyboard or the pointer.
  const present = useIsPresent();
  useEffect(() => {
    if (!onClose || !present) return;
    const key = (e: KeyboardEvent) => {
      if (e.code === 'Escape' || (closeKeys?.includes(e.code) && !(e.target instanceof HTMLInputElement))) {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    addEventListener('keydown', key, true);
    return () => removeEventListener('keydown', key, true);
  }, [onClose, closeKeys, present]);
  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0, transition: { duration: 0.3 } }}
      transition={{ duration: 0.45, ease: glide }}
      className={`${present ? 'pointer-events-auto' : 'pointer-events-none'} absolute inset-0 z-40 overflow-hidden`}
    >
      <div className="absolute inset-0 bg-[#05080b]/70 backdrop-blur-[10px]" />
      <div
        className="absolute inset-0"
        style={{
          background:
            tone === 'warm'
              ? 'radial-gradient(90% 80% at 50% 110%, rgba(232,140,60,.18), transparent 60%), radial-gradient(120% 100% at 50% 50%, transparent 40%, rgba(0,0,0,.6))'
              : 'radial-gradient(80% 70% at 50% 0%, rgba(42,138,143,.14), transparent 60%), radial-gradient(120% 100% at 50% 50%, transparent 40%, rgba(0,0,0,.65))',
        }}
      />
      <div className="absolute inset-0 opacity-50 mix-blend-overlay" style={{ backgroundImage: 'var(--grain)' }} />
      {children}
    </motion.div>
  );
}

/** A full menu screen: title bar with back/close, optional tabs, and a scrolling body. */
export function MenuScreen({ title, kicker, onClose, onBack, right, tabs, tab, onTab, children, wide = true, closeKeys }: {
  title: string; kicker?: string; onClose?: () => void; onBack?: () => void; right?: React.ReactNode; closeKeys?: string[];
  tabs?: { id: string; label: string }[]; tab?: string; onTab?: (id: string) => void; children: React.ReactNode; wide?: boolean;
}) {
  return (
    <Backdrop onClose={onBack ?? onClose} closeKeys={closeKeys}>
      <motion.div
        initial={{ opacity: 0, y: 24, scale: 0.985, filter: 'blur(8px)' }}
        animate={{ opacity: 1, y: 0, scale: 1, filter: 'blur(0px)' }}
        exit={{ opacity: 0, y: 12, scale: 0.99, filter: 'blur(6px)', transition: { duration: 0.25 } }}
        transition={{ duration: 0.6, ease: glide }}
        className="hud-edge relative mx-auto flex h-full flex-col"
        // --ui-z grows the menus on big monitors (1 up to 1440 x 900; see game/scale.ts).
        style={{ maxWidth: wide ? 1280 : 820, zoom: 'var(--ui-z, 1)' }}
      >
        <header className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 pb-3 gsm:gap-x-4 gsm:pb-5 short:gap-y-1.5 short:pb-2 gsm:short:pb-2">
          {(onBack || onClose) && (
            <button
              onClick={onBack ?? onClose}
              aria-label={onBack ? 'Back' : 'Close'}
              className="glass-soft grid h-11 w-11 shrink-0 place-items-center rounded-full text-parchment/80 transition hover:text-gold-bright active:scale-95"
            >
              <Icon name={onBack ? 'back' : 'close'} size={20} />
            </button>
          )}
          <div className="min-w-0 flex-1 glg:flex-initial">
            {kicker && <p className="engraved-label text-[10px] font-semibold text-gold/80 short:hidden">{kicker}</p>}
            <h2 className="headline truncate text-[30px] text-parchment gsm:text-[42px] short:text-[26px] gsm:short:text-[26px]">{title}</h2>
          </div>
          {/* One row of tabs: beside the title on wide screens, on a row of its own below it on narrower ones, so the title is
              never cut short. */}
          {tabs && (
            <div className="order-last min-w-0 basis-full glg:order-none glg:ml-2 glg:basis-auto">
              <GlideGroup on={tab} className="scroll-thin inline-flex max-w-full items-center gap-1 overflow-x-auto rounded-full bg-black/35 p-1 align-top ring-1 ring-white/5">
                {tabs.map((t) => (
                  <TabButton key={t.id} on={t.id === tab} onClick={() => onTab?.(t.id)}>{t.label}</TabButton>
                ))}
              </GlideGroup>
            </div>
          )}
          {right && <div className="ml-auto flex items-center gap-2">{right}</div>}
        </header>
        <div className="scroll-thin min-h-0 flex-1 overflow-y-auto overscroll-contain pb-2 [touch-action:pan-y]">{children}</div>
      </motion.div>
    </Backdrop>
  );
}

function TabButton({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button onClick={onClick} data-on={on} className={`relative min-h-8 shrink-0 whitespace-nowrap rounded-full px-4 py-1.5 font-engraved text-[13px] font-bold uppercase leading-none tracking-[0.12em] transition-colors duration-200 thumb:min-h-10 ${on ? 'text-ink' : 'text-parchment/65 hover:text-parchment'}`}>
      <span className="relative">{children}</span>
    </button>
  );
}

type Box = { x: number; y: number; w: number; h: number };

/**
 * A row of choices with a gold pill that glides to the chosen one (the child with data-on="true"). The pill is placed from
 * offsetLeft/offsetWidth, which are in the row's own CSS pixels, so it lands right inside a CSS-zoomed menu too: a shared
 * layoutId measures screen pixels and overshoots there. Works for rows that wrap or scroll.
 */
export function GlideGroup({ on, className, children }: { on: string | undefined; className?: string; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<Box | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const b = el.querySelector<HTMLElement>(':scope > [data-on="true"]');
      if (!b) return setBox(null);
      const next = { x: b.offsetLeft, y: b.offsetTop, w: b.offsetWidth, h: b.offsetHeight };
      setBox((p) => (p && p.x === next.x && p.y === next.y && p.w === next.w && p.h === next.h ? p : next));
      // In a row that scrolls (a narrow screen), bring the chosen one into view.
      const l = next.x, r = next.x + next.w;
      if (l < el.scrollLeft) el.scrollLeft = l - 4;
      else if (r > el.scrollLeft + el.clientWidth) el.scrollLeft = r - el.clientWidth + 4;
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    el.querySelectorAll(':scope > [data-on]').forEach((c) => ro.observe(c));
    return () => ro.disconnect();
  }, [on]);
  return (
    <div ref={ref} className={`relative ${className ?? ''}`}>
      {box && (
        <motion.span
          aria-hidden
          className="pointer-events-none absolute left-0 top-0 rounded-full bg-gradient-to-b from-gold-bright to-gold shadow-[0_2px_10px_-2px_rgba(232,182,76,.5)]"
          initial={false}
          animate={{ x: box.x, y: box.y, width: box.w, height: box.h }}
          transition={{ type: 'spring', stiffness: 380, damping: 34 }}
        />
      )}
      {children}
    </div>
  );
}

/**
 * A vertical list of big menu entries, console style: arrow keys move, Enter picks, a gold mark glides to the focused one.
 */
export function MenuList({ items, className }: { items: { id: string; label: string; hint?: string; onSelect: () => void; disabled?: boolean }[]; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const key = (e: KeyboardEvent) => {
      if (e.code !== 'ArrowDown' && e.code !== 'ArrowUp' && e.code !== 'KeyS' && e.code !== 'KeyW') return;
      const bs = [...el.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
      const i = bs.indexOf(document.activeElement as HTMLButtonElement);
      const d = e.code === 'ArrowDown' || e.code === 'KeyS' ? 1 : -1;
      bs[(i + d + bs.length) % bs.length]?.focus();
      e.preventDefault();
    };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, []);
  return (
    <div ref={ref} className={`flex max-w-[440px] flex-col ${className ?? ''}`}>
      {items.map((it, i) => (
        <motion.button
          key={it.id}
          initial={{ opacity: 0, x: -20 }}
          animate={{ opacity: 1, x: 0 }}
          transition={{ duration: 0.6, ease: glide, delay: 0.08 + i * 0.05 }}
          disabled={it.disabled}
          onClick={it.onSelect}
          className="group relative flex items-center gap-4 py-2 pl-7 pr-4 text-left outline-none disabled:opacity-35 gsm:py-2.5 short:py-1 gsm:short:py-1 thumb:min-h-11 short:thumb:min-h-10"
        >
          <span className="absolute left-0 top-1/2 h-2.5 w-2.5 -translate-y-1/2 rotate-45 bg-gold opacity-0 transition-all duration-300 group-hover:opacity-100 group-focus-visible:opacity-100" />
          <span className="absolute inset-y-1 left-5 right-0 -z-0 rounded-lg bg-gradient-to-r from-gold/15 to-transparent opacity-0 transition-opacity duration-300 group-hover:opacity-100 group-focus-visible:opacity-100" />
          <span className="relative font-engraved text-[22px] font-bold uppercase tracking-[0.14em] text-parchment/80 transition-all duration-300 short:text-[18px] gsm:short:text-[18px] group-hover:translate-x-1.5 group-hover:text-gold-bright group-focus-visible:translate-x-1.5 group-focus-visible:text-gold-bright gsm:text-[24px]">
            {it.label}
          </span>
          {it.hint && <span className="relative ml-auto text-[12px] text-parchment/45">{it.hint}</span>}
        </motion.button>
      ))}
    </div>
  );
}

/** Currency cost, e.g. 4,500 gold + 2 jewels. Unaffordable parts turn red. */
export function Cost({ gold, jewels, diamonds, wallet, size = 13 }: { gold: number; jewels?: number; diamonds?: number; wallet: { gold: number; jewels: number; diamonds: number }; size?: number }) {
  const part = (n: number | undefined, have: number, icon: string, cls: string) =>
    n ? (
      <span className={`flex items-center gap-1 ${have < n ? 'text-[#ff8a7a]' : ''}`}>
        <span className={cls}><Icon name={icon} size={size + 1} /></span>
        <span className="num font-extrabold">{n.toLocaleString('en-US')}</span>
      </span>
    ) : null;
  return (
    <span className="flex items-center gap-2.5" style={{ fontSize: size }}>
      {part(gold, wallet.gold, 'coin', 'text-gold-bright')}
      {part(jewels, wallet.jewels, 'jewel', 'text-jewel')}
      {part(diamonds, wallet.diamonds, 'diamond', 'text-diamond')}
      {!gold && !jewels && !diamonds && <span className="font-bold text-parchment/60">Free</span>}
    </span>
  );
}
