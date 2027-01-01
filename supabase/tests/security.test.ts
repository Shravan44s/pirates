import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ID, standIn, type StandIn } from './stand-in';

/** Attacks the real migrations in an in-memory Postgres, the way a player with the public key could. */
const { A, B, C } = ID;
let s: StandIn;

type Ans = {
  status: string; reason?: string | null; wallet: { gold: number; jewels: number; diamonds: number };
  owned: { ships: string[]; ship: string; upgrades: Record<string, number>; ammo: string[] };
  run?: { id: string; seed: number; sites: { site: string; gold: number; jewels: number; diamonds: number }[]; danger: number };
  loot?: { site: string; gold: number }; level?: number; stats?: Record<string, number>; revision?: number; data?: unknown;
  credited?: { gold: number; jewels: number; diamonds: number }; saveImported?: boolean; save?: { data: unknown; revision: number } | null; profile?: { captainName: string; appearance: unknown };
};
const call = (user: string | null, fn: string, args: Record<string, unknown> = {}) => s.call<Ans>(user, fn, args);
const denied = /permission denied|not signed in/;
const gold = (user: string, g: number, j = 0, d = 0) => s.db.query('update pirates.wallets set gold = $2, jewels = $3, diamonds = $4 where user_id = $1', [user, g, j, d]);
async function run(user: string, island = 'storms-eye', ago = 120) {
  const r = await call(user, 'pirates_start_run', { p_op: 'treasure-hunt', p_island: island });
  expect(r.status).toBe('ok');
  await s.age(r.run!.id, ago);
  return r.run!;
}
const claim = (user: string, runId: string, site: string) => call(user, 'pirates_claim_loot', { p_run: runId, p_site: site });
const sink = (user: string, runId: string, cls: string) => call(user, 'pirates_sink_reward', { p_run: runId, p_class: cls });
/** Lets the minimum gaps between digs and sinks pass. */
const later = (runId: string) => s.db.query(`update pirates.runs set last_claim_at = now() - interval '1 minute', last_sink_at = now() - interval '1 minute' where id = $1`, [runId]);

beforeAll(async () => {
  s = await standIn();
});
beforeEach(async () => {
  await s.db.exec('delete from auth.users; delete from pirates_private.events;');
  await s.users(A, B);
  await s.db.query('insert into auth.users (id, is_anonymous) values ($1, true)', [C]);
  for (const u of [A, B, C]) await call(u, 'pirates_load');
});

