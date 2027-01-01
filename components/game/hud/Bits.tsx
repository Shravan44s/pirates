'use client';

import { useEffect } from 'react';
import { motion, useSpring, useTransform } from 'motion/react';

export const SPRING = { type: 'spring', stiffness: 260, damping: 28, mass: 0.9 } as const;
export const SOFT = { type: 'spring', stiffness: 140, damping: 22 } as const;
export const glide = [0.22, 1, 0.36, 1] as const;

/** A number that rolls to its new value. */
export function CountUp({ value, className }: { value: number; className?: string }) {
  const v = useSpring(value, { stiffness: 70, damping: 20 });
  const text = useTransform(v, (n) => Math.round(n).toLocaleString('en-US'));
  useEffect(() => v.set(value), [v, value]);
  return <motion.span className={`num ${className ?? ''}`}>{text}</motion.span>;
}

/**
 * A health-style bar. The fill follows quickly; a pale "ghost" trails behind on damage so a hit reads at a glance.
 */
export function Bar({ value, max, color, glow, height = 6, className, danger = 0.25 }: {
  value: number; max: number; color: string; glow?: string; height?: number; className?: string; danger?: number;
}) {
  const k = max > 0 ? Math.max(0, Math.min(1, value / max)) : 0;
  const fast = useSpring(k, { stiffness: 220, damping: 30 });
  const slow = useSpring(k, { stiffness: 30, damping: 14 });
  useEffect(() => {
    fast.set(k);
    slow.set(k);
  }, [k, fast, slow]);
  const w = useTransform(fast, (n) => `${n * 100}%`);
  const gw = useTransform(slow, (n) => `${n * 100}%`);
  const low = k <= danger;
  return (
    <div className={`relative overflow-hidden rounded-full bg-black/55 ring-1 ring-white/10 ${className ?? ''}`} style={{ height }}>
      <motion.div className="absolute inset-y-0 left-0 rounded-full bg-parchment/60" style={{ width: gw }} />
      <motion.div
        className={`absolute inset-y-0 left-0 rounded-full ${low ? 'animate-pulse' : ''}`}
        style={{ width: w, background: color, boxShadow: glow ? `0 0 10px ${glow}` : undefined }}
      />
      <div className="absolute inset-x-0 top-0 h-1/2 rounded-full bg-white/15" />
    </div>
  );
}

/** A ring that fills clockwise: reload timers, hold-to-interact. */
export function Ring({ value, size = 44, stroke = 3, color = 'var(--color-gold)', track = 'rgba(255,255,255,.14)', children, className }: {
  value: number; size?: number; stroke?: number; color?: string; track?: string; children?: React.ReactNode; className?: string;
}) {
  const r = (size - stroke) / 2, c = 2 * Math.PI * r;
  const v = Math.max(0, Math.min(1, value));
  return (
    <div className={`relative inline-grid place-items-center ${className ?? ''}`} style={{ width: size, height: size }}>
      <svg width={size} height={size} className="absolute inset-0 -rotate-90">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={track} strokeWidth={stroke} />
        <motion.circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={color}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={c}
          animate={{ strokeDashoffset: c * (1 - v) }}
          transition={{ type: 'spring', stiffness: 200, damping: 30 }}
        />
      </svg>
      {children}
    </div>
  );
}

/** Small engraved caption. */
export function Caption({ children, className }: { children: React.ReactNode; className?: string }) {
  return <span className={`engraved-label text-[10px] font-semibold text-parchment/55 ${className ?? ''}`}>{children}</span>;
}
