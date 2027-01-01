import 'server-only';
import { createServerClient, type CookieMethodsServer } from '@supabase/ssr';
import type { SupabaseClient } from '@supabase/supabase-js';
import { cookies } from 'next/headers';
import { env } from '../env';

/** Supabase for one request with the given cookie jar, or null in local-only mode. proxy.ts uses this one. */
export function supabaseFor(jar: CookieMethodsServer): SupabaseClient | null {
  if (!env.configured || !env.supabaseUrl || !env.supabaseKey) return null;
  return createServerClient(env.supabaseUrl, env.supabaseKey, {
    cookies: jar,
    // Not HttpOnly: the game in the browser uses the same session (lib/supabase/client.ts).
    cookieOptions: { secure: env.siteUrl?.startsWith('https://') ?? process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/' },
  });
}

/** For server components, server actions and route handlers (Next 16: cookies() is async). Null in local-only mode. */
export async function createClient(): Promise<SupabaseClient | null> {
  const jar = await cookies();
  return supabaseFor({
    getAll: () => jar.getAll(),
    setAll(list) {
      try {
        for (const { name, value, options } of list) jar.set(name, value, options);
      } catch {
        // Server components cannot set cookies. proxy.ts has already refreshed the session for them.
      }
    },
  });
}

/** Who is asking, from a verified token. Null when nobody is signed in or in local-only mode. */
export async function currentUser(): Promise<{ id: string; email: string; isAnonymous: boolean } | null> {
  const db = await createClient();
  if (!db) return null;
  const { data } = await db.auth.getClaims();
  if (!data) return null;
  const c = data.claims;
  return { id: c.sub, email: typeof c.email === 'string' ? c.email : '', isAnonymous: c.is_anonymous === true };
}
