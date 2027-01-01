'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { motion } from 'motion/react';

const LINKS = [
  { href: '/guide', label: 'Guide' },
  { href: '/leaderboard', label: 'Leaderboard' },
  { href: '/account', label: 'Account' },
];

export function Nav() {
  const path = usePathname();
  const [solid, setSolid] = useState(false);
  useEffect(() => {
    const f = () => setSolid(scrollY > 24);
    f();
    addEventListener('scroll', f, { passive: true });
    return () => removeEventListener('scroll', f);
  }, []);

  return (
    <motion.header
      initial={{ y: -30, opacity: 0 }}
      animate={{ y: 0, opacity: 1 }}
      transition={{ duration: 0.9, ease: [0.22, 1, 0.36, 1], delay: 0.1 }}
      className="fixed inset-x-0 top-0 z-50 pt-[env(safe-area-inset-top)]"
    >
      <div
        className={`mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-3 transition-all duration-500 sm:px-8 ${
          solid ? 'mt-2 rounded-full border border-gold/15 bg-ink/70 shadow-[0_10px_40px_-16px_rgba(0,0,0,.8)] backdrop-blur-xl sm:mx-6 lg:mx-auto' : ''
        }`}
      >
        <Link href="/" className="group flex items-center gap-3" aria-label="Pirates home">
          <img src="/emblem.svg" alt="" width={38} height={38} className="h-9 w-9 transition-transform duration-700 group-hover:rotate-[20deg]" />
          <span className="font-display text-2xl leading-none text-gold-bright">Pirates</span>
        </Link>
        <nav className="flex items-center gap-1 sm:gap-2">
          {LINKS.map((l) => (
            <Link
              key={l.href}
              href={l.href}
              className={`engraved-label hidden rounded-full px-4 py-2 text-[0.7rem] font-semibold transition-colors md:block ${
                path === l.href ? 'text-gold-bright' : 'text-parchment/70 hover:text-parchment'
              }`}
            >
              {l.label}
            </Link>
          ))}
          <Link href="/account" aria-label="Account" className="grid h-10 w-10 place-items-center rounded-full text-parchment/80 md:hidden">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"><circle cx="12" cy="8" r="4" /><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6" /></svg>
          </Link>
          <Link href="/play" className="btn-gold ml-1 px-5 py-2.5 text-[0.72rem]">Play</Link>
        </nav>
      </div>
    </motion.header>
  );
}
