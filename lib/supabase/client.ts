/**
 * Supabase in the browser. The game talks to it directly: the publishable key only allows what the database functions
 * allow, and every Pirates read and write is one of those functions (public.pirates_*).
 */
import { createBrowserClient } from '@supabase/ssr';
import type { SupabaseClient } from '@supabase/supabase-js';
import { env } from '../env';

let client: SupabaseClient | null = null;

/** The one browser client, or null in local-only mode (no Supabase settings) and on the server. */
export function getBrowserClient(): SupabaseClient | null {
  if (!env.configured || !env.supabaseUrl || !env.supabaseKey || typeof window === 'undefined') return null;
  // The session lives in cookies so proxy.ts can keep it fresh and server code can read it.
  client ??= createBrowserClient(env.supabaseUrl, env.supabaseKey, {
    cookieOptions: { sameSite: 'lax', secure: window.location.protocol === 'https:', path: '/' },
  });
  return client;
}
