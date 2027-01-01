import Link from 'next/link';

export function Footer() {
  return (
    <footer className="relative border-t border-white/[0.06] bg-abyss px-5 pb-[max(2.5rem,env(safe-area-inset-bottom))] pt-14 sm:px-10 lg:px-16">
      <div className="mx-auto flex max-w-[1500px] flex-col gap-10 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex items-center gap-4">
          <img src="/emblem.svg" alt="" width={48} height={48} className="h-12 w-12" />
          <div>
            <p className="headline text-[26px] tracking-[0.05em] text-parchment">Pirates</p>
            <p className="engraved-label mt-1 text-[11px] text-parchment/50">The Drowned Crown</p>
          </div>
        </div>
        <nav className="engraved-label grid grid-cols-2 gap-x-14 gap-y-3 text-[13px] text-parchment/60 sm:grid-cols-3">
          <Link className="hover:text-gold-bright" href="/play">Play</Link>
          <Link className="hover:text-gold-bright" href="/guide">How to play</Link>
          <Link className="hover:text-gold-bright" href="/leaderboard">Leaderboard</Link>
          <Link className="hover:text-gold-bright" href="/account">Account</Link>
          <Link className="hover:text-gold-bright" href="/privacy">Privacy</Link>
          <Link className="hover:text-gold-bright" href="/terms">Terms</Link>
        </nav>
      </div>
      <p className="mx-auto mt-12 max-w-[1500px] text-xs leading-relaxed text-parchment/35">
        A browser game. Free to play, no download. Art, code and music made for this game or used under CC0; see the credits in the repository.
      </p>
    </footer>
  );
}
