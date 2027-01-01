import type { Metadata } from 'next';
import Link from 'next/link';
import { PageShell } from '@/components/site/PageShell';
import { Controls } from '@/components/guide/Controls';
import { Reveal } from '@/components/site/Reveal';
import { Icon } from '@/components/ui/Icon';

export const metadata: Metadata = { title: 'How to play', description: 'Controls for keyboard and mouse, gamepad and touch, and tips for new captains.' };

const TIPS = [
  { icon: 'wind', title: 'Sail with the wind', body: 'Wind over your stern quarter is fastest. Head straight into it and you will barely move.' },
  { icon: 'cannon', title: 'Broadsides, not bows', body: 'Your guns fire sideways. Turn to bring one side to bear, fire, then turn to use the other while the first reloads.' },
  { icon: 'chest', title: 'Treasure is heavy', body: 'Carrying a chest slows you and keeps your hands full. Clear the path back to the boat first.' },
  { icon: 'map', title: 'Tap the chart', body: 'Open the map and tap the sea to set a course. Tap an island for its dangers and harbours.' },
];

export default function GuidePage() {
  return (
    <PageShell kicker="How to play" title="The captain's handbook" intro="Pirates plays with a keyboard and mouse, a gamepad, or your thumbs. Pick yours.">
      <Reveal>
        <div className="glass rounded-[28px] p-5 sm:p-8">
          <Controls />
        </div>
      </Reveal>
      <div className="mt-12 grid gap-4 sm:grid-cols-2">
        {TIPS.map((t, i) => (
          <Reveal key={t.title} delay={i * 0.06}>
            <div className="glass flex h-full gap-4 rounded-[22px] p-5">
              <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-gold/10 text-gold-bright ring-1 ring-gold/30"><Icon name={t.icon} size={22} /></span>
              <div>
                <h3 className="font-engraved text-lg font-bold text-parchment">{t.title}</h3>
                <p className="mt-1 text-sm leading-relaxed text-parchment/65">{t.body}</p>
              </div>
            </div>
          </Reveal>
        ))}
      </div>
      <Reveal className="mt-12">
        <div className="parchment rounded-[28px] p-6 sm:p-8">
          <h2 className="font-display text-3xl text-[#2b1d0e]">Full screen on phones</h2>
          <ul className="mt-3 space-y-2 text-[14.5px] text-[#3b2812]">
            <li><b>Android:</b> tap anywhere in the game and it goes full screen and turns to landscape. The full screen button sits top right.</li>
            <li><b>iPhone and iPad:</b> Safari cannot make a page full screen. Tap <b>Share</b>, then <b>Add to Home Screen</b>, and open Pirates from its icon.</li>
            <li><b>Held upright?</b> The game turns itself on its side so it always fills the screen.</li>
          </ul>
          <Link href="/play" className="mt-6 inline-flex rounded-full bg-[#2b1d0e] px-7 py-3 font-engraved text-sm font-bold tracking-[0.14em] text-gold-bright">PLAY NOW</Link>
        </div>
      </Reveal>
    </PageShell>
  );
}
