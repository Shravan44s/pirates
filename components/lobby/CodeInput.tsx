'use client';

import { useRef } from 'react';
import { CODE_ALPHABET, CODE_LENGTH } from '@game/net/code';

/**
 * Six big boxes for a room code, thumb-sized on a phone. Typing fills them left to right, Backspace walks back,
 * pasting a whole code (even with spaces or a dash, or in lower case) fills them all. Letters that can't be in a code
 * (O, 0, I, 1, L) are refused as you type, so a code read off a friend's screen can't be mistyped.
 */
export function CodeInput({ value, onChange, onDone, autoFocus }: { value: string; onChange: (v: string) => void; onDone?: (v: string) => void; autoFocus?: boolean }) {
  const boxes = useRef<(HTMLInputElement | null)[]>([]);
  const chars = value.padEnd(CODE_LENGTH, ' ').slice(0, CODE_LENGTH).split('');
  const clean = (s: string) => s.toUpperCase().split('').filter((c) => CODE_ALPHABET.includes(c)).join('');

  const set = (next: string) => {
    const v = next.slice(0, CODE_LENGTH);
    onChange(v);
    if (v.length === CODE_LENGTH) onDone?.(v);
  };

  return (
    <div className="flex justify-center gap-[clamp(4px,1.6cqw,10px)]" role="group" aria-label="Room code">
      {chars.map((c, i) => (
        <input
          key={i}
          ref={(el) => { boxes.current[i] = el; }}
          value={c.trim()}
          autoFocus={autoFocus && i === 0}
          inputMode="text"
          autoCapitalize="characters"
          autoCorrect="off"
          autoComplete="off"
          spellCheck={false}
          maxLength={CODE_LENGTH}
          aria-label={`Character ${i + 1}`}
          className="num h-[clamp(52px,13cqw,68px)] w-[clamp(40px,11cqw,56px)] rounded-xl border border-gold/35 bg-black/45 text-center font-display text-[clamp(1.8rem,7cqw,2.5rem)] uppercase text-gold-bright caret-gold outline-none transition focus:border-gold focus:bg-black/60 focus:shadow-[0_0_0_3px_rgba(232,182,76,.25)]"
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => {
            const typed = clean(e.currentTarget.value);
            if (!typed) return;
            // Typing (or pasting) at box i writes from i onward.
            const next = (value.slice(0, i) + typed).slice(0, CODE_LENGTH);
            set(next);
            boxes.current[Math.min(CODE_LENGTH - 1, next.length)]?.focus();
          }}
          onKeyDown={(e) => {
            if (e.key === 'Backspace') {
              e.preventDefault();
              const cut = value.length > i ? i : Math.max(0, i - 1);
              set(value.slice(0, cut));
              boxes.current[cut]?.focus();
            } else if (e.key === 'ArrowLeft') boxes.current[Math.max(0, i - 1)]?.focus();
            else if (e.key === 'ArrowRight') boxes.current[Math.min(CODE_LENGTH - 1, i + 1)]?.focus();
            else if (e.key === 'Enter' && value.length === CODE_LENGTH) onDone?.(value);
          }}
          onPaste={(e) => {
            e.preventDefault();
            const next = clean(e.clipboardData.getData('text'));
            set(next);
            boxes.current[Math.min(CODE_LENGTH - 1, next.length)]?.focus();
          }}
        />
      ))}
    </div>
  );
}
