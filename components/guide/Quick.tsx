'use client';

import { useEffect, useState } from 'react';
import { Icon } from '@/components/ui/Icon';
import { KeyCap, PadButton } from '@/components/ui/Glyph';

export type Device = 'keyboard' | 'gamepad' | 'touch';

/** One control: keys on a keyboard, buttons on a pad, an icon on the touch screen ('stick' draws the thumbstick). */
interface Bind { what: string; keys: string[]; pad: string[]; touch: string[] }
interface Step { n: string; title: string; line: string; binds: Bind[] }

/** The whole game in four moves. Mirrors DEFAULT_KEYS / PAD_BUTTONS in game/src/core/input.ts and the touch pads. */
export const QUICK: Step[] = [
  { n: '01', title: 'Sail', line: 'Raise the sails to go, steer with the rudder.', binds: [
    { what: 'Sails up / down', keys: ['W', 'S'], pad: ['Up', 'Down'], touch: ['sailUp', 'sailDown'] },
    { what: 'Steer', keys: ['A', 'D'], pad: ['LS'], touch: ['stick'] },
  ] },
  { n: '02', title: 'Broadside', line: 'Turn side-on to a ship and fire that side.', binds: [
    { what: 'Fire left guns', keys: ['Q'], pad: ['LB'], touch: ['cannonL'] },
    { what: 'Fire right guns', keys: ['E'], pad: ['RB'], touch: ['cannon'] },
  ] },
  { n: '03', title: 'Fight ashore', line: 'Cutlass up close, flintlock at range. Reload after every shot.', binds: [
    { what: 'Attack / shoot', keys: ['LMB'], pad: ['RT'], touch: ['cutlass'] },
    { what: 'Pistol · reload', keys: ['2', 'R'], pad: ['Y', 'X'], touch: ['pistol', 'reload'] },
  ] },
  { n: '04', title: 'Dig', line: 'Open the map, walk into the circle until it burns hot, hold to dig.', binds: [
    { what: 'Treasure map', keys: ['M'], pad: ['View'], touch: ['map'] },
    { what: 'Hold to dig', keys: ['E'], pad: ['X'], touch: ['hand'] },
  ] },
];

/** The device this visitor most likely has. */
export function useLikelyDevice(): [Device, (d: Device) => void] {
  const [d, setD] = useState<Device>('keyboard');
  useEffect(() => {
    if (matchMedia('(pointer: coarse)').matches) setD('touch');
  }, []);
  return [d, setD];
}

function TouchIcon({ name, size }: { name: string; size: number }) {
  if (name === 'stick') {
    return (
      <span className="relative inline-grid place-items-center rounded-full border-2 border-parchment/55 bg-black/30" style={{ width: size * 1.25, height: size * 1.25 }} aria-label="Thumbstick">
        <span className="rounded-full bg-parchment shadow-[0_2px_8px_rgba(0,0,0,.5)]" style={{ width: size * 0.5, height: size * 0.5 }} />
      </span>
    );
  }
  const icon = name === 'cannonL' ? 'cannon' : name === 'reload' ? 'reload' : name;
  return (
    <span className="inline-grid place-items-center rounded-full border-2 border-parchment/55 bg-black/30 text-parchment" style={{ width: size, height: size }}>
      <Icon name={icon} size={size * 0.5} className={name === 'cannonL' ? '-scale-x-100' : ''} />
    </span>
  );
}

/** The keys, buttons or touch icons for one control, drawn big. */
export function BindGlyphs({ bind, device, size = 44 }: { bind: Bind; device: Device; size?: number }) {
  const list = device === 'keyboard' ? bind.keys : device === 'gamepad' ? bind.pad : bind.touch;
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      {list.map((k) =>
        device === 'keyboard' ? <KeyCap key={k} label={k} size={size >= 40 ? 'lg' : size <= 24 ? 'sm' : 'md'} />
          : device === 'gamepad' ? <PadButton key={k} label={k} size={size * 0.85} />
            : <TouchIcon key={k} name={k} size={size} />,
      )}
    </span>
  );
}

/** Keyboard / Gamepad / Touch switch. */
export function DeviceTabs({ device, onChange, className }: { device: Device; onChange: (d: Device) => void; className?: string }) {
  return (
    <div role="tablist" className={`inline-flex rounded-md bg-white/[0.05] p-1 ring-1 ring-white/10 ${className ?? ''}`}>
      {([['keyboard', 'Keyboard'], ['gamepad', 'Gamepad'], ['touch', 'Touch']] as const).map(([id, label]) => (
        <button
          key={id}
          role="tab"
          aria-selected={device === id}
          onClick={() => onChange(id)}
          className={`engraved-label rounded px-3.5 py-2 text-[12px] thumb:min-h-10 transition-colors sm:px-4 ${device === id ? 'bg-parchment text-ink' : 'text-parchment/65 hover:text-parchment'}`}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

/** The four steps as cards: used on the landing page and on the game's title screen (`dense`). */
export function QuickSteps({ device, dense = false }: { device: Device; dense?: boolean }) {
  return (
    <ol className={`grid ${dense ? 'grid-cols-2 gap-2.5 short:gap-1.5' : 'gap-px overflow-hidden rounded-lg bg-white/[0.08] sm:grid-cols-2 lg:grid-cols-4'}`}>
      {QUICK.map((s) => (
        <li key={s.n} className={dense ? 'rounded-lg bg-black/35 p-3 ring-1 ring-white/[0.08] short:p-2.5' : 'bg-ink p-6 sm:p-8'}>
          <p className={`engraved-label flex items-baseline gap-3 text-gold-bright ${dense ? 'text-[11px]' : 'text-[13px]'}`}>
            <span className="num text-parchment/45">{s.n}</span>{s.title}
          </p>
          {!dense && <p className="mt-2 min-h-[3em] text-[14px] leading-snug text-parchment/70">{s.line}</p>}
          <ul className={dense ? 'mt-2 space-y-1.5' : 'mt-5 space-y-4'}>
            {s.binds.map((b) => (
              <li key={b.what} className={`flex items-center justify-between ${dense ? 'gap-2 text-[12px]' : 'gap-3 text-[13px]'} text-parchment/80`}>
                <span className="min-w-0 leading-tight">{b.what}</span>
                <BindGlyphs bind={b} device={device} size={dense ? 24 : 44} />
              </li>
            ))}
          </ul>
        </li>
      ))}
    </ol>
  );
}
