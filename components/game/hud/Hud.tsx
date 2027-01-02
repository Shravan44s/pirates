'use client';

import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { hudStore } from '@game/ui-bridge/store';
import { Icon } from '@/components/ui/Icon';
import { useSettings } from '../settings';
import { openMenu, useHud, useTouchUi } from '../useHud';
import { FullscreenButton } from '@/components/view/FullscreenButton';
import { CoopHud } from '@/components/lobby/CoopHud';
import { useHudZoom } from '../scale';
import { Compass } from './Compass';
import { Minimap } from './Minimap';
import { PlayerPanel, ShipPanel, Wallet } from './Panels';
import { BossBar, Fps, HitMarker, Objective, Prompt, Reticle, Subtitle, TargetBar, Toasts } from './Callouts';
import { glide } from './Bits';
import { BattleTally, CaptionCard, Celebrate, CombatCue, HazardBanner, Hint, HuntGauge, RankBadge, SkipCutscene, TrackedQuest } from './Overlays';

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

/**
 * The round buttons of the top bar (the full-screen one matches them). Bigger for thumbs, with a few pixels of invisible
 * margin that still take the tap: the HUD is zoomed down on phones, and a 44 px button would land near 35 px.
 */
const ROUND_BUTTON = 'hit-slop relative grid h-11 w-11 place-items-center rounded-full transition active:scale-95 [--slop:-4px] thumb:h-12 thumb:w-12';

function RoundButton({ icon, label, onClick, gold = false }: { icon: string; label: string; onClick: () => void; gold?: boolean }) {
  return (
    <button onClick={onClick} aria-label={label} title={label} className={`pointer-events-auto ${ROUND_BUTTON} ${gold ? 'bg-gold/20 text-gold-bright ring-1 ring-gold/70 hover:bg-gold/30' : 'glass-soft text-parchment/85 hover:text-gold-bright'}`}>
      <Icon name={icon} size={19} />
    </button>
  );
}