describe('who can reach what', () => {
  it('shuts visitors who are not signed in out of everything but the leaderboard', async () => {
    for (const fn of ['pirates_load', 'pirates_ensure_profile', 'pirates_save_progress', 'pirates_start_run', 'pirates_claim_loot', 'pirates_sink_reward',
      'pirates_finish_run', 'pirates_buy_upgrade', 'pirates_buy_ship', 'pirates_buy_ammo', 'pirates_select_ship', 'pirates_import_guest',
      'pirates_send_feedback', 'pirates_set_profile', 'pirates_delete_my_data', 'pirates_active_run'])
      await expect(s.as(null, () => s.db.query(`select public.${fn}()`)), fn).rejects.toThrow(/permission denied|does not exist/);
    await expect(call(null, 'pirates_buy_ship', { p_class: 'frigate' })).rejects.toThrow(denied);
    expect(await call(null, 'pirates_leaderboard', { p_limit: 5 })).toEqual([]);
    for (const t of ['profiles', 'saves', 'wallets', 'owned', 'stats', 'runs', 'claims', 'feedback', 'imports', 'leaderboard'])
      await expect(s.as(null, () => s.db.query(`select * from pirates.${t}`))).rejects.toThrow(denied);
  });

  it('gives signed-in players no direct way into any table, their own included', async () => {
    const writes = [
      `update pirates.wallets set gold = 999999`,
      `insert into pirates.wallets (user_id, gold) values ('${A}', 1)`,
      `delete from pirates.wallets`,
      `update pirates.owned set ships = array['sloop', 'manowar']`,
      `update pirates.stats set plunder = 10000000`,
      `insert into pirates.claims (run_id, site_id, user_id, kind, qty, gold, jewels, diamonds) values (gen_random_uuid(), 's1', '${A}', 'relic', 9, 9000, 0, 0)`,
      `update pirates.runs set started_at = now() - interval '1 hour'`,
      `update pirates.saves set revision = 1`,
      `update pirates.profiles set captain_name = 'x'`,
      `insert into pirates.imports (user_id, claimed, gold, jewels, diamonds) values ('${A}', '{}', 0, 0, 0)`,
      `delete from pirates_private.events`,
      `update pirates_private.prices set gold = 0`,
    ];
    for (const q of writes) await expect(s.as(A, () => s.db.query(q)), q).rejects.toThrow(denied);
    for (const t of ['pirates.wallets', 'pirates.owned', 'pirates.runs', 'pirates.leaderboard', 'pirates_private.prices'])
      await expect(s.as(A, () => s.db.query(`select * from ${t}`)), t).rejects.toThrow(denied);
    for (const f of [`pirates_private.credit('${A}', 1000, 0, 0)`, `pirates_private.ensure('${A}')`, `pirates_private.loot_table(1, 5)`, `pirates_private.allow('${A}', 'x', 1, 1)`])
      await expect(s.as(A, () => s.db.query(`select ${f}`)), f).rejects.toThrow(denied);
  });

  it('treats guests (anonymous accounts) by exactly the same rules', async () => {
    expect((await call(C, 'pirates_buy_ship', { p_class: 'frigate' })).reason).toBe('not-enough');
    const r = await run(C, 'gulls-rest');
    expect((await claim(C, r.id, 's1')).status).toBe('ok');
    expect((await claim(C, r.id, 's1')).reason).toBe('claimed');
    await expect(s.as(C, () => s.db.query('update pirates.wallets set gold = 1'))).rejects.toThrow(denied);
  });

  it("keeps every player's things to themselves", async () => {
    const r = await run(B);
    for (const [fn, args] of [['pirates_claim_loot', { p_run: r.id, p_site: 's1' }], ['pirates_sink_reward', { p_run: r.id, p_class: 'sloop' }],
      ['pirates_finish_run', { p_run: r.id, p_outcome: 'success' }]] as const)
      expect((await call(A, fn, args)).reason, fn).toBe('no-run');
    await call(B, 'pirates_save_progress', { p_data: { secret: 'b' }, p_revision: 0 });
    const a = await call(A, 'pirates_load');
    expect(a.save).toBeNull();
    expect(JSON.stringify(a)).not.toContain(B);
    expect((await s.db.query(`select state from pirates.runs where id = $1`, [r.id])).rows).toEqual([{ state: 'active' }]);
  });
});

