/**
 * An in-memory stand-in for the shared Supabase project: Supabase's roles and `auth` schema, a copy of the Shift-back
 * objects that already live there, and then the Pirates migrations on top. Needs no Supabase project and no network.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

export const MIGRATIONS = 'supabase/migrations';
export const migrationFiles = () => readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql')).sort();

/** Supabase's roles and auth.uid(), which reads the caller from a session setting here. */
const SUPABASE = `
  create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
  create schema auth; grant usage on schema auth to anon, authenticated, service_role;
  create table auth.users (id uuid primary key, email text, is_anonymous boolean not null default false,
    raw_user_meta_data jsonb not null default '{}', created_at timestamptz not null default now());
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
  grant usage on schema public to anon, authenticated, service_role;
  -- Supabase hands these out by default in public; the migrations must not depend on them being taken back.
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;`;

/** What Shift-back already has in the shared project (shapes only). The Pirates migrations must leave all of it alone. */
export const SHIFT_BACK = `
  create table public.profiles (id uuid primary key references auth.users (id) on delete cascade, display_name text not null default 'Pranith');
  create table public.saves (user_id uuid primary key references auth.users (id) on delete cascade, data jsonb not null, revision integer not null default 1);
  create table public.feedback (user_id uuid primary key references auth.users (id) on delete cascade, stars smallint not null, comment text not null default '');
  create table public.play_sessions (id bigserial primary key, user_id uuid references auth.users (id) on delete cascade, seconds integer);
  alter table public.profiles enable row level security;
  alter table public.saves enable row level security;
  alter table public.feedback enable row level security;
  alter table public.play_sessions enable row level security;
  revoke all on public.profiles, public.saves, public.feedback, public.play_sessions from public, anon, authenticated;
  grant select on public.profiles, public.saves to authenticated;
  create policy "read own profile" on public.profiles for select to authenticated using (id = (select auth.uid()));
  create schema private;
  revoke all on schema private from public, anon, authenticated;
  create function private.world_index(id text) returns integer language sql immutable set search_path = '' as $$ select 1 $$;
  create function private.new_user() returns trigger language plpgsql security definer set search_path = '' as $$
  begin insert into public.profiles (id) values (new.id); return new; end $$;
  create trigger on_auth_user_created after insert on auth.users for each row execute function private.new_user();
  create function public.save_progress(p_data jsonb, p_revision integer, p_import boolean default false) returns jsonb language sql security definer set search_path = '' as $$ select '{}'::jsonb $$;
  create function public.my_data() returns jsonb language sql security definer set search_path = '' as $$ select '{}'::jsonb $$;
  create function public.record_play(p_seconds integer) returns void language sql security definer set search_path = '' as $$ select $$;
  create function public.send_feedback(p_stars integer, p_comment text, p_world text default null) returns void language sql security definer set search_path = '' as $$ select $$;
  create function public.delete_my_account() returns void language sql security definer set search_path = '' as $$ delete from auth.users where id = auth.uid() $$;
  create function public.admin_player(p_id uuid) returns jsonb language sql security definer set search_path = '' as $$ select '{}'::jsonb $$;
  create function public.admin_players() returns jsonb language sql security definer set search_path = '' as $$ select '{}'::jsonb $$;
  create function public.am_i_admin() returns boolean language sql security definer set search_path = '' as $$ select false $$;
  revoke all on function public.save_progress(jsonb, integer, boolean), public.my_data(), public.record_play(integer),
    public.send_feedback(integer, text, text), public.delete_my_account(), public.admin_player(uuid), public.admin_players(),
    public.am_i_admin() from public, anon;`;

