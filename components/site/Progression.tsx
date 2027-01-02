import Link from 'next/link';
import { ACTS, ISLANDS, RANKS } from '@game/story/data';
import { Icon } from '@/components/ui/Icon';
import { CineMedia, Grade } from './CineMedia';
import { Rise } from './Panel';

const islandName = (id: string) => ISLANDS.find((i) => i.id === id)?.name ?? id;
/** Ranks worth calling out on the ladder: the first, every fourth, and the last. */
const MILESTONES = RANKS.map((r, i) => ({ ...r, n: i + 1 })).filter((r) => r.n === 1 || r.n % 4 === 0 || r.n === RANKS.length);

/** The five chapters, each with its islands, its boss and what it unlocks; then the rank ladder. From game/src/story/data.ts. */
export function Progression() {
  return (
    <section id="chapters" className="relative overflow-hidden bg-ink px-5 py-24 sm:px-10 sm:py-32 lg:px-16">
      <div className="mx-auto max-w-[1500px]">
        <Rise>
          <p className="engraved-label flex items-center gap-3 text-[13px] text-gold-bright"><span className="h-px w-8 bg-gold/70" />Levels and tasks</p>
          <h2 className="headline mt-4 max-w-[1000px] text-[clamp(3rem,8vw,6.5rem)] text-parchment">{ACTS.length} chapters. A boss at the end of each.</h2>
          <p className="mt-5 max-w-2xl text-[16px] leading-relaxed text-parchment/70">
            Every chapter opens new islands and new jobs: bounties, rescues, deliveries, map fragments and legendary hunts on every port&apos;s
            job board. Beat the chapter&apos;s boss to unlock new weapons, ships and waters.
          </p>
        </Rise>
        {/* Two across on tablets (the fifth spans the row), five on a wide screen; there, titles and lines keep two lines'
            room so the Islands / Boss / Unlocks rows line up across the cards. The number is a watermark in the corner. */}
        <ol className="mt-12 grid gap-px overflow-hidden rounded-xl bg-white/[0.08] sm:grid-cols-2 lg:grid-cols-5">
          {ACTS.map((a, i) => (
            <Rise key={a.n} delay={i * 0.07} className="h-full sm:last:col-span-2 lg:last:col-span-1">
              <li className="group relative flex h-full flex-col overflow-hidden bg-ink p-6 transition-colors hover:bg-[#0d1116]">
                <span aria-hidden className="headline pointer-events-none absolute -top-1 right-3 text-[96px] leading-none text-white/[0.05] transition-colors group-hover:text-gold/15">{a.n}</span>
                <p className="engraved-label relative text-[11px] text-gold-bright/80">Chapter {a.n}</p>
                <h3 className="headline relative mt-2 text-[30px] text-parchment lg:min-h-[2lh]">{a.title}</h3>
                <p className="relative mt-1.5 text-[13.5px] leading-snug text-parchment/60 lg:min-h-[2lh]">{a.sub}</p>
                <dl className="relative mt-5 space-y-2.5 text-[13px]">
                  <div><dt className="engraved-label text-[10px] text-parchment/45">Islands</dt><dd className="text-parchment/85">{a.islands.map(islandName).join(' · ')}</dd></div>
                  <div><dt className="engraved-label text-[10px] text-coral">Boss</dt><dd className="font-semibold text-parchment">{a.boss}</dd></div>
                  <div><dt className="engraved-label text-[10px] text-gold-bright">Unlocks</dt><dd className="text-parchment/85">{a.unlock}</dd></div>
                </dl>
              </li>
            </Rise>
          ))}
        </ol>

        <Rise className="mt-24">
          <h3 className="headline text-[clamp(2.4rem,6vw,4.6rem)] text-parchment">Rise from <span className="text-parchment/50">Castaway</span> to <span className="text-gilt">Pirate King</span></h3>
          <p className="mt-3 max-w-2xl text-[15px] text-parchment/65">Every chest, sunk ship and finished task earns XP. {RANKS.length} ranks, and each one gives you something: more crew ashore, faster reloads, a sharper treasure sense, allied ships, and a crown.</p>
        </Rise>
        <Rise delay={0.1} className="mt-10">
          <div className="relative">
            <div className="absolute left-0 right-0 top-[22px] h-px bg-gradient-to-r from-white/10 via-gold/60 to-gold max-md:hidden" />
            <ol className="grid gap-6 sm:grid-cols-3 md:grid-cols-6">
              {MILESTONES.map((r) => (
                <li key={r.n} className="relative">
                  <span className={`relative grid h-11 w-11 place-items-center rounded-full ring-2 ${r.n === RANKS.length ? 'bg-gold text-ink ring-gold-bright' : 'bg-ink text-gold-bright ring-gold/60'}`}>
                    <span className="headline text-[18px]">{r.n}</span>
                  </span>
                  <p className="engraved-label mt-3 text-[14px] text-parchment">{r.title}</p>
                  <p className="mt-1 text-[12.5px] leading-snug text-parchment/55">{r.reward || 'Where everyone starts'}</p>
                </li>
              ))}
            </ol>
          </div>
        </Rise>
      </div>
    </section>
  );
}

