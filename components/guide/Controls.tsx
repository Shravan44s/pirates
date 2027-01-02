'use client';

import { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { KeyCap, PadButton } from '@/components/ui/Glyph';
import { Icon } from '@/components/ui/Icon';
import { LAND, SEA, type Pad } from '@/components/touch/TouchControls';
import { DeviceTabs, type Device } from './Quick';

/** One control. `touch`: pad ids from the touch layout, 'stick', 'drag', 'hud-map', or plain words. Mirrors core/input.ts. */
interface Row { what: string; keys: string[]; pad: string[]; touch: string[]; note?: string }
interface Chapter { id: string; title: string; lead: string; layout: 'sea' | 'land'; rows: Row[] }

export const CHAPTERS: Chapter[] = [
  {
    id: 'sea', title: 'At sea', layout: 'sea',
    lead: 'Sails are your throttle, the rudder steers. Your guns fire sideways: turn side-on to a ship, then fire that side.',
    rows: [
      { what: 'Raise sails (faster)', keys: ['W'], pad: ['Up'], touch: ['sailUp'] },
      { what: 'Lower sails (slower)', keys: ['S'], pad: ['Down'], touch: ['sailDown'] },
      { what: 'Steer left / right', keys: ['A', 'D'], pad: ['LS'], touch: ['stick'] },
      { what: 'Fire left-side guns', keys: ['Q'], pad: ['LB'], touch: ['fireLeft'] },
      { what: 'Fire right-side guns', keys: ['E'], pad: ['RB'], touch: ['fireRight'] },
      { what: 'Change shot', keys: ['R'], pad: ['Left'], touch: ['ammo'] },
      { what: 'Drop / weigh anchor', keys: ['Space'], pad: ['A'], touch: ['anchor'] },
      { what: 'Spyglass', keys: ['Z'], pad: ['Right'], touch: ['spyglass'] },
      { what: 'Board a beaten ship', keys: ['F'], pad: ['Y'], touch: ['interact'] },
      { what: 'Look around', keys: ['Mouse'], pad: ['RS'], touch: ['drag'] },
    ],
  },
  {
    id: 'land', title: 'On land', layout: 'land',
    lead: 'Third person. Keep moving, block their swings, roll out of trouble.',
    rows: [
      { what: 'Move', keys: ['W', 'A', 'S', 'D'], pad: ['LS'], touch: ['stick'] },
      { what: 'Sprint', keys: ['Shift'], pad: ['LS'], touch: ['stick'], note: 'Push the stick all the way' },
      { what: 'Jump', keys: ['Space'], pad: ['A'], touch: ['jump'] },
      { what: 'Dodge roll', keys: ['V'], pad: ['B'], touch: ['dodge'] },
      { what: 'Block', keys: ['RMB'], pad: ['LT'], touch: ['block'] },
      { what: 'Talk, open, pick up', keys: ['E'], pad: ['X'], touch: ['interact'] },
      { what: 'Look around', keys: ['Mouse'], pad: ['RS'], touch: ['drag'] },
    ],
  },
  {
    id: 'shoot', title: 'Fighting, shooting and reloading', layout: 'land',
    lead: 'The cutlass never runs out. The flintlock hits hard from range, but it holds one shot: reload after every one.',
    rows: [
      { what: 'Cutlass', keys: ['1'], pad: ['Y'], touch: ['pistol'], note: 'Q (or Y) takes out the next item; tap a slot on the bar' },
      { what: 'Flintlock pistol', keys: ['2'], pad: ['Y'], touch: ['pistol'] },
      { what: 'Powder bomb in hand', keys: ['3'], pad: ['Y'], touch: ['hud-bar'], note: 'Aim to see where it lands, attack to throw' },
      { what: 'Shovel', keys: ['4'], pad: ['Y'], touch: ['hud-bar'], note: 'Attack digs where you stand' },
      { what: 'Musket or blunderbuss', keys: ['5'], pad: ['Y'], touch: ['longgun'], note: 'Once bought at the shipyard' },
      { what: 'Attack / shoot', keys: ['LMB'], pad: ['RT'], touch: ['attack'] },
      { what: 'Aim the pistol', keys: ['RMB'], pad: ['LT'], touch: ['drag'] },
      { what: 'Reload', keys: ['R'], pad: ['X'], touch: ['reload'] },
      { what: 'Throw a powder bomb', keys: ['G'], pad: ['LB'], touch: ['bomb'], note: 'From any weapon' },
    ],
  },
  {
    id: 'dig', title: 'Treasure and digging', layout: 'land',
    lead: 'The map shows the island, its landmarks and a dotted circle. Walk into the circle and follow the heat gauge: the hotter it burns, the closer the chest.',
    rows: [
      { what: 'Open the treasure map', keys: ['M'], pad: ['View'], touch: ['hud-map'] },
      { what: 'Follow the heat gauge', keys: ['W', 'A', 'S', 'D'], pad: ['LS'], touch: ['stick'] },
      { what: 'Hold to dig', keys: ['E'], pad: ['X'], touch: ['interact'], note: 'Keep holding until the chest comes up' },
      { what: 'Carry the chest to your boat', keys: ['W', 'A', 'S', 'D'], pad: ['LS'], touch: ['stick'], note: 'No weapons while carrying' },
    ],
  },
];

const TOUCH_WORDS: Record<string, { icon: string; label: string }> = {
  stick: { icon: 'wheel', label: 'Left stick' },
  drag: { icon: 'eye', label: 'Drag the screen' },
  'hud-map': { icon: 'map', label: 'Map button, top right' },
  interact: { icon: 'hand', label: 'Gold action button' },
  ammo: { icon: 'round', label: 'Shot' },
  'hud-bar': { icon: 'swords', label: 'Tap its slot on the weapon bar' },
};

function touchPad(id: string): Pad | undefined {
  return [...SEA, ...LAND].find((p) => p.id === id);
}

/** What to press, drawn: key caps, pad buttons or touch icons. */
function Glyphs({ row, device }: { row: Row; device: Device }) {
  if (device === 'keyboard') {
    return <span className="flex flex-wrap justify-end gap-1">{row.keys.map((k) => (k === 'Mouse' ? <span key={k} className="engraved-label text-[12px] text-parchment/70">Mouse</span> : <KeyCap key={k} label={k} size="md" />))}</span>;
  }
  if (device === 'gamepad') return <span className="flex justify-end gap-1">{row.pad.map((k) => <PadButton key={k} label={k} size={28} />)}</span>;
  return (
    <span className="flex flex-wrap justify-end gap-1.5">
      {row.touch.map((t) => {
        const pad = touchPad(t), word = TOUCH_WORDS[t];
        return pad && !word ? (
          <span key={t} className="grid h-8 w-8 place-items-center rounded-full border-2 border-parchment/60 bg-black/40 text-parchment"><Icon name={pad.id === 'ammo' ? 'round' : pad.icon} size={16} className={pad.id === 'fireLeft' ? '-scale-x-100' : ''} /></span>
        ) : (
          <span key={t} className="flex items-center gap-1.5 text-[12px] font-semibold text-parchment/75"><Icon name={word?.icon ?? 'hand'} size={15} className="text-gold-bright" />{word?.label ?? t}</span>
        );
      })}
    </span>
  );
}

/* ---------------------------------------------------------------- illustrations */

const KB_ROWS: { k: string; w?: number }[][] = [
  [{ k: 'Esc', w: 1.3 }, { k: '' , w: 0.4 }, { k: '1' }, { k: '2' }, { k: '3' }, { k: '4' }, { k: '5' }],
  [{ k: 'Tab', w: 1.5 }, { k: 'Q' }, { k: 'W' }, { k: 'E' }, { k: 'R' }, { k: 'T' }],
  [{ k: '', w: 1.8 }, { k: 'A' }, { k: 'S' }, { k: 'D' }, { k: 'F' }, { k: 'G' }],
  [{ k: 'Shift', w: 2.3 }, { k: 'Z' }, { k: 'X' }, { k: 'C' }, { k: 'V' }, { k: 'B' }, { k: 'N' }, { k: 'M' }],
  [{ k: '', w: 2.3 }, { k: 'Space', w: 5.2 }],
];

/** The left half of a keyboard and a mouse, with this chapter's keys lit. */
function KeyboardArt({ lit }: { lit: Set<string> }) {
  return (
    <div className="flex items-end justify-center gap-3 sm:gap-8">
      <div className="flex flex-col gap-[5px]" style={{ ['--u' as string]: 'clamp(22px, 5.8vw, 44px)' }}>
        {KB_ROWS.map((row, r) => (
          <div key={r} className="flex gap-[5px]">
            {row.map((c, i) =>
              c.k ? (
                <span
                  key={i}
                  className={`grid place-items-center rounded-[6px] font-engraved text-[clamp(11px,2.6vw,15px)] font-bold transition-all duration-300 ${lit.has(c.k) ? 'bg-gradient-to-b from-gold-bright to-gold text-ink shadow-[0_0_18px_rgba(232,182,76,.55),0_3px_0_#7a5418]' : 'bg-white/[0.06] text-parchment/35 shadow-[0_3px_0_rgba(0,0,0,.6)] ring-1 ring-white/10'}`}
                  style={{ width: `calc(var(--u) * ${c.w ?? 1})`, height: 'var(--u)' }}
                >
                  {c.k}
                </span>
              ) : <span key={i} style={{ width: `calc(var(--u) * ${c.w ?? 1})` }} />,
            )}
          </div>
        ))}
      </div>
      <svg viewBox="0 0 60 92" className="w-[clamp(36px,10vw,70px)] shrink-0" aria-label="Mouse">
        <rect x="3" y="3" width="54" height="86" rx="27" fill="rgba(255,255,255,.05)" stroke="rgba(243,234,216,.35)" strokeWidth="2" />
        <path d="M30 3 V 40 M3 40 H 57" stroke="rgba(243,234,216,.35)" strokeWidth="2" />
        <path d="M30 4 V 39 H 4 V 30 A 26 26 0 0 1 30 4 Z" fill={lit.has('LMB') ? '#e8b64c' : 'transparent'} />
        <path d="M30 4 V 39 H 56 V 30 A 26 26 0 0 0 30 4 Z" fill={lit.has('RMB') ? '#e8b64c' : 'transparent'} />
        {lit.has('Mouse') && <path d="M30 62 m -10 0 h 20 M30 52 v 20" stroke="#e8b64c" strokeWidth="2.5" strokeLinecap="round" />}
      </svg>
    </div>
  );
}

/** A controller, with this chapter's buttons lit. */
function GamepadArt({ lit }: { lit: Set<string> }) {
  const on = (k: string) => lit.has(k);
  const gold = '#e8b64c', dim = 'rgba(243,234,216,.35)';
  const face: [string, number, number, string][] = [['Y', 300, 78, '#e8c14a'], ['X', 278, 100, '#4b8fe0'], ['B', 322, 100, '#e0574a'], ['A', 300, 122, '#5cc26b']];
  return (
    <svg viewBox="0 0 420 220" className="mx-auto w-full max-w-[460px]" aria-label="Gamepad">
      <path d="M120 50 h180 c40 0 62 30 74 80 c10 44 -6 70 -30 70 c-20 0 -34 -20 -50 -40 h-168 c-16 20 -30 40 -50 40 c-24 0 -40 -26 -30 -70 c12 -50 34 -80 74 -80z" fill="#101419" stroke={dim} strokeWidth="2" />
      {/* shoulders */}
      <rect x="92" y="30" width="70" height="14" rx="7" fill={on('LB') ? gold : '#1a2026'} stroke={dim} />
      <rect x="258" y="30" width="70" height="14" rx="7" fill={on('RB') ? gold : '#1a2026'} stroke={dim} />
      <rect x="104" y="8" width="46" height="18" rx="6" fill={on('LT') ? gold : '#1a2026'} stroke={dim} />
      <rect x="270" y="8" width="46" height="18" rx="6" fill={on('RT') ? gold : '#1a2026'} stroke={dim} />
      <text x="127" y="21" textAnchor="middle" fontSize="11" fontWeight="800" fill={on('LT') ? '#150e04' : dim}>LT</text>
      <text x="293" y="21" textAnchor="middle" fontSize="11" fontWeight="800" fill={on('RT') ? '#150e04' : dim}>RT</text>
      <text x="127" y="41" textAnchor="middle" fontSize="10" fontWeight="800" fill={on('LB') ? '#150e04' : dim}>LB</text>
      <text x="293" y="41" textAnchor="middle" fontSize="10" fontWeight="800" fill={on('RB') ? '#150e04' : dim}>RB</text>
      {/* sticks */}
      <circle cx="130" cy="100" r="22" fill={on('LS') ? 'rgba(232,182,76,.25)' : '#1a2026'} stroke={on('LS') ? gold : dim} strokeWidth="2" />
      <circle cx="250" cy="140" r="22" fill={on('RS') ? 'rgba(232,182,76,.25)' : '#1a2026'} stroke={on('RS') ? gold : dim} strokeWidth="2" />
      {/* d-pad */}
      {(['Up', 'Down', 'Left', 'Right'] as const).map((d) => {
        const p = { Up: [170, 118], Down: [170, 150], Left: [154, 134], Right: [186, 134] }[d];
        return <rect key={d} x={p[0] - 8} y={p[1] - 8} width="16" height="16" rx="3" fill={on(d) ? gold : '#1a2026'} stroke={dim} />;
      })}
      {/* view / menu */}
      <rect x="186" y="78" width="16" height="10" rx="5" fill={on('View') ? gold : '#1a2026'} stroke={dim} />
      <rect x="218" y="78" width="16" height="10" rx="5" fill={on('Menu') ? gold : '#1a2026'} stroke={dim} />
      {face.map(([l, x, y, c]) => (
        <g key={l}>
          <circle cx={x} cy={y} r="12" fill={on(l) ? c : '#1a2026'} stroke={c} strokeWidth="1.8" />
          <text x={x} y={y + 4.5} textAnchor="middle" fontSize="12" fontWeight="800" fill={on(l) ? '#0b0e12' : c}>{l}</text>
        </g>
      ))}
    </svg>
  );
}

/** A phone on its side with the real on-screen layout, this chapter's buttons lit. */
function PhoneArt({ layout, lit }: { layout: 'sea' | 'land'; lit: Set<string> }) {
  const pads = layout === 'sea' ? SEA : LAND;
  // The phone screen is 844 x 390 design pixels; pads are placed from its lower right like the game does (u = 1).
  const k = 0.5;
  const interact = layout === 'land' ? { x: 312, y: 66, d: 66 } : { x: 300, y: 70, d: 66 };
  return (
    <svg viewBox="0 0 460 230" className="mx-auto w-full max-w-[560px]" aria-label="Touch controls on a phone held sideways">
      <rect x="4" y="4" width="452" height="222" rx="34" fill="#0b1014" stroke="rgba(243,234,216,.35)" strokeWidth="2" />
      <rect x="19" y="18" width="422" height="195" rx="20" fill="url(#ph-sea)" />
      <defs>
        <linearGradient id="ph-sea" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#1d4552" /><stop offset="1" stopColor="#0b232c" /></linearGradient>
      </defs>
      {/* stick */}
      <g opacity={lit.has('stick') ? 1 : 0.45}>
        <circle cx={19 + (18 + 36 + 52) * k + 8} cy={213 - (14 + 30 + 52) * k - 6} r={52 * k} fill="rgba(0,0,0,.3)" stroke={lit.has('stick') ? '#e8b64c' : 'rgba(243,234,216,.6)'} strokeWidth="2" strokeDasharray={lit.has('stick') ? undefined : '4 4'} />
        <circle cx={19 + (18 + 36 + 52) * k + 14} cy={213 - (14 + 30 + 52) * k - 10} r={23 * k} fill={lit.has('stick') ? '#e8b64c' : 'rgba(243,234,216,.5)'} />
      </g>
      {/* look */}
      {lit.has('drag') && (
        <g stroke="#e8b64c" strokeWidth="2" fill="none">
          <path d="M200 86 q 24 -16 48 0" strokeDasharray="4 5" />
          <path d="M244 80 l 6 6 -8 2" />
        </g>
      )}
      {/* top right HUD map button */}
      <circle cx="390" cy="38" r="10" fill={lit.has('hud-map') ? '#e8b64c' : 'rgba(0,0,0,.35)'} stroke="rgba(243,234,216,.5)" />
      {[...pads, { id: 'interact', icon: 'hand', ...interact } as Pad].map((p) => {
        const on = lit.has(p.id);
        const cx = 441 - (16 + p.x) * k, cy = 213 - (12 + p.y) * k, r = (p.d / 2) * k;
        return (
          <g key={p.id}>
            <circle cx={cx} cy={cy} r={r} fill={on ? (p.id === 'interact' ? '#f8dc8e' : '#e8b64c') : 'rgba(0,0,0,.35)'} stroke={p.id === 'interact' ? '#e8b64c' : 'rgba(243,234,216,.6)'} strokeWidth="1.5" opacity={on ? 1 : 0.55} />
            <g transform={`translate(${cx - r * 0.55} ${cy - r * 0.55}) scale(${(r * 1.1) / 24})`} color={on ? '#150e04' : '#f3ead8'}>
              <Icon name={p.id === 'ammo' ? 'round' : p.icon} size={24} />
            </g>
          </g>
        );
      })}
    </svg>
  );
}

function Illustration({ chapter, device }: { chapter: Chapter; device: Device }) {
  const lit = new Set(chapter.rows.flatMap((r) => (device === 'keyboard' ? r.keys : device === 'gamepad' ? r.pad : r.touch)));
  if (device === 'keyboard') return <KeyboardArt lit={lit} />;
  if (device === 'gamepad') return <GamepadArt lit={lit} />;
  return <PhoneArt layout={chapter.layout} lit={lit} />;
}

/** The full illustrated guide (the /guide page): one chapter each for the sea, the land, fighting and digging. */
export function ControlsGuide() {
  const [device, setDevice] = useState<Device>('keyboard');
  return (
    <div>
      <div className="sticky top-16 z-20 -mx-5 mb-10 flex justify-center bg-ink/80 px-5 py-3 backdrop-blur-xl sm:top-14">
        <DeviceTabs device={device} onChange={setDevice} />
      </div>
      <div className="space-y-20 sm:space-y-28">
        {CHAPTERS.map((c, i) => (
          <section key={c.id} id={c.id} className="grid items-center gap-8 lg:grid-cols-2 lg:gap-14 [&>*]:min-w-0">
            <div className={i % 2 ? 'lg:order-2' : ''}>
              <p className="engraved-label text-[13px] text-gold-bright"><span className="num mr-3 text-parchment/45">0{i + 1}</span>{device === 'touch' ? 'Touch' : device === 'gamepad' ? 'Gamepad' : 'Keyboard and mouse'}</p>
              <h2 className="headline mt-3 text-[clamp(2.4rem,6vw,4.2rem)] text-parchment">{c.title}</h2>
              <p className="mt-3 max-w-lg text-[15px] leading-relaxed text-parchment/70">{c.lead}</p>
              <ul className="mt-6 divide-y divide-white/[0.07] border-y border-white/[0.07]">
                {c.rows.map((r) => (
                  <li key={r.what} className="flex min-h-[52px] items-center justify-between gap-4 py-2">
                    <span className="text-[14.5px] text-parchment/90">
                      {r.what}
                      {r.note && <span className="block text-[12px] text-parchment/45">{r.note}</span>}
                    </span>
                    <Glyphs row={r} device={device} />
                  </li>
                ))}
              </ul>
            </div>
            <div className="rounded-xl bg-white/[0.03] p-4 ring-1 ring-white/[0.07] sm:p-10">
              <AnimatePresence mode="wait">
                <motion.div key={device} initial={{ opacity: 0, scale: 0.98 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.3 }}>
                  <Illustration chapter={c} device={device} />
                </motion.div>
              </AnimatePresence>
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}

/** The compact version for the in-game Controls screen. */
export function Controls({ initial = 'keyboard' }: { initial?: Device }) {
  const [device, setDevice] = useState<Device>(initial);
  return (
    <div>
      <div className="mb-5 flex justify-center"><DeviceTabs device={device} onChange={setDevice} /></div>
      <div className="grid gap-6 gmd:grid-cols-2">
        {CHAPTERS.map((c) => (
          <section key={c.id}>
            <h3 className="engraved-label mb-2 text-[13px] text-gold-bright">{c.title}</h3>
            <ul className="divide-y divide-white/[0.06] rounded-lg bg-black/30 px-4 ring-1 ring-white/[0.06]">
              {c.rows.map((r) => (
                <li key={r.what} className="flex min-h-[44px] items-center justify-between gap-4 py-1.5">
                  <span className="text-[13.5px] text-parchment/85">{r.what}</span>
                  <Glyphs row={r} device={device} />
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}
