'use client';

import { useEffect, useState } from 'react';
import { useStore } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import { commands, hud, hudStore, type HudState, type Menu, type Quest } from '@game/ui-bridge/store';

/** Read one slice of the HUD state. Return primitives or stable objects from the store; use useHudShallow for picks. */
export const useHud = <T,>(sel: (s: HudState) => T) => useStore(hudStore, sel);
/** Read several fields at once without re-rendering when none of them changed. */
export const useHudShallow = <T extends object>(sel: (s: HudState) => T) => useStore(hudStore, useShallow(sel));

/**
 * Opening and closing menus. The UI writes hud.menu itself so menus work the moment they are asked for, and tells the game
 * with a command so it can pause, release the pointer lock, or refuse (by writing hud.menu back).
 */
export function openMenu(menu: Menu) {
  hud.set({ menu });
  commands.emit({ type: 'menu', menu });
}
export function resume() {
  hud.set({ menu: null });
  commands.emit({ type: 'resume' });
}

/** Lay the interface out for thumbs: the last input was touch, or this is a phone/tablet and no gamepad is in use. */
export function useTouchUi() {
  const device = useHud((s) => s.device);
  const [coarse, setCoarse] = useState(false);
  useEffect(() => setCoarse(matchMedia('(pointer: coarse)').matches), []);
  return device === 'touch' || (coarse && device !== 'gamepad');
}

/** The quest the HUD follows: the tracked one, else the first active one. */
export function trackedQuest(s: HudState): Quest | null {
  const list = s.quests ?? [];
  return list.find((q) => q.id === s.tracked) ?? list.find((q) => q.state === 'active') ?? null;
}

/** Where the HUD points: the tracked quest's target, else the objective's position. */
export function waypointOf(s: HudState): { x: number; z: number; label: string } | null {
  const t = trackedQuest(s)?.target;
  if (t) return t;
  const o = s.objective;
  return o && o.x !== undefined && o.z !== undefined ? { x: o.x, z: o.z, label: o.title } : null;
}