/** Co-op: one player makes a room, friends type its code. The lobby itself lives in the game (/play?room=new). */
export function PlayTogether() {
  return (
    <section id="coop" className="relative flex min-h-[70svh] items-center overflow-hidden">
      <CineMedia kind="land" img={['/media/coop.jpg', '/media/land.jpg']} />
      <div className="pointer-events-none absolute inset-0" style={{ background: 'linear-gradient(90deg, rgba(5,7,10,.92) 0%, rgba(5,7,10,.65) 50%, rgba(5,7,10,.35) 100%), linear-gradient(180deg, #07090c 0%, transparent 20%, transparent 80%, #07090c 100%)' }} />
      <Grade />
      <div className="relative mx-auto grid w-full max-w-[1500px] items-center gap-12 px-5 py-24 sm:px-10 lg:grid-cols-2 lg:px-16">
        <Rise>
          <p className="engraved-label flex items-center gap-3 text-[13px] text-gold-bright"><span className="h-px w-8 bg-gold/70" />Co-op</p>
          <h2 className="headline mt-4 text-[clamp(3rem,8vw,6.5rem)] text-parchment">Play with friends</h2>
          <p className="mt-5 max-w-lg text-[16px] leading-relaxed text-parchment/75">
            Start a crew and share the code. Your friends type it in on their phone or laptop, and you sail, fight and dig together.
            No accounts, no downloads.
          </p>
          <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-6">
            <Link href="/play?room=new" className="btn-gold h-14 px-8 text-[16px]"><Icon name="crew" size={20} /> Play with friends</Link>
            <p className="text-[13px] text-parchment/60">Got a code from a friend? Open the same link and type it in.</p>
          </div>
        </Rise>
        <Rise delay={0.15} className="justify-self-center lg:justify-self-end">
          <div className="w-[min(420px,88vw)] rounded-xl bg-black/50 p-6 ring-1 ring-white/10 backdrop-blur-xl">
            <p className="engraved-label text-[12px] text-parchment/55">Your crew&apos;s code</p>
            <div className="mt-3 flex gap-2">
              {'GULL42'.split('').map((c, i) => (
                <span key={i} className="headline grid h-16 flex-1 place-items-center rounded-md bg-white/[0.06] text-[34px] text-gold-bright ring-1 ring-white/10">{c}</span>
              ))}
            </div>
            <ol className="mt-6 space-y-3 text-[14px] text-parchment/80">
              {['Start a crew and get a code.', 'Friends open the game and type the code.', 'Set sail together.'].map((s, i) => (
                <li key={s} className="flex items-center gap-3"><span className="num grid h-7 w-7 shrink-0 place-items-center rounded-full bg-gold/15 text-[12px] font-bold text-gold-bright ring-1 ring-gold/40">{i + 1}</span>{s}</li>
              ))}
            </ol>
          </div>
        </Rise>
      </div>
    </section>
  );
}
