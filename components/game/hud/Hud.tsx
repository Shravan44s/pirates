'use client';

import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { hudStore } from '@game/ui-bridge/store';
import { Icon } from '@/components/ui/Icon';
import { useSettings } from '../settings';
import { openMenu, useHud, useTouchUi } from '../useHud';
import { FullscreenButton } from '@/components/view/FullscreenButton';
import { Compass } from './Compass';
import { Minimap } from './Minimap';
import { PlayerPanel, ShipPanel, Wallet } from './Panels';
import { BossBar, Fps, Objective, Prompt, Reticle, Subtitle, Toasts } from './Callouts';
import { glide } from './Bits';

/**
 * True after `ms` with no input and nothing worth seeing changing. Used to fade the HUD at sea so the ocean can breathe.
 * Any key, pointer, wheel or gamepad use, a hit to the hull, a prompt, a toast or a boss wakes it.
 */
function useIdle(ms: number) {
  const [idle, setIdle] = useState(false);
  useEffect(() => {
    let timer = 0;
    const wake = () => {
      setIdle(false);
      clearTimeout(timer);
      timer = window.setTimeout(() => setIdle(true), ms);
    };
    const evs = ['keydown', 'pointerdown', 'wheel', 'gamepadconnected'] as const;
    for (const e of evs) addEventListener(e, wake, { passive: true });
    let prev = hudStore.getState();
    const off = hudStore.subscribe((s) => {
      const hit = s.ship.hull < prev.ship.hull || s.player.hp < prev.player.hp;
      const news = s.prompt !== prev.prompt || s.toasts.length > prev.toasts.length || s.boss !== prev.boss || s.objective !== prev.objective || s.ship.sailLevel !== prev.ship.sailLevel;
      const reloading = s.ship.leftReady < 1 || s.ship.rightReady < 1;
      prev = s;
      if (hit || news || reloading) wake();
    });
    wake();
    return () => {
      clearTimeout(timer);
      off();
      for (const e of evs) removeEventListener(e, wake);
    };
  }, [ms]);
  return idle;
}

function RoundButton({ icon, label, onClick }: { icon: string; label: string; onClick: () => void }) {
  return (
    <button onClick={onClick} aria-label={label} title={label} className="glass-soft pointer-events-auto grid h-10 w-10 place-items-center rounded-full text-parchment/85 transition hover:text-gold-bright active:scale-95">
      <Icon name={icon} size={18} />
    </button>
  );
}

export function Hud() {
  const mode = useHud((s) => s.mode);
  const menu = useHud((s) => s.menu);
  const touch = useTouchUi();
  const hull = useHud((s) => s.ship.hull / Math.max(1, s.ship.maxHull));
  const autoHide = useSettings((s) => s.autoHide);
  const idle = useIdle(6000);

  const play = mode === 'sea' || mode === 'land' || mode === 'boarding' || mode === 'port';
  const visible = play && !menu;
  // At sea, drift to a whisper when idle (but never while the hull is in danger).
  const dim = autoHide && idle && mode === 'sea' && hull > 0.5;
  const fade = { opacity: dim ? 0.18 : 1, transition: { duration: dim ? 1.6 : 0.35, ease: glide } };
  const showShip = mode === 'sea';
  const showPlayer = mode === 'land' || mode === 'boarding';

  return (
    <>
    {mode === 'cutscene' && (
      <div className="pointer-events-none absolute inset-x-0 bottom-[13vh] z-[46] flex justify-center" style={{ zoom: 'var(--hud-z)' }}>
        <Subtitle />
      </div>
    )}
    <AnimatePresence>
      {visible && (
        <motion.div
          key="hud"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.5, ease: glide }}
          className="hud-edge pointer-events-none absolute inset-0"
        >
          {/* top left: chart and objective */}
          <motion.div animate={fade} className="absolute left-[max(14px,var(--sa-l))] top-[max(12px,var(--sa-t))] flex flex-col items-start gap-4" style={{ zoom: 'var(--hud-z)' }}>
            <button className="pointer-events-auto rounded-full" onClick={() => openMenu('map')} aria-label="Open the map">
              <Minimap size={touch ? 104 : 150} range={mode === 'land' ? 380 : 900} />
            </button>
            <Objective brief={touch} />
          </motion.div>

          {/* top centre: compass, boss */}
          <motion.div animate={fade} className="absolute left-1/2 top-[max(12px,var(--sa-t))] flex -translate-x-1/2 flex-col items-center gap-4" style={{ zoom: 'var(--hud-z)' }}>
            <Compass narrow={touch} />
            <BossBar />
            {touch && <Toasts align="center" />}
          </motion.div>

          {/* top right: wallet, buttons, toasts */}
          <div className="absolute right-[max(14px,var(--sa-r))] top-[max(12px,var(--sa-t))] flex flex-col items-end gap-3" style={{ zoom: 'var(--hud-z)' }}>
            <div className="flex items-center gap-2">
              {!touch && <motion.div animate={fade}><Wallet /></motion.div>}
              <RoundButton icon="map" label="Map" onClick={() => openMenu('map')} />
              <FullscreenButton className="pointer-events-auto" />
              <RoundButton icon="pause" label="Pause" onClick={() => openMenu('pause')} />
            </div>
            {touch && <motion.div animate={fade}><Wallet compact /></motion.div>}
            <Fps />
            {!touch && <Toasts />}
          </div>

          {/* bottom centre: prompt, subtitles, panel */}
          <div className="absolute bottom-[max(12px,var(--sa-b))] left-1/2 flex -translate-x-1/2 flex-col items-center gap-3" style={{ zoom: 'var(--hud-z)' }}>
            <Prompt />
            <Subtitle />
            <motion.div animate={fade} className="pointer-events-auto">
              <AnimatePresence mode="wait">
                {showShip && (
                  <motion.div key="ship" initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 20 }} transition={{ duration: 0.5, ease: glide }}>
                    <ShipPanel compact={touch} />
                  </motion.div>
                )}
                {mode === 'port' && <PortCard key="port" />}
                {showPlayer && (
                  <motion.div key="player" initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 20 }} transition={{ duration: 0.5, ease: glide }}>
                    <PlayerPanel compact={touch} />
                  </motion.div>
                )}
              </AnimatePresence>
            </motion.div>
          </div>

          <Reticle />
        </motion.div>
      )}
    </AnimatePresence>
    </>
  );
}

/** In harbour: quick access to the shipyard and the operations board. */
function PortCard() {
  return (
    <motion.div
      initial={{ opacity: 0, y: 30 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: 30 }}
      transition={{ duration: 0.7, ease: glide }}
      className="flex items-center gap-2"
    >
      {[
        { icon: 'ship', label: 'Shipyard', menu: 'shipyard' as const },
        { icon: 'flag', label: 'Operations', menu: 'operations' as const },
        { icon: 'user', label: 'Captain', menu: 'captain' as const },
      ].map((b) => (
        <button key={b.menu} onClick={() => openMenu(b.menu)} className="glass group flex items-center gap-2.5 rounded-2xl px-4 py-3 transition hover:-translate-y-0.5 hover:border-gold/50">
          <span className="grid h-9 w-9 place-items-center rounded-full bg-gold/15 text-gold-bright ring-1 ring-gold/40"><Icon name={b.icon} size={18} /></span>
          <span className="font-engraved text-[13px] font-bold tracking-[0.12em] text-parchment">{b.label}</span>
        </button>
      ))}
    </motion.div>
  );
}
