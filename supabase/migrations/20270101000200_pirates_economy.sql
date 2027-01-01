-- The Pirates economy: operation runs, the treasure buried for each run, rewards for digging it up and for sinking ships,
-- and the shipyard. The game asks; these functions decide. Every answer carries the wallet and what the player owns, so
-- the game always shows the server's truth. Refusals are answers ({status: 'rejected' | 'busy', reason}), not errors.

create table pirates.runs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  op_id text not null check (op_id ~ '^[a-z0-9][a-z0-9-]{0,31}$'),
  island_id text not null,
  -- The loot table is pirates_private.loot_table(seed, danger): the game can rebuild it and place chests from the same seed.
  seed integer not null check (seed between 1 and 2147483646),
  loot jsonb not null,
  -- Gold value of the whole table: the most this run can ever pay out for digging.
  budget integer not null check (budget >= 0),
  state text not null default 'active' check (state in ('active', 'success', 'failed', 'abandoned', 'expired')),
  sinks integer not null default 0 check (sinks >= 0),
  last_claim_at timestamptz,
  last_sink_at timestamptz,
  started_at timestamptz not null default now(),
  finished_at timestamptz
);
create index runs_by_user on pirates.runs (user_id, started_at desc);
-- One operation at a time: starting a new one abandons the old one, so runs cannot be stacked to multiply loot.
create unique index one_active_run on pirates.runs (user_id) where state = 'active';

create table pirates.claims (
  run_id uuid not null references pirates.runs (id) on delete cascade,
  site_id text not null,
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null,
  qty integer not null check (qty > 0),
  gold integer not null check (gold >= 0),
  jewels integer not null check (jewels >= 0),
  diamonds integer not null check (diamonds >= 0),
  claimed_at timestamptz not null default now(),
  -- Each dig site pays once.
  primary key (run_id, site_id)
);
create index claims_by_user on pirates.claims (user_id);

alter table pirates.runs enable row level security;
alter table pirates.claims enable row level security;
create policy "own rows" on pirates.runs for select to authenticated using (user_id = (select auth.uid()));
create policy "own rows" on pirates.claims for select to authenticated using (user_id = (select auth.uid()));

-- ------------------------------------------------------------------ helpers

create function pirates_private.run_json(r pirates.runs) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('id', r.id, 'op', r.op_id, 'island', r.island_id, 'seed', r.seed,
    'danger', (select i.danger from pirates_private.islands i where i.id = r.island_id), 'sites', r.loot, 'budget', r.budget,
    'state', r.state, 'startedAt', r.started_at,
    'claimed', coalesce((select jsonb_agg(c.site_id order by c.claimed_at) from pirates.claims c where c.run_id = r.id), '[]'::jsonb),
    'sinks', r.sinks)
$$;

/* Adds to the wallet and the plunder total. */
create function pirates_private.credit(me uuid, g integer, j integer, d integer) returns void
language sql volatile set search_path = '' as $$
  update pirates.wallets set gold = gold + g, jewels = jewels + j, diamonds = diamonds + d, updated_at = now() where user_id = me;
  update pirates.stats set plunder = plunder + g where user_id = me;
$$;

/*
 * Locks the caller's run and says why it cannot pay out any more, or null when it can. A run past its time is closed on
 * the spot.
 */
create function pirates_private.live_run(me uuid, p_run uuid) returns text
language plpgsql volatile set search_path = '' as $$
declare r pirates.runs;
begin
  select * into r from pirates.runs where id = p_run and user_id = me for update;
  if not found then return 'no-run'; end if;
  if r.state <> 'active' then return 'not-active'; end if;
  if now() - r.started_at > make_interval(secs => pirates_private.rule('run_seconds')) then
    update pirates.runs set state = 'expired', finished_at = now() where id = r.id;
    return 'expired';
  end if;
  return null;
end $$;

/* Seconds since a moment, for the timing rules. */
create function pirates_private.since(t timestamptz) returns double precision
language sql stable set search_path = '' as $$
  select extract(epoch from now() - t)::double precision
$$;

/* Takes a price from the locked wallet. False when it is not enough. */
create function pirates_private.pay(me uuid, p pirates_private.prices) returns boolean
language plpgsql volatile set search_path = '' as $$
declare w pirates.wallets;
begin
  select * into w from pirates.wallets where user_id = me for update;
  if w.gold < p.gold or w.jewels < p.jewels or w.diamonds < p.diamonds then return false; end if;
  update pirates.wallets set gold = gold - p.gold, jewels = jewels - p.jewels, diamonds = diamonds - p.diamonds, updated_at = now()
  where user_id = me;
  return true;
