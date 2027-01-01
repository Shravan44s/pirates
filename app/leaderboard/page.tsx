import type { Metadata } from 'next';
import { PageShell } from '@/components/site/PageShell';
import { LeaderboardTable } from '@/components/account/LeaderboardTable';

export const metadata: Metadata = { title: 'Leaderboard', description: 'The most feared captains of the Gilded Reach, by plunder.' };

export default function LeaderboardPage() {
  return (
    <PageShell img={['/media/sea.jpg']} kind="sea" kicker="Leaderboard" title={<>Hall of <span className="text-gilt">infamy</span></>} intro="The most feared captains of the Gilded Reach, ranked by plunder.">
      <LeaderboardTable />
    </PageShell>
  );
}