describe('the shipyard', () => {
  it('refuses to overspend and leaves the wallet as it was', async () => {
    for (const [fn, args] of [['pirates_buy_ship', { p_class: 'brigantine' }], ['pirates_buy_ammo', { p_ammo: 'chain' }], ['pirates_buy_upgrade', { p_track: 'cannons' }]] as const) {
      const r = await call(A, fn, args);
      expect([r.status, r.reason, r.wallet.gold], fn).toEqual(['rejected', 'not-enough', 250]);
    }
    // Enough gold but not the jewels for level 3.
    await gold(A, 100000);
    await call(A, 'pirates_buy_upgrade', { p_track: 'hull' });
    await call(A, 'pirates_buy_upgrade', { p_track: 'hull' });
    expect(await call(A, 'pirates_buy_upgrade', { p_track: 'hull' })).toMatchObject({ reason: 'not-enough', wallet: { gold: 97200, jewels: 0 } });
  });

  it('sells upgrade levels only in order, each once, up to 5', async () => {
    await gold(A, 1000000, 100, 100);
    expect((await call(A, 'pirates_buy_upgrade', { p_track: 'sails', p_level: 3 })).reason).toBe('level');
    expect((await call(A, 'pirates_buy_upgrade', { p_track: 'sails', p_level: 1 })).level).toBe(1);
    // A double tap sends the same level twice: the second is refused, not charged.
    expect((await call(A, 'pirates_buy_upgrade', { p_track: 'sails', p_level: 1 })).reason).toBe('level');
    for (const l of [2, 3, 4, 5]) expect((await call(A, 'pirates_buy_upgrade', { p_track: 'sails', p_level: l })).level).toBe(l);
    const max = await call(A, 'pirates_buy_upgrade', { p_track: 'sails' });
    expect(max.reason).toBe('max-level');
    // 700 + 1800 + 4000 + 8000 + 15000 gold, 2 + 4 jewels, 2 diamonds.
    expect(max.wallet).toEqual({ gold: 1000000 - 29500, jewels: 94, diamonds: 98 });
    for (const t of ['speed', '', 'hull"', null]) expect((await call(A, 'pirates_buy_upgrade', { p_track: t })).reason).toBe('unknown');
  });

  it('sells each ship and ammunition once, and only real ones', async () => {
    await gold(A, 200000);
    expect((await call(A, 'pirates_buy_ship', { p_class: 'frigate' })).owned).toMatchObject({ ships: ['sloop', 'frigate'], ship: 'frigate' });
    expect((await call(A, 'pirates_buy_ship', { p_class: 'frigate' })).reason).toBe('owned');
    expect((await call(A, 'pirates_buy_ship', { p_class: 'sloop' })).reason).toBe('owned');
    expect((await call(A, 'pirates_buy_ship', { p_class: 'yacht' })).reason).toBe('unknown');
    expect((await call(A, 'pirates_buy_ammo', { p_ammo: 'round' })).reason).toBe('owned');
    expect((await call(A, 'pirates_buy_ammo', { p_ammo: 'nuke' })).reason).toBe('unknown');
    expect((await call(A, 'pirates_buy_ammo', { p_ammo: 'fire' })).owned.ammo).toEqual(['round', 'fire']);
    expect((await call(A, 'pirates_select_ship', { p_class: 'manowar' })).reason).toBe('not-owned');
    expect((await call(A, 'pirates_select_ship', { p_class: 'sloop' })).owned.ship).toBe('sloop');
    expect((await call(A, 'pirates_load')).wallet.gold).toBe(200000 - 18000 - 5000);
  });

  it('slows down a flood of purchases', async () => {
    for (let i = 0; i < 30; i++) await call(A, 'pirates_select_ship', { p_class: 'sloop' });
    expect(await call(A, 'pirates_buy_ammo', { p_ammo: 'chain' })).toMatchObject({ status: 'busy', wallet: { gold: 250 } });
  });
});

