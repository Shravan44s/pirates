'use client';

import { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import type { Action } from '@game/core/input';
import { KEY_LABEL, KeyCap, PAD_LABEL, PadButton, TOUCH_ICON, TouchGlyph } from '@/components/ui/Glyph';

type Device = 'keyboard' | 'gamepad' | 'touch';
interface Line { what: string; action?: Action; keys?: string[]; pad?: string[]; touch?: string }

const SEA: Line[] = [
  { what: 'Steer', keys: ['A', 'D'], pad: ['LS'], touch: 'Left stick' },
  { what: 'Raise / lower sails', keys: ['W', 'S'], pad: ['Up', 'Down'], action: 'sailUp' },
  { what: 'Fire port guns', action: 'fireLeft' },
  { what: 'Fire starboard guns', action: 'fireRight' },
  { what: 'Change shot', action: 'ammoNext' },
  { what: 'Drop / weigh anchor', action: 'anchor' },
  { what: 'Spyglass', action: 'spyglass' },
  { what: 'Board a beaten ship', action: 'board' },
  { what: 'Look around', keys: ['Mouse'], pad: ['RS'], touch: 'Drag anywhere' },
];
const LAND: Line[] = [
  { what: 'Move', keys: ['W', 'A', 'S', 'D'], pad: ['LS'], touch: 'Left stick' },
  { what: 'Sprint', action: 'sprint', touch: 'Push the stick all the way' },
  { what: 'Attack', action: 'fire' },
  { what: 'Block / aim', action: 'aim' },
  { what: 'Dodge roll', action: 'dodge' },
  { what: 'Jump', action: 'jump' },
  { what: 'Interact, dig (hold)', action: 'interact' },
  { what: 'Cutlass · pistol · bomb', keys: ['1', '2', '3'], pad: ['Y'], touch: 'Weapon buttons' },
  { what: 'Throw a bomb', action: 'throw' },
  { what: 'Reload', action: 'reload' },
];
const MENU: Line[] = [
  { what: 'Chart', action: 'map' },
  { what: 'Pause', action: 'pause' },
  { what: 'Camera', action: 'camera' },
];

function Cell({ line, device }: { line: Line; device: Device }) {
  if (device === 'keyboard') {
    const keys = line.keys ?? (line.action ? [KEY_LABEL[line.action]] : []);
    return <span className="flex flex-wrap items-center justify-end gap-1">{keys.map((k) => (k === 'Mouse' ? <span key={k} className="text-[12px] font-semibold text-parchment/70">Mouse</span> : <KeyCap key={k} label={k} size="sm" />))}</span>;
  }
  if (device === 'gamepad') {
    const keys = line.pad ?? (line.action ? [PAD_LABEL[line.action]] : []);
    return <span className="flex items-center justify-end gap-1">{keys.map((k) => <PadButton key={k} label={k} size={24} />)}</span>;
  }
  if (line.touch && !line.action) return <span className="text-right text-[12px] font-semibold text-parchment/70">{line.touch}</span>;
  return (
    <span className="flex items-center justify-end gap-2">
      {line.touch && <span className="text-[11px] text-parchment/55">{line.touch}</span>}
      {line.action && <TouchGlyph icon={TOUCH_ICON[line.action]} size={26} />}
    </span>
  );
}

function Group({ title, lines, device }: { title: string; lines: Line[]; device: Device }) {
  return (
    <section>
      <h3 className="engraved-label mb-2 text-[11px] font-bold text-gold/90">{title}</h3>
      <ul className="divide-y divide-white/[0.06] rounded-2xl bg-black/25 px-4 ring-1 ring-white/[0.06]">
        {lines.map((l) => (
          <li key={l.what} className="flex min-h-[44px] items-center justify-between gap-4 py-1.5">
            <span className="text-[13.5px] text-parchment/85">{l.what}</span>
            <Cell line={l} device={device} />
          </li>
        ))}
      </ul>
    </section>
  );
}

/** A phone on its side, with the on-screen controls where they really sit. */
function PhoneDiagram() {
  return (
    <svg viewBox="0 0 420 210" className="mx-auto w-full max-w-[460px]">
      <rect x="4" y="4" width="412" height="202" rx="30" fill="#0c1216" stroke="rgba(241,228,198,.35)" strokeWidth="2" />
      <rect x="18" y="16" width="384" height="178" rx="18" fill="url(#pd-sea)" />
      <defs>
        <linearGradient id="pd-sea" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#1c4d5a" /><stop offset="1" stopColor="#0c2530" /></linearGradient>
      </defs>
      <circle cx="80" cy="140" r="34" fill="rgba(0,0,0,.3)" stroke="rgba(241,228,198,.7)" strokeWidth="2" />
      <circle cx="90" cy="132" r="14" fill="#f1e4c6" />
      <text x="80" y="188" textAnchor="middle" fontSize="10" fill="#e8b64c" fontFamily="var(--font-cinzel)" fontWeight="700">MOVE</text>
      {[[350, 146, 22], [306, 160, 16], [336, 104, 16], [382, 100, 14], [290, 118, 14]].map(([x, y, r], i) => (
        <circle key={i} cx={x} cy={y} r={r} fill="rgba(0,0,0,.35)" stroke="rgba(241,228,198,.65)" strokeWidth="1.6" />
      ))}
      <text x="330" y="188" textAnchor="middle" fontSize="10" fill="#e8b64c" fontFamily="var(--font-cinzel)" fontWeight="700">ACTIONS</text>
      <path d="M190 80 q 20 -14 40 0" stroke="#e8b64c" strokeWidth="2" fill="none" strokeDasharray="3 4" />
      <path d="M226 74 l6 6 -8 2" stroke="#e8b64c" strokeWidth="2" fill="none" />
      <text x="210" y="104" textAnchor="middle" fontSize="10" fill="#f1e4c6" opacity=".8" fontFamily="var(--font-cinzel)" fontWeight="700">DRAG TO LOOK</text>
      <circle cx="50" cy="48" r="18" fill="rgba(0,0,0,.35)" stroke="#e8b64c" strokeWidth="1.5" />
      <rect x="160" y="26" width="100" height="12" rx="6" fill="rgba(0,0,0,.35)" stroke="rgba(241,228,198,.4)" />
    </svg>
  );
}

/** A controller outline. */
function PadDiagram() {
  return (
    <svg viewBox="0 0 420 200" className="mx-auto w-full max-w-[420px]">
      <path d="M120 40 h180 c40 0 62 30 74 80 c10 44 -6 70 -30 70 c-20 0 -34 -20 -50 -40 h-168 c-16 20 -30 40 -50 40 c-24 0 -40 -26 -30 -70 c12 -50 34 -80 74 -80z" fill="#12171c" stroke="rgba(241,228,198,.4)" strokeWidth="2" />
      <circle cx="130" cy="92" r="20" fill="#1c2228" stroke="rgba(241,228,198,.5)" />
      <circle cx="250" cy="130" r="20" fill="#1c2228" stroke="rgba(241,228,198,.5)" />
      <path d="M160 118 h10 v-10 h10 v10 h10 v10 h-10 v10 h-10 v-10 h-10z" fill="#1c2228" stroke="rgba(241,228,198,.5)" />
      {[['Y', 300, 72, '#e8c14a'], ['X', 280, 92, '#4b8fe0'], ['B', 320, 92, '#e0574a'], ['A', 300, 112, '#5cc26b']].map(([l, x, y, c]) => (
        <g key={l as string}><circle cx={x as number} cy={y as number} r="10" fill="#1c2228" stroke={c as string} strokeWidth="1.6" /><text x={x as number} y={(y as number) + 4} textAnchor="middle" fontSize="11" fontWeight="800" fill={c as string}>{l}</text></g>
      ))}
      <text x="130" y="30" textAnchor="middle" fontSize="11" fill="#e8b64c" fontFamily="var(--font-cinzel)" fontWeight="700">LB · LT</text>
      <text x="292" y="30" textAnchor="middle" fontSize="11" fill="#e8b64c" fontFamily="var(--font-cinzel)" fontWeight="700">RB · RT</text>
    </svg>
  );
}

export function Controls({ initial = 'keyboard' }: { initial?: Device }) {
  const [device, setDevice] = useState<Device>(initial);
  return (
    <div>
      <div className="mx-auto mb-6 flex w-fit items-center gap-1 rounded-full bg-black/35 p-1 ring-1 ring-white/5">
        {([['keyboard', 'Keyboard'], ['gamepad', 'Gamepad'], ['touch', 'Touch']] as const).map(([id, label]) => (
          <button key={id} onClick={() => setDevice(id)} className={`relative rounded-full px-4 py-2 font-engraved text-[12px] font-bold tracking-[0.1em] transition-colors ${device === id ? 'text-ink' : 'text-parchment/65 hover:text-parchment'}`}>
            {device === id && <motion.span layoutId="controls-tab" className="absolute inset-0 rounded-full bg-gradient-to-b from-gold-bright to-gold" transition={{ type: 'spring', stiffness: 380, damping: 32 }} />}
            <span className="relative">{label}</span>
          </button>
        ))}
      </div>
      <AnimatePresence mode="wait">
        <motion.div key={device} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.35 }}>
          {device === 'touch' && <div className="mb-6"><PhoneDiagram /></div>}
          {device === 'gamepad' && <div className="mb-6"><PadDiagram /></div>}
          <div className="grid gap-6 md:grid-cols-2">
            <Group title="At sea" lines={SEA} device={device} />
            <div className="flex flex-col gap-6">
              <Group title="On land" lines={LAND} device={device} />
              <Group title="Anywhere" lines={MENU} device={device} />
            </div>
          </div>
        </motion.div>
      </AnimatePresence>
    </div>
  );
}
