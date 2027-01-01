# Security

Pirates is a single-player game in the browser. Its backend exists so progress follows the player between devices and so
the economy (gold, jewels, diamonds, ships, upgrades) and the public leaderboard cannot be cheated by editing the browser.

## How it fits together

- **One Supabase project, shared with Shift-back.** Same accounts: whoever has a Shift-back login can sign in to Pirates
  with it, and the other way round. Pirates never creates, changes or grants anything in Shift-back's objects
  (`public.profiles`, `public.saves`, `public.feedback`, `public.play_sessions`, Shift-back's `public` functions, the
  `private` schema, the trigger on `auth.users`). `supabase/tests/isolation.test.ts` proves it on a copy of those objects.
- **Pirates' own schemas.** Tables live in `pirates` (profiles, saves, wallets, owned, stats, runs, claims, feedback,
  imports, the leaderboard view); prices, rules and helpers in `pirates_private`. Neither is exposed through the Data API,
  and players have no rights in either.
- **Only `public.pirates_*` functions.** Every read and write goes through a `SECURITY DEFINER` function with
  `search_path = ''`, callable by signed-in players (`authenticated`); only `pirates_leaderboard` is open to visitors.
- **Guests play locally.** Anonymous sign-ins are off in the shared project, so a player who has not signed in plays in
  *local mode*: `game/src/game/cloud.ts` runs the same rules (`cloud-rules.ts`) against `localStorage`. Cloud saves start
  when they sign in with Google or an email link. Then the game may offer, once, to bring the guest progress in
  (`pirates_import_guest`, below).

## What protects what

| Risk | Protection |
| --- | --- |
| Reading or changing another player's data | No table is reachable directly. Each function works only on `auth.uid()`'s own rows. Row level security (own rows only) is on every table as a second lock. Tested in `supabase/tests/security.test.ts` |
| Writing gold, ships, upgrades or stats directly | No rights on the `pirates` schema at all. Money moves only inside the functions, which check the price list in `pirates_private.prices` (the same numbers as `game/src/story/data.ts`, checked by `parity.test.ts`) |
| Overspending, buying a level out of order, buying twice | `pirates_buy_*` lock the wallet row, check every currency, sell only the next level (and, with `p_level`, only the level the player meant, so a double tap buys once) |
| Inventing treasure | The server picks each run's seed and so what lies under each dig site (`pirates_private.loot_table`, scaled by the island's danger). A site pays once (primary key on `claims`), only while its run is active (one at a time, at most 3 hours), not in the first 20 s of a run and not faster than one every 3 s |
| Inventing sunk ships | `pirates_sink_reward` pays by ship class only during an active run, not in its first 10 s, one every 3 s, at most 12 per run and 40 per hour |
| Farming runs | At most 12 runs an hour; starting a run abandons the last one |
| Floods | Per player: 60 reward calls, 30 shop calls and 30 saves a minute, 5 feedback messages an hour. Refused calls count too |
| Tampered or huge saves | `pirates_save_progress` takes only JSON objects up to 32 KB and checks the revision: an old revision gets `conflict` with the newer save, not an overwrite. Money and ships in a save are ignored |
| An edited guest store | `pirates_import_guest` runs once per account, credits what the guest *claims* to be worth (wallet plus the price of what it says it bought), but never more than 20 000 gold, 10 jewels and 3 diamonds. Ships and upgrades are not copied, stats never: the leaderboard cannot be bought this way |
| The leaderboard leaking people | `pirates_leaderboard` returns rank, captain name and numbers only. Names are cleaned (no control characters or `<>`, 24 characters at most) |
| Injected scripts, framing | `proxy.ts` sets a strict content security policy with a new nonce per page (`lib/csp.ts`), plus HSTS and `Cross-Origin-Opener-Policy`; `next.config.ts` adds `nosniff`, `X-Frame-Options: DENY`, referrer and permissions policies |
| Login links that send people elsewhere | `/auth/callback` returns only to fixed pages (`lib/return-path.ts`) on `SITE_URL` |
| A secret key in the site | `lib/env.ts` refuses `sb_secret_` and `service_role` keys and falls back to local mode. The project holds no secrets |
| Deleting an account | Every Pirates row references `auth.users` with `on delete cascade`: Shift-back's "delete my account" removes Pirates data too. `pirates_delete_my_data()` removes only Pirates data and keeps the shared account |

## What cannot be protected

- **The game's code and local mode.** Anyone can change the game in their own browser. In local mode they can give
  themselves anything; that stays in their browser. It only reaches the server through the capped, one-time import.
- **Cheats that look like honest play.** The server cannot see a dig or a sea battle, only that it was possible in the time
  that passed and within the caps. A determined cheater can collect, at most, what the limits allow: roughly 12 runs of
  treasure an hour and 40 ships an hour.
- **The loot table is known to the game** (it has to place the chests). Knowing it does not let anyone claim more.
- **Email sign-in** sends mail through the shared project. Until the project has its own SMTP provider, Supabase's
  built-in mailer sends only a few emails an hour and only to members of the Supabase organisation, so Google is the real
  way in for now.

