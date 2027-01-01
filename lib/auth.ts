/**
 * Signing in, for the interface (browser only). Accounts are shared with Shift-back: the same Google or email login opens
 * both games. Every function is safe in local-only mode, where it answers { ok: false, error: 'local-only' }.
 *
 * Guests play in local mode (anonymous sign-ins are off in the shared project). When a guest signs in, cloud.ts offers to
 * bring their browser progress into the account once (cloud.importGuest()).
 */
import type { Session, User } from '@supabase/supabase-js';
import { env } from './env';
import type { ReturnPath } from './return-path';
import { getBrowserClient } from './supabase/client';

export interface AuthUser {
  id: string;
  email: string | null;
  /** True for an anonymous Supabase account (only when NEXT_PUBLIC_SUPABASE_ANONYMOUS=true). */
  isAnonymous: boolean;
  /** Sign-in methods linked to the account, e.g. ['google'] or ['email']. */
  providers: string[];
}
export type AuthResult = { ok: true } | { ok: false; error: string };
export type AuthEvent = 'signed-in' | 'signed-out' | 'updated';

export { RETURN_PATHS, type ReturnPath } from './return-path';

const LOCAL: AuthResult = { ok: false, error: 'local-only' };
const fail = (e: { message?: string; code?: string } | null): AuthResult => (e ? { ok: false, error: e.code ?? e.message ?? 'error' } : { ok: true });

/** Where Google and the email link send the player back to. The site address comes from the page itself. */
const callback = (next: ReturnPath) => `${window.location.origin}/auth/callback?next=${encodeURIComponent(next)}`;

const toUser = (u: User): AuthUser => ({
  id: u.id,
  email: u.email ?? null,
  isAnonymous: u.is_anonymous === true,
  providers: (u.identities ?? []).map((i) => i.provider),
});

/** True when accounts are available at all (Supabase settings present). */
export const authAvailable = () => env.configured;

/** An anonymous account. Off unless NEXT_PUBLIC_SUPABASE_ANONYMOUS=true and the project allows anonymous sign-ins. */
export async function signInAnonymously(): Promise<AuthResult> {
  const db = getBrowserClient();
  if (!db || !env.anonymousGuests) return { ok: false, error: db ? 'anonymous-off' : 'local-only' };
  return fail((await db.auth.signInAnonymously()).error);
}

/** Leaves for Google's sign-in page; comes back through /auth/callback. */
export async function signInWithGoogle(next: ReturnPath = '/play'): Promise<AuthResult> {
  const db = getBrowserClient();
  if (!db) return LOCAL;
  return fail((await db.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: callback(next) } })).error);
}

/** Emails a sign-in link. Open it in the same browser (the link carries a code that needs this browser's cookie). */
export async function signInWithEmail(email: string, next: ReturnPath = '/play'): Promise<AuthResult> {
  const db = getBrowserClient();
  if (!db) return LOCAL;
  const address = email.trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address) || address.length > 254) return { ok: false, error: 'email' };
  return fail((await db.auth.signInWithOtp({ email: address, options: { emailRedirectTo: callback(next), shouldCreateUser: true } })).error);
}

/**
 * Adds Google or an email address to the signed-in account, keeping the same user id (and so everything in it). For an
 * anonymous account this makes it permanent. Google linking needs "manual linking" on in the project; if that Google
 * account already has its own login, Supabase refuses ('identity_already_exists'): sign in with it instead.
 */
export async function linkIdentity(method: { provider: 'google' } | { email: string }, next: ReturnPath = '/play'): Promise<AuthResult> {
  const db = getBrowserClient();
  if (!db) return LOCAL;
  if ('provider' in method) return fail((await db.auth.linkIdentity({ provider: 'google', options: { redirectTo: callback(next) } })).error);
  const address = method.email.trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) return { ok: false, error: 'email' };
  return fail((await db.auth.updateUser({ email: address }, { emailRedirectTo: callback(next) })).error);
}

/** Signs out on this device. The game carries on in local mode. */
export async function signOut(): Promise<AuthResult> {
  const db = getBrowserClient();
  if (!db) return LOCAL;
  return fail((await db.auth.signOut({ scope: 'local' })).error);
}

/** The signed-in player, checked with Supabase. Null when nobody is signed in or in local-only mode. */
export async function getUser(): Promise<AuthUser | null> {
  const db = getBrowserClient();
  if (!db) return null;
  const { data } = await db.auth.getUser();
  return data.user ? toUser(data.user) : null;
}

/** Calls `fn` whenever the player signs in, out, or the account changes. Returns a function that stops it. */
export function onAuthChange(fn: (event: AuthEvent, user: AuthUser | null) => void): () => void {
  const db = getBrowserClient();
  if (!db) return () => {};
  const { data } = db.auth.onAuthStateChange((event, session: Session | null) => {
    const user = session?.user ? toUser(session.user) : null;
    if (event === 'SIGNED_OUT') fn('signed-out', null);
    else if (event === 'SIGNED_IN' || event === 'INITIAL_SESSION') fn(user ? 'signed-in' : 'signed-out', user);
    else if (event === 'USER_UPDATED') fn('updated', user);
  });
  return () => data.subscription.unsubscribe();
}
