'use client';

import { useEffect } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { createStore } from 'zustand/vanilla';
import { useStore } from 'zustand';
import { Icon } from '@/components/ui/Icon';
import { full } from './fullscreen';

const KEY = 'pirates.iosGuide.seen';
const store = createStore<{ open: boolean }>(() => ({ open: false }));

/** Opens the guide; `force` shows it even if it was dismissed before. */
export function showIosGuide(force = false) {
  if (!force && localStorage.getItem(KEY)) return;
  store.setState({ open: true });
}

/**
 * iPhone Safari cannot put a page in full screen. The only way to get the whole glass is to add the game to the home screen
 * (the manifest asks for full screen). Shown once, a few seconds after the game starts; the full screen button reopens it.
 */
export function IosGuide() {
  const open = useStore(store, (s) => s.open);
  useEffect(() => {
    if (!full.needsIcon) return;
    const t = setTimeout(() => showIosGuide(), 2500);
    return () => clearTimeout(t);
  }, []);
  const close = () => {
    localStorage.setItem(KEY, '1');
    store.setState({ open: false });
  };
  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="pointer-events-auto absolute inset-0 z-[70] flex items-end justify-center bg-black/55 p-4 backdrop-blur-sm gsm:items-center"
          onClick={close}
        >
          <motion.div
            initial={{ y: 40, scale: 0.96, opacity: 0 }}
            animate={{ y: 0, scale: 1, opacity: 1 }}
            exit={{ y: 30, opacity: 0 }}
            transition={{ type: 'spring', stiffness: 240, damping: 26 }}
            onClick={(e) => e.stopPropagation()}
            className="glass relative w-full max-w-[440px] rounded-[26px] p-5 pb-[max(1.25rem,var(--sa-b))]"
          >
            <div className="flex items-center gap-3">
              <img src="/icons/icon-192.png" alt="" width={48} height={48} className="h-12 w-12 rounded-xl ring-1 ring-gold/40" />
              <div>
                <p className="font-engraved text-[15px] font-bold text-parchment">Play in full screen</p>
                <p className="text-[12px] text-parchment/60">Add Pirates to your Home Screen</p>
              </div>
              <button onClick={close} aria-label="Close" className="ml-auto grid h-9 w-9 place-items-center rounded-full text-parchment/60 hover:text-parchment"><Icon name="close" size={18} /></button>
            </div>
            <ol className="mt-4 space-y-2.5 text-[14px] text-parchment/85">
              <li className="flex items-center gap-3"><span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-white/8 text-[#5aa9ff] ring-1 ring-white/10"><Icon name="share" size={18} /></span> Tap <b className="text-parchment">Share</b> in Safari&apos;s toolbar</li>
              <li className="flex items-center gap-3"><span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-white/8 text-parchment ring-1 ring-white/10"><Icon name="plusSquare" size={18} /></span> Choose <b className="text-parchment">Add to Home Screen</b></li>
              <li className="flex items-center gap-3"><span className="grid h-8 w-8 shrink-0 place-items-center overflow-hidden rounded-lg ring-1 ring-white/10"><img src="/icons/icon-192.png" alt="" className="h-full w-full" /></span> Open <b className="text-parchment">Pirates</b> from your Home Screen</li>
            </ol>
            <button onClick={close} className="btn-gold mt-5 w-full py-3 text-[13px]">Got it</button>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
