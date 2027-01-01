import { Nav } from './Nav';
import { Footer } from './Footer';
import { CineMedia, Grade } from './CineMedia';
import { Rise } from './Panel';
import type { SceneKind } from './Painted';

/** The frame for the site's inner pages: nav, a cinematic header frame, the content, the footer. */
export function PageShell({ kicker, title, intro, children, narrow = false, img = '/media/sea.jpg', kind = 'sea' }: {
  kicker: string; title: React.ReactNode; intro?: React.ReactNode; children: React.ReactNode; narrow?: boolean; img?: string | string[]; kind?: SceneKind;
}) {
  const width = narrow ? 'max-w-3xl' : 'max-w-[1200px]';
  return (
    <main className="relative min-h-dvh overflow-x-clip bg-ink">
      <Nav />
      <header className="relative flex min-h-[52svh] items-end overflow-hidden px-5 pb-12 pt-[calc(env(safe-area-inset-top)+7rem)] sm:min-h-[60svh] sm:px-10 sm:pb-16">
        <div className="absolute inset-0 opacity-70"><CineMedia kind={kind} img={img} preload /></div>
        <div className="pointer-events-none absolute inset-0" style={{ background: 'linear-gradient(180deg, rgba(7,9,12,.6) 0%, rgba(7,9,12,.35) 40%, #07090c 100%)' }} />
        <Grade />
        <Rise className={`relative mx-auto w-full ${width}`}>
          <p className="engraved-label flex items-center gap-3 text-[13px] text-gold-bright"><span className="h-px w-8 bg-gold/70" />{kicker}</p>
          <h1 className="headline mt-4 text-[clamp(3.2rem,10vw,7rem)] text-parchment">{title}</h1>
          {intro && <div className="mt-5 max-w-2xl text-[16px] leading-relaxed text-parchment/75 sm:text-[18px]">{intro}</div>}
        </Rise>
      </header>
      <div className="relative px-5 pb-24 sm:px-10">
        <div className={`mx-auto ${width}`}>{children}</div>
      </div>
      <Footer />
    </main>
  );
}

/** Readable long-form text for the legal pages. */
export function Prose({ children }: { children: React.ReactNode }) {
  return (
    <div className="rounded-xl bg-white/[0.03] p-6 ring-1 ring-white/[0.08] sm:p-10 [&_h2]:mt-9 [&_h2]:font-engraved [&_h2]:text-xl [&_h2]:font-bold [&_h2]:uppercase [&_h2]:tracking-[0.12em] [&_h2]:text-gold-bright [&_h2:first-child]:mt-0 [&_li]:mt-1.5 [&_p]:mt-3 [&_p]:leading-relaxed [&_p]:text-parchment/80 [&_ul]:mt-3 [&_ul]:list-disc [&_ul]:pl-5 [&_ul]:text-parchment/80 [&_a]:text-gold [&_a]:underline [&_a]:underline-offset-4">
      {children}
    </div>
  );
}
