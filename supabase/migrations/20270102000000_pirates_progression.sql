-- Progression: new upgrade tracks (musket, blunderbuss, grenades, cargo, figurehead, captain's gear) and rewards for
-- finishing tasks (story chapters, bounties, rescues, deliveries, map fragments, legendary hunts, daily jobs).
-- Additive only, and only inside the Pirates objects: schemas pirates / pirates_private and public.pirates_* functions.
-- Mirrors UPGRADES and TASK_REWARDS in game/src/story/data.ts and RULES / completeTask in game/src/game/cloud-rules.ts.

-- ------------------------------------------------------------------ prices

insert into pirates_private.prices (kind, id, level, gold, jewels, diamonds) values
  ('upgrade', 'musket', 1, 1200, 0, 0), ('upgrade', 'musket', 2, 2600, 0, 0), ('upgrade', 'musket', 3, 5000, 2, 0),
  ('upgrade', 'musket', 4, 9000, 4, 0), ('upgrade', 'musket', 5, 15000, 0, 2),
  ('upgrade', 'blunderbuss', 1, 1500, 0, 0), ('upgrade', 'blunderbuss', 2, 3200, 0, 0), ('upgrade', 'blunderbuss', 3, 6000, 2, 0),
  ('upgrade', 'blunderbuss', 4, 10000, 4, 0), ('upgrade', 'blunderbuss', 5, 16000, 0, 2),
  ('upgrade', 'grenades', 1, 800, 0, 0), ('upgrade', 'grenades', 2, 2000, 0, 0), ('upgrade', 'grenades', 3, 4200, 2, 0),
  ('upgrade', 'grenades', 4, 8000, 4, 0), ('upgrade', 'grenades', 5, 14000, 0, 2),
  ('upgrade', 'cargo', 1, 600, 0, 0), ('upgrade', 'cargo', 2, 1500, 0, 0), ('upgrade', 'cargo', 3, 3500, 1, 0),
  ('upgrade', 'cargo', 4, 7000, 3, 0), ('upgrade', 'cargo', 5, 12000, 0, 2),
  ('upgrade', 'figurehead', 1, 1000, 0, 0), ('upgrade', 'figurehead', 2, 2500, 0, 0), ('upgrade', 'figurehead', 3, 5000, 2, 0),
  ('upgrade', 'figurehead', 4, 9000, 4, 0), ('upgrade', 'figurehead', 5, 16000, 0, 2),
  ('upgrade', 'gear', 1, 700, 0, 0), ('upgrade', 'gear', 2, 1800, 0, 0), ('upgrade', 'gear', 3, 4000, 2, 0),
  ('upgrade', 'gear', 4, 7500, 4, 0), ('upgrade', 'gear', 5, 13000, 0, 2);

/* What finishing each kind of task pays. Mirrors TASK_REWARDS in game/src/story/data.ts. */
create table pirates_private.task_rewards (
  id text primary key,
  gold integer not null check (gold >= 0),
  jewels integer not null default 0 check (jewels >= 0),
  diamonds integer not null default 0 check (diamonds >= 0)
);
insert into pirates_private.task_rewards (id, gold, jewels, diamonds) values
  ('story', 600, 0, 0), ('bounty', 450, 0, 0), ('rescue', 400, 0, 0), ('delivery', 350, 0, 0),
  ('fragments', 500, 1, 0), ('legend', 2500, 3, 1), ('daily', 300, 1, 0);

-- ------------------------------------------------------------------ the new tracks in what players own

/* Upgrade levels: the seven original tracks always, the newer ones when present, each 0..5. */
create or replace function pirates_private.upgrades_ok(u jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select jsonb_typeof(u) = 'object'
    and u ?& array['hull', 'sails', 'cannons', 'crew', 'blade', 'pistol', 'vitality']
    and not exists (
      select 1 from jsonb_each(u) e
      where e.key <> all (array['hull', 'sails', 'cannons', 'crew', 'blade', 'pistol', 'vitality',
                                'musket', 'blunderbuss', 'grenades', 'cargo', 'figurehead', 'gear'])
         or jsonb_typeof(e.value) <> 'number' or e.value::text !~ '^[0-5]$')
$$;

alter table pirates.owned alter column upgrades set default
  '{"hull": 0, "sails": 0, "cannons": 0, "crew": 0, "blade": 0, "pistol": 0, "vitality": 0,
    "musket": 0, "blunderbuss": 0, "grenades": 0, "cargo": 0, "figurehead": 0, "gear": 0}'::jsonb;
-- Existing players get the new tracks at level 0 (their own levels win).
update pirates.owned
set upgrades = '{"musket": 0, "blunderbuss": 0, "grenades": 0, "cargo": 0, "figurehead": 0, "gear": 0}'::jsonb || upgrades
where not (upgrades ?& array['musket', 'blunderbuss', 'grenades', 'cargo', 'figurehead', 'gear']);

/*
 * Buys the next level of an upgrade track. p_level, when given, must be that next level: a double tap then buys once,
 * not twice. A track is known when it has prices.
 */
create or replace function public.pirates_buy_upgrade(p_track text, p_level integer default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare me uuid := pirates_private.me(); o pirates.owned; cur integer; p pirates_private.prices;
begin
  perform pirates_private.ensure(me);
  if not pirates_private.allow(me, 'shop', pirates_private.rule('shop_per_minute'), 60) then return pirates_private.refuse(me, 'busy', 'shop'); end if;
  select * into o from pirates.owned where user_id = me for update;
  if p_track is null or not exists (select 1 from pirates_private.prices x where x.kind = 'upgrade' and x.id = p_track) then
    return pirates_private.refuse(me, 'rejected', 'unknown');
  end if;
  cur := coalesce((o.upgrades ->> p_track)::integer, 0);
  if cur >= 5 then return pirates_private.refuse(me, 'rejected', 'max-level'); end if;
  if p_level is not null and p_level <> cur + 1 then return pirates_private.refuse(me, 'rejected', 'level'); end if;
  select * into p from pirates_private.prices where kind = 'upgrade' and id = p_track and level = cur + 1;
  if not pirates_private.pay(me, p) then return pirates_private.refuse(me, 'rejected', 'not-enough'); end if;
  update pirates.owned set upgrades = jsonb_set(upgrades, array[p_track], to_jsonb(cur + 1)), updated_at = now() where user_id = me;
  return jsonb_build_object('status', 'ok', 'level', cur + 1) || pirates_private.economy(me);
end $$;

-- ------------------------------------------------------------------ task rewards

alter table pirates.runs add column task_paid boolean not null default false;
create index runs_task_paid on pirates.runs (user_id, op_id) where task_paid;

/* The rules, with the two for tasks added. Mirrors RULES in game/src/game/cloud-rules.ts. */
create or replace function pirates_private.rule(name text) returns integer
language sql immutable set search_path = '' as $$
  select case name
    when 'start_gold' then 250           -- START.gold
    when 'save_bytes' then 32768         -- largest save
    when 'saves_per_minute' then 30
    when 'shop_per_minute' then 30       -- buy_* and select_ship calls
    when 'rewards_per_minute' then 60    -- claim_loot, sink_reward and complete_task calls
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
    when 'task_after_start' then 45      -- no task is done faster than this
    when 'tasks_per_hour' then 20
  end
$$;

/*
 * Pays a finished task once and closes its run as a success. The kind must fit the run's operation: side tasks are named
 * after their kind ('bounty-...'), any other operation is a story chapter. Story chapters, daily jobs and legendary hunts
 * pay once per operation id, ever.
 */
create function public.pirates_complete_task(p_run uuid, p_kind text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare me uuid := pirates_private.me(); r pirates.runs; why text; p pirates_private.task_rewards; secs double precision;
begin
  perform pirates_private.ensure(me);
  if not pirates_private.allow(me, 'reward', pirates_private.rule('rewards_per_minute'), 60) then return pirates_private.refuse(me, 'busy', 'rewards'); end if;
  select * into p from pirates_private.task_rewards where id = p_kind;
  if not found then return pirates_private.refuse(me, 'rejected', 'unknown'); end if;
  why := pirates_private.live_run(me, p_run);
  if why is not null then return pirates_private.refuse(me, 'rejected', why); end if;
  select * into r from pirates.runs where id = p_run and user_id = me;
  if (p_kind = 'story' and r.op_id ~ '^(bounty|rescue|delivery|fragments|legend|daily|patrol|c)(-|$)')
     or (p_kind <> 'story' and r.op_id !~ ('^' || p_kind || '(-|$)')) then
    return pirates_private.refuse(me, 'rejected', 'not-in-run');
  end if;
  if p_kind in ('story', 'daily', 'legend')
     and exists (select 1 from pirates.runs x where x.user_id = me and x.op_id = r.op_id and x.task_paid) then
    return pirates_private.refuse(me, 'rejected', 'claimed');
  end if;
  if pirates_private.since(r.started_at) < pirates_private.rule('task_after_start') then return pirates_private.refuse(me, 'rejected', 'too-fast'); end if;
  if (select count(*) from pirates.runs x where x.user_id = me and x.task_paid and x.finished_at > now() - interval '1 hour')
     >= pirates_private.rule('tasks_per_hour') then
    return pirates_private.refuse(me, 'rejected', 'cap');
  end if;
  secs := least(greatest(pirates_private.since(r.started_at), 0), pirates_private.rule('run_seconds'));
  update pirates.runs set task_paid = true, state = 'success', finished_at = now() where id = r.id;
  perform pirates_private.credit(me, p.gold, p.jewels, p.diamonds);
  update pirates.stats set play_seconds = play_seconds + secs::bigint, runs = runs + 1 where user_id = me;
  select * into r from pirates.runs where id = r.id;
  return jsonb_build_object('status', 'ok', 'reward', jsonb_build_object('gold', p.gold, 'jewels', p.jewels, 'diamonds', p.diamonds),
    'run', pirates_private.run_json(r), 'stats', pirates_private.stats_of(me)) || pirates_private.economy(me);
end $$;

revoke all on all tables in schema pirates from public, anon, authenticated;
revoke all on all functions in schema pirates_private from public, anon, authenticated;
revoke all on function public.pirates_complete_task(uuid, text), public.pirates_buy_upgrade(text, integer) from public, anon, authenticated;
grant execute on function public.pirates_complete_task(uuid, text), public.pirates_buy_upgrade(text, integer) to authenticated;
