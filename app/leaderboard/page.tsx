import type { Metadata } from 'next';
import { PageShell } from '@/components/site/PageShell';
import { LeaderboardTable } from '@/components/account/LeaderboardTable';

export const metadata: Metadata = { title: 'Leaderboard', description: 'The most feared captains of the Gilded Reach, by plunder.' };

export default function LeaderboardPage() {
  return (
    <PageShell kicker="Hall of infamy" title="Leaderboard" intro="The most feared captains of the Gilded Reach, ranked by plunder.">
      <LeaderboardTable />
    </PageShell>
  );
}
