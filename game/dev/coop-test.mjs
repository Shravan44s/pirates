// Two-page co-op test on the coop bench (start the bench server first: PORT=5195 npx vite --config game/vite.config.ts).
//   node game/dev/coop-test.mjs [--port 5195] [--out <dir>] [--net local|supabase --sbUrl <url> --sbKey <publishable key>]
//                               [--sea] [--soak <seconds>]
// Page A creates a room, page B joins with the code. Both walk with real key presses and each must see the other move;
// both then fight the host's marines with real mouse clicks, and the damage must show on both pages. Prints JSON
// results and saves screenshots. Exit code 1 on failure.
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i < 0 ? d : process.argv[i + 1]; };
const flag = (k) => process.argv.includes(`--${k}`);
const port = arg('port', '5195');
const out = arg('out', 'shots/coop');
const net = arg('net', 'local');
const sea = flag('sea');
const soak = Number(arg('soak', '0'));
const extra = net === 'supabase' ? `&net=supabase&sbUrl=${encodeURIComponent(arg('sbUrl', ''))}&sbKey=${encodeURIComponent(arg('sbKey', ''))}` : '';
const base = `http://127.0.0.1:${port}/dev/?m=coop&fixedres&q=medium${sea ? '&sea=1&target=1' : ''}${extra}`;
fs.mkdirSync(out, { recursive: true });

