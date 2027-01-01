import { Nav } from './Nav';
import { Footer } from './Footer';
import { Reveal } from './Reveal';

/** The frame for the site's inner pages: nav, a dusk-lit header, the content, the footer. */
export function PageShell({ kicker, title, intro, children, narrow = false }: { kicker: string; title: string; intro?: React.ReactNode; children: React.ReactNode; narrow?: boolean }) {
  return (
    <main className="relative min-h-dvh overflow-x-clip bg-ink">
      <Nav />
      <header className="relative overflow-hidden px-6 pb-10 pt-[calc(env(safe-area-inset-top)+8rem)] sm:px-10 sm:pb-14">
        <div className="pointer-events-none absolute inset-0" style={{ background: 'radial-gradient(70% 90% at 50% 0%, rgba(200,96,79,.28), transparent 60%), radial-gradient(50% 60% at 80% 10%, rgba(42,138,143,.18), transparent 70%)' }} />
        <div className="pointer-events-none absolute inset-0 opacity-50 mix-blend-overlay" style={{ backgroundImage: 'var(--grain)' }} />
        <Reveal className={`relative mx-auto ${narrow ? 'max-w-3xl' : 'max-w-5xl'}`}>
          <p className="engraved-label text-xs font-semibold text-gold/85">{kicker}</p>
          <h1 className="mt-3 font-display text-[clamp(3rem,9vw,5.5rem)] leading-[0.9] text-gilt">{title}</h1>
          {intro && <div className="mt-5 max-w-2xl text-base leading-relaxed text-parchment/70 sm:text-lg">{intro}</div>}
        </Reveal>
      </header>
      <div className="relative px-5 pb-24 sm:px-10">
        <div className={`mx-auto ${narrow ? 'max-w-3xl' : 'max-w-5xl'}`}>{children}</div>
      </div>
      <Footer />
    </main>
  );
}

/** Readable long-form text for the legal pages. */
export function Prose({ children }: { children: React.ReactNode }) {
  return (
    <div className="glass rounded-[28px] p-6 sm:p-10 [&_h2]:mt-9 [&_h2]:font-engraved [&_h2]:text-xl [&_h2]:font-bold [&_h2]:text-gold-bright [&_h2:first-child]:mt-0 [&_li]:mt-1.5 [&_p]:mt-3 [&_p]:leading-relaxed [&_p]:text-parchment/80 [&_ul]:mt-3 [&_ul]:list-disc [&_ul]:pl-5 [&_ul]:text-parchment/80 [&_a]:text-gold [&_a]:underline [&_a]:underline-offset-4">
      {children}
    </div>
  );
}