describe('runs and rewards', () => {
  it('pays each dig site of a run once, exactly what the table says', async () => {
    const r = await run(A);
    expect(r.danger).toBe(5);
    expect(r.sites).toHaveLength(7);
    let total = { gold: 250, jewels: 0, diamonds: 0 };
    for (const site of r.sites) {
      await later(r.id);
      const c = await claim(A, r.id, site.site);
      total = { gold: total.gold + site.gold, jewels: total.jewels + site.jewels, diamonds: total.diamonds + site.diamonds };
      expect([c.status, c.wallet]).toEqual(['ok', total]);
      await later(r.id);
      expect((await claim(A, r.id, site.site)).reason).toBe('claimed');
    }
    expect((await s.db.query<{ n: number }>('select count(*)::int n from pirates.claims')).rows[0].n).toBe(7);
    expect((await call(A, 'pirates_load')).stats).toMatchObject({ digs: 7, plunder: total.gold - 250 });
  });

  it('refuses sites that are not in the run, and runs that are not going', async () => {
    const r = await run(A, 'gulls-rest');
    for (const site of ['s9', 's0', 'S1', '', "s1' or '1'='1", null]) expect((await claim(A, r.id, site as string)).reason).toBe('not-in-run');
    expect((await claim(A, '00000000-0000-4000-8000-000000000000', 's1')).reason).toBe('no-run');
    await call(A, 'pirates_finish_run', { p_run: r.id, p_outcome: 'failed' });
    expect((await claim(A, r.id, 's1')).reason).toBe('not-active');
    expect((await call(A, 'pirates_finish_run', { p_run: r.id, p_outcome: 'success' })).reason).toBe('not-active');
  });

  it('refuses digs faster than a person can sail, land and dig', async () => {
    const r = await call(A, 'pirates_start_run', { p_op: 'treasure-hunt', p_island: 'gulls-rest' });
    expect((await claim(A, r.run!.id, 's1')).reason).toBe('too-fast');
    await s.db.query(`update pirates.runs set started_at = now() - interval '19 seconds'`);
    expect((await claim(A, r.run!.id, 's1')).reason).toBe('too-fast');
    await s.db.query(`update pirates.runs set started_at = now() - interval '21 seconds'`);
    expect((await claim(A, r.run!.id, 's1')).status).toBe('ok');
    expect((await claim(A, r.run!.id, 's2')).reason).toBe('too-fast');
    await later(r.run!.id);
    expect((await claim(A, r.run!.id, 's2')).status).toBe('ok');
  });

  it('closes runs that are too old, and one run at a time', async () => {
    const old = await run(A, 'ashfall', 4 * 3600);
    expect((await claim(A, old.id, 's1')).reason).toBe('expired');
    expect((await s.db.query('select state from pirates.runs where id = $1', [old.id])).rows).toEqual([{ state: 'expired' }]);
    const first = await run(A), second = await run(A);
    expect((await claim(A, first.id, 's1')).reason).toBe('not-active');
    expect((await claim(A, second.id, 's1')).status).toBe('ok');
    expect((await s.db.query(`select count(*)::int n from pirates.runs where user_id = $1 and state = 'active'`, [A])).rows).toEqual([{ n: 1 }]);
  });

  it('checks what a run is started with', async () => {
    for (const [op, island, reason] of [['treasure-hunt', 'atlantis', 'island'], ['', 'ashfall', 'op'], ['Treasure Hunt', 'ashfall', 'op'], ['x'.repeat(40), 'ashfall', 'op'], [null, 'ashfall', 'op'], ['treasure-hunt', null, 'island']])
      expect((await call(A, 'pirates_start_run', { p_op: op, p_island: island })).reason).toBe(reason);
  });

  it('caps how many runs start in an hour', async () => {
    for (let i = 0; i < 12; i++) expect((await call(A, 'pirates_start_run', { p_op: 'bounty', p_island: 'ashfall' })).status).toBe('ok');
    expect((await call(A, 'pirates_start_run', { p_op: 'bounty', p_island: 'ashfall' })).status).toBe('busy');
    // Other players are not affected.
    expect((await call(B, 'pirates_start_run', { p_op: 'bounty', p_island: 'ashfall' })).status).toBe('ok');
  });

  it('pays for sunk ships by class, capped per run and per hour, not too fast', async () => {
    const r = await run(A);
    expect((await sink(A, r.id, 'kraken')).reason).toBe('unknown');
    const first = await sink(A, r.id, 'manowar');
    expect([first.status, first.wallet]).toEqual(['ok', { gold: 250 + 1400, jewels: 2, diamonds: 1 }]);
    expect((await sink(A, r.id, 'sloop')).reason).toBe('too-fast');
    for (let i = 1; i < 12; i++) {
      await later(r.id);
      expect((await sink(A, r.id, 'sloop')).status).toBe('ok');
    }
    await later(r.id);
    expect((await sink(A, r.id, 'sloop')).reason).toBe('cap');
    expect((await call(A, 'pirates_load')).stats).toMatchObject({ shipsSunk: 12, plunder: 1400 + 11 * 200 });
    // 40 an hour across runs.
    await s.db.query(`insert into pirates_private.events (user_id, kind) select $1, 'sunk' from generate_series(1, 39)`, [B]);
    const rb = await run(B);
    expect((await sink(B, rb.id, 'sloop')).status).toBe('ok');
    await later(rb.id);
    expect((await sink(B, rb.id, 'sloop')).reason).toBe('cap');
    const early = await call(B, 'pirates_start_run', { p_op: 'raid', p_island: 'ashfall' });
    expect((await sink(B, early.run!.id, 'sloop')).reason).toBe('too-fast');
  });

  it('slows down a flood of reward claims', async () => {
    const r = await run(A, 'gulls-rest');
    for (let i = 0; i < 60; i++) await claim(A, r.id, 'nope');
    expect(await claim(A, r.id, 's1')).toMatchObject({ status: 'busy', wallet: { gold: 250 } });
  });

  it('adds a finished run to the play time, at most the run limit', async () => {
    const r = await run(A, 'gulls-rest', 600);
    expect((await call(A, 'pirates_finish_run', { p_run: r.id, p_outcome: 'victory' })).reason).toBe('outcome');
    const f = await call(A, 'pirates_finish_run', { p_run: r.id, p_outcome: 'success' });
    expect(f.stats).toMatchObject({ runs: 1, playSeconds: 600 });
    const old = await run(A, 'gulls-rest', 50 * 3600);
    const g = await call(A, 'pirates_finish_run', { p_run: old.id, p_outcome: 'success' });
    expect([g.status, g.reason, g.stats]).toEqual(['rejected', 'expired', expect.objectContaining({ runs: 1, playSeconds: 600 + 10800 })]);
  });
});

