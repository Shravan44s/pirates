-- Pirates: The Drowned Crown. Foundation: two schemas of its own, the price list and the rate limiter.
--
-- This game shares a Supabase project (and its accounts) with Shift-back. It never creates, changes or grants anything in
-- Shift-back's objects: everything lives in the schemas `pirates` (tables, views) and `pirates_private` (helpers, prices),
-- and the only names in `public` are the RPC functions starting with `pirates_`. supabase/tests/isolation.test.ts checks it.
--
-- Neither schema is exposed through the Data API, and players have no rights in either: the publishable key is public,
-- so every read and write goes through the SECURITY DEFINER functions `public.pirates_*`, which check it.

create schema if not exists pirates;
create schema if not exists pirates_private;
revoke all on schema pirates, pirates_private from public, anon, authenticated;

-- ------------------------------------------------------------------ prices and rewards

/*
 * Every price and reward the server pays out or charges. Mirrors game/src/story/data.ts (SHIPS, UPGRADES, AMMO, LOOT) and
 * SINK_REWARDS in game/src/game/cloud-rules.ts. supabase/tests/parity.test.ts fails when they drift apart.
 *   kind 'ship'    id = ship class, level 0, the gold to buy it
 *   kind 'upgrade' id = track, level 1..5, the cost of that level
 *   kind 'ammo'    id = ammo type, level 0, the gold to unlock it
 *   kind 'loot'    id = loot kind, level 0, what one piece is worth
 *   kind 'sink'    id = ship class, level 0, the reward for sinking one
 */
create table pirates_private.prices (
  kind text not null check (kind in ('ship', 'upgrade', 'ammo', 'loot', 'sink')),
  id text not null,
  level smallint not null default 0 check (level between 0 and 5),
  gold integer not null default 0 check (gold >= 0),
  jewels integer not null default 0 check (jewels >= 0),
  diamonds integer not null default 0 check (diamonds >= 0),
  primary key (kind, id, level)
);

insert into pirates_private.prices (kind, id, level, gold, jewels, diamonds) values
  ('ship', 'sloop', 0, 0, 0, 0),
  ('ship', 'brigantine', 0, 6000, 0, 0),
  ('ship', 'frigate', 0, 18000, 0, 0),
  ('ship', 'galleon', 0, 40000, 0, 0),
  ('ship', 'manowar', 0, 90000, 0, 0),

  ('upgrade', 'hull', 1, 800, 0, 0), ('upgrade', 'hull', 2, 2000, 0, 0), ('upgrade', 'hull', 3, 4500, 2, 0),
  ('upgrade', 'hull', 4, 9000, 5, 0), ('upgrade', 'hull', 5, 16000, 0, 2),
  ('upgrade', 'sails', 1, 700, 0, 0), ('upgrade', 'sails', 2, 1800, 0, 0), ('upgrade', 'sails', 3, 4000, 2, 0),
  ('upgrade', 'sails', 4, 8000, 4, 0), ('upgrade', 'sails', 5, 15000, 0, 2),
  ('upgrade', 'cannons', 1, 1000, 0, 0), ('upgrade', 'cannons', 2, 2500, 0, 0), ('upgrade', 'cannons', 3, 5500, 3, 0),
  ('upgrade', 'cannons', 4, 11000, 6, 0), ('upgrade', 'cannons', 5, 20000, 0, 3),
  ('upgrade', 'crew', 1, 600, 0, 0), ('upgrade', 'crew', 2, 1500, 0, 0), ('upgrade', 'crew', 3, 3500, 2, 0),
  ('upgrade', 'crew', 4, 7000, 4, 0), ('upgrade', 'crew', 5, 13000, 0, 2),
  ('upgrade', 'blade', 1, 500, 0, 0), ('upgrade', 'blade', 2, 1400, 0, 0), ('upgrade', 'blade', 3, 3200, 2, 0),
  ('upgrade', 'blade', 4, 6500, 4, 0), ('upgrade', 'blade', 5, 12000, 0, 2),
  ('upgrade', 'pistol', 1, 600, 0, 0), ('upgrade', 'pistol', 2, 1600, 0, 0), ('upgrade', 'pistol', 3, 3600, 2, 0),
  ('upgrade', 'pistol', 4, 7000, 4, 0), ('upgrade', 'pistol', 5, 13000, 0, 2),
  ('upgrade', 'vitality', 1, 500, 0, 0), ('upgrade', 'vitality', 2, 1300, 0, 0), ('upgrade', 'vitality', 3, 3000, 2, 0),
  ('upgrade', 'vitality', 4, 6000, 4, 0), ('upgrade', 'vitality', 5, 11000, 0, 2),

  ('ammo', 'round', 0, 0, 0, 0),
  ('ammo', 'chain', 0, 1500, 0, 0),
  ('ammo', 'grape', 0, 2500, 0, 0),
  ('ammo', 'fire', 0, 5000, 0, 0),

  ('loot', 'coins', 0, 120, 0, 0),
  ('loot', 'goldbar', 0, 400, 0, 0),
  ('loot', 'jewelry', 0, 150, 1, 0),
  ('loot', 'gem', 0, 200, 2, 0),
  ('loot', 'diamond', 0, 300, 0, 1),
  ('loot', 'relic', 0, 1000, 3, 1),

  ('sink', 'sloop', 0, 200, 0, 0),
  ('sink', 'brigantine', 0, 360, 0, 0),
  ('sink', 'frigate', 0, 600, 0, 0),
  ('sink', 'galleon', 0, 900, 1, 0),
  ('sink', 'manowar', 0, 1400, 2, 1);

