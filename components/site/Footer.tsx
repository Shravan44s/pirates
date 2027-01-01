import Link from 'next/link';

export function Footer() {
  return (
    <footer className="relative border-t border-gold/10 bg-abyss px-6 pb-[max(2.5rem,env(safe-area-inset-bottom))] pt-14 sm:px-10">
      <div className="mx-auto flex max-w-7xl flex-col gap-10 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex items-center gap-4">
          <img src="/emblem.svg" alt="" width={56} height={56} className="h-14 w-14" />
          <div>
            <p className="font-display text-3xl leading-none text-gold-bright">Pirates</p>
            <p className="engraved-label mt-1 text-[0.62rem] text-parchment/50">The Drowned Crown</p>
          </div>
        </div>
        <nav className="grid grid-cols-2 gap-x-12 gap-y-3 text-sm text-parchment/65 sm:grid-cols-3">
          <Link className="hover:text-gold-bright" href="/play">Play</Link>
          <Link className="hover:text-gold-bright" href="/guide">Controls guide</Link>
          <Link className="hover:text-gold-bright" href="/leaderboard">Leaderboard</Link>
          <Link className="hover:text-gold-bright" href="/account">Account</Link>
          <Link className="hover:text-gold-bright" href="/privacy">Privacy</Link>
          <Link className="hover:text-gold-bright" href="/terms">Terms</Link>
        </nav>
      </div>
      <p className="mx-auto mt-12 max-w-7xl text-xs text-parchment/35">
        A browser game. Free to play, no download. Art, code and music made for this game or used under CC0; see the credits in the repository.
      </p>
    </footer>
  );
}
