import { NextResponse, type NextRequest } from 'next/server';
import { csp } from './lib/csp';
import { env } from './lib/env';
import { supabaseFor } from './lib/supabase/server';

/**
 * Runs before every page: sets the content security policy with a fresh nonce and keeps the login fresh.
 * Signing in is optional (guests play in local mode), so nothing here turns anyone away: the database functions decide
 * what each caller may do.
 *
 * Next.js puts the nonce on its scripts only when a page is rendered per request: pages must be dynamic (the root layout
 * does `await connection()` or reads headers()), or their scripts are blocked in production.
 */
export async function proxy(request: NextRequest) {
  const nonce = btoa(crypto.randomUUID());
  const dev = process.env.NODE_ENV === 'development';
  const https = env.siteUrl ? env.siteUrl.startsWith('https://') : !dev;
  const policy = csp({ nonce, dev, https, supabaseUrl: env.supabaseUrl });

  const next = () => {
    const headers = new Headers(request.headers);
    headers.set('x-nonce', nonce);
    headers.set('Content-Security-Policy', policy);
    return NextResponse.next({ request: { headers } });
  };
  let response = next();

  // Only when there is a Supabase login cookie: visitors without one cost nothing.
  if (request.cookies.getAll().some((c) => c.name.startsWith('sb-'))) {
    let fresh: { name: string; value: string; options: object }[] = [], extra: Record<string, string> = {};
    const db = supabaseFor({
      getAll: () => request.cookies.getAll(),
      setAll(list, headers) {
        for (const { name, value } of list) request.cookies.set(name, value);
        fresh = list;
        extra = headers;
        response = next();
      },
    });
    try {
      // Verifies the token and refreshes it when it is about to run out; the new cookies are set below.
      await db?.auth.getClaims();
    } catch {
      // Supabase cannot be reached: the page still loads, and the game falls back to what it has.
    }
    for (const { name, value, options } of fresh) response.cookies.set(name, value, options);
    for (const [k, v] of Object.entries(extra)) response.headers.set(k, v);
  }

  response.headers.set('Content-Security-Policy', policy);
  if (https) response.headers.set('Strict-Transport-Security', 'max-age=63072000; includeSubDomains');
  response.headers.set('Cross-Origin-Opener-Policy', 'same-origin');
  return response;
}

export const config = {
  matcher: [
    {
      // Not for built files, images, game assets or prefetches: they need no policy and no login.
      source: '/((?!_next/static|_next/image|assets/|favicon.ico|icons/|manifest.webmanifest|robots.txt|sitemap.xml).*)',
      missing: [
        { type: 'header', key: 'next-router-prefetch' },
        { type: 'header', key: 'purpose', value: 'prefetch' },
      ],
    },
  ],
};
