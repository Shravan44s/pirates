-- Pirates players: profile, cloud save, wallet, what they own, stats, feedback, the leaderboard and the one-time import of
-- a guest's browser progress. Accounts are the shared Supabase accounts (the same as Shift-back's): every row hangs off
-- auth.users with `on delete cascade`, so deleting the account anywhere removes Pirates data too.

create table pirates.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  captain_name text not null default 'Captain'
    check (char_length(captain_name) between 1 and 24 and captain_name !~ '[[:cntrl:]<>]' and captain_name = btrim(captain_name)),
  -- The look chosen in the character creator. The game reads it; nothing on the server depends on it.
  appearance jsonb not null default '{}'::jsonb check (jsonb_typeof(appearance) = 'object' and octet_length(appearance::text) <= 2048),
  created_at timestamptz not null default now()
);

create table pirates.saves (
  user_id uuid primary key references auth.users (id) on delete cascade,
  -- Story progress and settings. Money, ships and upgrades are NOT taken from here: wallets and owned are the truth.
  data jsonb not null check (jsonb_typeof(data) = 'object' and octet_length(data::text) <= 32768),
  revision integer not null default 1 check (revision >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table pirates.wallets (
  user_id uuid primary key references auth.users (id) on delete cascade,
  gold bigint not null default 250 check (gold between 0 and 1000000000000),
  jewels integer not null default 0 check (jewels >= 0),
  diamonds integer not null default 0 check (diamonds >= 0),
  updated_at timestamptz not null default now()
);

/* Upgrade levels: exactly the seven tracks of UPGRADES in data.ts, each 0..5. */
create function pirates_private.upgrades_ok(u jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select jsonb_typeof(u) = 'object'
    and (select count(*) from jsonb_object_keys(u)) = 7
    and u ?& array['hull', 'sails', 'cannons', 'crew', 'blade', 'pistol', 'vitality']
    and not exists (select 1 from jsonb_each(u) e where jsonb_typeof(e.value) <> 'number' or e.value::text !~ '^[0-5]$')
$$;

create table pirates.owned (
  user_id uuid primary key references auth.users (id) on delete cascade,
  ships text[] not null default array['sloop']
    check (ships <@ array['sloop', 'brigantine', 'frigate', 'galleon', 'manowar'] and 'sloop' = any (ships)),
  ship text not null default 'sloop',
  upgrades jsonb not null default '{"hull": 0, "sails": 0, "cannons": 0, "crew": 0, "blade": 0, "pistol": 0, "vitality": 0}'::jsonb
    check (pirates_private.upgrades_ok(upgrades)),
  ammo text[] not null default array['round'] check (ammo <@ array['round', 'chain', 'grape', 'fire'] and 'round' = any (ammo)),
  updated_at timestamptz not null default now(),
  check (ship = any (ships))
);

create table pirates.stats (
  user_id uuid primary key references auth.users (id) on delete cascade,
  -- Gold value of everything dug up and every ship sunk. What the leaderboard ranks. Imports never count.
  plunder bigint not null default 0 check (plunder >= 0),
  ships_sunk integer not null default 0 check (ships_sunk >= 0),
  digs integer not null default 0 check (digs >= 0),
  runs integer not null default 0 check (runs >= 0),
  play_seconds bigint not null default 0 check (play_seconds >= 0)
);

create table pirates.feedback (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  rating smallint check (rating between 1 and 5),
  -- Line breaks and tabs are fine, other control characters are not.
  message text not null default '' check (char_length(message) <= 1000 and translate(message, E'\n\t', '') !~ '[[:cntrl:]]'),
  -- Where the player was, e.g. 'island:ashfall'.
  context text check (context ~ '^[a-z0-9:_-]{1,64}$'),
  created_at timestamptz not null default now()
);
create index feedback_by_user on pirates.feedback (user_id, created_at);

/* Who already brought their guest progress in, and what it was worth. Once per account. */
create table pirates.imports (
  user_id uuid primary key references auth.users (id) on delete cascade,
  claimed jsonb not null,
  gold integer not null check (gold >= 0),
  jewels integer not null check (jewels >= 0),
  diamonds integer not null check (diamonds >= 0),
  imported_at timestamptz not null default now()
);

/*
 * The top 100 by plunder: a captain's chosen name and numbers only, never ids or emails. Read only through
 * public.pirates_leaderboard().
 */
create view pirates.leaderboard as
  select rank() over (order by s.plunder desc)::integer as rank, p.captain_name, s.plunder, s.ships_sunk, s.digs
  from pirates.stats s join pirates.profiles p on p.id = s.user_id
  where s.plunder > 0
  order by s.plunder desc, p.created_at
  limit 100;

-- ------------------------------------------------------------------ nobody reaches the tables directly

-- Players have no rights on the schema or anything in it. Row level security is a second lock: it lets a player see only
-- their own rows should the schema ever be exposed and granted by mistake.
alter table pirates.profiles enable row level security;
alter table pirates.saves enable row level security;
alter table pirates.wallets enable row level security;
alter table pirates.owned enable row level security;
alter table pirates.stats enable row level security;
alter table pirates.feedback enable row level security;
alter table pirates.imports enable row level security;
create policy "own rows" on pirates.profiles for select to authenticated using (id = (select auth.uid()));
create policy "own rows" on pirates.saves for select to authenticated using (user_id = (select auth.uid()));
create policy "own rows" on pirates.wallets for select to authenticated using (user_id = (select auth.uid()));
create policy "own rows" on pirates.owned for select to authenticated using (user_id = (select auth.uid()));
create policy "own rows" on pirates.stats for select to authenticated using (user_id = (select auth.uid()));
create policy "own rows" on pirates.feedback for select to authenticated using (user_id = (select auth.uid()));
create policy "own rows" on pirates.imports for select to authenticated using (user_id = (select auth.uid()));

-- ------------------------------------------------------------------ helpers

/* Who is calling. Refuses visitors who are not signed in. */
create function pirates_private.me() returns uuid
language plpgsql stable set search_path = '' as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'not signed in' using errcode = '42501'; end if;
  return me;
end $$;

/* A name as the game may show it, or null when nothing usable is left. Same as cleanName() in cloud-rules.ts. */
create function pirates_private.clean_name(n text) returns text
language sql immutable set search_path = '' as $$
  select nullif(btrim(left(btrim(regexp_replace(coalesce(n, ''), '[[:cntrl:]<>]', '', 'g')), 24)), '')
$$;

/* A non-negative whole number from JSON, or 0. Clamped so sums cannot overflow. */
create function pirates_private.count_of(v jsonb, most integer) returns integer
language sql immutable set search_path = '' as $$
  select case when jsonb_typeof(v) = 'number' and v::text ~ '^[0-9]{1,12}$' then least(v::text::bigint, most)::integer else 0 end
$$;

/* Every player starts with the same things (START in data.ts): 250 gold, the sloop and round shot. */
create function pirates_private.ensure(me uuid) returns void
language plpgsql volatile set search_path = '' as $$
begin
  insert into pirates.profiles (id) values (me) on conflict do nothing;
  insert into pirates.wallets (user_id, gold) values (me, pirates_private.rule('start_gold')) on conflict do nothing;
  insert into pirates.owned (user_id) values (me) on conflict do nothing;
  insert into pirates.stats (user_id) values (me) on conflict do nothing;
end $$;

/* The wallet and what the player owns, the way every economy function answers. */
create function pirates_private.economy(me uuid) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'wallet', jsonb_build_object('gold', w.gold, 'jewels', w.jewels, 'diamonds', w.diamonds),
    'owned', jsonb_build_object('ships', to_jsonb(o.ships), 'ship', o.ship, 'upgrades', o.upgrades, 'ammo', to_jsonb(o.ammo)))
  from pirates.wallets w join pirates.owned o on o.user_id = w.user_id
  where w.user_id = me
$$;

create function pirates_private.stats_of(me uuid) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('plunder', s.plunder, 'shipsSunk', s.ships_sunk, 'digs', s.digs, 'runs', s.runs, 'playSeconds', s.play_seconds)
  from pirates.stats s where s.user_id = me
$$;

/* A refusal, with the unchanged wallet so the game can show the truth. */
create function pirates_private.refuse(me uuid, status text, reason text) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('status', status, 'reason', reason) || pirates_private.economy(me)
$$;

/* Everything the game needs at start. */
create function pirates_private.everything(me uuid) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('status', 'ok',
    'profile', (select jsonb_build_object('captainName', p.captain_name, 'appearance', p.appearance) from pirates.profiles p where p.id = me),
    'save', (select jsonb_build_object('data', s.data, 'revision', s.revision) from pirates.saves s where s.user_id = me),
    'stats', pirates_private.stats_of(me),
    'imported', exists (select 1 from pirates.imports i where i.user_id = me)) || pirates_private.economy(me)
$$;

-- ------------------------------------------------------------------ callable by players

/* Everything about the player: profile, save (or null), wallet, owned, stats, and whether a guest import was used. */
create function public.pirates_load() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare me uuid := pirates_private.me();
begin
  perform pirates_private.ensure(me);
  return pirates_private.everything(me);
end $$;

/* Same as pirates_load, and renames the captain when p_name is given (cleaned first). */
create function public.pirates_ensure_profile(p_name text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare me uuid := pirates_private.me(); n text := pirates_private.clean_name(p_name);
begin
  perform pirates_private.ensure(me);
  if n is not null then update pirates.profiles set captain_name = n where id = me; end if;
  return pirates_private.everything(me);
end $$;

/* Changes the captain's name and/or look. Nulls leave a field as it is. */
create function public.pirates_set_profile(p_name text default null, p_appearance jsonb default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare me uuid := pirates_private.me(); n text := pirates_private.clean_name(p_name);
begin
  perform pirates_private.ensure(me);
  if p_name is not null and n is null then return jsonb_build_object('status', 'rejected', 'reason', 'name'); end if;
  if p_appearance is not null and (jsonb_typeof(p_appearance) <> 'object' or octet_length(p_appearance::text) > 2048) then
    return jsonb_build_object('status', 'rejected', 'reason', 'appearance');
  end if;
  update pirates.profiles set captain_name = coalesce(n, captain_name), appearance = coalesce(p_appearance, appearance) where id = me;
  return jsonb_build_object('status', 'ok', 'profile',
    (select jsonb_build_object('captainName', p.captain_name, 'appearance', p.appearance) from pirates.profiles p where p.id = me));
end $$;

/*
 * The only way to write a save. p_revision is the revision the game last saw, 0 for "no save yet".
 * Answers status ok | conflict (another device saved first: its save and revision are included) | rejected | busy.
 */
create function public.pirates_save_progress(p_data jsonb, p_revision integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare me uuid := pirates_private.me(); s pirates.saves;
begin
  if p_data is null or jsonb_typeof(p_data) <> 'object' then return jsonb_build_object('status', 'rejected', 'reason', 'shape'); end if;
  if octet_length(p_data::text) > pirates_private.rule('save_bytes') then return jsonb_build_object('status', 'rejected', 'reason', 'too-large'); end if;
  if p_revision is null or p_revision < 0 then return jsonb_build_object('status', 'rejected', 'reason', 'revision'); end if;

  select * into s from pirates.saves where user_id = me for update;
  if not found then
    if p_revision <> 0 then return jsonb_build_object('status', 'conflict', 'revision', 0, 'data', null); end if;
    if not pirates_private.allow(me, 'save', pirates_private.rule('saves_per_minute'), 60) then return jsonb_build_object('status', 'busy'); end if;
    insert into pirates.saves (user_id, data) values (me, p_data) on conflict do nothing;
    if found then return jsonb_build_object('status', 'ok', 'revision', 1); end if;
    select * into s from pirates.saves where user_id = me for update;
  end if;

  -- The same save again: the first answer got lost on the way. Saying ok twice does no harm.
  if s.data = p_data then return jsonb_build_object('status', 'ok', 'revision', s.revision); end if;
  if s.revision <> p_revision then return jsonb_build_object('status', 'conflict', 'revision', s.revision, 'data', s.data); end if;
  if not pirates_private.allow(me, 'save', pirates_private.rule('saves_per_minute'), 60) then return jsonb_build_object('status', 'busy'); end if;

  update pirates.saves set data = p_data, revision = s.revision + 1, updated_at = now() where user_id = me;
  return jsonb_build_object('status', 'ok', 'revision', s.revision + 1);
end $$;

/*
 * Brings a guest's browser progress into the account, once. Browser data can be edited, so it is not trusted: the story
 * save is taken only if the account has none yet, and the economy is credited with what the guest claims to be worth
 * (wallet plus the price of ships, upgrades and ammo they say they bought), but never more than the fixed caps
 * import_gold / import_jewels / import_diamonds. Ships and upgrades themselves are not copied: the player buys them again.
 * Stats (and so the leaderboard) are never imported.
 *   p_progress = { wallet: {gold, jewels, diamonds}, owned: {ships: [], upgrades: {track: level}, ammo: []}, save?: {...} }
 */
create function public.pirates_import_guest(p_progress jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  me uuid := pirates_private.me(); w jsonb; o jsonb; g bigint; j bigint; d bigint; saved boolean := false;
  cg integer; cj integer; cd integer;
begin
  perform pirates_private.ensure(me);
  if exists (select 1 from pirates.imports where user_id = me) then return pirates_private.refuse(me, 'rejected', 'already'); end if;
  if p_progress is null or jsonb_typeof(p_progress) <> 'object' or octet_length(p_progress::text) > 65536 then
    return pirates_private.refuse(me, 'rejected', 'shape');
  end if;
  w := case when jsonb_typeof(p_progress -> 'wallet') = 'object' then p_progress -> 'wallet' else '{}' end;
  o := case when jsonb_typeof(p_progress -> 'owned') = 'object' then p_progress -> 'owned' else '{}' end;

  g := pirates_private.count_of(w -> 'gold', 1000000000);
  j := pirates_private.count_of(w -> 'jewels', 1000000);
  d := pirates_private.count_of(w -> 'diamonds', 1000000);
  -- What the things they say they bought cost. Unknown names and repeats are worth nothing.
  select g + coalesce(sum(p.gold), 0), j + coalesce(sum(p.jewels), 0), d + coalesce(sum(p.diamonds), 0) into g, j, d
  from pirates_private.prices p
  where (p.kind = 'ship' and jsonb_typeof(o -> 'ships') = 'array' and (o -> 'ships') ? p.id)
     or (p.kind = 'ammo' and jsonb_typeof(o -> 'ammo') = 'array' and (o -> 'ammo') ? p.id)
     or (p.kind = 'upgrade' and jsonb_typeof(o -> 'upgrades') = 'object' and p.level <= pirates_private.count_of(o -> 'upgrades' -> p.id, 5));

  cg := least(g, pirates_private.rule('import_gold'));
  cj := least(j, pirates_private.rule('import_jewels'));
  cd := least(d, pirates_private.rule('import_diamonds'));
  insert into pirates.imports (user_id, claimed, gold, jewels, diamonds)
  values (me, jsonb_build_object('wallet', w, 'owned', o), cg, cj, cd) on conflict do nothing;
  if not found then return pirates_private.refuse(me, 'rejected', 'already'); end if;
  update pirates.wallets set gold = gold + cg, jewels = jewels + cj, diamonds = diamonds + cd, updated_at = now() where user_id = me;

  if jsonb_typeof(p_progress -> 'save') = 'object' and octet_length((p_progress -> 'save')::text) <= pirates_private.rule('save_bytes') then
    insert into pirates.saves (user_id, data) values (me, p_progress -> 'save') on conflict do nothing;
    saved := found;
  end if;
  return jsonb_build_object('status', 'ok', 'credited', jsonb_build_object('gold', cg, 'jewels', cj, 'diamonds', cd), 'saveImported', saved)
    || pirates_private.everything(me);
end $$;

/* A rating (1..5, optional) and a message. A few an hour per player. */
create function public.pirates_send_feedback(p_message text, p_rating integer default null, p_context text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare me uuid := pirates_private.me(); m text := btrim(replace(coalesce(p_message, ''), E'\r', ''), E' \n\t');
begin
  if p_rating is not null and p_rating not between 1 and 5 then return jsonb_build_object('status', 'rejected', 'reason', 'rating'); end if;
  if char_length(m) > 1000 or translate(m, E'\n\t', '') ~ '[[:cntrl:]]' then return jsonb_build_object('status', 'rejected', 'reason', 'message'); end if;
  if p_context is not null and p_context !~ '^[a-z0-9:_-]{1,64}$' then return jsonb_build_object('status', 'rejected', 'reason', 'context'); end if;
  if m = '' and p_rating is null then return jsonb_build_object('status', 'rejected', 'reason', 'empty'); end if;
  if not pirates_private.allow(me, 'feedback', pirates_private.rule('feedback_per_hour'), 3600) then return jsonb_build_object('status', 'busy'); end if;
  insert into pirates.feedback (user_id, rating, message, context) values (me, p_rating, m, p_context);
  return jsonb_build_object('status', 'ok');
end $$;

/* The top captains by plunder, for everyone, signed in or not. At most 100. */
create function public.pirates_leaderboard(p_limit integer default 20)
returns table (rank integer, captain_name text, plunder bigint, ships_sunk integer, digs integer)
language sql stable security definer set search_path = '' as $$
  select l.rank, l.captain_name, l.plunder, l.ships_sunk, l.digs from pirates.leaderboard l
  limit greatest(1, least(coalesce(p_limit, 20), 100))
$$;

/* Forgets everything Pirates stored about the player, but keeps the shared account (Shift-back uses it too). */
create function public.pirates_delete_my_data() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare me uuid := pirates_private.me();
begin
  delete from pirates.profiles where id = me;
  delete from pirates.saves where user_id = me;
  delete from pirates.wallets where user_id = me;
  delete from pirates.owned where user_id = me;
  delete from pirates.stats where user_id = me;
  delete from pirates.feedback where user_id = me;
  delete from pirates.imports where user_id = me;
  -- Runs and their claims come in the next migration; plpgsql looks names up when it runs, not when it is created.
  delete from pirates.runs where user_id = me;
  delete from pirates_private.events where user_id = me;
  return jsonb_build_object('status', 'ok');
end $$;

revoke all on all tables in schema pirates from public, anon, authenticated;
revoke all on all tables in schema pirates_private from public, anon, authenticated;
revoke all on all functions in schema pirates_private from public, anon, authenticated;
revoke all on function public.pirates_load(), public.pirates_ensure_profile(text), public.pirates_set_profile(text, jsonb),
  public.pirates_save_progress(jsonb, integer), public.pirates_import_guest(jsonb), public.pirates_send_feedback(text, integer, text),
  public.pirates_leaderboard(integer), public.pirates_delete_my_data() from public, anon, authenticated;
grant execute on function public.pirates_load(), public.pirates_ensure_profile(text), public.pirates_set_profile(text, jsonb),
  public.pirates_save_progress(jsonb, integer), public.pirates_import_guest(jsonb), public.pirates_send_feedback(text, integer, text),
  public.pirates_leaderboard(integer), public.pirates_delete_my_data() to authenticated;
grant execute on function public.pirates_leaderboard(integer) to anon;