## Setup: add Pirates to the Shift-back project

Nothing needs a new Supabase project. Do these once, in order.

1. **Apply the migrations** in `supabase/migrations/` (three files, `20270101*_pirates_*.sql`) to the Shift-back
   project. They only add the `pirates` and `pirates_private` schemas and `public.pirates_*` functions. Either:
   - paste each file, in order, into the SQL editor of the Shift-back project and run it; or
   - copy the three files into Shift-back's `supabase/migrations/` and run `npx supabase db push` from the Shift-back
     repository, which is already linked and has the project's migration history; or
   - `psql "$SHIFT_BACK_DB_URL" --single-transaction -v ON_ERROR_STOP=1 -f <file>` for each file in order.

   Do not run `supabase link` + `db push` from this repository: the project's migration history has Shift-back's
   migrations, which are not here, and the CLI refuses (or asks to "repair" the history, which would be wrong). Never
   run `supabase config push` from here either: it would overwrite Shift-back's auth settings.
   After applying, the Data API picks up the new functions by itself; if not, run `notify pgrst, 'reload schema';`.
2. **Redirect URLs.** In Supabase, Authentication > URL Configuration, add to *Redirect URLs* (keep Shift-back's):
   - `https://<pirates-domain>/**` (the callback is `/auth/callback?next=/play`; `**` also covers the query)
   - `http://localhost:3300/**` for development
   Supabase sends people back only to addresses on this list; anything else falls back to the Site URL.
   Leave *Site URL* as Shift-back's. Pirates always passes its own callback address.
3. **Sign-in providers are shared.** Google and email are already set up for Shift-back and work as they are. Google's
   consent screen shows the name of the Google Cloud app (Shift-back's); rename it there if both games should share a
   neutral name. The default email templates use the redirect address Pirates passes, so they work for both; if Shift-back
   switches to custom templates with `{{ .SiteURL }}`, Pirates' magic links would land on Shift-back: use
   `{{ .RedirectTo }}` / `{{ .ConfirmationURL }}` instead. Anonymous sign-ins stay off. Manual identity linking is only
   needed if the interface offers "add Google to this email account" (`linkIdentity`); it is off by default.
4. **Vercel environment variables** (Production and Preview), the same as `.env.example`:
   - `NEXT_PUBLIC_SUPABASE_URL` = the Shift-back project's URL
   - `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` = the Shift-back project's publishable key (`sb_publishable_...`)
   - `SITE_URL` = `https://<pirates-domain>`
   Redeploy afterwards: `NEXT_PUBLIC_` values are built into the page.
5. **Check.** Open the site signed out: the game runs in local mode. Sign in with Google: the game switches to cloud mode
   and offers to bring the guest progress in. In the SQL editor, `select * from pirates.wallets;` shows one row.

## The content security policy

`proxy.ts` sends, on every page: scripts only from this site with the page's nonce (`'strict-dynamic'` lets them load the
game's chunks), `'wasm-unsafe-eval'` for Rapier and the asset decoders (WebAssembly), `worker-src 'self' blob:`,
`connect-src` to this site and the Supabase project (`https` and `wss`), Google profile pictures, form posts to Supabase
and Google, no frames, no plugins, `base-uri 'none'`. WebGPU needs nothing extra. In development only it adds
`'unsafe-eval'` (React's debugging) and `ws:` (Next's hot reload).

Two things the site must keep true:

- **Pages are rendered per request.** Next.js puts the nonce on its scripts only then; a page prerendered at build time
  has scripts without it, which the browser blocks in production. The root layout should `await connection()` (from
  `next/server`) or read `headers()`; `export const dynamic = 'force-dynamic'` in the layout also works.
- **Everything is self-hosted.** Decoders (meshopt, Basis/KTX2, Draco), fonts and analytics load from this site. A CDN
  address needs a new entry in `lib/csp.ts`. Vercel Web Analytics and Speed Insights use this site's `/_vercel/*` and work
  as they are.

## What is stored about a player

Captain name and look (`pirates.profiles`), the game's save (`pirates.saves`), wallet, ships, upgrades and ammunition
(`pirates.wallets`, `pirates.owned`), totals for the leaderboard and play time (`pirates.stats`), operation runs and dig
claims (`pirates.runs`, `pirates.claims`), feedback messages (`pirates.feedback`), whether guest progress was imported
and what it claimed (`pirates.imports`), and timestamps of recent calls for the rate limits (`pirates_private.events`, kept
two hours). Email and login belong to the shared account (Supabase Auth). Only the captain name and numbers are public.

## Before going live

- [ ] Apply the migrations and set the redirect URLs and Vercel variables (above).
- [ ] Make the root layout render per request (see the content security policy).
- [ ] A privacy note for Pirates that lists the data above and says the account is shared with Shift-back. Shift-back's
      "download my data" (`my_data()`) does not include Pirates data yet.
- [ ] Set up an SMTP provider in the shared project if email sign-in should work for the public.
- [ ] The Supabase advisor will list the `pirates_*` functions as callable by signed-in users (and `pirates_leaderboard`
      by everyone). That is intended: each acts only on the caller's own account.