export function Hud() {
  const mode = useHud((s) => s.mode);
  const menu = useHud((s) => s.menu);
  const touch = useTouchUi();
  const hull = useHud((s) => s.ship.hull / Math.max(1, s.ship.maxHull));
  const hasTreasure = useHud((s) => !!s.treasureMap && !s.treasureMap.found);
  const hasQuests = useHud((s) => !!s.quests?.length);
  const autoHide = useSettings((s) => s.autoHide);
  const idle = useIdle(6000);
  const hz = useHudZoom();

  const play = mode === 'sea' || mode === 'land' || mode === 'boarding' || mode === 'port';
  const visible = play && !menu;
  // At sea, drift to a whisper when idle (but never while the hull is in danger).
  const dim = autoHide && idle && mode === 'sea' && hull > 0.5;
  // A rank-up or quest card has the screen to itself for its few seconds: the panels step back behind it.
  const celebrating = useHud((s) => !!s.celebrate);
  const fade = { opacity: dim ? 0.18 : celebrating ? 0.3 : 1, transition: { duration: dim ? 1.6 : 0.5, ease: glide } };
  const showShip = mode === 'sea';
  const showPlayer = mode === 'land' || mode === 'boarding';
  const z = { zoom: 'var(--hud-z)' } as const;

  return (
    <>
    {/* Just above the lower letterbox bar (11cqh). The offset stays outside the zoom, which would scale it. */}
    {mode === 'cutscene' && (
      <div className="pointer-events-none absolute inset-x-0 bottom-[calc(11cqh+12px)] z-[46] flex justify-center">
        <div style={z}><Subtitle /></div>
      </div>
    )}
    <CaptionCard />
    <SkipCutscene />
    {play && <Celebrate />}
    <AnimatePresence>
      {visible && (
        <motion.div
          key="hud"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.5, ease: glide }}
          className="hud-edge pointer-events-none absolute inset-0 z-[25]"
        >
          {/* z-[25]: above the touch controls (z-20), whose full-screen look zone would otherwise swallow every tap on the
              HUD's buttons; below the title (z-30) and menus (z-40). */}
          {/* top left: chart, the quest you follow, tutorial hints */}
          <motion.div animate={fade} className="absolute left-(--hud-l) top-(--hud-t) flex flex-col items-start gap-4" style={z}>
            {/* The chart is drawn at true pixel size (zoomed out again here), so it stays sharp at any HUD scale. */}
            <button className="pointer-events-auto block rounded-full" style={{ zoom: 1 / hz }} onClick={() => openMenu(mode === 'land' && hasTreasure ? 'treasure' : 'map')} aria-label="Open the map">
              <Minimap size={Math.round((touch ? 96 : 144) * hz)} range={mode === 'land' ? 380 : 900} />
            </button>
            {hasQuests ? <TrackedQuest brief={touch} onOpen={() => openMenu('quests')} /> : <Objective brief={touch} />}
            {touch && <CoopHud compact />}
            <Hint />
          </motion.div>

          {/* top centre: compass, warnings, boss, the hunt */}
          <div className="absolute left-1/2 top-(--hud-t) flex -translate-x-1/2 flex-col items-center gap-3" style={z}>
            <motion.div animate={fade}><Compass narrow={touch} /></motion.div>
            <HazardBanner />
            <BossBar />
            {mode === 'sea' && <TargetBar />}
            {mode === 'land' && <BattleTally />}
            <HuntGauge />
            {touch && <Subtitle />}
            {touch && <Toasts align="center" />}
          </div>

          {/* top right: purse, buttons, rank, toasts */}
          <div className="absolute right-(--hud-r) top-(--hud-t) flex flex-col items-end gap-3" style={z}>
            <div className="flex items-center gap-2 thumb:gap-2.5">
              {hasQuests && <RoundButton icon="scroll" label="Quest log (J)" onClick={() => openMenu('quests')} />}
              {mode === 'land' && hasTreasure && <RoundButton icon="xmark" label="Treasure map (M)" onClick={() => openMenu('treasure')} gold />}
              <RoundButton icon="map" label="Sea chart" onClick={() => openMenu('map')} />
              <FullscreenButton className={`pointer-events-auto ${ROUND_BUTTON}`} />
              <RoundButton icon="pause" label="Pause" onClick={() => openMenu('pause')} />
            </div>
            <motion.div animate={fade}><Wallet compact={touch} /></motion.div>
            <motion.div animate={fade}><RankBadge compact={touch} /></motion.div>
            <Fps />
            {!touch && <CoopHud />}
            {!touch && <Toasts />}
          </div>

          {/* bottom: prompt, subtitles and the ship or captain panel. On touch the action button carries the prompt, and the
              panel sits left of centre so the right thumb's buttons never cover it. Ashore on touch the panel rises above the
              touch layer so its item bar can be tapped, but lets every other touch through to the stick and the camera. */}
          <div className={`absolute bottom-(--hud-b) flex flex-col items-center gap-3 ${touch ? 'left-[40%] -translate-x-1/2' : 'left-1/2 -translate-x-1/2'} ${touch && showPlayer ? 'z-[25]' : ''}`} style={z}>
            {!touch && <Prompt />}
            {!touch && <Subtitle />}
            <motion.div animate={fade} className={touch && showPlayer ? 'pointer-events-none' : 'pointer-events-auto'}>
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
          <HitMarker />
          {/* Combat cues sit above the crosshair, at the HUD's scale. */}
          <div className="pointer-events-none absolute inset-x-0 top-[30%] flex justify-center short:top-[37%]" style={z}>
            <CombatCue />
          </div>
        </motion.div>
      )}
    </AnimatePresence>
    </>
  );
}

/** In harbour: quick access to the shipyard, the job board, the operations and your papers. */
function PortCard() {
  return (
    <motion.div
      initial={{ opacity: 0, y: 30 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: 30 }}
      transition={{ duration: 0.7, ease: glide }}
      className="flex flex-wrap items-center justify-center gap-2"
    >
      {[
        { icon: 'ship', label: 'Shipyard', menu: 'shipyard' as const },
        { icon: 'scroll', label: 'Job board', menu: 'board' as const },
        { icon: 'flag', label: 'Operations', menu: 'operations' as const },
        { icon: 'user', label: 'Captain', menu: 'captain' as const },
      ].map((b) => (
        <button key={b.menu} onClick={() => openMenu(b.menu)} className="glass group flex items-center gap-2.5 rounded-lg px-4 py-3 transition hover:-translate-y-0.5 hover:border-gold/50 thumb:min-h-14">
          <span className="text-gold-bright"><Icon name={b.icon} size={20} /></span>
          <span className="font-engraved text-[15px] font-bold uppercase tracking-[0.12em] text-parchment">{b.label}</span>
        </button>
      ))}
    </motion.div>
  );
}
