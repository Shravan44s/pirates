/**
 * Room codes: 6 characters a friend can read out loud or type on a phone. No 0/O, 1/I/L or other look-alikes, so a
 * code read off a screen is never mistyped. 31^6 is about 900 million codes: a clash between live rooms is negligible.
 */

export const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const CODE_LENGTH = 6;

/** A fresh random room code. `random` returns [0, 1) (crypto-backed by default). */
export function makeRoomCode(random: () => number = cryptoRandom): string {
  let s = '';
  for (let i = 0; i < CODE_LENGTH; i++) s += CODE_ALPHABET[Math.floor(random() * CODE_ALPHABET.length) % CODE_ALPHABET.length];
  return s;
}

/**
 * Cleans what a person typed: upper case, spaces, dashes and dots dropped. Returns the code, or null unless it is a
 * valid one (look-alikes such as O, 0, I, 1 and L never appear in a code, so typing one is an error, not a guess).
 */
export function normaliseRoomCode(input: string): string | null {
  const s = input.toUpperCase().replace(/[\s\-_.]/g, '');
  if (s.length !== CODE_LENGTH) return null;
  for (const ch of s) if (!CODE_ALPHABET.includes(ch)) return null;
  return s;
}

/** True for a well-formed code. */
export const isRoomCode = (s: string) => normaliseRoomCode(s) === s;

/** The Supabase Realtime channel for a room. */
export const roomChannel = (code: string) => `pirates-room-${code}`;

/** The invite link for a room, on this site. */
export function inviteLink(code: string, origin = typeof location !== 'undefined' ? location.origin : '') {
  return `${origin}/play?room=${code}`;
}

function cryptoRandom() {
  const c = globalThis.crypto;
  if (c?.getRandomValues) {
    const a = new Uint32Array(1);
    c.getRandomValues(a);
    return a[0] / 4294967296;
  }
  return Math.random();
}
