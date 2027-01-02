'use client';

import { createStore } from 'zustand/vanilla';
import { useStore } from 'zustand';
import { bridge, commands } from '@game/ui-bridge/store';
import type { ResolutionChoice } from '@game/core/resolution';

export type QualityChoice = 'auto' | 'low' | 'medium' | 'high' | 'ultra';

export interface Settings {
  quality: QualityChoice;
  /** Output resolution. Auto: the screen's full sharpness up to 4K on desktops while the frame rate allows. */
  resolution: ResolutionChoice;
  master: number;
  music: number;
  sfx: number;
  /** Mouse and gamepad look speed, 0.2..3. */
  mouseSens: number;
  /** Touch drag look speed, 0.2..3. */
  touchSens: number;
  invertY: boolean;
  /** On-screen button size, 0.7..1.4. */
  buttonSize: number;
  showFps: boolean;
  /** Fade the HUD when nothing is happening at sea. */
  autoHide: boolean;
  subtitles: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  quality: 'auto', resolution: 'auto', master: 0.8, music: 0.6, sfx: 0.9, mouseSens: 1, touchSens: 1, invertY: false, buttonSize: 1, showFps: false, autoHide: true, subtitles: true,
};

const KEY = 'pirates.settings.v1';

function load(): Settings {
  if (typeof localStorage === 'undefined') return DEFAULT_SETTINGS;
  try {
    return { ...DEFAULT_SETTINGS, ...(JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Settings>) };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export const settingsStore = createStore<Settings>(() => DEFAULT_SETTINGS);
export const useSettings = <T,>(sel: (s: Settings) => T) => useStore(settingsStore, sel);

/** Pushes one setting to the game and to the input layer. */
function apply<K extends keyof Settings>(key: K, value: Settings[K]) {
  if (key === 'quality') commands.emit({ type: 'quality', tier: value as QualityChoice });
  else commands.emit({ type: 'setting', key, value: value as number | boolean | string });
  const input = bridge.input;
  if (input) {
    if (key === 'mouseSens') input.sensitivity = value as number;
    if (key === 'invertY') input.invertY = value as boolean;
  }
}

export function setSetting<K extends keyof Settings>(key: K, value: Settings[K]) {
  settingsStore.setState({ [key]: value } as Partial<Settings>);
  try {
    localStorage.setItem(KEY, JSON.stringify(settingsStore.getState()));
  } catch {
    /* private mode: settings last for this visit */
  }
  apply(key, value);
}

/** Load saved settings and send them all to the game once it is listening. */
export function initSettings() {
  const s = load();
  settingsStore.setState(s);
  for (const k of Object.keys(s) as (keyof Settings)[]) apply(k, s[k]);
}

export function resetSettings() {
  for (const k of Object.keys(DEFAULT_SETTINGS) as (keyof Settings)[]) setSetting(k, DEFAULT_SETTINGS[k]);
}