describe('saves', () => {
  const save = (user: string, data: unknown, rev: number | null) => call(user, 'pirates_save_progress', { p_data: data, p_revision: rev });

  it('keeps revisions in order and reports a newer save instead of overwriting it', async () => {
    expect(await save(A, { act: 1 }, 0)).toEqual({ status: 'ok', revision: 1 });
    expect(await save(A, { act: 1 }, 0)).toEqual({ status: 'ok', revision: 1 });
    expect(await save(A, { act: 2 }, 1)).toEqual({ status: 'ok', revision: 2 });
    // Another device still at revision 1.
    expect(await save(A, { act: 9 }, 1)).toEqual({ status: 'conflict', revision: 2, data: { act: 2 } });
    // Made-up revisions.
    expect(await save(A, { act: 9 }, 50)).toMatchObject({ status: 'conflict', revision: 2 });
    expect(await save(A, { act: 9 }, -1)).toMatchObject({ status: 'rejected', reason: 'revision' });
    expect(await save(A, { act: 9 }, null)).toMatchObject({ status: 'rejected', reason: 'revision' });
    expect(await save(B, { act: 9 }, 3)).toEqual({ status: 'conflict', revision: 0, data: null });
    expect((await call(A, 'pirates_load')).save).toEqual({ data: { act: 2 }, revision: 2 });
  });

  it('refuses saves that are too large or not an object', async () => {
    expect(await save(A, { blob: 'x'.repeat(33000) }, 0)).toMatchObject({ status: 'rejected', reason: 'too-large' });
    // A JSON string, as supabase-js would send it.
    for (const bad of [[1, 2], '"text"', 5, null]) expect(await save(A, bad, 0)).toMatchObject({ status: 'rejected' });
    expect((await call(A, 'pirates_load')).save).toBeNull();
  });

  it('ignores money written into a save', async () => {
    await save(A, { wallet: { gold: 999999 }, owned: { ships: ['manowar'] } }, 0);
    expect(await call(A, 'pirates_load')).toMatchObject({ wallet: { gold: 250 }, owned: { ships: ['sloop'] } });
  });

  it('slows down a flood of saves', async () => {
    for (let i = 0; i < 30; i++) await save(A, { i }, i);
    expect(await save(A, { i: 99 }, 30)).toEqual({ status: 'busy' });
  });
});