/** Everything about the Shift-back objects that a migration could change: columns, rights, policies, code, triggers. */
export const SNAPSHOT = `
  select jsonb_build_object(
    'tables', (select jsonb_agg(jsonb_build_object('t', c.relname, 'acl', c.relacl::text, 'rls', c.relrowsecurity,
        'cols', (select jsonb_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod) || ':' || coalesce(a.attacl::text, '') order by a.attnum)
                 from pg_attribute a where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped),
        'policies', (select jsonb_agg(p.polname || ':' || pg_get_expr(p.polqual, p.polrelid) order by p.polname) from pg_policy p where p.polrelid = c.oid),
        'triggers', (select jsonb_agg(t.tgname || ':' || pg_get_triggerdef(t.oid) order by t.tgname) from pg_trigger t where t.tgrelid = c.oid and not t.tgisinternal))
      order by c.relname)
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where (n.nspname = 'public' and c.relname in ('profiles', 'saves', 'feedback', 'play_sessions')) or (n.nspname = 'auth' and c.relname = 'users')),
    'functions', (select jsonb_agg(n.nspname || '.' || p.proname || ':' || pg_get_functiondef(p.oid) || ':' || coalesce(p.proacl::text, '') order by n.nspname, p.proname)
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'private' or (n.nspname = 'public' and p.proname not like 'pirates\\_%')),
    'private_relations', (select coalesce(jsonb_agg(c.relname order by c.relname), '[]') from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'private'),
    'schemas', (select jsonb_agg(nspname || ':' || coalesce(nspacl::text, '') order by nspname) from pg_namespace where nspname in ('public', 'private', 'auth'))
  ) s`;

export const ID = {
  A: '00000000-0000-4000-8000-00000000000a',
  B: '00000000-0000-4000-8000-00000000000b',
  C: '00000000-0000-4000-8000-00000000000c',
};

export interface StandIn {
  db: PGlite;
  /** Runs `run` as a signed-in player (or a visitor who is not signed in, for null). */
  as<T>(user: string | null, run: () => Promise<T>): Promise<T>;
  /** Calls public.<fn>(args) as `user` and answers with its jsonb result. */
  rpc<T = Record<string, unknown>>(user: string | null, fn: string, ...args: unknown[]): Promise<T>;
  /** Calls public.<fn>(name => value, ...) as `user`, the way supabase-js rpc() does. */
  call<T = unknown>(user: string | null, fn: string, args: Record<string, unknown>): Promise<T>;
  /** Adds logins to auth.users (the Shift-back trigger gives each a Shift-back profile, as on the real project). */
  users(...ids: string[]): Promise<void>;
  /** Pretends a run started this many seconds ago and its last dig/sink happened long ago. */
  age(runId: string, seconds: number): Promise<void>;
}

export async function standIn(o: { shiftBack?: boolean; migrations?: boolean } = {}): Promise<StandIn> {
  const db = new PGlite();
  await db.exec(SUPABASE);
  if (o.shiftBack !== false) await db.exec(SHIFT_BACK);
  if (o.migrations !== false) for (const f of migrationFiles()) await db.exec(readFileSync(`${MIGRATIONS}/${f}`, 'utf8'));

  async function as<T>(user: string | null, run: () => Promise<T>): Promise<T> {
    await db.exec(`select set_config('test.uid', '${user ?? ''}', false); set role ${user ? 'authenticated' : 'anon'};`);
    try {
      return await run();
    } finally {
      await db.exec('reset role');
    }
  }
  const rpc = <T,>(user: string | null, fn: string, ...args: unknown[]) =>
    as(user, async () => {
      const values = args.map((a) => (a !== null && typeof a === 'object' ? JSON.stringify(a) : a));
      const r = await db.query<{ r: T }>(`select public.${fn}(${values.map((_, i) => `$${i + 1}`).join(', ')}) r`, values);
      return r.rows[0].r;
    });
  const call = <T,>(user: string | null, fn: string, args: Record<string, unknown>) =>
    as(user, async () => {
      if (!/^pirates_[a-z_]+$/.test(fn)) throw new Error(`not a Pirates function: ${fn}`);
      const keys = Object.keys(args).filter((k) => /^p_[a-z_]+$/.test(k));
      const values = keys.map((k) => (args[k] !== null && typeof args[k] === 'object' ? JSON.stringify(args[k]) : args[k]));
      const sql = `select * from public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) r`;
      const rows = (await db.query<Record<string, unknown>>(sql, values)).rows;
      // A function returning a table answers rows; one returning jsonb answers a single value, as PostgREST does.
      return (rows.length === 1 && 'r' in rows[0] && Object.keys(rows[0]).length === 1 ? rows[0].r : rows) as T;
    });
  const users = async (...ids: string[]) => {
    for (const id of ids) await db.query('insert into auth.users (id, email) values ($1, $2) on conflict do nothing', [id, `${id.slice(-1)}@test.dev`]);
  };
  const age = async (runId: string, seconds: number) => {
    await db.query(`update pirates.runs set started_at = now() - make_interval(secs => $2), last_claim_at = null, last_sink_at = null where id = $1`, [runId, seconds]);
  };
  return { db, as, rpc, call, users, age };
}
