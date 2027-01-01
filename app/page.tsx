import Link from 'next/link';
import { Hero } from '@/components/site/Hero';
import { Nav } from '@/components/site/Nav';
import { Footer } from '@/components/site/Footer';
import { Reveal } from '@/components/site/Reveal';
import { DigArt, FightArt, SailArt, UpgradeArt } from '@/components/site/FeatureArt';
import { ReachMap } from '@/components/site/ReachMap';
import { SHIPS, UPGRADES } from '@game/story/data';

const PILLARS = [
  {
    key: 'sail',
    kicker: 'Sail',
    title: 'Read the wind',
    body: 'Set three sail levels, ride the swell and chart a course with a single tap on the map. Day turns to night, fog rolls in, storms break over a living sea.',
    facts: ['Wind and momentum', 'Day, night and four kinds of weather', 'Tap the chart to set a course'],
    Art: SailArt,
    tint: 'from-[#0f3a46] to-[#0a1a22]',
  },
  {
    key: 'fight',
    kicker: 'Fight',
    title: 'Give them a broadside',
    body: 'Fire port and starboard guns, switch to chain, grape or fire shot, and board a beaten ship for her cargo. Ashore, duel the Armada with cutlass, flintlock and powder bombs.',
    facts: ['Round, chain, grape and fire shot', 'Masts fall, fires spread', 'Block, riposte and dodge on land'],
    Art: FightArt,
    tint: 'from-[#4a1d18] to-[#140b0c]',
  },
  {
    key: 'dig',
    kicker: 'Dig',
    title: 'Where X marks nothing',
    body: 'Follow torn maps, landmarks and a cursed compass that warms near buried gold. Hold to dig, haul the chest back to your ship, and pray the navy has not seen you.',
    facts: ['Map clues and landmarks', 'A compass that burns near treasure', 'Carry it home, or lose it'],
    Art: DigArt,
    tint: 'from-[#4d3a16] to-[#15100a]',
  },
  {
    key: 'upgrade',
    kicker: 'Upgrade',
    title: "From sloop to Man-o'-War",
    body: `Spend gold, jewels and diamonds on ${Object.keys(SHIPS).length} ships and ${Object.keys(UPGRADES).length} upgrade tracks. Copper-sheathe your hull, ship master gunners, and become the terror of the Reach.`,
    facts: Object.values(SHIPS).map((s) => s.name),
    Art: UpgradeArt,
    tint: 'from-[#1d2a4a] to-[#0a0e18]',
  },
];

export default function Home() {
  return (
    <main className="relative overflow-x-clip bg-ink">
      <Nav />
      <Hero />

      {/* premise */}
      <section className="relative px-6 pb-10 pt-16 sm:px-10 sm:pt-24">
        <Reveal className="mx-auto max-w-3xl text-center">
          <p className="engraved-label text-xs text-gold/80">Act I · Marooned</p>
          <p className="mt-6 font-engraved text-[1.45rem] leading-snug text-parchment sm:text-[2rem]">
            Admiral Hale&apos;s Iron Armada has come for the islands and their gold. You have a leaky sloop, three loyal hands and
            one torn piece of a map.
          </p>
          <div className="rule-diamond mx-auto mt-10 max-w-xs">
            <svg width="10" height="10" viewBox="0 0 10 10"><path d="M5 0 L10 5 L5 10 L0 5 Z" fill="currentColor" /></svg>
          </div>
        </Reveal>
      </section>

      {/* the four pillars */}
      <section className="relative mx-auto flex max-w-7xl flex-col gap-24 px-6 py-16 sm:gap-32 sm:px-10 sm:py-24">
        {PILLARS.map((p, i) => (
          <article key={p.key} className={`grid items-center gap-10 md:grid-cols-2 md:gap-16 ${i % 2 ? 'md:[&>*:first-child]:order-2' : ''}`}>
            <Reveal>
              <div className={`grain relative aspect-[5/4] overflow-hidden rounded-[32px] bg-gradient-to-br ${p.tint} ring-1 ring-gold/15`}>
                <div className="absolute inset-0" style={{ background: 'radial-gradient(60% 55% at 50% 55%, rgba(232,182,76,.16), transparent 70%)' }} />
                <div className="absolute inset-[12%]"><p.Art /></div>
                <span className="absolute left-6 top-5 font-display text-6xl text-gold/15 sm:text-7xl">{String(i + 1).padStart(2, '0')}</span>
              </div>
            </Reveal>
            <Reveal delay={0.12}>
              <p className="engraved-label text-xs font-semibold text-gold">{p.kicker}</p>
              <h2 className="mt-3 font-display text-5xl leading-[0.95] text-parchment sm:text-6xl">{p.title}</h2>
              <p className="mt-6 max-w-lg text-base leading-relaxed text-parchment/75 sm:text-lg">{p.body}</p>
              <ul className="mt-7 flex flex-wrap gap-2">
                {p.facts.map((f) => (
                  <li key={f} className="rounded-full border border-gold/20 bg-gold/[0.06] px-3.5 py-1.5 text-xs text-parchment/80">{f}</li>
                ))}
              </ul>
            </Reveal>
          </article>
        ))}
      </section>

      {/* the chart */}
      <section className="relative px-4 py-16 sm:px-10 sm:py-24">
        <Reveal className="mx-auto max-w-3xl text-center">
          <p className="engraved-label text-xs text-gold/80">The world</p>
          <h2 className="mt-3 font-display text-5xl text-parchment sm:text-6xl">Eight islands. One crown.</h2>
          <p className="mx-auto mt-5 max-w-xl text-parchment/70">
            From the white sands of Gull&apos;s Rest to the cliffs inside Storm&apos;s Eye, every island hides a hoard, a fort or a trap.
          </p>
        </Reveal>
        <Reveal className="mx-auto mt-12 max-w-6xl" delay={0.1}>
          <ReachMap />
        </Reveal>
      </section>

      {/* closing call */}
      <section className="relative overflow-hidden px-6 py-24 text-center sm:py-32">
        <div className="pointer-events-none absolute inset-0" style={{ background: 'radial-gradient(50% 60% at 50% 100%, rgba(232,140,60,.25), transparent 70%)' }} />
        <Reveal className="relative mx-auto max-w-2xl">
          <img src="/emblem.svg" alt="" width={120} height={120} className="mx-auto h-28 w-28 drop-shadow-[0_10px_40px_rgba(232,182,76,.3)]" />
          <h2 className="mt-8 font-display text-5xl text-gilt sm:text-7xl">The tide waits for no one</h2>
          <p className="mx-auto mt-5 max-w-md text-parchment/70">Play as a guest right now. Sign in later and your captain, ships and gold come with you.</p>
          <div className="mt-10 flex flex-col items-center justify-center gap-4 sm:flex-row">
            <Link href="/play" className="btn-gold px-12 py-4 text-lg">Set sail</Link>
            <Link href="/guide" className="btn-ghost px-6 py-3 text-xs">How to play</Link>
          </div>
        </Reveal>
      </section>
      <Footer />
    </main>
  );
}
