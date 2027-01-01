/**
 * Settings from the environment. Safe in the browser, on the server and in the Vite benches.
 * Missing or unusable values mean local-only mode (the game saves in the browser): never a crash.
 */

// Next.js writes NEXT_PUBLIC_* values into the browser code when it builds, so each must be read by its full name. In the
// Vite benches there is no `process` at all.
const read = (get: () => string | undefined) => {
  try {
    const v = get()?.trim();
    return v ? v : undefined;
  } catch {
    return undefined;
  }
};
const rawUrl = read(() => process.env.NEXT_PUBLIC_SUPABASE_URL);
const rawKey = read(() => process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY);
const rawSite = read(() => process.env.SITE_URL);
const rawAnonymous = read(() => process.env.NEXT_PUBLIC_SUPABASE_ANONYMOUS);

/** Both kinds of Supabase key that skip the database rules: the new sb_secret_ ones and the older service_role tokens. */
export function skipsRules(key: string) {
  if (key.startsWith('sb_secret_')) return true;
  if (key.startsWith('sb_publishable_')) return false;
  const claims = key.split('.')[1];
  if (!claims) return false;
  try {
    const json = atob(claims.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(claims.length / 4) * 4, '='));
    return (JSON.parse(json) as { role?: unknown }).role !== 'anon';
  } catch {
    return true;
  }
}

/** An https address (or http on this computer), without a slash at the end. */
function origin(v: string | undefined) {
  if (!v) return undefined;
  try {
    const u = new URL(v);
    const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
    if (u.protocol !== 'https:' && !(local && u.protocol === 'http:')) return undefined;
    return u.origin;
  } catch {
    return undefined;
  }
}

const supabaseUrl = origin(rawUrl);
// A secret key would skip every database rule, and would be shipped to every browser. Refuse to use one.
const keyProblem = rawKey && skipsRules(rawKey);
if (keyProblem) console.error('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY holds a secret key. Use the publishable key. Running in local-only mode.');
const supabaseKey = keyProblem ? undefined : rawKey;

export const env = {
  /** The Supabase project address, e.g. https://abcd.supabase.co. Undefined in local-only mode. */
  supabaseUrl: supabaseKey ? supabaseUrl : undefined,
  /** The publishable (anon) key. Undefined in local-only mode. */
  supabaseKey: supabaseUrl ? supabaseKey : undefined,
  /** True when accounts and cloud saves are available. */
  configured: Boolean(supabaseUrl && supabaseKey),
  /**
   * Guests get an anonymous Supabase account only when this is 'true' and anonymous sign-ins are on in the project. The
   * shared project has them off, so by default guests play in local mode until they sign in.
   */
  anonymousGuests: rawAnonymous === 'true',
  /** Where people open the site (server only; never taken from the request). Undefined when not set. */
  siteUrl: origin(rawSite),
};
