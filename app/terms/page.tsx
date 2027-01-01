import type { Metadata } from 'next';
import Link from 'next/link';
import { PageShell, Prose } from '@/components/site/PageShell';

export const metadata: Metadata = { title: 'Terms', description: 'The short, plain terms for playing Pirates: The Drowned Crown.' };

export default function TermsPage() {
  return (
    <PageShell kicker="The articles" title="Terms of play" narrow intro="Short and plain. Last updated 1 January 2027.">
      <Prose>
        <h2>Playing</h2>
        <p>Pirates: The Drowned Crown is free to play in your browser. You can play as a guest without an account. We may change, pause or retire the game or any part of it.</p>
        <h2>Accounts</h2>
        <p>If you sign in (with Google or an email link) you are responsible for your account. One account per person; do not share it or use someone else&apos;s.</p>
        <h2>Fair play</h2>
        <ul>
          <li>Do not cheat, tamper with saves or the game&apos;s servers, or use bugs to gain gold, items or leaderboard places.</li>
          <li>Captain names must not be offensive, impersonate anyone, or contain personal details. We may rename or remove them.</li>
          <li>We may reset progress or remove leaderboard entries that break these rules, and close accounts that keep doing so.</li>
        </ul>
        <h2>In-game items</h2>
        <p>Gold, jewels, diamonds, ships and upgrades exist only inside the game. They have no money value and cannot be sold or exchanged.</p>
        <h2>No warranty</h2>
        <p>The game is provided as it is. We do our best to keep it running and your progress safe, but cannot promise it will always be available or free of bugs. Guest progress lives in your browser and is lost if you clear its data.</p>
        <h2>Privacy</h2>
        <p>What we store and why is explained in the <Link href="/privacy">privacy notice</Link>.</p>
      </Prose>
    </PageShell>
  );
}
