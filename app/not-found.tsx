import Link from 'next/link';
import { Nav } from '@/components/site/Nav';

export default function NotFound() {
  return (
    <main className="relative grid min-h-dvh place-items-center overflow-hidden bg-ink px-6 text-center">
      <Nav />
      <div className="pointer-events-none absolute inset-0" style={{ background: 'radial-gradient(60% 50% at 50% 60%, rgba(15,76,92,.45), transparent 70%)' }} />
      <div className="pointer-events-none absolute inset-0 opacity-50 mix-blend-overlay" style={{ backgroundImage: 'var(--grain)' }} />
      <div className="relative">
        <p className="font-display text-[clamp(6rem,24vw,13rem)] leading-none text-gilt opacity-90">404</p>
        <h1 className="mt-2 font-engraved text-2xl font-bold text-parchment sm:text-3xl">Off the edge of the map</h1>
        <p className="mx-auto mt-3 max-w-md text-parchment/65">Here be sea serpents, and no page. The chart you followed leads nowhere.</p>
        <div className="mt-9 flex flex-col items-center justify-center gap-3 sm:flex-row">
          <Link href="/" className="btn-gold px-8 py-3.5 text-sm">Back to port</Link>
          <Link href="/play" className="btn-ghost px-6 py-3.5 text-xs">Set sail</Link>
        </div>
      </div>
    </main>
  );
}
