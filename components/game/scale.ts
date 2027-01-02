'use client';

import { useEffect, useState } from 'react';
import { layerSize } from '@/components/view/fullscreen';

/**
 * The HUD's scale for a game layer of w x h CSS pixels. GameShell writes it to --hud-z, which the HUD clusters use as CSS
 * zoom. It follows the layer up to 1.3, reached near 1080p, holds there through 1080p, then grows again a little slower
 * than the screen, so a 1440p or 4K monitor at 100% scaling still gets a HUD it can read.
 */
export function hudZoom(w: number, h: number) {
  const k = Math.min(w / 1366, h / 768) * 1.06;
  const z = k <= 1.49 ? Math.min(1.3, k) : 1.3 + (k - 1.49) * 0.7;
  return Math.max(0.8, Math.min(2.4, z));
}

/** The menus' scale (--ui-z): 1 up to 1440 x 900, then with the screen, for the same monitors. */
export const uiZoom = (w: number, h: number) => Math.max(1, Math.min(2, Math.min(w / 1440, h / 900)));

/** --hud-z as a number, for the parts drawn at pixel size (the minimap's canvas). */
export function useHudZoom() {
  const [z, setZ] = useState(1);
  useEffect(() => {
    const fit = () => setZ(hudZoom(...layerSize()));
    fit();
    addEventListener('resize', fit);
    screen.orientation?.addEventListener?.('change', fit);
    return () => {
      removeEventListener('resize', fit);
      screen.orientation?.removeEventListener?.('change', fit);
    };
  }, []);
  return z;
}
