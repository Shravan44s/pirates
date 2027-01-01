import { beforeAll, describe, expect, it } from 'vitest';
import { AMMO, ISLANDS, LOOT, SHIPS, START, TASK_REWARDS, UPGRADES } from '../../game/src/story/data';
import {
  LocalEconomy, RULES, SINK_REWARDS, cleanName, freshLocal, freshUpgrades, importCredit, lootTable, type Answer,
} from '../../game/src/game/cloud-rules';
import { ID, standIn, type StandIn } from './stand-in';

/**
 * The database, game/src/story/data.ts and the local-mode rules (cloud-rules.ts) must agree on every number. When one of
 * these fails, change the migration (a new one) and data.ts together.
 */
let s: StandIn;
beforeAll(async () => {
  s = await standIn();
});

type Row = { kind: string; id: string; level: number; gold: number; jewels: number; diamonds: number };
const price = (kind: string, id: string, level: number, gold: number, jewels = 0, diamonds = 0): Row => ({ kind, id, level, gold, jewels, diamonds });

describe('prices and rewards match data.ts', () => {
  it('has every price in data.ts, and nothing else', async () => {
    const expected: Row[] = [
      ...Object.values(SHIPS).map((x) => price('ship', x.id, 0, x.price)),
      ...Object.entries(UPGRADES).flatMap(([id, t]) => t.levels.map((l, i) => price('upgrade', id, i + 1, l.gold, l.jewels ?? 0, l.diamonds ?? 0))),
      ...Object.entries(AMMO).map(([id, a]) => price('ammo', id, 0, a.price)),
      ...Object.entries(LOOT).map(([id, l]) => price('loot', id, 0, l.gold, l.jewels, l.diamonds)),
      ...Object.entries(SINK_REWARDS).map(([id, r]) => price('sink', id, 0, r.gold, r.jewels, r.diamonds)),
    ];
    const rows = (await s.db.query<Row>('select kind, id, level, gold, jewels, diamonds from pirates_private.prices')).rows;
    const key = (r: Row) => `${r.kind}/${r.id}/${r.level}`;
    const sort = (l: Row[]) => [...l].sort((a, b) => key(a).localeCompare(key(b)));
    expect(sort(rows)).toEqual(sort(expected));
  });

  it('pays the task rewards of data.ts', async () => {
    const rows = (await s.db.query('select id, gold, jewels, diamonds from pirates_private.task_rewards order by id')).rows;
    expect(rows).toEqual(Object.entries(TASK_REWARDS).map(([id, r]) => ({ id, gold: r.gold, jewels: r.jewels, diamonds: r.diamonds })).sort((a, b) => a.id.localeCompare(b.id)));
  });

  it('knows every island and its danger', async () => {
    const rows = (await s.db.query<{ id: string; danger: number }>('select id, danger from pirates_private.islands order by id')).rows;
    expect(rows).toEqual(ISLANDS.map((i) => ({ id: i.id, danger: i.danger })).sort((a, b) => a.id.localeCompare(b.id)));
  });

  it('uses the same rules as local mode, and the start of data.ts', async () => {
    for (const [k, v] of Object.entries(RULES)) expect((await s.db.query<{ v: number }>('select pirates_private.rule($1) v', [k])).rows[0].v, k).toBe(v);
    expect(RULES.start_gold).toBe(START.gold);
    await s.users(ID.A);
    expect(await s.rpc(ID.A, 'pirates_load')).toMatchObject({ wallet: { gold: START.gold }, owned: { ship: START.ship, ships: [START.ship] } });
  });

  it('buries exactly the same treasure for a seed', async () => {
    const seeds = [1, 2, 7, 48271, 2147483646, ...Array.from({ length: 120 }, (_, i) => 1 + ((i * 2654435761) % 2147483646))];
    const rows = (await s.db.query<{ seed: number; danger: number; t: unknown }>(
      `select seed, danger, pirates_private.loot_table(seed, danger) t from unnest($1::int[]) seed, generate_series(1, 5) danger`, [seeds])).rows;
    expect(rows).toHaveLength(seeds.length * 5);
    for (const r of rows) expect(r.t, `seed ${r.seed} danger ${r.danger}`).toEqual(lootTable(r.seed, r.danger));
    // And every kind turns up somewhere on the dangerous islands.
    const kinds = new Set(rows.flatMap((r) => (r.t as { kind: string }[]).map((x) => x.kind)));
    expect([...kinds].sort()).toEqual(Object.keys(LOOT).sort());
    for (const bad of [[0, 1], [1, 0], [1, 6], [2147483647, 1]]) expect((await s.db.query('select pirates_private.loot_table($1, $2) t', bad)).rows[0]).toEqual({ t: null });
  });

  it('cleans names the same way', async () => {
    for (const n of ['  Anne Bonny ', '<script>x</script>', 'a\u0007b', '', '   ', 'x'.repeat(40), ' ab'.repeat(20)])
      expect((await s.db.query<{ n: string | null }>('select pirates_private.clean_name($1) n', [n])).rows[0].n, n).toBe(cleanName(n));
  });

  it('credits a guest import the same way', async () => {
    const cases = [
      { wallet: { gold: 3000, jewels: 4, diamonds: 1 }, owned: { ships: ['sloop', 'brigantine'] as const, ship: 'sloop' as const, ammo: ['round', 'chain'] as const, upgrades: { ...freshUpgrades(), hull: 2, musket: 2 } } },
      { wallet: { gold: 0, jewels: 0, diamonds: 0 }, owned: { ships: ['sloop', 'galleon'] as const, ship: 'sloop' as const, ammo: ['round'] as const, upgrades: { ...freshUpgrades(), hull: 5, sails: 5, gear: 1 } } },
    ];
    let n = 0;
    for (const c of cases) {
      const user = `00000000-0000-4000-8000-0000000001${(n++).toString().padStart(2, '0')}`;
      await s.users(user);
      const r = await s.call<{ credited: unknown }>(user, 'pirates_import_guest', { p_progress: c });
      expect(r.credited).toEqual(importCredit({ wallet: c.wallet, owned: { ...c.owned, ships: [...c.owned.ships], ammo: [...c.owned.ammo] } }));
    }
  });
});

