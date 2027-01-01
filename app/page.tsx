import Link from 'next/link';
import { Hero } from '@/components/site/Hero';
import { Nav } from '@/components/site/Nav';
import { Footer } from '@/components/site/Footer';
import { Panel, Rise } from '@/components/site/Panel';
import { Characters } from '@/components/site/Characters';
import { PlayTogether, Progression } from '@/components/site/Progression';
import { HowToPlay, MapCard, ShipPicker } from '@/components/site/Sections';
import { CineMedia, Grade } from '@/components/site/CineMedia';
import { ReachMap } from '@/components/site/ReachMap';
import { Icon } from '@/components/ui/Icon';
import { STORY } from '@game/game/operations';
import { ISLANDS } from '@game/story/data';

const ic = (name: string) => <Icon name={name} size={18} />;

const ACTS = [
  { act: 'Act I', title: 'Marooned', body: 'Learn to sail, fight and dig. Find your first gold and a crew.' },
  { act: 'Act II', title: 'War for the Reach', body: 'Raid silver convoys, break blockades and storm Fort Sovereign.' },
  { act: 'Act III', title: 'The Drowned Crown', body: 'Storm season. One last battle, one last dig, in the eye of the hurricane.' },
];

export default function Home() {
  return (
    <main className="relative overflow-x-clip bg-ink">
      <Nav />
      <Hero missions={STORY.length} />
      <HowToPlay />

      <Panel
        id="story"
        n="01"
        kicker="The story"
        kind="story"
        img={['/media/port.jpg']}
        title={<>The Armada wants the gold. <span className="text-gilt">You want the Crown.</span></>}
        body={
          <>
            <p>
              The Gilded Reach is a chain of islands where the old pirate kings buried their hoards. Admiral Edric Hale and his Iron Armada have
              come to take it all. You are a marooned quartermaster with a leaky sloop, three loyal hands and a torn piece of a map to the
              greatest hoard of all: the Drowned Crown.
            </p>
          </>
        }
        aside={
          <ol className="grid gap-px overflow-hidden rounded-lg bg-white/10 md:w-[380px]">
            {ACTS.map((a) => (
              <li key={a.act} className="bg-black/55 p-5 backdrop-blur-md">
                <p className="engraved-label text-[11px] text-gold-bright">{a.act}</p>
                <p className="headline mt-1 text-[28px] text-parchment">{a.title}</p>
                <p className="mt-1 text-[13.5px] leading-snug text-parchment/70">{a.body}</p>
              </li>
            ))}
          </ol>
        }
      />

      <Panel
        id="sea"
        n="02"
        kicker="Sea battles"
        kind="sea"
        img="/media/sea.jpg"
        video="/media/sea.webm"
        align="right"
        title="Broadsides at full sail"
        body="Raise the sails and your ship flies. Swing her side-on to the enemy and fire every gun on that side. Chain shot shreds sails, grape clears decks, fire shot burns them. Beat a ship, then board her for the cargo."
        facts={[{ icon: ic('cannon'), label: 'Four kinds of shot' }, { icon: ic('fire'), label: 'Masts fall, fires spread' }, { icon: ic('swords'), label: 'Board and plunder' }, { icon: ic('wind'), label: 'Wind, storms, day and night' }]}
      />

      <Panel
        id="land"
        n="03"
        kicker="Land fights"
        kind="land"
        img="/media/land.jpg"
        video="/media/land.webm"
        title="Row ashore. Draw steel."
        body="Every island has a camp of Armada marines or rival cutthroats guarding the gold. Cut through them with cutlass combos, block and dodge, shoot the flintlock and reload under fire, and throw powder bombs into the crowd."
        facts={[{ icon: ic('cutlass'), label: 'Cutlass combos' }, { icon: ic('pistol'), label: 'Flintlock and reload' }, { icon: ic('bomb'), label: 'Powder bombs' }, { icon: ic('block'), label: 'Block and dodge' }]}
      />

      <Panel
        id="treasure"
        n="04"
        kicker="Treasure hunts"
        kind="treasure"
        img="/media/treasure.jpg"
        video="/media/treasure.webm"
        align="right"
        tall
        title="X never marks the spot"
        body="Every map shows an island, its landmarks and a circle the chest is buried in. Read the clue, walk the circle and watch the gauge: it burns hotter as you close in. Hold to dig, then carry the chest back to your ship."
        facts={[{ icon: ic('map'), label: 'Maps and clues' }, { icon: ic('target'), label: 'Hot or cold' }, { icon: ic('shovel'), label: 'Dig it up' }, { icon: ic('chest'), label: 'Carry it home' }]}
        aside={<MapCard />}
      />

      <Panel
        id="ship"
        n="05"
        kicker="Your ship"
        kind="ship"
        img={['/media/ship.jpg', '/media/hero.jpg']}
        position="50% 60%"
        title={<>From leaky sloop to <span className="text-gilt">Man-o&apos;-War</span></>}
        body="Every chest you dig and every ship you sink pays for something. Buy bigger ships, plate the hull, fit faster sails and heavier guns, hire more crew, and sharpen your own blade and pistols."
        aside={<ShipPicker />}
      />

      <Progression />

      <Characters />

      {/* the Reach */}
      <section id="reach" className="relative bg-ink px-5 py-24 sm:px-10 sm:py-32 lg:px-16">
        <div className="mx-auto grid max-w-[1500px] items-center gap-12 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)]">
          <Rise>
            <p className="engraved-label flex items-center gap-3 text-[13px] text-gold-bright"><span className="num text-parchment/50">07</span><span className="h-px w-8 bg-gold/70" />The Reach</p>
            <h2 className="headline mt-4 text-[clamp(3rem,8vw,6.5rem)] text-parchment">Eight islands. One crown.</h2>
            <ul className="mt-8 divide-y divide-white/[0.07] border-y border-white/[0.07]">
              {ISLANDS.map((i) => (
                <li key={i.id} className="flex items-center justify-between gap-4 py-2.5">
                  <span>
                    <span className="engraved-label text-[14px] text-parchment">{i.name}</span>
                    <span className="ml-3 text-[13px] text-parchment/55 max-sm:hidden">{i.blurb}</span>
                  </span>
                  <span className="flex shrink-0 gap-1" aria-label={`Danger ${i.danger} of 5`}>
                    {Array.from({ length: 5 }, (_, k) => <span key={k} className={`h-1.5 w-3.5 rounded-full ${k < i.danger ? 'bg-coral' : 'bg-white/12'}`} />)}
                  </span>
                </li>
              ))}
            </ul>
          </Rise>
          <Rise delay={0.12}><ReachMap /></Rise>
        </div>
      </section>

      <PlayTogether />

      {/* closing call */}
      <section className="relative flex min-h-[80svh] items-center overflow-hidden">
        <CineMedia kind="hero" img={['/media/sea.jpg', '/media/hero.jpg']} position="50% 50%" />
        <div className="pointer-events-none absolute inset-0" style={{ background: 'linear-gradient(180deg, #07090c 0%, rgba(7,9,12,.55) 35%, rgba(7,9,12,.7) 100%)' }} />
        <Grade />
        <Rise className="relative mx-auto max-w-3xl px-5 text-center">
          <h2 className="headline text-[clamp(3.2rem,10vw,8rem)] text-parchment">The tide waits <span className="text-gilt">for no one</span></h2>
          <p className="mx-auto mt-5 max-w-md text-[16px] text-parchment/75">Play as a guest right now. Sign in later and your captain, ships and gold come with you.</p>
          <div className="mt-9 flex flex-col items-center justify-center gap-4 sm:flex-row">
            <Link href="/play" className="btn-gold h-16 px-10 text-[18px]">Play free in your browser</Link>
            <Link href="/guide" className="btn-ghost h-12 px-6 text-[13px]">How to play</Link>
          </div>
          <p className="mt-4 text-[13px] text-parchment/55">Works on phone and laptop. No download.</p>
        </Rise>
      </section>
      <Footer />
    </main>
  );
}
