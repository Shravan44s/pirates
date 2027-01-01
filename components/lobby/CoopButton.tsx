'use client';

import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence } from 'motion/react';
import { useHud } from '@/components/game/useHud';
import { CoopLobby, inviteCode } from './CoopLobby';

/**
 * "Play with friends" for the title menu, with the lobby it opens. An invite link (/play?room=CODE) opens the lobby
 * by itself with the code filled in. `render` lets the title menu draw the button in its own style.
 */
export function CoopButton({ render }: { render?: (open: () => void, label: string) => React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const phase = useHud((s) => s.coop?.phase ?? 'off');
  const mode = useHud((s) => s.mode);
  useEffect(() => { if (inviteCode() && mode === 'title') setOpen(true); }, [mode]);
  const show = open || phase === 'connecting' || phase === 'lobby';
  // Over the whole game (the menu that holds the button may be a small box): the game root, or the page.
  const [host, setHost] = useState<HTMLElement | null>(null);
  useEffect(() => setHost(document.querySelector<HTMLElement>('.game-root') ?? document.body), []);
  const label = phase === 'lobby' ? 'Back to your crew' : 'Play with friends';
  return (
    <>
      {render ? render(() => setOpen(true), label) : (
        <button onClick={() => setOpen(true)} className="btn-ghost min-h-12 px-6 text-[15px]">{label}</button>
      )}
      {host && createPortal(<AnimatePresence>{show && <CoopLobby key="coop" onClose={() => setOpen(false)} />}</AnimatePresence>, host)}
    </>
  );
}
