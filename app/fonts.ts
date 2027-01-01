import { Cinzel, Manrope, Pirata_One } from 'next/font/google';

/** The title face: a weathered blackletter for the game's name and big moments. */
export const display = Pirata_One({ weight: '400', subsets: ['latin'], display: 'swap', variable: '--font-pirata' });
/** Engraved capitals for headings, menu titles and labels. */
export const engraved = Cinzel({ subsets: ['latin'], display: 'swap', variable: '--font-cinzel' });
/** The clean face for reading and numbers. */
export const ui = Manrope({ subsets: ['latin'], display: 'swap', variable: '--font-manrope' });