describe('local mode plays by the same rules as the database', () => {
  it('answers a whole session exactly the same', async () => {
    const user = '00000000-0000-4000-8000-0000000002aa';
    await s.users(user);
    await s.rpc(user, 'pirates_load');
    let clock = Date.UTC(2027, 0, 1);
    const local = new LocalEconomy(freshLocal(), () => clock);
    const SEED = 123456789;
    let runId = '';
    const localRun = 'local-run';

    /** Moves time on: the database rows are moved back instead. */
    const wait = async (seconds: number) => {
      clock += seconds * 1000;
      await s.db.query(`update pirates.runs set started_at = started_at - make_interval(secs => $2), last_claim_at = last_claim_at - make_interval(secs => $2),
        last_sink_at = last_sink_at - make_interval(secs => $2) where user_id = $1`, [user, seconds]);
      await s.db.query(`update pirates_private.events set at = at - make_interval(secs => $2) where user_id = $1`, [user, seconds]);
    };
    // Seconds played follow the database's real clock as well as the test's, so on a busy machine they may drift a little.
    const same = (a: Answer) => ({ status: a.status, reason: a.reason ?? null, wallet: a.wallet, owned: a.owned, loot: a.loot ?? null, reward: a.reward ?? null, level: a.level ?? null, stats: a.stats ? { ...a.stats, playSeconds: 0 } : null });
    const both = async (fn: string, args: Record<string, unknown>, here: () => Answer) => {
      const db = await s.call<Answer>(user, fn, args);
      const lo = here();
      expect(same(db), `${fn} ${JSON.stringify(args)}`).toEqual(same(lo));
      if (db.stats && lo.stats) expect(Math.abs(db.stats.playSeconds - lo.stats.playSeconds)).toBeLessThanOrEqual(2);
      if (db.run && fn !== 'pirates_start_run') expect(db.run.sites).toEqual(lo.run?.sites);
      return db;
    };

    await both('pirates_buy_ship', { p_class: 'brigantine' }, () => local.buyShip('brigantine'));
    await both('pirates_buy_upgrade', { p_track: 'blade', p_level: 2 }, () => local.buyUpgrade('blade', 2));
    const started = await both('pirates_start_run', { p_op: 'treasure-hunt', p_island: 'storms-eye' }, () => local.startRun('treasure-hunt', 'storms-eye', SEED, localRun));
    runId = started.run!.id;
    // The server picked its own seed; give it the one local mode used, as if it had picked that.
    await s.db.query(`update pirates.runs set seed = $2, loot = pirates_private.loot_table($2, 5),
      budget = (select sum((e ->> 'gold')::int) from jsonb_array_elements(pirates_private.loot_table($2, 5)) e) where id = $1`, [runId, SEED]);
    const R = (id: string) => (id === 'db' ? runId : localRun);
    const claim = (site: string) => both('pirates_claim_loot', { p_run: R('db'), p_site: site }, () => local.claimLoot(R('local'), site));
    const sink = (cls: string) => both('pirates_sink_reward', { p_run: R('db'), p_class: cls }, () => local.sinkReward(R('local'), cls));

    await claim('s1');
    await sink('galleon');
    await wait(15);
    await claim('s1');
    await sink('galleon');
    await sink('frigate');
    await wait(6);
    await claim('s1');
    await claim('s1');
    await claim('s2');
    await claim('s99');
    await wait(4);
    for (const site of ['s2', 's3', 's4', 's5', 's6', 's7']) {
      await claim(site);
      await sink('sloop');
      await wait(4);
    }
    for (let i = 0; i < 6; i++) {
      await sink('manowar');
      await wait(3);
    }
    await both('pirates_buy_upgrade', { p_track: 'hull', p_level: null }, () => local.buyUpgrade('hull'));
    await both('pirates_buy_upgrade', { p_track: 'hull', p_level: 1 }, () => local.buyUpgrade('hull', 1));
    await both('pirates_buy_ammo', { p_ammo: 'grape' }, () => local.buyAmmo('grape'));
    await both('pirates_buy_ship', { p_class: 'brigantine' }, () => local.buyShip('brigantine'));
    await both('pirates_select_ship', { p_class: 'sloop' }, () => local.selectShip('sloop'));
    await both('pirates_finish_run', { p_run: runId, p_outcome: 'draw' }, () => local.finishRun(localRun, 'draw'));
    const done = await both('pirates_finish_run', { p_run: runId, p_outcome: 'success' }, () => local.finishRun(localRun, 'success'));
    expect(done.stats).toMatchObject({ runs: 1, digs: 7, shipsSunk: 12 });
    await claim('s1');
    await both('pirates_start_run', { p_op: 'Bad Op', p_island: 'ashfall' }, () => local.startRun('Bad Op', 'ashfall', 5, 'x'));
    await both('pirates_start_run', { p_op: 'raid', p_island: 'nowhere' }, () => local.startRun('raid', 'nowhere', 5, 'x'));
  });

  it('saves with the same revision rules', async () => {
    const user = '00000000-0000-4000-8000-0000000003aa';
    await s.users(user);
    const local = new LocalEconomy(freshLocal());
    const steps: [unknown, number | null][] = [[{ a: 1 }, 0], [{ a: 1 }, 0], [{ a: 2 }, 1], [{ a: 3 }, 1], [{ a: 3 }, 9], [{ a: 4 }, -1], [[1], 0], [{ big: 'x'.repeat(40000) }, 2], [{ a: 5 }, 2]];
    for (const [data, rev] of steps) {
      const db = await s.call(user, 'pirates_save_progress', { p_data: data, p_revision: rev });
      expect(db, JSON.stringify([data, rev]).slice(0, 60)).toEqual(local.saveProgress(data, rev ?? -1));
    }
  });
});