end $$;

-- ------------------------------------------------------------------ runs and rewards

/*
 * Starts an operation at an island. The server picks the seed and so what lies under each dig site; the game places the
 * chests at the island's dig sites from the same seed. Abandons any run still going.
 */
create function public.pirates_start_run(p_op text, p_island text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare me uuid := pirates_private.me(); danger integer; s integer; loot jsonb; r pirates.runs;
begin
  perform pirates_private.ensure(me);
  if p_op is null or p_op !~ '^[a-z0-9][a-z0-9-]{0,31}$' then return pirates_private.refuse(me, 'rejected', 'op'); end if;
  select i.danger into danger from pirates_private.islands i where i.id = p_island;
  if danger is null then return pirates_private.refuse(me, 'rejected', 'island'); end if;
  if not pirates_private.allow(me, 'run', pirates_private.rule('runs_per_hour'), 3600) then return pirates_private.refuse(me, 'busy', 'runs'); end if;

  update pirates.runs set state = 'abandoned', finished_at = now() where user_id = me and state = 'active';
  s := 1 + floor(random() * 2147483646)::integer;
  loot := pirates_private.loot_table(s, danger);
  insert into pirates.runs (user_id, op_id, island_id, seed, loot, budget)
  values (me, p_op, p_island, s, loot, (select coalesce(sum((e ->> 'gold')::integer), 0) from jsonb_array_elements(loot) e))
  returning * into r;
  return jsonb_build_object('status', 'ok', 'run', pirates_private.run_json(r)) || pirates_private.economy(me);
end $$;

/*
 * Digs up one site of a run. Pays what the run's table says lies there, once, and not faster than a person can sail, land
 * and dig.
 */
create function public.pirates_claim_loot(p_run uuid, p_site text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare me uuid := pirates_private.me(); r pirates.runs; why text; site jsonb;
begin
  perform pirates_private.ensure(me);
  if not pirates_private.allow(me, 'reward', pirates_private.rule('rewards_per_minute'), 60) then return pirates_private.refuse(me, 'busy', 'rewards'); end if;
  why := pirates_private.live_run(me, p_run);
  select * into r from pirates.runs where id = p_run and user_id = me;
  if why is not null then return pirates_private.refuse(me, 'rejected', why); end if;
  select e into site from jsonb_array_elements(r.loot) e where e ->> 'site' = p_site;
  if site is null then return pirates_private.refuse(me, 'rejected', 'not-in-run'); end if;
  if exists (select 1 from pirates.claims where run_id = r.id and site_id = p_site) then return pirates_private.refuse(me, 'rejected', 'claimed'); end if;
  if pirates_private.since(r.started_at) < pirates_private.rule('claim_after_start')
     or (r.last_claim_at is not null and pirates_private.since(r.last_claim_at) < pirates_private.rule('claim_gap')) then
    return pirates_private.refuse(me, 'rejected', 'too-fast');
  end if;

  insert into pirates.claims (run_id, site_id, user_id, kind, qty, gold, jewels, diamonds)
  values (r.id, p_site, me, site ->> 'kind', (site ->> 'qty')::integer, (site ->> 'gold')::integer, (site ->> 'jewels')::integer,
    (site ->> 'diamonds')::integer)
  on conflict do nothing;
  if not found then return pirates_private.refuse(me, 'rejected', 'claimed'); end if;
  update pirates.runs set last_claim_at = now() where id = r.id;
  perform pirates_private.credit(me, (site ->> 'gold')::integer, (site ->> 'jewels')::integer, (site ->> 'diamonds')::integer);
  update pirates.stats set digs = digs + 1 where user_id = me;
  return jsonb_build_object('status', 'ok', 'loot', site, 'stats', pirates_private.stats_of(me)) || pirates_private.economy(me);
end $$;

/* The reward for sinking an enemy ship of a class during a run. Capped per run and per hour. */
create function public.pirates_sink_reward(p_run uuid, p_class text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare me uuid := pirates_private.me(); r pirates.runs; why text; p pirates_private.prices;
begin
  perform pirates_private.ensure(me);
  if not pirates_private.allow(me, 'reward', pirates_private.rule('rewards_per_minute'), 60) then return pirates_private.refuse(me, 'busy', 'rewards'); end if;
  select * into p from pirates_private.prices where kind = 'sink' and id = p_class and level = 0;
  if not found then return pirates_private.refuse(me, 'rejected', 'unknown'); end if;
  why := pirates_private.live_run(me, p_run);
  select * into r from pirates.runs where id = p_run and user_id = me;
  if why is not null then return pirates_private.refuse(me, 'rejected', why); end if;
  if pirates_private.since(r.started_at) < pirates_private.rule('sink_after_start')
     or (r.last_sink_at is not null and pirates_private.since(r.last_sink_at) < pirates_private.rule('sink_gap')) then
    return pirates_private.refuse(me, 'rejected', 'too-fast');
  end if;
  if r.sinks >= pirates_private.rule('sinks_per_run') or pirates_private.recent(me, 'sunk', 3600) >= pirates_private.rule('sinks_per_hour') then
    return pirates_private.refuse(me, 'rejected', 'cap');
  end if;

  update pirates.runs set sinks = sinks + 1, last_sink_at = now() where id = r.id;
  perform pirates_private.note(me, 'sunk');
  perform pirates_private.credit(me, p.gold, p.jewels, p.diamonds);
  update pirates.stats set ships_sunk = ships_sunk + 1 where user_id = me;
  return jsonb_build_object('status', 'ok', 'reward', jsonb_build_object('gold', p.gold, 'jewels', p.jewels, 'diamonds', p.diamonds),
    'stats', pirates_private.stats_of(me)) || pirates_private.economy(me);
end $$;

/* Ends a run: success, failed or abandoned. Adds its length (at most the run limit) to the play time. */
create function public.pirates_finish_run(p_run uuid, p_outcome text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare me uuid := pirates_private.me(); r pirates.runs; why text; secs double precision;
begin
  perform pirates_private.ensure(me);
  if p_outcome is null or p_outcome not in ('success', 'failed', 'abandoned') then return pirates_private.refuse(me, 'rejected', 'outcome'); end if;
  why := pirates_private.live_run(me, p_run);
  select * into r from pirates.runs where id = p_run and user_id = me;
  if why is not null and why <> 'expired' then return pirates_private.refuse(me, 'rejected', why); end if;
  secs := least(greatest(pirates_private.since(r.started_at), 0), pirates_private.rule('run_seconds'));
  if why is null then update pirates.runs set state = p_outcome, finished_at = now() where id = r.id; end if;
  update pirates.stats set play_seconds = play_seconds + secs::bigint, runs = runs + (p_outcome = 'success' and why is null)::integer
  where user_id = me;
  select * into r from pirates.runs where id = r.id;
  return jsonb_build_object('status', case when why is null then 'ok' else 'rejected' end, 'reason', why,
    'run', pirates_private.run_json(r), 'stats', pirates_private.stats_of(me)) || pirates_private.economy(me);
end $$;

/* The run still going, if any (after a reload the game picks it up again). */
create function public.pirates_active_run() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare me uuid := pirates_private.me(); r pirates.runs;
begin
  select * into r from pirates.runs where user_id = me and state = 'active'
    and started_at > now() - make_interval(secs => pirates_private.rule('run_seconds'));
  return jsonb_build_object('status', 'ok', 'run', case when found then pirates_private.run_json(r) end);
end $$;

-- ------------------------------------------------------------------ the shipyard

/*
 * Buys the next level of an upgrade track. p_level, when given, must be that next level: a double tap then buys once,
 * not twice.
 */
create function public.pirates_buy_upgrade(p_track text, p_level integer default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare me uuid := pirates_private.me(); o pirates.owned; cur integer; p pirates_private.prices;
begin
  perform pirates_private.ensure(me);
  if not pirates_private.allow(me, 'shop', pirates_private.rule('shop_per_minute'), 60) then return pirates_private.refuse(me, 'busy', 'shop'); end if;
  select * into o from pirates.owned where user_id = me for update;
  if p_track is null or not (o.upgrades ? p_track) then return pirates_private.refuse(me, 'rejected', 'unknown'); end if;
  cur := (o.upgrades ->> p_track)::integer;
  if cur >= 5 then return pirates_private.refuse(me, 'rejected', 'max-level'); end if;
  if p_level is not null and p_level <> cur + 1 then return pirates_private.refuse(me, 'rejected', 'level'); end if;
  select * into p from pirates_private.prices where kind = 'upgrade' and id = p_track and level = cur + 1;
  if not pirates_private.pay(me, p) then return pirates_private.refuse(me, 'rejected', 'not-enough'); end if;
  update pirates.owned set upgrades = jsonb_set(upgrades, array[p_track], to_jsonb(cur + 1)), updated_at = now() where user_id = me;
  return jsonb_build_object('status', 'ok', 'level', cur + 1) || pirates_private.economy(me);
end $$;

/* Buys a ship class and sails it from now on. */
create function public.pirates_buy_ship(p_class text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare me uuid := pirates_private.me(); o pirates.owned; p pirates_private.prices;
begin
  perform pirates_private.ensure(me);
  if not pirates_private.allow(me, 'shop', pirates_private.rule('shop_per_minute'), 60) then return pirates_private.refuse(me, 'busy', 'shop'); end if;
  select * into p from pirates_private.prices where kind = 'ship' and id = p_class and level = 0;
  if not found then return pirates_private.refuse(me, 'rejected', 'unknown'); end if;
  select * into o from pirates.owned where user_id = me for update;
  if p_class = any (o.ships) then return pirates_private.refuse(me, 'rejected', 'owned'); end if;
  if not pirates_private.pay(me, p) then return pirates_private.refuse(me, 'rejected', 'not-enough'); end if;
  update pirates.owned set ships = ships || p_class, ship = p_class, updated_at = now() where user_id = me;
  return jsonb_build_object('status', 'ok') || pirates_private.economy(me);
end $$;

/* Unlocks an ammunition type for good. */
create function public.pirates_buy_ammo(p_ammo text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare me uuid := pirates_private.me(); o pirates.owned; p pirates_private.prices;
begin
  perform pirates_private.ensure(me);
  if not pirates_private.allow(me, 'shop', pirates_private.rule('shop_per_minute'), 60) then return pirates_private.refuse(me, 'busy', 'shop'); end if;
  select * into p from pirates_private.prices where kind = 'ammo' and id = p_ammo and level = 0;
  if not found then return pirates_private.refuse(me, 'rejected', 'unknown'); end if;
  select * into o from pirates.owned where user_id = me for update;
  if p_ammo = any (o.ammo) then return pirates_private.refuse(me, 'rejected', 'owned'); end if;
  if not pirates_private.pay(me, p) then return pirates_private.refuse(me, 'rejected', 'not-enough'); end if;
  update pirates.owned set ammo = ammo || p_ammo, updated_at = now() where user_id = me;
  return jsonb_build_object('status', 'ok') || pirates_private.economy(me);
end $$;

/* Sails another ship the player already owns. */
create function public.pirates_select_ship(p_class text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare me uuid := pirates_private.me(); o pirates.owned;
begin
  perform pirates_private.ensure(me);
  if not pirates_private.allow(me, 'shop', pirates_private.rule('shop_per_minute'), 60) then return pirates_private.refuse(me, 'busy', 'shop'); end if;
  select * into o from pirates.owned where user_id = me for update;
  if p_class is null or not (p_class = any (o.ships)) then return pirates_private.refuse(me, 'rejected', 'not-owned'); end if;
  update pirates.owned set ship = p_class, updated_at = now() where user_id = me;
  return jsonb_build_object('status', 'ok') || pirates_private.economy(me);
end $$;

revoke all on all tables in schema pirates from public, anon, authenticated;
revoke all on all functions in schema pirates_private from public, anon, authenticated;
revoke all on function public.pirates_start_run(text, text), public.pirates_claim_loot(uuid, text), public.pirates_sink_reward(uuid, text),
  public.pirates_finish_run(uuid, text), public.pirates_active_run(), public.pirates_buy_upgrade(text, integer),
  public.pirates_buy_ship(text), public.pirates_buy_ammo(text), public.pirates_select_ship(text) from public, anon, authenticated;
grant execute on function public.pirates_start_run(text, text), public.pirates_claim_loot(uuid, text), public.pirates_sink_reward(uuid, text),
  public.pirates_finish_run(uuid, text), public.pirates_active_run(), public.pirates_buy_upgrade(text, integer),
  public.pirates_buy_ship(text), public.pirates_buy_ammo(text), public.pirates_select_ship(text) to authenticated;
