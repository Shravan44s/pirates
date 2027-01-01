import { STORY } from '@game/game/operations';
import { CineMedia, Grade } from './CineMedia';
import { Rise } from './Panel';

/** Who you meet. Names and lines come from the story (game/src/game/operations.ts), so the site never drifts from the game. */
const CAST = [
  { id: 'rook', name: 'Quartermaster Rook', side: 'Your crew', role: 'Your right hand. Reads maps, counts gold, never panics.' },
  { id: 'mags', name: 'Bosun Mags', side: 'Your crew', role: 'Keeps the leaky Sea Wren afloat with rope, tar and curses.' },
  { id: 'tamsin', name: 'Shipwright Tamsin', side: 'Blackwater Cove', role: 'Builds and upgrades your ships, for a price.' },
  { id: 'isolde', name: 'Isolde Ravenscar', side: 'Rival, uneasy ally', role: 'A pirate queen with her own fleet and her own plans for the Crown.' },
  { id: 'hale', name: 'Admiral Hale', side: 'The villain', role: 'Admiral Edric Hale of the Iron Armada. He wants every island, and the Crown.' },
];

function lineOf(name: string) {
  for (const op of STORY) for (const [who, line] of [...(op.intro ?? []), ...(op.outro ?? [])]) if (who === name) return line;
  return '';
}

export function Characters() {
  return (
    <section id="characters" className="relative overflow-hidden bg-ink py-24 sm:py-32">
      <div className="absolute inset-0 opacity-45">
        <CineMedia kind="characters" img="/media/characters.jpg" position="50% 30%" />
      </div>
      <div className="pointer-events-none absolute inset-0" style={{ background: 'linear-gradient(180deg, #07090c 0%, rgba(7,9,12,.6) 30%, rgba(7,9,12,.75) 70%, #07090c 100%)' }} />
      <Grade />
      <div className="relative mx-auto max-w-[1500px] px-5 sm:px-10 lg:px-16">
        <Rise>
          <p className="engraved-label flex items-center gap-3 text-[13px] text-gold-bright"><span className="num text-parchment/50">06</span><span className="h-px w-8 bg-gold/70" />Characters</p>
          <h2 className="headline mt-4 max-w-[900px] text-[clamp(3rem,8vw,6.5rem)] text-parchment">Friends, rivals and the Admiral</h2>
        </Rise>
      </div>
      <ul className="relative mt-12 flex snap-x snap-mandatory gap-4 overflow-x-auto px-5 pb-4 [scrollbar-width:none] sm:px-10 lg:mx-auto lg:grid lg:max-w-[1500px] lg:grid-cols-5 lg:overflow-visible lg:px-16">
        {CAST.map((c, i) => {
          const villain = c.id === 'hale';
          return (
            <li key={c.id} className="w-[78vw] max-w-[320px] shrink-0 snap-start lg:w-auto lg:max-w-none">
              <Rise delay={i * 0.07}>
                <article className={`group overflow-hidden rounded-xl bg-black/40 ring-1 backdrop-blur-md ${villain ? 'ring-coral/40' : 'ring-white/10'}`}>
                  <div className="relative aspect-[4/5] overflow-hidden">
                    <CineMedia kind={villain ? 'villain' : 'portrait'} img={`/media/char-${c.id}.jpg`} push={false} position="50% 25%" className="transition-transform duration-700 group-hover:scale-105" />
                    <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/10 to-transparent" />
                    <p className={`engraved-label absolute left-4 top-4 rounded px-2 py-1 text-[10px] ${villain ? 'bg-coral text-ink' : 'bg-black/50 text-parchment/85'}`}>{c.side}</p>
                    <h3 className="headline absolute inset-x-4 bottom-4 text-[34px] leading-[0.9] text-parchment">{c.name}</h3>
                  </div>
                  <div className="p-4">
                    <p className="text-[13.5px] leading-snug text-parchment/75">{c.role}</p>
                    {lineOf(c.name) && (
                      <p className="mt-3 border-l-2 border-gold/60 pl-3 text-[13px] italic leading-snug text-parchment/90">“{lineOf(c.name)}”</p>
                    )}
                  </div>
                </article>
              </Rise>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
