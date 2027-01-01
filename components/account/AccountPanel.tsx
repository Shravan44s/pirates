'use client';

import Link from 'next/link';
import { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Icon } from '@/components/ui/Icon';
import { authErrorText } from './adapter';
import { useAccount } from './useAccount';

const glide = [0.22, 1, 0.36, 1] as const;

function GoogleMark() {
  // The four-colour G, drawn simply.
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3 0 5.8 1.1 7.9 3l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
      <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3 0 5.8 1.1 7.9 3l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
    </svg>
  );
}

export function AccountPanel() {
  const { ready, available, user, auth } = useAccount();
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (f: () => Promise<{ ok: boolean; error?: string }>, after?: () => void) => {
    setBusy(true);
    setError(null);
    const r = await f().catch(() => ({ ok: false, error: 'error' }));
    setBusy(false);
    if (r.ok) after?.();
    else setError(authErrorText(r.error ?? 'error'));
  };

  if (!ready) {
    return <div className="h-64 animate-pulse rounded-xl bg-white/[0.035] ring-1 ring-white/[0.08] backdrop-blur-md" />;
  }

  return (
    <div className="grid gap-5 md:grid-cols-[1.2fr_1fr]">
      <motion.section initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.7, ease: glide }} className="rounded-xl bg-white/[0.035] ring-1 ring-white/[0.08] backdrop-blur-md p-6 sm:p-8">
        {!available && (
          <>
            <Icon name="anchor" size={32} className="text-gold" />
            <h2 className="mt-4 headline text-[34px] text-parchment">Cloud saves are on their way</h2>
            <p className="mt-3 leading-relaxed text-parchment/70">
              Accounts are not switched on for this copy of the game yet. You can still play everything as a guest: your captain, ships and
              gold are saved in this browser.
            </p>
            <Link href="/play" className="btn-gold mt-7 h-12 px-8 text-sm">Play as a guest</Link>
          </>
        )}

        {available && !user && (
          <>
            <h2 className="headline text-[34px] text-parchment">Sign in to save across devices</h2>
            <p className="mt-2 leading-relaxed text-parchment/65">
              Keep one captain on your phone and your laptop. The same login works for Shift-back. The first time you sign in, the game offers to
              bring your guest progress along.
            </p>
            <button disabled={busy} onClick={() => run(() => auth!.signInWithGoogle('/account'))} className="mt-7 flex w-full items-center justify-center gap-3 rounded-md bg-parchment py-3.5 font-semibold text-ink transition hover:bg-white disabled:opacity-60">
              <GoogleMark /> Continue with Google
            </button>
            <div className="my-6 flex items-center gap-3 text-[11px] uppercase tracking-[0.2em] text-parchment/35"><span className="h-px flex-1 bg-white/10" />or<span className="h-px flex-1 bg-white/10" /></div>
            <AnimatePresence mode="wait">
              {sent ? (
                <motion.div key="sent" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="rounded-2xl bg-jewel/10 p-5 ring-1 ring-jewel/30">
                  <p className="flex items-center gap-2 font-semibold text-jewel"><Icon name="check" size={18} /> Check your inbox</p>
                  <p className="mt-1.5 text-sm text-parchment/70">We sent a sign-in link to <b className="text-parchment">{email}</b>. Open it in this browser.</p>
                  <button onClick={() => setSent(false)} className="mt-3 text-sm text-gold underline-offset-4 hover:underline">Use another address</button>
                </motion.div>
              ) : (
                <motion.form
                  key="form"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  onSubmit={(e) => {
                    e.preventDefault();
                    void run(() => auth!.signInWithEmail(email, '/account'), () => setSent(true));
                  }}
                  className="flex flex-col gap-3 sm:flex-row"
                >
                  <label className="sr-only" htmlFor="email">Email</label>
                  <input id="email" type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" className="min-w-0 flex-1 rounded-md border border-white/12 bg-black/30 px-5 py-3.5 text-parchment outline-none placeholder:text-parchment/30 focus:border-gold/60" />
                  <button disabled={busy} className="btn-ghost h-12 px-6 text-xs disabled:opacity-60">Email me a link</button>
                </motion.form>
              )}
            </AnimatePresence>
          </>
        )}

        {available && user && (
          <>
            <div className="flex items-center gap-4">
              <span className="grid h-14 w-14 place-items-center rounded-full bg-gold/15 text-gold-bright ring-1 ring-gold/40"><Icon name="user" size={26} /></span>
              <div className="min-w-0">
                <p className="engraved-label text-[10px] font-bold text-gold/85">Signed in</p>
                <p className="truncate text-lg font-semibold text-parchment">{user.email ?? 'Captain'}</p>
              </div>
            </div>
            <div className="mt-5 flex flex-wrap gap-2">
              {user.providers.map((p) => (
                <span key={p} className="rounded-full border border-gold/25 bg-gold/[0.07] px-3 py-1 text-xs capitalize text-parchment/80">{p}</span>
              ))}
            </div>
            <p className="mt-5 text-sm leading-relaxed text-parchment/65">Your progress is saved to your account and follows you to every device.</p>
            <div className="mt-7 flex flex-wrap gap-3">
              <Link href="/play" className="btn-gold px-8 py-3 text-sm">Play</Link>
              {!user.providers.includes('google') && (
                <button disabled={busy} onClick={() => run(() => auth!.linkIdentity({ provider: 'google' }, '/account'))} className="btn-ghost flex items-center gap-2 px-5 py-3 text-xs disabled:opacity-60"><GoogleMark /> Link Google</button>
              )}
              <button disabled={busy} onClick={() => run(() => auth!.signOut())} className="btn-ghost px-5 py-3 text-xs disabled:opacity-60">Sign out</button>
            </div>
          </>
        )}
        {error && <p role="alert" className="mt-5 rounded-xl bg-blood/15 px-4 py-3 text-sm text-[#ffb1a6] ring-1 ring-blood/40">{error}</p>}
      </motion.section>

      <motion.aside initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.7, ease: glide, delay: 0.1 }} className="parchment rounded-[28px] p-6 sm:p-8">
        <h3 className="font-display text-3xl text-[#2b1d0e]">Guest or captain?</h3>
        <ul className="mt-4 space-y-3 text-[14px] leading-snug text-[#3b2812]">
          <li className="flex gap-3"><Icon name="play" size={18} className="mt-0.5 shrink-0 text-[#8a2b1d]" /> Play straight away as a guest. No sign-up wall, ever.</li>
          <li className="flex gap-3"><Icon name="chest" size={18} className="mt-0.5 shrink-0 text-[#8a2b1d]" /> Guests keep progress in this browser only.</li>
          <li className="flex gap-3"><Icon name="ship" size={18} className="mt-0.5 shrink-0 text-[#8a2b1d]" /> Sign in to carry your captain, fleet and gold to any device.</li>
          <li className="flex gap-3"><Icon name="trophy" size={18} className="mt-0.5 shrink-0 text-[#8a2b1d]" /> Signed-in captains can appear on the leaderboard.</li>
        </ul>
        <p className="mt-6 text-xs text-[#5a4020]">What we store, and why: <Link href="/privacy" className="underline underline-offset-4">privacy</Link>.</p>
      </motion.aside>
    </div>
  );
}
