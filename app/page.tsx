import Link from 'next/link';

export default function Home() {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-8 p-8 text-center">
      <h1 className="font-display text-5xl tracking-wide text-gold sm:text-7xl">The Drowned Crown</h1>
      <p className="max-w-xl text-lg opacity-80">Sail the Gilded Reach, break the Iron Armada and dig up the greatest treasure of all.</p>
      <Link href="/play" className="rounded-full bg-gold px-10 py-4 text-xl font-semibold text-ink transition hover:scale-105">
        Set sail
      </Link>
    </main>
  );
}
