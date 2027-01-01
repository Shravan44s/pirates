import type { Session, SupabaseClient } from '@supabase/supabase-js';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { createCloud, type KeyValue } from '../../game/src/game/cloud';
import { standIn, type StandIn } from './stand-in';

/** game/src/game/cloud.ts end to end: local mode on its own, cloud mode against the real migrations. */
let s: StandIn;
beforeAll(async () => {
  s = await standIn();
});

const memory = (): KeyValue & { dump(): Record<string, string> } => {
  const m = new Map<string, string>();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k), dump: () => Object.fromEntries(m) };
};

type AuthCallback = (event: string, session: Session | null) => void;
/** Just enough of supabase-js for cloud.ts: rpc() runs the function in the stand-in as the signed-in player. */
function fakeSupabase(userId: string | null) {
  let current = userId, online = true, listener: AuthCallback | null = null;
  const session = () => (current ? ({ user: { id: current } } as unknown as Session) : null);
  const client = {
    async rpc(fn: string, args: Record<string, unknown>) {
      if (!online) throw new TypeError('fetch failed');
      try {
        return { data: await s.call(current, fn, args), error: null };
      } catch (e) {
        return { data: null, error: { message: String(e) } };
      }
    },
    auth: {
      getSession: async () => ({ data: { session: session() }, error: null }),
      signInAnonymously: async () => ({ data: { user: null, session: null }, error: { message: 'Anonymous sign-ins are disabled' } }),
      onAuthStateChange(f: AuthCallback) {
        listener = f;
        return { data: { subscription: { unsubscribe: () => (listener = null) } } };
      },
    },
  };
  return {
    client: client as unknown as SupabaseClient,
    signIn(id: string) {
      current = id;
      listener?.('SIGNED_IN', session());
    },
    signOut() {
      current = null;
      listener?.('SIGNED_OUT', null);
    },
    online: (v: boolean) => (online = v),
  };
}

describe('local mode', () => {
  it('plays the whole loop in the browser by the same rules, and remembers it', async () => {
    let clock = Date.UTC(2027, 0, 1);
    const storage = memory();
    const c = createCloud({ client: null, storage, now: () => clock });
    expect(await c.init()).toBe('local');
    const start = await c.load();
    expect(start).toMatchObject({ mode: 'local', save: null, revision: 0, wallet: { gold: 250, jewels: 0, diamonds: 0 }, owned: { ships: ['sloop'] }, importAvailable: false });

    expect(await c.buyShip('frigate')).toMatchObject({ ok: false, status: 'rejected', reason: 'not-enough', wallet: { gold: 250 } });
    const run = await c.startRun('treasure-hunt', 'storms-eye');
    expect(run.ok).toBe(true);
    expect(run.run?.sites).toHaveLength(7);
    const id = run.run!.id;
    expect((await c.claimLoot(id, 's1')).reason).toBe('too-fast');
    clock += 30_000;
    const dug = await c.claimLoot(id, 's1');
    expect(dug).toMatchObject({ ok: true, loot: run.run!.sites[0], stats: { digs: 1 } });
    expect(dug.wallet.gold).toBe(250 + run.run!.sites[0].gold);
    expect((await c.claimLoot(id, 's1')).reason).toBe('claimed');
    const sunk = await c.sinkReward(id, 'galleon');
    expect(sunk).toMatchObject({ ok: true, reward: { gold: 900, jewels: 1, diamonds: 0 } });
    expect((await c.finishRun(id, 'success')).stats).toMatchObject({ runs: 1 });
    expect(await c.activeRun()).toBeNull();

    expect(await c.save({ chapter: 2 })).toMatchObject({ status: 'saved', revision: 1 });
    expect(await c.save({ chapter: 3 })).toMatchObject({ status: 'saved', revision: 2 });
    expect(await c.save({ huge: 'x'.repeat(40000) })).toMatchObject({ status: 'rejected', reason: 'too-large' });
    expect((await c.setProfile({ captainName: ' Anne <Bonny> ' })).profile.captainName).toBe('Anne Bonny');

    // A reload finds everything again.
    const again = createCloud({ client: null, storage, now: () => clock });
    const loaded = await again.load();
    expect(loaded).toMatchObject({ save: { chapter: 3 }, revision: 2, wallet: sunk.wallet, profile: { captainName: 'Anne Bonny' } });
    expect(loaded.stats).toMatchObject({ digs: 1, shipsSunk: 1, runs: 1 });
    expect(await again.sendFeedback('hi')).toEqual({ ok: false, reason: 'local-only' });
  });

  it('survives a broken store', async () => {
    const storage = memory();
    storage.setItem('pirates.guest.v1', '{not json');
    const c = createCloud({ client: null, storage });
    expect((await c.load()).wallet.gold).toBe(250);
  });
});

