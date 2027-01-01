import type { Metadata } from 'next';
import Link from 'next/link';
import { PageShell } from '@/components/site/PageShell';
import { ControlsGuide } from '@/components/guide/Controls';
import { Rise } from '@/components/site/Panel';
import { Icon } from '@/components/ui/Icon';

export const metadata: Metadata = { title: 'How to play', description: 'Controls for keyboard and mouse, gamepad and touch: sailing, fighting, shooting, reloading and digging for treasure.' };

const TIPS = [
  { icon: 'wind', title: 'Sails are speed', body: 'Three sail levels. Full sails to chase or run, half sails to turn tight in a fight.' },
  { icon: 'cannon', title: 'Side-on to shoot', body: 'Guns fire from the sides. Fire one side, turn, and fire the other while the first reloads.' },
  { icon: 'reload', title: 'Reload in cover', body: 'The flintlock holds one shot. Fire, step back behind your blade, and reload.' },
  { icon: 'target', title: 'Hot or cold', body: 'Inside the map’s circle the gauge burns hotter as you near the chest. Dig where it is hottest.' },
];

export default function GuidePage() {
  return (
    <PageShell kicker="How to play" title={<>The captain&apos;s <span className="text-gilt">handbook</span></>} img={['/media/land.jpg', '/media/sea.jpg']} kind="land" intro="Keyboard and mouse, a gamepad, or your thumbs. Pick yours below and see exactly what to press at sea, on land, in a fight and when you dig.">
      <ControlsGuide />

      <div className="mt-24 grid gap-px overflow-hidden rounded-xl bg-white/[0.08] sm:grid-cols-2 lg:grid-cols-4">
        {TIPS.map((t, i) => (
          <Rise key={t.title} delay={i * 0.06} className="bg-ink p-6">
            <span className="text-gold-bright"><Icon name={t.icon} size={26} /></span>
            <h3 className="engraved-label mt-4 text-[15px] text-parchment">{t.title}</h3>
            <p className="mt-1.5 text-[14px] leading-relaxed text-parchment/65">{t.body}</p>
          </Rise>
        ))}
      </div>

      <Rise className="mt-16">
        <div className="grid gap-6 rounded-xl bg-white/[0.03] p-6 ring-1 ring-white/[0.08] sm:p-10 md:grid-cols-[1fr_auto] md:items-center">
          <div>
            <h2 className="headline text-[36px] text-parchment">Full screen on phones</h2>
            <ul className="mt-3 space-y-2 text-[14.5px] leading-relaxed text-parchment/75">
              <li><b className="text-parchment">Android:</b> tap anywhere in the game and it goes full screen. The full screen button sits top right.</li>
              <li><b className="text-parchment">iPhone and iPad:</b> tap <b>Share</b>, then <b>Add to Home Screen</b>, and open Pirates from its icon.</li>
              <li><b className="text-parchment">Held upright?</b> The game turns itself on its side so it always fills the screen.</li>
            </ul>
          </div>
          <Link href="/play" className="btn-gold h-14 px-9 text-[16px]">Play free</Link>
        </div>
      </Rise>
    </PageShell>
  );
}