describe('bringing in guest progress', () => {
  const progress = { wallet: { gold: 3000, jewels: 4, diamonds: 1 }, owned: { ships: ['sloop', 'brigantine'], upgrades: { hull: 2, sails: 0 }, ammo: ['round', 'chain'] }, save: { act: 3 } };

  it('credits what the guest says it owns, up to the cap, once', async () => {
    const r = await call(A, 'pirates_import_guest', { p_progress: progress });
    // 3000 + brigantine 6000 + hull 800 + 2000 + chain 1500 = 13300.
    expect(r).toMatchObject({ status: 'ok', credited: { gold: 13300, jewels: 4, diamonds: 1 }, saveImported: true, wallet: { gold: 13550, jewels: 4, diamonds: 1 } });
    expect(r.owned.ships).toEqual(['sloop']);
    expect(r.save).toEqual({ data: { act: 3 }, revision: 1 });
    expect((await call(A, 'pirates_import_guest', { p_progress: progress })).reason).toBe('already');
    expect((await call(A, 'pirates_load')).wallet.gold).toBe(13550);
    // Never counts towards the leaderboard.
    expect((await call(A, 'pirates_load')).stats).toMatchObject({ plunder: 0 });
  });

  it('caps an edited browser store', async () => {
    const r = await call(B, 'pirates_import_guest', { p_progress: { wallet: { gold: 1e12, jewels: 999, diamonds: 999 }, owned: { ships: ['manowar', 'manowar', 'galleon'], upgrades: { hull: 9, cannons: 5 } } } });
    expect(r.credited).toEqual({ gold: 20000, jewels: 10, diamonds: 3 });
    expect(r.saveImported).toBe(false);
  });

  it('counts nonsense as nothing and never replaces a cloud save', async () => {
    await call(A, 'pirates_save_progress', { p_data: { act: 7 }, p_revision: 0 });
    const r = await call(A, 'pirates_import_guest', { p_progress: { wallet: { gold: -5000, jewels: 'lots', diamonds: 1.5 }, owned: { ships: 'all', upgrades: [], ammo: [{}] }, save: { act: 1 } } });
    expect([r.credited, r.saveImported, r.save]).toEqual([{ gold: 0, jewels: 0, diamonds: 0 }, false, { data: { act: 7 }, revision: 1 }]);
    for (const bad of [null, [], '"x"', { wallet: 'x'.repeat(70000) }]) expect((await call(B, 'pirates_import_guest', { p_progress: bad })).reason).toBe('shape');
  });
});