describe('cloud mode', () => {
  it('asks the database for everything and shows its answers', async () => {
    const A = '00000000-0000-4000-8000-00000000c0a1';
    await s.users(A);
    const f = fakeSupabase(A);
    const c = createCloud({ client: f.client, storage: memory(), debounceMs: 5 });
    expect(await c.init()).toBe('cloud');
    expect(c.state).toMatchObject({ mode: 'cloud', userId: A, wallet: { gold: 250 } });
    const seen: number[] = [];
    c.subscribe((st) => seen.push(st.wallet.gold));

    const run = await c.startRun('treasure-hunt', 'gulls-rest');
    expect(run.ok).toBe(true);
    expect((await c.claimLoot(run.run!.id, 's1')).reason).toBe('too-fast');
    await s.age(run.run!.id, 60);
    const dug = await c.claimLoot(run.run!.id, 's1');
    expect(dug).toMatchObject({ ok: true, status: 'ok', loot: run.run!.sites[0] });
    expect(c.state.wallet).toEqual(dug.wallet);
    expect(seen.at(-1)).toBe(dug.wallet.gold);
    expect((await c.activeRun())?.claimed).toEqual(['s1']);
    await s.db.query('update pirates.wallets set gold = 5000 where user_id = $1', [A]);
    expect(await c.buyUpgrade('blade', 1)).toMatchObject({ ok: true, level: 1, wallet: { gold: 4500 } });
    expect((await c.buyUpgrade('blade', 1)).reason).toBe('level');
    expect((await c.finishRun(run.run!.id, 'success')).ok).toBe(true);
    expect((await c.setProfile({ captainName: 'Mary Read' })).profile.captainName).toBe('Mary Read');
    expect(await c.sendFeedback('Ahoy', 5)).toEqual({ ok: true, reason: null });
  });

  it('saves after a pause, keeps edits made offline, and lets a newer save from another device win', async () => {
    const B = '00000000-0000-4000-8000-00000000c0b1';
    await s.users(B);
    const f = fakeSupabase(B);
    const storage = memory();
    const c = createCloud({ client: f.client, storage, debounceMs: 5 });
    await c.load();
    // Three quick saves make one request.
    const [, , last] = await Promise.all([c.save({ n: 1 }), c.save({ n: 2 }), c.save({ n: 3 })]);
    expect(last).toMatchObject({ status: 'saved', revision: 1 });
    expect((await s.call<{ save: unknown }>(B, 'pirates_load', {})).save).toEqual({ data: { n: 3 }, revision: 1 });

    f.online(false);
    expect(await c.save({ n: 4 })).toMatchObject({ status: 'queued' });
    expect((await c.startRun('raid', 'ashfall')).status).toBe('offline');
    f.online(true);
    // Reload: the offline edit is newer than the server copy it was based on, so it is sent.
    const c2 = createCloud({ client: f.client, storage, debounceMs: 5 });
    expect((await c2.load()).save).toEqual({ n: 4 });
    await vi.waitFor(async () => expect((await s.call<{ save: unknown }>(B, 'pirates_load', {})).save).toEqual({ data: { n: 4 }, revision: 2 }));

    // Another device saves revision 3; this one still thinks 2.
    await s.call(B, 'pirates_save_progress', { p_data: { n: 'phone' }, p_revision: 2 });
    const conflicts: unknown[] = [];
    c2.onConflict((d) => conflicts.push(d));
    expect(await c2.save({ n: 5 })).toEqual({ status: 'conflict', revision: 3, data: { n: 'phone' }, reason: null });
    expect(conflicts).toEqual([{ n: 'phone' }]);
    expect((await c2.load()).save).toEqual({ n: 'phone' });
    expect(await c2.save({ n: 6 })).toMatchObject({ status: 'saved', revision: 4 });
  });

  it('starts a guest in local mode and offers to bring the progress in once they sign in', async () => {
    const G = '00000000-0000-4000-8000-00000000c0c1';
    await s.users(G);
    const f = fakeSupabase(null);
    const storage = memory();
    let clock = Date.now();
    const c = createCloud({ client: f.client, storage, now: () => clock, debounceMs: 5 });
    expect(await c.init()).toBe('local');
    const run = await c.startRun('treasure-hunt', 'storms-eye');
    clock += 60_000;
    await c.claimLoot(run.run!.id, 's1');
    await c.save({ story: 'guest' });
    const guestGold = c.state.wallet.gold;
    expect(c.state.importAvailable).toBe(false);

    f.signIn(G);
    await vi.waitFor(() => expect(c.state).toMatchObject({ mode: 'cloud', userId: G, importAvailable: true }));
    expect(c.state.wallet.gold).toBe(250);
    const r = await c.importGuest();
    expect(r).toMatchObject({ ok: true, credited: { gold: Math.min(guestGold, 20000) }, saveImported: true });
    expect(r.wallet.gold).toBe(250 + Math.min(guestGold, 20000));
    expect(c.state.importAvailable).toBe(false);
    expect((await c.load()).save).toEqual({ story: 'guest' });
    expect((await c.importGuest()).reason).toBe('already');

    // Signing out goes back to the guest's local progress.
    f.signOut();
    await vi.waitFor(() => expect(c.state.mode).toBe('local'));
    expect(c.state.wallet.gold).toBe(guestGold);
    // And signing in again does not offer the import a second time.
    f.signIn(G);
    await vi.waitFor(() => expect(c.state.mode).toBe('cloud'));
    expect(c.state.importAvailable).toBe(false);
  });

  it('falls back to local mode when Supabase cannot be reached at start', async () => {
    const f = fakeSupabase(null);
    const broken = { ...f.client, auth: { ...f.client.auth, getSession: () => Promise.reject(new Error('offline')), onAuthStateChange: f.client.auth.onAuthStateChange } };
    const c = createCloud({ client: broken as unknown as SupabaseClient, storage: memory() });
    expect(await c.init()).toBe('local');
    expect((await c.buyAmmo('chain')).reason).toBe('not-enough');
  });
});