const results = { checks: {}, notes: [] };
const check = (name, ok, detail) => { results.checks[name] = { ok: !!ok, detail }; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`, detail !== undefined ? JSON.stringify(detail) : ''); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await chromium.launch({
  headless: true,
  channel: process.env.SHOT_CHANNEL || 'chrome',
  args: ['--enable-unsafe-webgpu', '--enable-gpu', '--use-angle=metal', '--ignore-gpu-blocklist', '--enable-features=Vulkan,WebGPU', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows'],
});
// One context: BroadcastChannel only reaches pages of the same browser profile.
const ctx = await browser.newContext({ viewport: { width: 960, height: 560 }, deviceScaleFactor: 1 });
const errors = { A: [], B: [], C: [] };
async function open(label, url) {
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error') errors[label].push(m.text().slice(0, 300)); });
  page.on('pageerror', (e) => errors[label].push(`pageerror: ${e.message}`.slice(0, 300)));
  await page.goto(url);
  await page.waitForFunction(() => window.__ready || window.__error, null, { timeout: 120000 });
  const err = await page.evaluate(() => window.__error);
  if (err) throw new Error(`${label}: ${err}`);
  return page;
}
const state = (p) => p.evaluate(() => window.__bench.state());
/** Points a page's camera at its partner and the enemies around, so the screenshot shows the co-op fight. */
async function faceAction(p) {
  const s = await state(p);
  const pts = [...s.remotes, ...s.enemies.filter((e) => e.hp > 0).map((e) => e.pos), ...s.puppets.filter((e) => !e.dead).map((e) => e.pos)];
  if (!pts.length) return;
  const cx = pts.reduce((a, q) => a + q[0], 0) / pts.length, cz = pts.reduce((a, q) => a + q[1], 0) / pts.length;
  await p.evaluate(([x, z]) => window.__bench.face(x, z), [cx, cz]);
  await sleep(250);
}
const shot = async (p, name) => { const f = path.join(out, `${name}.jpg`); await p.screenshot({ path: f, type: 'jpeg', quality: 80 }); results.notes.push(f); };
async function waitFor(p, fn, ms = 15000, arg) {
  const t0 = Date.now();
  for (;;) {
    const s = await state(p);
    if (fn(s, arg)) return s;
    if (Date.now() - t0 > ms) return s;
    await sleep(200);
  }
}
/** Holds keys on a page for `ms`, with real keyboard events. */
async function holdKeys(p, keys, ms) {
  await p.bringToFront();
  for (const k of keys) await p.keyboard.down(k);
  await sleep(ms);
  for (const k of keys) await p.keyboard.up(k);
}
/**
 * Walks towards a point with real keys: picks W, A, S or D (or a pair) by the camera yaw. The camera looks along
 * (-sin yaw, -cos yaw); D walks to its right (-fz, fx).
 */
async function walkTo(p, target, ms) {
  const s = await state(p);
  const dx = target[0] - s.me.pos[0], dz = target[1] - s.me.pos[1];
  if (Math.hypot(dx, dz) < 1.6) return;
  const fx = -Math.sin(s.me.camYaw), fz = -Math.cos(s.me.camYaw);
  const f = dx * fx + dz * fz, r = dx * -fz + dz * fx;
  const keys = [];
  if (Math.abs(f) > Math.abs(r) * 0.4) keys.push(f > 0 ? 'KeyW' : 'KeyS');
  if (Math.abs(r) > Math.abs(f) * 0.4) keys.push(r > 0 ? 'KeyD' : 'KeyA');
  await holdKeys(p, keys, ms);
}
const nearest = (me, list) => list.filter((e) => e.hp > 0 && !e.dead).sort((a, b) => Math.hypot(a.pos[0] - me.pos[0], a.pos[1] - me.pos[1]) - Math.hypot(b.pos[0] - me.pos[0], b.pos[1] - me.pos[1]))[0];

/** Real mouse clicks on the canvas (LMB = cutlass). */
async function clicks(p, n, gap = 380) {
  await p.bringToFront();
  for (let i = 0; i < n; i++) { await p.mouse.move(480, 300); await p.mouse.down(); await sleep(70); await p.mouse.up(); await sleep(gap); }
}

try {
  const A = await open('A', `${base}&auto=host&name=Anne`);
  let third = null; // page C, once it has joined
  const sa = await waitFor(A, (s) => s.code && s.phase === 'lobby', 20000);
  check('A created a room', sa.code && sa.phase === 'lobby', { code: sa.code, phase: sa.phase, error: sa.error });
  const B = await open('B', `${base}&auto=join&code=${sa.code}&name=Bonny`);
  const sb = await waitFor(B, (s) => s.phase === 'lobby' && s.players?.length === 2, 20000);
  check('B joined with the code', sb.phase === 'lobby' && sb.players?.length === 2, { phase: sb.phase, players: sb.players, error: sb.error });
  const sa2 = await waitFor(A, (s) => s.players?.length === 2, 5000);
  check('A sees B in the party, A is host', sa2.players?.length === 2 && sa2.host === true, sa2.players);
  await B.evaluate(() => window.__bench.ready());
  await sleep(600);
  await shot(A, 'lobby-A');
  await A.evaluate(() => window.__bench.start());
  const sb2 = await waitFor(B, (s) => s.started > 0 && s.phase === 'playing', 8000);
  check('B starts when the host sets sail', sb2.started > 0 && sb2.phase === 'playing', { phase: sb2.phase });

  if (!sea) {
    // Each sees the other.
    const a0 = await waitFor(A, (s) => s.remotes.length === 1, 6000);
    const b0 = await waitFor(B, (s) => s.remotes.length === 1, 6000);
    check('each sees the other captain', a0.remotes.length === 1 && b0.remotes.length === 1, { aSeesB: a0.remotes, bSeesA: b0.remotes, a: a0.me, b: b0.me });
    await shot(B, 'start-B');

    // A walks (real keys); B must see A move by about as much.
    const aBefore = (await state(A)).me.pos, bSawBefore = (await state(B)).remotes[0];
    await holdKeys(A, ['KeyD'], 1400);
    await sleep(500);
    const aAfter = (await state(A)).me.pos, bSawAfter = (await state(B)).remotes[0];
    const moved = Math.hypot(aAfter[0] - aBefore[0], aAfter[1] - aBefore[1]);
    const seen = Math.hypot(bSawAfter[0] - bSawBefore[0], bSawAfter[1] - bSawBefore[1]);
    const gap = Math.hypot(bSawAfter[0] - aAfter[0], bSawAfter[1] - aAfter[1]);
    check('B sees A walk (D key)', moved > 1.5 && seen > moved * 0.7 && gap < 0.6, { moved: +moved.toFixed(2), seenByB: +seen.toFixed(2), gap: +gap.toFixed(2) });

    const bBefore = (await state(B)).me.pos, aSawBefore = (await state(A)).remotes[0];
    await holdKeys(B, ['KeyA'], 1400);
    await sleep(500);
    const bAfter = (await state(B)).me.pos, aSawAfter = (await state(A)).remotes[0];
    const movedB = Math.hypot(bAfter[0] - bBefore[0], bAfter[1] - bBefore[1]);
    const seenA = Math.hypot(aSawAfter[0] - aSawBefore[0], aSawAfter[1] - aSawBefore[1]);
    const gapB = Math.hypot(aSawAfter[0] - bAfter[0], aSawAfter[1] - bAfter[1]);
    check('A sees B walk (A key)', movedB > 1.5 && seenA > movedB * 0.7 && gapB < 0.6, { moved: +movedB.toFixed(2), seenByA: +seenA.toFixed(2), gap: +gapB.toFixed(2) });

    // B sees copies of the host's marines.
    const bp = await waitFor(B, (s) => s.puppets.length >= 1, 6000);
    const ap = await state(A);
    check('B has copies of the host enemies', bp.puppets.length === ap.enemies.length && ap.enemies.length > 0, { host: ap.enemies.length, copies: bp.puppets.length });

    // Both walk up to the camp (W) and fight with the cutlass (left clicks), in turns so each page has focus.
    const maxHp = ap.enemies.reduce((a, e) => a + e.hp, 0);
    await Promise.all([holdKeys(A, ['KeyW'], 1700)]);
    await holdKeys(B, ['KeyW'], 1700);
    await sleep(800);
    await faceAction(A);
    await shot(A, 'approach-A');
    for (let round = 0; round < 8; round++) {
      // Each steps up to its nearest enemy (real keys) and swings (real clicks).
      for (const [P, key] of [[A, 'enemies'], [B, 'puppets']]) {
        const s = await state(P);
        const foe = nearest(s.me, s[key]);
        if (foe) await walkTo(P, foe.pos, 450);
        await clicks(P, 3, 330);
      }
      if (round === 3) { await faceAction(A); await shot(A, 'fight-A'); await faceAction(B); await shot(B, 'fight-B'); }
    }
    await sleep(900);
    const af = await state(A), bf = await state(B);
    const hostHp = af.enemies.reduce((a, e) => a + Math.max(0, e.hp), 0);
    check('host enemies took damage', hostHp < maxHp, { before: maxHp, after: hostHp, enemies: af.enemies });
    check('B hit host enemies and the host applied it', (bf.counters.sent.h ?? 0) > 0 && (af.counters.recv.h ?? 0) > 0, { bSent: bf.counters.sent, aRecv: af.counters.recv });
    // The copies on B agree with the host (ids are in creation order on both sides).
    const hostById = af.enemies.map((e) => e.hp).join(',');
    const copies = bf.puppets.slice().sort((x, y) => x.id - y.id).map((p) => p.hp).join(',');
    check('B copies match host health', hostById === copies, { host: hostById, copies });
    check('host enemies struck B through the network', (af.counters.sent.d ?? 0) > 0 && (bf.counters.recv.d ?? 0) > 0 && (bf.me.minHp < 100 || bf.me.deaths > 0), { aSent: af.counters.sent.d ?? 0, bRecv: bf.counters.recv.d ?? 0, bHp: bf.me.hp, bMinHp: bf.me.minHp, bDeaths: bf.me.deaths });
    check('B struck host enemies itself', (bf.counters.sent.h ?? 0) >= 1, { bHits: bf.counters.sent.h ?? 0, bKills: bf.killsMine, aKills: af.kills });
    await faceAction(A);
    await shot(A, 'after-A');
    await faceAction(B);
    await shot(B, 'after-B');

    // Join in progress: a third captain arrives mid-fight and is put straight into the game.
    const C = await open('C', `${base}&auto=join&code=${sa.code}&name=Calico`);
    third = C;
    const sc = await waitFor(C, (s) => s.phase === 'playing' && s.remotes.length === 2, 12000);
    const aliveOnHost = (await state(A)).enemies.filter((e) => e.hp > 0).length;
    check('C joins a crew already playing (snapshot on join)', sc.phase === 'playing' && sc.started === 1 && sc.remotes.length === 2 && sc.puppets.filter((p) => !p.dead).length === aliveOnHost,
      { phase: sc.phase, remotes: sc.remotes.length, copies: sc.puppets.length, hostAlive: aliveOnHost });
    await faceAction(C);
    await shot(C, 'join-C');

    // Host migration: A leaves; B (the oldest left) takes over the enemies from its last snapshot.
    const before = (await state(B)).puppets.filter((p) => !p.dead).map((p) => p.hp).sort().join(',');
    await A.close();
    const sb3 = await waitFor(B, (s) => s.host === true && s.players.length === 2, 15000);
    await sleep(1500);
    const sb4 = await state(B), sc4 = await state(C);
    const after = sb4.enemies.filter((e) => e.hp > 0).map((e) => e.hp).sort().join(',');
    check('host migration: B leads and owns the enemies', sb3.host === true && after === before && sb4.puppets.length === 0, { before, after, bHost: sb3.host, players: sb4.players });
    check('host migration: C follows the new host', sc4.host === false && sc4.puppets.filter((p) => !p.dead).length === sb4.enemies.filter((e) => e.hp > 0).length && sc4.remotes.length === 1,
      { copies: sc4.puppets.length, bEnemies: sb4.enemies.length, remotes: sc4.remotes.length });
    await clicks(C, 2);
    await sleep(1200);
    await faceAction(C);
    await shot(C, 'migrated-C');
    results.final = { B: (await state(B)).stats, C: (await state(C)).stats };
  } else {
    const a0 = await waitFor(A, (s) => s.remoteShips.length === 1, 8000);
    const b0 = await waitFor(B, (s) => s.remoteShips.length === 1 && s.ships.length >= 1, 8000);
    check('each sees the other ship and B has the host ships', a0.remoteShips.length === 1 && b0.remoteShips.length === 1 && b0.ships.length >= 1, { a: a0.remoteShips, b: b0.remoteShips, bShips: b0.ships });
    await holdKeys(A, ['KeyW'], 300);
    await sleep(4000);
    await shot(A, 'sea-A');
    await shot(B, 'sea-B');
    await B.bringToFront();
    await B.keyboard.press('KeyQ');
    await sleep(300);
    await B.keyboard.press('KeyE');
    await sleep(3500);
    const af = await state(A), bf = await state(B);
    check('B broadside replayed on A', (af.counters.recv.f ?? 0) > 0, { bSent: bf.counters.sent, aRecv: af.counters.recv });
    await shot(A, 'sea-A2');
    // The brigs close in; B fires both broadsides (real Q / E) until its balls strike a host ship.
    const t0 = Date.now();
    let hits = 0;
    while (Date.now() - t0 < 45000 && hits < 2) {
      const s = await state(B);
      const d = Math.min(...s.ships.map((x) => Math.hypot(x.pos[0] - s.ship.pos[0], x.pos[1] - s.ship.pos[1])));
      if (process.env.DEBUG) console.log("d", Math.round(d), JSON.stringify(s.ship), JSON.stringify(s.remoteShips), s.ships.map((x) => x.pos + ":" + x.hull).join(" "));
      if (d < 260) { await B.bringToFront(); await B.keyboard.press('KeyQ'); await sleep(150); await B.keyboard.press('KeyE'); }
      await sleep(1500);
      hits = s.counters.sent.sh ?? 0;
    }
    await sleep(800);
    const a2 = await state(A), b2 = await state(B);
    check('B cannon hits applied by the host', (b2.counters.sent.sh ?? 0) > 0 && (a2.counters.recv.sh ?? 0) > 0, { bSent: b2.counters.sent.sh ?? 0, aRecv: a2.counters.recv.sh ?? 0 });
    const hostHulls = a2.ships.map((x) => x.hull).sort().join(','), copyHulls = b2.ships.map((x) => x.hull).sort().join(',');
    check('B copies match host hulls', hostHulls === copyHulls && a2.ships.some((x) => x.hull < x.maxHull), { host: hostHulls, copies: copyHulls });
    await shot(B, 'sea-B2');
  }

  if (soak > 0) {
    // Keep both walking about for `soak` seconds and report message rates.
    // After the host-migration step A has left, so the pair is then B (host) and C (guest).
    const [H, G] = A.isClosed() && third ? [B, third] : [A, B];
    const t0 = Date.now();
    const rates = { A: [], B: [] };
    while (Date.now() - t0 < soak * 1000) {
      await holdKeys(H, [Math.random() < 0.5 ? 'KeyA' : 'KeyD'], 800);
      await holdKeys(G, [Math.random() < 0.5 ? 'KeyA' : 'KeyD'], 800);
      rates.A.push((await state(H)).stats);
      rates.B.push((await state(G)).stats);
    }
    const avg = (l, k) => +(l.reduce((a, s) => a + (s?.[k] ?? 0), 0) / Math.max(1, l.length)).toFixed(1);
    results.rates = { A: { sent: avg(rates.A, 'sentPerSec'), recv: avg(rates.A, 'recvPerSec'), bytes: avg(rates.A, 'bytesPerSec') }, B: { sent: avg(rates.B, 'sentPerSec'), recv: avg(rates.B, 'recvPerSec'), bytes: avg(rates.B, 'bytesPerSec') } };
    check('message rate <= 15/s per client', results.rates.A.sent <= 15 && results.rates.B.sent <= 15, results.rates);
  }
  if (!results.final && !A.isClosed()) {
    const fa = await state(A), fb = await state(B);
    results.final = { A: { stats: fa.stats, players: fa.players }, B: { stats: fb.stats, players: fb.players } };
  }
  console.log(JSON.stringify({ final: results.final }));
} catch (e) {
  check('test ran', false, String(e?.stack ?? e));
}
results.errors = errors;
console.log(JSON.stringify({ errors, shots: results.notes }));
await browser.close();
const failed = Object.values(results.checks).some((c) => !c.ok);
process.exit(failed ? 1 : 0);
