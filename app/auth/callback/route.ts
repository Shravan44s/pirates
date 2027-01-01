import { NextResponse, type NextRequest } from 'next/server';
import type { EmailOtpType } from '@supabase/supabase-js';
import { env } from '@/lib/env';
import { safeReturnPath } from '@/lib/return-path';
import { createClient } from '@/lib/supabase/server';

const OTP_TYPES: EmailOtpType[] = ['magiclink', 'email', 'signup', 'email_change', 'invite'];

/**
 * Google and the email links come back here. `code` is the usual (PKCE) way and only works in the browser that asked;
 * `token_hash` + `type` is for email templates that link here directly, which also works on another device.
 * The session cookies are set on the response; then the player goes to a fixed page of this site.
 */
export async function GET(request: NextRequest) {
  const q = request.nextUrl.searchParams;
  // SITE_URL, not the request's Host header, decides where people go. Without it (local development) the request's own
  // origin is the only choice.
  const site = env.siteUrl ?? request.nextUrl.origin;
  const next = safeReturnPath(q.get('next'));
  const go = (path: string) => NextResponse.redirect(new URL(path, site), { headers: { 'Cache-Control': 'no-store' } });

  const db = await createClient();
  if (!db) return go(next);
  const code = q.get('code'), tokenHash = q.get('token_hash'), type = q.get('type') as EmailOtpType | null;
  let ok = false;
  try {
    if (code) ok = !(await db.auth.exchangeCodeForSession(code)).error;
    else if (tokenHash && type && OTP_TYPES.includes(type)) ok = !(await db.auth.verifyOtp({ token_hash: tokenHash, type })).error;
  } catch {
    ok = false;
  }
  return go(ok ? next : `${next}?auth=failed`);
}
