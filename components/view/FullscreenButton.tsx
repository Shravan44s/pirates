'use client';

import { useEffect, useState } from 'react';
import { Icon } from '@/components/ui/Icon';
import { full } from './fullscreen';
import { showIosGuide } from './IosGuide';

/** Full screen toggle. On an iPhone, where pages cannot go full screen, it opens the Add to Home Screen guide instead. */
export function FullscreenButton({ className }: { className?: string }) {
  const [on, setOn] = useState(false);
  const [show, setShow] = useState(false);
  useEffect(() => {
    setShow(!full.app && (full.can || full.needsIcon));
    setOn(full.on);
    return full.watch(() => setOn(full.on));
  }, []);
  if (!show) return null;
  return (
    <button
      onClick={() => (full.can ? full.toggle() : showIosGuide(true))}
      aria-label={on ? 'Leave full screen' : 'Full screen'}
      title={on ? 'Leave full screen' : 'Full screen'}
      className={`glass-soft grid h-10 w-10 place-items-center rounded-full text-parchment/85 transition hover:text-gold-bright active:scale-95 ${className ?? ''}`}
    >
      <Icon name={on ? 'fullscreenExit' : 'fullscreen'} size={18} />
    </button>
  );
}
