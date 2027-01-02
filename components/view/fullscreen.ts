/**
 * Full screen and orientation for the game page. A phone can be locked to landscape only in full screen (Android), and an
 * iPhone has no element full screen at all: there only an icon on the home screen gives a page the whole glass. When a phone
 * is held upright, GameShell turns the game layer a quarter (class `turned` on .game-root), so the game lies on its side and
 * fills the phone either way. Idea and maths from the owner's Shift-back (game/src/core/view.ts).
 *
 * Pointer maths when turned: the layer is rotated 90deg clockwise about its top-left corner, which sits at the top-right of the
 * glass. A point on the glass (clientX, clientY) is at layer coordinates (x, y) = (clientY, innerWidth - clientX).
 */

type OldEl = { webkitRequestFullscreen?: () => void };
type OldDoc = { webkitExitFullscreen?: () => void; webkitFullscreenElement?: Element; webkitFullscreenEnabled?: boolean };
type Lockable = { lock?: (o: 'landscape') => Promise<void> };

const doc = () => document as Document & OldDoc;
const root = () => document.documentElement as HTMLElement & OldEl;

/** Thumbs are the main way to point. */
export const coarse = () => typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches;

let turned = false;
export const view = {
  get turned() {
    return turned;
  },
  set turned(v: boolean) {
    turned = v;
  },
};

/** Where a pointer is in the game layer's own (unturned) coordinates. */
export const point = (e: { clientX: number; clientY: number }) =>
  turned ? { x: e.clientY, y: innerWidth - e.clientX } : { x: e.clientX, y: e.clientY };

/** Should the game layer lie on its side? An upright phone or small tablet. */
export const wantsTurn = () => coarse() && innerHeight > innerWidth;

/** The game layer's size in its own (unturned) CSS pixels. */
export const layerSize = (): [number, number] => (wantsTurn() ? [innerHeight, innerWidth] : [innerWidth, innerHeight]);

export const full = {
  get can() {
    return typeof document !== 'undefined' && !!(document.fullscreenEnabled || doc().webkitFullscreenEnabled);
  },
  get on() {
    return typeof document !== 'undefined' && !!(document.fullscreenElement ?? doc().webkitFullscreenElement);
  },
  /** Started from the home screen, so there is no browser chrome to hide. */
  get app() {
    return (
      typeof matchMedia !== 'undefined' &&
      (matchMedia('(display-mode: fullscreen), (display-mode: standalone)').matches || !!(navigator as { standalone?: boolean }).standalone)
    );
  },
  /** An iPhone (or iPad) in Safari: the only way to full screen is Add to Home Screen. */
  get needsIcon() {
    return coarse() && !this.can && !this.app;
  },
  /** Must run inside a user gesture. */
  async enter() {
    if (!this.can || this.on) return;
    try {
      const r = root();
      if (r.requestFullscreen) await r.requestFullscreen({ navigationUI: 'hide' });
      else r.webkitRequestFullscreen?.();
      if (coarse()) await (screen.orientation as (ScreenOrientation & Lockable) | undefined)?.lock?.('landscape');
    } catch {
      /* refused: the layer still turns itself on an upright phone */
    }
  },
  leave() {
    if (!this.on) return;
    void (document.exitFullscreen ? document.exitFullscreen() : doc().webkitExitFullscreen?.());
  },
  toggle() {
    if (this.on) this.leave();
    else void this.enter();
  },
  watch(f: () => void) {
    const evs = ['fullscreenchange', 'webkitfullscreenchange'];
    for (const k of evs) document.addEventListener(k, f);
    return () => {
      for (const k of evs) document.removeEventListener(k, f);
    };
  },
};