/* The islands and how dangerous each is. Mirrors ISLANDS in game/src/story/data.ts. */
create table pirates_private.islands (
  id text primary key,
  danger smallint not null check (danger between 1 and 5)
);
insert into pirates_private.islands (id, danger) values
  ('gulls-rest', 1), ('blackwater', 1), ('smugglers-key', 2), ('ashfall', 3),
  ('fort-sovereign', 4), ('bonewater', 3), ('emerald-crest', 4), ('storms-eye', 5);

/*
 * Timings and limits. Mirrors RULES in game/src/game/cloud-rules.ts (local mode applies the same ones).
 * Seconds unless the name says otherwise.
 */
create function pirates_private.rule(name text) returns integer
language sql immutable set search_path = '' as $$
  select case name
    when 'start_gold' then 250           -- START.gold
    when 'save_bytes' then 32768         -- largest save
    when 'saves_per_minute' then 30
    when 'shop_per_minute' then 30       -- buy_* and select_ship calls
    when 'rewards_per_minute' then 60    -- claim_loot and sink_reward calls
    when 'runs_per_hour' then 12         -- start_run calls
    when 'run_seconds' then 10800        -- a run older than this is over
    when 'claim_after_start' then 20     -- nobody sails, lands and digs faster than this
    when 'claim_gap' then 3              -- digging one chest takes at least this long
    when 'sink_after_start' then 10
    when 'sink_gap' then 3
    when 'sinks_per_run' then 12
    when 'sinks_per_hour' then 40
    when 'feedback_per_hour' then 5
    when 'import_gold' then 20000        -- the most a guest's browser progress can bring into an account
    when 'import_jewels' then 10
    when 'import_diamonds' then 3
  end
$$;

-- ------------------------------------------------------------------ rate limiter

/* One row per counted call. Only ever read per player and for the last two hours at most. */
create table pirates_private.events (
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null,
  at timestamptz not null default now()
);
create index events_by_user on pirates_private.events (user_id, kind, at);

/* How many times this player did `what` in the last `seconds`. */
create function pirates_private.recent(me uuid, what text, seconds integer) returns integer
language sql stable set search_path = '' as $$
  select count(*)::integer from pirates_private.events where user_id = me and kind = what and at > now() - make_interval(secs => seconds)
$$;

/* Counts one call and says whether it is within `max` per `seconds`. Refused calls count too, so hammering never helps. */
create function pirates_private.allow(me uuid, what text, max integer, seconds integer) returns boolean
language plpgsql volatile set search_path = '' as $$
declare n integer := pirates_private.recent(me, what, seconds);
begin
  delete from pirates_private.events where user_id = me and at < now() - interval '2 hours';
  insert into pirates_private.events (user_id, kind) values (me, what);
  return n < max;
end $$;

/* Notes something that happened (a ship sunk), for limits that count successes rather than calls. */
create function pirates_private.note(me uuid, what text) returns void
language sql volatile set search_path = '' as $$
  insert into pirates_private.events (user_id, kind) values (me, what)
$$;

-- ------------------------------------------------------------------ loot tables

/*
 * The treasure buried for one run: which dig site holds what. Deterministic from the seed, so the game (local mode,
 * lootTable() in game/src/game/cloud-rules.ts) computes exactly the same table. Park-Miller random numbers, which fit in
 * a bigint here and in a double there. More dangerous islands have more sites, bigger piles and rarer finds.
 */
create function pirates_private.loot_table(p_seed integer, p_danger integer) returns jsonb
language plpgsql stable set search_path = '' as $$
declare
  s bigint := p_seed;
  kinds text[] := array['coins', 'goldbar', 'jewelry', 'gem', 'diamond', 'relic'];
  -- Chance of each kind in thousandths, per danger 1..5. Each row adds up to 1000.
  weights integer[] := case p_danger
    when 1 then array[600, 250, 100, 50, 0, 0]
    when 2 then array[450, 280, 150, 90, 30, 0]
    when 3 then array[320, 280, 180, 140, 60, 20]
    when 4 then array[220, 260, 200, 180, 100, 40]
    else array[150, 230, 200, 200, 140, 80] end;
  result jsonb := '[]'; i integer; j integer; roll integer; acc integer; k text; most integer; q integer; p pirates_private.prices;
begin
  if p_seed is null or p_seed < 1 or p_seed > 2147483646 or p_danger is null or p_danger not between 1 and 5 then return null; end if;
  for i in 1 .. 2 + p_danger loop
    s := s * 48271 % 2147483647;
    roll := (s % 1000)::integer;
    acc := 0;
    for j in 1 .. 6 loop
      acc := acc + weights[j];
      if roll < acc then k := kinds[j]; exit; end if;
    end loop;
    s := s * 48271 % 2147483647;
    most := case when k in ('coins', 'goldbar', 'jewelry') then p_danger + 1 else greatest(1, (p_danger + 1) / 2) end;
    q := 1 + (s % most)::integer;
    select * into p from pirates_private.prices where kind = 'loot' and id = k and level = 0;
    result := result || jsonb_build_array(jsonb_build_object('site', 's' || i, 'kind', k, 'qty', q,
      'gold', p.gold * q, 'jewels', p.jewels * q, 'diamonds', p.diamonds * q));
  end loop;
  return result;
end $$;

revoke all on all tables in schema pirates_private from public, anon, authenticated;
revoke all on all functions in schema pirates_private from public, anon, authenticated;
