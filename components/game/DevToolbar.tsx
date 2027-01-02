'use client';

import { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import { hud, type HudState } from '@game/ui-bridge/store';
import { MOCK_MENUS, MOCK_MODES, celebrate, mockFadeTo } from './mock';
import { useHud } from './useHud';

/** Mock mode only: switch modes, menus and the input device to check every screen. Hidden with &bar=0. */
export function DevToolbar() {
  const [open, setOpen] = useState(false);
  const [hidden, setHidden] = useState(true);
  const mode = useHud((s) => s.mode);
  const menu = useHud((s) => s.menu);
  const device = useHud((s) => s.device);
  useEffect(() => setHidden(new URLSearchParams(location.search).get('bar') === '0'), []);
  if (hidden) return null;
  const chip = (on: boolean) => `rounded-full px-2.5 py-1 text-[11px] font-bold transition ${on ? 'bg-gold text-ink' : 'bg-white/5 text-parchment/70 hover:bg-white/10'}`;
  return (
    <div className="pointer-events-auto absolute bottom-2 left-1/2 z-[90] -translate-x-1/2">
      {open ? (
        <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="glass flex max-w-[92cqw] flex-col gap-1.5 rounded-2xl p-2.5 text-parchment">
          <div className="flex flex-wrap items-center gap-1">
            <span className="w-14 text-[10px] uppercase tracking-wider text-parchment/40">Mode</span>
            {MOCK_MODES.map((m) => <button key={m} className={chip(mode === m)} onClick={() => mockFadeTo(m)}>{m}</button>)}
          </div>
          <div className="flex flex-wrap items-center gap-1">
            <span className="w-14 text-[10px] uppercase tracking-wider text-parchment/40">Menu</span>
            <button className={chip(!menu)} onClick={() => hud.set({ menu: null })}>none</button>
            {MOCK_MENUS.map((m) => <button key={m} className={chip(menu === m)} onClick={() => hud.set({ menu: m })}>{m}</button>)}
          </div>
          <div className="flex flex-wrap items-center gap-1">
            <span className="w-14 text-[10px] uppercase tracking-wider text-parchment/40">Device</span>
            {(['keyboard', 'gamepad', 'touch'] as HudState['device'][]).map((d) => <button key={d} className={chip(device === d)} onClick={() => hud.set({ device: d })}>{d}</button>)}
            <button className={chip(false)} onClick={() => hud.toast('+400 gold: Gold bar', 'loot')}>loot</button>
            <button className={chip(false)} onClick={() => hud.toast('Armada brig sighted', 'warn')}>warn</button>
            <button className={chip(false)} onClick={() => hud.patch('ship', { hull: Math.max(0, hud.get().ship.hull - 25) })}>hit</button>
            <button className={chip(false)} onClick={() => celebrate('rank')}>rank up</button>
            <button className={chip(false)} onClick={() => celebrate('chapter')}>chapter</button>
            <button className={chip(false)} onClick={() => hud.set({ hazard: hud.get().hazard ? null : { kind: 'escape', text: 'Get to your boat', timer: 60 } })}>hazard</button>
            <button className="ml-auto rounded-full px-2.5 py-1 text-[11px] text-parchment/60" onClick={() => setOpen(false)}>close</button>
          </div>
        </motion.div>
      ) : (
        <button onClick={() => setOpen(true)} className="glass-soft rounded-full px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-parchment/60">dev</button>
      )}
    </div>
  );
}

/** A painted dusk sea so the mock HUD has something to sit on. */
export function MockBackdrop() {
  return (
    <div className="absolute inset-0 overflow-hidden">
      <div className="absolute inset-0" style={{ background: 'linear-gradient(180deg, #1c2748 0%, #4a3a63 30%, #c0705a 48%, #f0b070 52%, #2b4f66 53%, #15384a 70%, #0a1f2b 100%)' }} />
      <div className="absolute left-[62%] top-[51%] h-[40cqmin] w-[40cqmin] -translate-x-1/2 -translate-y-1/2 rounded-full" style={{ background: 'radial-gradient(closest-side, rgba(255,220,150,.75), rgba(255,160,90,.25) 50%, transparent)' }} />
      <div className="absolute inset-x-0 top-[53%] h-[47%] opacity-50" style={{ backgroundImage: 'repeating-linear-gradient(180deg, rgba(255,255,255,.06) 0 1px, transparent 1px 9px)', animation: 'drift 20s ease-in-out infinite alternate' }} />
      <svg viewBox="0 0 200 120" className="absolute bottom-[10%] left-1/2 w-[34cqmin] -translate-x-1/2" aria-hidden="true">
        <path d="M30 80 L170 80 L156 100 C120 108 80 108 44 100 Z" fill="#20140e" />
        <path d="M100 80 V14 M70 80 V28 M130 80 V32" stroke="#20140e" strokeWidth="3" />
        <path d="M78 22 H122 Q128 40 122 58 H78 Q72 40 78 22Z M52 34 H88 Q92 50 88 66 H52 Q48 50 52 34Z M112 38 H148 Q152 52 148 68 H112 Q108 52 112 38Z" fill="#e9dcc0" opacity=".92" />
      </svg>
      <div className="absolute inset-0" style={{ background: 'radial-gradient(120% 90% at 50% 50%, transparent 55%, rgba(0,0,0,.55))' }} />
    </div>
  );
}
