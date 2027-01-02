'use client';

import { useEffect, useRef, useState } from 'react';
import { AnimatePresence } from 'motion/react';
import { hud } from '@game/ui-bridge/store';
import { TouchControls } from '@/components/touch/TouchControls';
import { IosGuide } from '@/components/view/IosGuide';
import { coarse, full, layerSize, view, wantsTurn } from '@/components/view/fullscreen';
import { Hud } from './hud/Hud';
import { MapMenu } from './menus/MapMenu';
import { OperationsMenu } from './menus/Operations';
import { CaptainMenu, PauseMenu, SettingsMenu } from './menus/Pause';
import { CinemaLayer, DeadScreen, GuideOverlay, LoadingScreen, TitleScreen } from './menus/Screens';
import { ShipyardMenu } from './menus/Shipyard';
import { BoardMenu, QuestsMenu, TreasureMapMenu } from './menus/Quests';
import { DevToolbar, MockBackdrop } from './DevToolbar';
import { initSettings } from './settings';
import { resume, useHud } from './useHud';
import { hudZoom, uiZoom } from './scale';

/**
 * The game page: the engine's canvas, and the whole interface over it (HUD, menus, touch controls, full screen).
 * The real path boots the engine from @game/boot. /play?mockhud=1 fills the HUD with sample data instead (see mock.ts).
 */
export default function GameShell() {
  const root = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [mock, setMock] = useState<boolean | null>(null);
  const [guide, setGuide] = useState(false);
  const mode = useHud((s) => s.mode);
  const menu = useHud((s) => s.menu);
  const device = useHud((s) => s.device);

  // Lay the game on its side on an upright phone, and size the HUD to the layer.
  useEffect(() => {
    const el = root.current!;
    const fit = () => {
      const turned = wantsTurn();
      view.turned = turned;
      el.classList.toggle('turned', turned);
      const [w, h] = layerSize();
      el.style.setProperty('--hud-z', hudZoom(w, h).toFixed(3));
      el.style.setProperty('--ui-z', uiZoom(w, h).toFixed(3));
    };
    fit();
    addEventListener('resize', fit);
    screen.orientation?.addEventListener?.('change', fit);
    // Browsers only allow full screen during a press, so on phones the first one anywhere is used.
    const first = (e: PointerEvent) => {
      if (e.pointerType === 'touch' && hud.get().device !== 'touch') hud.set({ device: 'touch' });
      if (coarse() && !full.app && !full.on) void full.enter();
    };
    addEventListener('pointerdown', first, true);
    return () => {
      removeEventListener('resize', fit);
      screen.orientation?.removeEventListener?.('change', fit);
      removeEventListener('pointerdown', first, true);
    };
  }, []);

  // Mock HUD or the real engine.
  useEffect(() => {
    const isMock = new URLSearchParams(location.search).has('mockhud');
    setMock(isMock);
    let disposed = false;
    let cleanup: (() => void) | undefined;
    if (isMock) {
      void import('./mock').then(({ startMock }) => {
        if (disposed) return;
        cleanup = startMock();
        initSettings();
      });
    } else {
      (async () => {
        const { boot } = await import('@game/boot');
        if (disposed || !canvas.current) return;
        const stop = await boot(canvas.current);
        cleanup = stop;
        if (disposed) return stop();
        initSettings();
        // Until the game flow drives hud.mode itself, don't leave the loading screen over a running engine.
        if (hud.get().mode === 'loading') hud.set({ mode: 'title', loading: { progress: 1, label: 'Ready' } });
      })().catch((e: unknown) => setError(String((e as Error)?.message ?? e)));
    }
    return () => {
      disposed = true;
      cleanup?.();
    };
  }, []);

  // Ashore with a treasure map, the map key opens the treasure map first (the sea chart is one button away).
  const prevMenu = useRef(menu);
  useEffect(() => {
    const from = prevMenu.current;
    prevMenu.current = menu;
    const s = hud.get();
    if (menu === 'map' && from === null && s.mode === 'land' && s.treasureMap && !s.treasureMap.found) hud.set({ menu: 'treasure' });
  }, [menu]);

  // J (the game opens the quest log) and M (the treasure map) also close their screens. Caught first and stopped, so the
  // game's input does not latch the press and open the screen again the moment it closes.
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const m = hud.get().menu;
      if ((e.code === 'KeyJ' && m === 'quests') || (e.code === 'KeyM' && m === 'treasure')) {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (!e.repeat) resume();
      }
    };
    addEventListener('keydown', key, true);
    return () => removeEventListener('keydown', key, true);
  }, []);

  const playing = mode === 'sea' || mode === 'land' || mode === 'boarding' || mode === 'port' || mode === 'cutscene';

  return (
    <div ref={root} className="game-root" data-mode={mode} data-device={device}>
      {mock ? <MockBackdrop /> : <canvas ref={canvas} className="absolute inset-0 block h-full w-full touch-none" />}

      {playing && <Hud />}
      {playing && <TouchControls />}

      <AnimatePresence>
        {mode === 'loading' && <LoadingScreen key="loading" />}
        {/* Hidden under the controls guide too: the guide is see-through glass and the title would show through it. */}
        {mode === 'title' && !menu && !guide && <TitleScreen key="title" onGuide={() => setGuide(true)} />}
        {mode === 'dead' && <DeadScreen key="dead" />}
      </AnimatePresence>

      <AnimatePresence>
        {menu === 'pause' && <PauseMenu key="pause" onGuide={() => setGuide(true)} />}
        {menu === 'settings' && <SettingsMenu key="settings" />}
        {menu === 'map' && <MapMenu key="map" />}
        {menu === 'shipyard' && <ShipyardMenu key="shipyard" />}
        {menu === 'operations' && <OperationsMenu key="operations" />}
        {menu === 'captain' && <CaptainMenu key="captain" />}
        {menu === 'quests' && <QuestsMenu key="quests" />}
        {menu === 'board' && <BoardMenu key="board" />}
        {menu === 'treasure' && <TreasureMapMenu key="treasure" />}
      </AnimatePresence>
      <AnimatePresence>
        {guide && <GuideOverlay key="guide" initial={device} onClose={() => setGuide(false)} />}
      </AnimatePresence>

      <CinemaLayer />
      <IosGuide />
      {mock && <DevToolbar />}

      {error && (
        <div className="absolute inset-0 z-[80] grid place-items-center bg-black/85 p-8">
          <div className="glass max-w-lg rounded-3xl p-6 text-center">
            <p className="font-display text-3xl text-parchment">The sea would not rise</p>
            <p className="mt-2 text-sm text-parchment/60">Your browser could not start the game. Try an up-to-date Chrome, Edge or Safari.</p>
            <pre className="mt-4 whitespace-pre-wrap text-left text-xs text-[#ff9a8a]">{error}</pre>
          </div>
        </div>
      )}
    </div>
  );
}
