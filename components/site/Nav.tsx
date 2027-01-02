'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { motion } from 'motion/react';

const LINKS = [
  { href: '/#story', label: 'The Game' },
  { href: '/guide', label: 'How to play' },
  { href: '/leaderboard', label: 'Leaderboard' },
  { href: '/account', label: 'Account' },
];

/** The site bar: transparent over the hero, a thin dark strip once the page scrolls. */
export function Nav() {
  const path = usePathname();
  const [solid, setSolid] = useState(false);
  useEffect(() => {
    const f = () => setSolid(scrollY > 40);
    f();
    addEventListener('scroll', f, { passive: true });
    return () => removeEventListener('scroll', f);
  }, []);

  return (
    <motion.header
      initial={{ y: -24, opacity: 0 }}
      animate={{ y: 0, opacity: 1 }}
      transition={{ duration: 0.9, ease: [0.22, 1, 0.36, 1], delay: 0.1 }}
      className={`fixed inset-x-0 top-0 z-50 pt-[env(safe-area-inset-top)] transition-colors duration-500 ${solid ? 'border-b border-white/[0.06] bg-ink/75 backdrop-blur-xl' : ''}`}
    >
      <div className={`mx-auto flex max-w-[1500px] items-center justify-between gap-4 px-5 transition-[height] duration-500 sm:px-10 lg:px-16 ${solid ? 'h-14' : 'h-16 sm:h-20'}`}>
        <Link href="/" className="group flex h-10 items-center gap-2.5" aria-label="Pirates: The Drowned Crown, home">
          <img src="/emblem.svg" alt="" width={32} height={32} className="h-8 w-8 transition-transform duration-700 group-hover:rotate-[20deg]" />
          <span className="headline text-[22px] tracking-[0.06em] text-parchment">Pirates</span>
        </Link>
        <nav className="flex items-center gap-1 sm:gap-2">
          {LINKS.map((l) => (
            <Link
              key={l.href}
              href={l.href}
              className={`engraved-label hidden px-3 py-2 text-[13px] transition-colors lg:block ${path === l.href ? 'text-gold-bright' : 'text-parchment/70 hover:text-parchment'}`}
            >
              {l.label}
            </Link>
          ))}
          <Link href="/guide" aria-label="How to play" className="engraved-label flex h-10 items-center px-3 text-[12px] text-parchment/75 lg:hidden">Guide</Link>
          <Link href="/play" className="btn-gold ml-2 h-10 px-5 text-[13px]">Play free</Link>
        </nav>
      </div>
    </motion.header>
  );
}