describe('profile, feedback, leaderboard and deleting', () => {
  it('cleans names and checks looks', async () => {
    expect((await call(A, 'pirates_ensure_profile', { p_name: '  Anne <b>Bonny</b>\u0007 ' })).profile).toEqual({ captainName: 'Anne bBonny/b', appearance: {} });
    expect((await call(A, 'pirates_set_profile', { p_name: '<<>>' })).reason).toBe('name');
    expect((await call(A, 'pirates_set_profile', { p_appearance: [1] })).reason).toBe('appearance');
    expect((await call(A, 'pirates_set_profile', { p_appearance: { hat: 'x'.repeat(3000) } })).reason).toBe('appearance');
    expect((await call(A, 'pirates_set_profile', { p_name: 'Calico Jack', p_appearance: { hat: 'tricorn' } })).profile).toEqual({ captainName: 'Calico Jack', appearance: { hat: 'tricorn' } });
  });

  it('keeps feedback short, private and rare', async () => {
    expect((await call(A, 'pirates_send_feedback', { p_message: 'Great game!\r\n', p_rating: 5, p_context: 'island:ashfall' })).status).toBe('ok');
    expect((await s.db.query('select message, rating, context from pirates.feedback')).rows).toEqual([{ message: 'Great game!', rating: 5, context: 'island:ashfall' }]);
    for (const [m, r, c, reason] of [['x', 6, null, 'rating'], ['x'.repeat(1001), null, null, 'message'], ['bell \u0007', null, null, 'message'], ['x', null, 'Bad Context!', 'context'], ['', null, null, 'empty']] as const)
      expect((await call(A, 'pirates_send_feedback', { p_message: m, p_rating: r, p_context: c })).reason).toBe(reason);
    for (let i = 0; i < 4; i++) await call(A, 'pirates_send_feedback', { p_message: `n${i}` });
    expect((await call(A, 'pirates_send_feedback', { p_message: 'again' })).status).toBe('busy');
  });

  it('ranks captains by plunder and shows only names and numbers', async () => {
    await call(A, 'pirates_ensure_profile', { p_name: 'Anne' });
    await call(B, 'pirates_ensure_profile', { p_name: 'Mary' });
    await s.db.query(`update pirates.stats set plunder = case user_id when $1 then 500 when $2 then 900 else 0 end, ships_sunk = 2, digs = 3`, [A, B]);
    const rows = await call(null, 'pirates_leaderboard', { p_limit: 10 });
    expect(rows).toEqual([
      { rank: 1, captain_name: 'Mary', plunder: 900, ships_sunk: 2, digs: 3 },
      { rank: 2, captain_name: 'Anne', plunder: 500, ships_sunk: 2, digs: 3 },
    ]);
    expect(await call(A, 'pirates_leaderboard', { p_limit: 1 })).toHaveLength(1);
    expect(await call(A, 'pirates_leaderboard', { p_limit: -5 })).toHaveLength(1);
  });

  it('forgets Pirates data on request but keeps the shared account and its Shift-back profile', async () => {
    const r = await run(A);
    await claim(A, r.id, 's1');
    await call(A, 'pirates_save_progress', { p_data: { a: 1 }, p_revision: 0 });
    await call(A, 'pirates_delete_my_data');
    for (const t of ['profiles', 'saves', 'wallets', 'owned', 'stats', 'runs', 'claims'])
      expect((await s.db.query(`select 1 from pirates.${t} where ${t === 'profiles' ? 'id' : 'user_id'} = $1`, [A])).rows, t).toEqual([]);
    expect((await s.db.query('select 1 from auth.users where id = $1', [A])).rows).toHaveLength(1);
    expect((await s.db.query('select 1 from public.profiles where id = $1', [A])).rows).toHaveLength(1);
    expect((await s.db.query('select 1 from pirates.wallets where user_id = $1', [B])).rows).toHaveLength(1);
    // Playing again starts over.
    expect((await call(A, 'pirates_load')).wallet.gold).toBe(250);
  });
});

describe('honest play', () => {
  it('goes from the sloop to a frigate with upgrades', async () => {
    const started = await call(A, 'pirates_load');
    expect(started).toMatchObject({ status: 'ok', wallet: { gold: 250, jewels: 0, diamonds: 0 }, owned: { ships: ['sloop'], ship: 'sloop', ammo: ['round'] }, save: null, imported: false });
    let rev = 0;
    for (let i = 0; i < 6; i++) {
      const r = await run(A, i < 3 ? 'gulls-rest' : 'storms-eye', 300);
      for (const site of r.sites) {
        await later(r.id);
        expect((await claim(A, r.id, site.site)).status).toBe('ok');
      }
      await later(r.id);
      expect((await sink(A, r.id, 'brigantine')).status).toBe('ok');
      expect((await call(A, 'pirates_finish_run', { p_run: r.id, p_outcome: 'success' })).status).toBe('ok');
      expect((await call(A, 'pirates_save_progress', { p_data: { op: i }, p_revision: rev })).status).toBe('ok');
      rev++;
    }
    await gold(A, 30000, 5, 0);
    expect((await call(A, 'pirates_buy_upgrade', { p_track: 'hull', p_level: 1 })).status).toBe('ok');
    expect((await call(A, 'pirates_buy_ammo', { p_ammo: 'chain' })).status).toBe('ok');
    const ship = await call(A, 'pirates_buy_ship', { p_class: 'frigate' });
    expect(ship).toMatchObject({ status: 'ok', wallet: { gold: 30000 - 800 - 1500 - 18000 }, owned: { ship: 'frigate', upgrades: { hull: 1 }, ammo: ['round', 'chain'] } });
    expect((await call(A, 'pirates_load')).stats).toMatchObject({ runs: 6, shipsSunk: 6, playSeconds: 1800 });
  });
});
