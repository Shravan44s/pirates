import type { Metadata } from 'next';
import { PageShell } from '@/components/site/PageShell';
import { AccountPanel } from '@/components/account/AccountPanel';

export const metadata: Metadata = { title: 'Account', description: 'Sign in to keep your captain, ships and gold on every device.' };

export default function AccountPage() {
  return (
    <PageShell kicker="Account" title="Your captain's papers" intro="Play as a guest for as long as you like. Sign in when you want your progress on every device.">
      <AccountPanel />
    </PageShell>
  );
}
