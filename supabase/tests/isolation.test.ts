import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MIGRATIONS, SNAPSHOT, migrationFiles, standIn } from './stand-in';

/**
 * Pirates shares its Supabase project with Shift-back. These tests prove the Pirates migrations apply on top of
 * Shift-back's objects and leave every one of them exactly as it was.
 */

const SHIFT_BACK_TABLES = ['profiles', 'saves', 'feedback', 'play_sessions'];
const SHIFT_BACK_FUNCTIONS = ['save_progress', 'my_data', 'record_play', 'send_feedback', 'delete_my_account', 'admin_player', 'admin_players', 'am_i_admin', 'new_user'];

/** The SQL of every migration without comments, so a name in a comment does not count. */
const statements = () =>
  migrationFiles().map((f) => ({
    f,
    sql: readFileSync(`${MIGRATIONS}/${f}`, 'utf8').replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/--[^\n]*/g, ' ').toLowerCase(),
  }));

describe('living next to Shift-back', () => {
  it('applies cleanly on top of Shift-back and changes none of its objects', async () => {
    const before = await standIn({ migrations: false });
    const after = await standIn();
    const a = (await before.db.query<{ s: unknown }>(SNAPSHOT)).rows[0].s;
    const b = (await after.db.query<{ s: unknown }>(SNAPSHOT)).rows[0].s;
    expect(b).toEqual(a);
    // The snapshot really covers them (so an empty result cannot pass by accident).
    expect(JSON.stringify(a)).toContain('on_auth_user_created');
    expect(JSON.stringify(a)).toContain('private.new_user');
    expect(JSON.stringify(a)).toContain('play_sessions');
  });

  it('also applies on an empty project', async () => {
    const s = await standIn({ shiftBack: false });
    expect((await s.db.query(`select 1 from pg_namespace where nspname in ('pirates', 'pirates_private')`)).rows).toHaveLength(2);
  });

  it('keeps Shift-back working: its sign-up trigger still makes its profile, and Pirates data comes only on demand', async () => {
    const s = await standIn();
    const A = '00000000-0000-4000-8000-0000000000aa';
    await s.users(A);
    expect((await s.db.query('select id from public.profiles')).rows).toEqual([{ id: A }]);
    expect((await s.db.query('select id from pirates.profiles')).rows).toEqual([]);
    await s.rpc(A, 'pirates_load');
    expect((await s.db.query('select id from pirates.profiles')).rows).toEqual([{ id: A }]);
    // Shift-back's delete_my_account removes the login, and with it all Pirates data (on delete cascade).
    await s.as(A, () => s.db.query('select public.delete_my_account()'));
    for (const t of ['profiles', 'wallets', 'owned', 'stats']) expect((await s.db.query(`select * from pirates.${t}`)).rows).toEqual([]);
  });

  it('adds nothing to public but pirates_ functions, and nothing to the private schema', async () => {
    const before = await standIn({ migrations: false });
    const after = await standIn();
    const names = async (db: typeof before.db) =>
      (await db.query<{ n: string }>(`
        select c.relname n from pg_class c join pg_namespace s on s.oid = c.relnamespace where s.nspname in ('public', 'private')
        union all select p.proname from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname in ('public', 'private')
        union all select t.typname from pg_type t join pg_namespace s on s.oid = t.typnamespace where s.nspname in ('public', 'private') and t.typtype <> 'c' and t.typelem = 0
        order by 1`)).rows.map((r) => r.n);
    const a = await names(before.db), b = await names(after.db);
    const added = b.filter((n) => !a.includes(n));
    expect(added.length).toBeGreaterThan(10);
    for (const n of added) expect(n).toMatch(/^pirates_/);
    expect(b.filter((n) => !added.includes(n))).toEqual(a);
  });

  it('never names a Shift-back object in a statement', () => {
    for (const { f, sql } of statements()) {
      // `private.` alone (Shift-back's schema), not `pirates_private.`.
      expect(sql, f).not.toMatch(/(^|[^a-z0-9_])private\./);
      expect(sql, f).not.toMatch(/schema\s+(if\s+(not\s+)?exists\s+)?private\b/);
      for (const t of SHIFT_BACK_TABLES) expect(sql, `${f}: public.${t}`).not.toMatch(new RegExp(`public\\.${t}\\b`));
      for (const fn of SHIFT_BACK_FUNCTIONS) expect(sql, `${f}: ${fn}`).not.toMatch(new RegExp(`(^|[^a-z0-9_])${fn}\\b`));
      // Nothing in public but pirates_ functions, no triggers on auth tables, no project-wide default changes.
      for (const m of sql.matchAll(/create\s+(or\s+replace\s+)?(table|view|function|type|sequence|trigger)\s+(if\s+not\s+exists\s+)?([a-z0-9_.]+)/g))
        expect(m[4], `${f}: ${m[0]}`).toMatch(/^(pirates\.|pirates_private\.|public\.pirates_)/);
      for (const m of sql.matchAll(/create\s+(unique\s+)?(index|policy)\s[^;]*?\son\s+([a-z0-9_.]+)/g))
        expect(m[3], `${f}: ${m[0]}`).toMatch(/^(pirates|pirates_private)\./);
      expect(sql, f).not.toMatch(/create\s+trigger/);
      expect(sql, f).not.toMatch(/alter\s+default\s+privileges/);
      expect(sql, f).not.toMatch(/(alter|drop|grant[^;]*on|revoke[^;]*on)\s+(table\s+)?auth\./);
      expect(sql, f).not.toMatch(/alter\s+table\s+(public|auth)\./);
      expect(sql, f).not.toMatch(/\bdrop\s+/);
      // Every grant and revoke in public is on a pirates_ function.
      for (const m of sql.matchAll(/(grant|revoke)\s[^;]*?\son\s+function\s+([^;]*?)\s+(to|from)\s/g))
        for (const name of m[2].split(/\),\s*/)) expect(name.trim(), `${f}: ${m[0]}`).toMatch(/^public\.pirates_/);
      for (const m of sql.matchAll(/(grant|revoke)\s[^;]*?\son\s+(schema|all\s+tables\s+in\s+schema|all\s+functions\s+in\s+schema|table)?\s*([a-z0-9_., ]+?)\s+(to|from)\s/g))
        if (!/^public\.pirates_/.test(m[3].trim())) expect(m[3].trim(), `${f}: ${m[0]}`).toMatch(/^(pirates|pirates_private)(,\s*(pirates|pirates_private))?$|^pirates\.|^pirates_private\./);
    }
  });

  it('gives players no rights on the Pirates schemas, and every public function checks its caller in SQL', async () => {
    const s = await standIn();
    const schemaAcl = await s.db.query<{ n: string; anon: boolean; auth: boolean }>(`
      select nspname n, has_schema_privilege('anon', oid, 'usage') anon, has_schema_privilege('authenticated', oid, 'usage') auth
      from pg_namespace where nspname in ('pirates', 'pirates_private') order by 1`);
    expect(schemaAcl.rows).toEqual([{ n: 'pirates', anon: false, auth: false }, { n: 'pirates_private', anon: false, auth: false }]);

    const fns = await s.db.query<{ name: string; definer: boolean; config: string[] | null; anon: boolean; auth: boolean }>(`
      select p.proname name, p.prosecdef definer, p.proconfig config,
        has_function_privilege('anon', p.oid, 'execute') anon, has_function_privilege('authenticated', p.oid, 'execute') auth
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname like 'pirates\\_%' order by 1`);
    expect(fns.rows.length).toBeGreaterThanOrEqual(15);
    for (const f of fns.rows) {
      expect(f.definer, f.name).toBe(true);
      expect(f.config, f.name).toEqual(['search_path=""']);
      expect(f.auth, f.name).toBe(true);
      expect(f.anon, f.name).toBe(f.name === 'pirates_leaderboard');
    }
    // Helpers: nobody but the owner.
    const helpers = await s.db.query<{ name: string; config: string[] | null; anon: boolean; auth: boolean }>(`
      select p.proname name, p.proconfig config, has_function_privilege('anon', p.oid, 'execute') anon, has_function_privilege('authenticated', p.oid, 'execute') auth
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'pirates_private'`);
    for (const f of helpers.rows) expect([f.name, f.config, f.anon, f.auth]).toEqual([f.name, ['search_path=""'], false, false]);
    // Every table has row level security on, as a second lock.
    const rls = await s.db.query<{ t: string; rls: boolean }>(`select relname t, relrowsecurity rls from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'pirates' and relkind = 'r'`);
    expect(rls.rows.length).toBe(9);
    for (const r of rls.rows) expect(r, r.t).toEqual({ t: r.t, rls: true });
  });
});
