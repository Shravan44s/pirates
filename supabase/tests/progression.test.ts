import { beforeAll, describe, expect, it } from 'vitest';
import { LocalEconomy, RULES, freshLocal, type Answer } from '../../game/src/game/cloud-rules';
import { TASK_REWARDS, UPGRADES } from '../../game/src/story/data';
import { standIn, type StandIn } from './stand-in';

/** The progression migration: new upgrade tracks and task rewards, in the database and in local mode alike. */
let s: StandIn;
beforeAll(async () => {
  s = await standIn();
});

describe('task rewards and new tracks play the same in the database and in local mode', () => {
  it('answers a whole session exactly the same', async () => {
    const user = '00000000-0000-4000-8000-0000000003aa';
    await s.users(user);
    await s.rpc(user, 'pirates_load');
    let clock = Date.UTC(2027, 0, 2);
    const local = new LocalEconomy(freshLocal(), () => clock);
    let dbRun = '', localRun = '', n = 0;

    const wait = async (seconds: number) => {
      clock += seconds * 1000;
      await s.db.query(`update pirates.runs set started_at = started_at - make_interval(secs => $2),
        finished_at = finished_at - make_interval(secs => $2) where user_id = $1`, [user, seconds]);
      await s.db.query(`update pirates_private.events set at = at - make_interval(secs => $2) where user_id = $1`, [user, seconds]);
    };
    const same = (a: Answer) => ({ status: a.status, reason: a.reason ?? null, wallet: a.wallet, owned: a.owned, reward: a.reward ?? null, level: a.level ?? null, stats: a.stats ?? null });
    const both = async (fn: string, args: Record<string, unknown>, here: () => Answer) => {
      const db = await s.call<Answer>(user, fn, args), lo = here();
      expect(same(db), `${fn} ${JSON.stringify(args)}`).toEqual(same(lo));
      return db;
    };
    const start = async (op: string) => {
      localRun = `local-${n++}`;
      dbRun = (await both('pirates_start_run', { p_op: op, p_island: 'gulls-rest' }, () => local.startRun(op, 'gulls-rest', 4242, localRun))).run!.id;
    };
    const complete = (kind: string) => both('pirates_complete_task', { p_run: dbRun, p_kind: kind }, () => local.completeTask(localRun, kind));
    const buy = (track: string, level?: number) => both('pirates_buy_upgrade', { p_track: track, p_level: level ?? null }, () => local.buyUpgrade(track, level));

    // New players have every track, the new ones at 0.
    expect((await buy('musket', 1)).reason).toBe('not-enough');
    await start('marooned');
    expect((await complete('story')).reason).toBe('too-fast');
    await wait(RULES.task_after_start + 1);
    expect((await complete('bounty')).reason).toBe('not-in-run');
    expect((await complete('treasure')).reason).toBe('unknown');
    expect((await complete('story')).reward).toEqual({ gold: 600, jewels: 0, diamonds: 0 });
    expect((await complete('story')).reason).toBe('not-active');
    // A chapter pays once, ever.
    await start('marooned');
    await wait(50);
    expect((await complete('story')).reason).toBe('claimed');
    // Bounties can be done again and again; daily jobs once per id.
    for (let i = 0; i < 2; i++) {
      await start('bounty-gulls-rest-3');
      await wait(50);
      expect((await complete('bounty')).status).toBe('ok');
    }
    await start('bounty-gulls-rest-4');
    await wait(50);
    expect((await complete('story')).reason).toBe('not-in-run');
    await start('daily-3');
    await wait(50);
    expect((await complete('daily')).reward).toEqual({ gold: 300, jewels: 1, diamonds: 0 });
    await start('daily-3');
    await wait(50);
    expect((await complete('daily')).reason).toBe('claimed');
    // Spend it on the new tracks.
    expect((await buy('musket', 1)).level).toBe(1);
    expect((await buy('gear')).level).toBe(1);
    expect((await buy('musket', 1)).reason).toBe('level');
    expect((await buy('cutlass')).reason).toBe('unknown');
  });

  it('caps task rewards per hour', async () => {
    const user = '00000000-0000-4000-8000-0000000003ab';
    await s.users(user);
    await s.rpc(user, 'pirates_load');
    let paid = 0;
    for (let i = 0; i < RULES.tasks_per_hour + 2; i++) {
      const run = (await s.call<Answer>(user, 'pirates_start_run', { p_op: `rescue-x-${i}`, p_island: 'gulls-rest' })).run!.id;
      await s.age(run, 60);
      // The runs-per-hour limit counts start events: let them age out, but not the paid tasks.
      await s.db.query(`update pirates_private.events set at = now() - interval '2 hours' where user_id = $1 and kind = 'run'`, [user]);
      const r = await s.call<Answer>(user, 'pirates_complete_task', { p_run: run, p_kind: 'rescue' });
      if (r.status === 'ok') paid++;
      else expect(r.reason).toBe('cap');
    }
    expect(paid).toBe(RULES.tasks_per_hour);
  });
});

describe('owned upgrades', () => {
  it('keeps old rows valid and fills in the new tracks', async () => {
    const user = '00000000-0000-4000-8000-0000000003ac';
    await s.users(user);
    const load = await s.rpc<{ owned: { upgrades: Record<string, number> } }>(user, 'pirates_load');
    expect(Object.keys(load.owned.upgrades).sort()).toEqual(Object.keys(UPGRADES).sort());
    // A row shaped before this migration still passes the check; a track nobody sells does not.
    await s.db.query(`update pirates.owned set upgrades = '{"hull":1,"sails":0,"cannons":0,"crew":0,"blade":0,"pistol":0,"vitality":0}' where user_id = $1`, [user]);
    await expect(s.db.query(`update pirates.owned set upgrades = upgrades || '{"laser":1}' where user_id = $1`, [user])).rejects.toThrow();
    await expect(s.db.query(`update pirates.owned set upgrades = upgrades || '{"musket":6}' where user_id = $1`, [user])).rejects.toThrow();
    // And buying a new track on an old row works.
    await s.db.query(`update pirates.wallets set gold = 5000 where user_id = $1`, [user]);
    expect(await s.call(user, 'pirates_buy_upgrade', { p_track: 'grenades', p_level: 1 })).toMatchObject({ status: 'ok', level: 1, wallet: { gold: 4200 } });
  });

  it('pays task rewards only to signed-in players', async () => {
    await expect(s.call(null, 'pirates_complete_task', { p_run: '00000000-0000-4000-8000-000000000000', p_kind: 'story' })).rejects.toThrow();
    expect(Object.keys(TASK_REWARDS).length).toBe(7);
  });
});
