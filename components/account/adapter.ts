/**
 * The interface's only door to the backend's lib/auth.ts and lib/leaderboard.ts. Both load lazily, so the Supabase client
 * never weighs down the landing page or the game's first paint, and the UI degrades to a friendly local-only state when
 * accounts are not configured (authAvailable() is false, getLeaderboard returns []).
 */
import type { AuthUser, ReturnPath } from '@/lib/auth';
import type { LeaderboardRow } from '@/lib/leaderboard';

export type AccountUser = AuthUser;
export type { LeaderboardRow, ReturnPath };

export type AuthModule = typeof import('@/lib/auth');

let authP: Promise<AuthModule | null> | null = null;
/** lib/auth, or null if it failed to load. */
export const getAuth = () => (authP ??= import('@/lib/auth').catch(() => null));

/** Accounts are switched on (Supabase settings present). Tolerates authAvailable being a flag or a function. */
export const isAvailable = (m: AuthModule) => {
  const a = m.authAvailable as unknown;
  return typeof a === 'function' ? Boolean((a as () => boolean)()) : Boolean(a);
};

/** Top captains; [] in local-only mode or when the backend cannot be reached. */
export async function loadLeaderboard(limit = 20): Promise<LeaderboardRow[]> {
  try {
    const m = await import('@/lib/leaderboard');
    return await m.getLeaderboard(limit);
  } catch {
    return [];
  }
}

/** Human words for the error codes lib/auth returns. */
export function authErrorText(code: string) {
  switch (code) {
    case 'local-only': return 'Cloud saves are not switched on here yet. Your progress is kept on this device.';
    case 'email': return 'That email address does not look right.';
    case 'identity_already_exists': return 'That Google account already has its own login. Sign out, then sign in with it.';
    case 'over_email_send_rate_limit': return 'Too many emails just now. Wait a minute and try again.';
    default: return 'Something went wrong. Please try again.';
  }
}
