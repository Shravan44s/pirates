import { Anton, Barlow_Condensed, Caveat, IM_Fell_English, Manrope } from 'next/font/google';

// Every face is SIL Open Font License; next/font downloads them at build time and serves them from this site.

/** The headline face: tall, heavy, condensed capitals for titles and big moments. */
export const display = Anton({ weight: '400', subsets: ['latin'], display: 'swap', variable: '--font-anton' });
/** Condensed capitals for labels, buttons, menus and HUD captions. */
export const label = Barlow_Condensed({ weight: ['500', '600', '700'], subsets: ['latin'], display: 'swap', variable: '--font-barlow' });
/** The clean face for reading and numbers. */
export const ui = Manrope({ subsets: ['latin'], display: 'swap', variable: '--font-manrope' });
/** Old engraved print, for sea charts and the treasure map. Not preloaded: only the maps use it. */
export const chart = IM_Fell_English({ weight: '400', style: ['normal', 'italic'], subsets: ['latin'], display: 'swap', preload: false, variable: '--font-fell' });
/** A quick quill hand, for the clue written on a treasure map. */
export const hand = Caveat({ weight: ['500', '700'], subsets: ['latin'], display: 'swap', preload: false, variable: '--font-caveat' });
