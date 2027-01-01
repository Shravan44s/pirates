import type { Metadata } from 'next';
import { PageShell, Prose } from '@/components/site/PageShell';

export const metadata: Metadata = { title: 'Privacy', description: 'What Pirates: The Drowned Crown stores about you, and why.' };

export default function PrivacyPage() {
  return (
    <PageShell kicker="Honest and short" title="Privacy" narrow intro="What we keep, why, and how to get rid of it. Last updated 1 January 2027.">
      <Prose>
        <h2>Playing as a guest</h2>
        <p>Guests have no account. Your save (captain, ships, gold, settings) is kept in your browser&apos;s local storage on your device. Nothing about a guest is sent to our servers except what any web server sees (see below).</p>
        <h2>Signing in</h2>
        <p>If you sign in with Google or an email link, we store:</p>
        <ul>
          <li>your email address and an account id, to sign you in (Google tells us your email; we do not get your Google password or contacts);</li>
          <li>your game save and purchases inside the game, so your progress follows you between devices;</li>
          <li>your captain name and scores, which appear on the public leaderboard.</li>
        </ul>
        <p>Accounts are run on Supabase. The same login also works for the game Shift-back, made by the same developer.</p>
        <h2>On this device</h2>
        <p>We use local storage for your settings and guest save, and a sign-in cookie when you are signed in. We do not use advertising or tracking cookies and we do not sell data.</p>
        <h2>Server logs</h2>
        <p>Like any website, the hosting service briefly logs technical details of requests (such as IP address and browser type) to keep the site secure and working.</p>
        <h2>Your choices</h2>
        <ul>
          <li>Clear your browser&apos;s site data to delete a guest save.</li>
          <li>Sign out at any time on the account page.</li>
          <li>To delete your account and everything in it, contact us through the address listed with the game and we will do it.</li>
        </ul>
      </Prose>
    </PageShell>
  );
}
