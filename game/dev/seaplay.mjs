// Sea robot: plays the sea benches like a person, with REAL key presses (Playwright, headless Chrome on WebGPU), reads
// the numbers back from the page and takes screenshots. Start the bench server first (PORT=5192 npx vite --config
// game/vite.config.ts), then:
//   node game/dev/seaplay.mjs <scenario> [--port 5192] [--out shots/sea] [--p "extra=params"]
// Scenarios:
//   turn       A turns the bow left on screen, D right (bow's screen x and heading change)
//   speed      hold W from a stop: speed and FOV each half second; then S
//   abeam      six Q broadsides at a brig ~180 m off the port beam: hit rate, damage   (naval ?scene=duel)
//   broadside  screenshots through one broadside and the broadside cam                  (naval ?scene=duel)
//   fight      an average player against one brig coming down on you: time to win      (naval ?scene=meet)
//   board      fight, then come alongside and press F: the boarding scene              (naval ?scene=meet)
//   battle     the fleet action: player + 2 allies vs a squadron of 3, rivals nearby     (seabattle)
//   reef       run in over the shoals: the lookout's call and the grounding            (hurdles ?approach=reef)
//   boss       chase and beat the rival captain                                         (hurdles ?fort=0)
//   fort       turn the guns on the fort battery until it falls silent                  (hurdles ?boss=0)
import { chromium } from 'playwright';
import fs from 'node:fs';

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i < 0 ? d : process.argv[i + 1]; };
const scenario = process.argv[2] || 'fight';
const BENCH = { turn: ['naval', 'scene=duel'], speed: ['naval', ''], abeam: ['naval', 'scene=duel'], broadside: ['naval', 'scene=duel'], fight: ['naval', 'scene=meet'], board: ['naval', 'scene=meet'], battle: ['seabattle', ''], reef: ['hurdles', 'approach=reef&boss=0&fort=0'], boss: ['hurdles', 'fort=0'], fort: ['hurdles', 'boss=0'] };
const [m, p0] = BENCH[scenario] ?? ['naval', ''];
const out = arg('out', 'shots/sea');
fs.mkdirSync(out, { recursive: true });
const extra = [p0, arg('p', '')].filter(Boolean).join('&');
const url = `http://127.0.0.1:${arg('port', '5192')}/dev/?m=${m}&fixedres${extra ? '&' + extra : ''}`;
const browser = await chromium.launch({ headless: true, channel: 'chrome', args: ['--enable-unsafe-webgpu', '--enable-gpu', '--use-angle=metal', '--ignore-gpu-blocklist', '--enable-features=Vulkan,WebGPU'] });
const page = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
const errors = [];
page.on('console', (msg) => { if (msg.type() === 'error') errors.push(msg.text().slice(0, 300)); });
page.on('pageerror', (e) => errors.push(`pageerror ${e.message.slice(0, 300)}`));
await page.goto(url);
await page.waitForFunction(() => window.__ready || window.__error, null, { timeout: 90000 });
const bad = await page.evaluate(() => window.__error);
if (bad) { console.log('bench error', bad); process.exit(1); }
const wait = (s) => page.waitForTimeout(s * 1000);
const log = (tag, o) => console.log(tag, JSON.stringify(o));
const shot = async (name) => { const f = `${out}/${scenario}-${name}.jpg`; await page.screenshot({ path: f, type: 'jpeg', quality: 82 }); log('shot', { file: f, ...(await stats()) }); };
const stats = () => page.evaluate(() => { const s = window.__engine.stats; return { fps: s.fps, draws: s.drawCalls, tris: s.triangles }; });
const hold = async (key, s) => { await page.keyboard.down(key); await wait(s); await page.keyboard.up(key); };
/** What a player sees: the ship, the enemy's bearing (rad, + = to port) and range, which guns are loaded. */
const look = () => page.evaluate(() => {
  const b = window.__bench, n = b.naval, p = n.player;
  if (!p) return { dead: true };
  const e = b.enemies?.[0] ?? n.lock;
  const cam = window.__engine.camera, L = p.design.L;
  const bow = p.position.clone(); bow.x += Math.sin(p.heading) * L * 0.5; bow.z += Math.cos(p.heading) * L * 0.5; bow.y = 3;
  return {
    t: window.__engine.elapsed, heading: p.heading, speed: p.speed, throttle: p.throttle, hull: Math.round(p.hull), fov: +cam.fov.toFixed(1), bowX: bow.project(cam).x,
    L: p.reload.left <= 0, R: p.reload.right <= 0, F: p.reload.bow <= 0, shot: n.camera.inShot,
    e: e ? { b: p.bearingTo(e.position), d: e.position.distanceTo(p.position), hull: Math.round(e.hull), done: !e.alive || !!e.surrendered || !!e.sinking, alive: e.alive } : null,
  };
});
/** Count the player's shots and hits (listening only). */
const countHits = () => page.evaluate(() => {
  const n = window.__bench.naval; window.__hits = []; window.__shots = 0; window.__musket = 0;
  const h = n.gunnery.onHit; n.gunnery.onHit = (x) => { if (x.shooter === n.player) window.__hits.push(Math.round(x.damage)); h(x); };
  const s = n.gunnery.onShot; n.gunnery.onShot = (x) => { if (x.ship === n.player) window.__shots++; s(x); };
  const mh = n.muskets.onHit; n.muskets.onHit = (t, sh, pos, d) => { if (sh === n.player) window.__musket++; mh?.(t, sh, pos, d); };
});
const hits = () => page.evaluate(() => ({ shots: window.__shots, hits: window.__hits.length, damage: window.__hits.reduce((a, b) => a + b, 0), musketHits: window.__musket }));

/** An average player: keep her on the beam (closing at range), fire the side she's on when it's loaded, chasers ahead. */
async function fightOne(maxSeconds = 120, snaps = [8, 20, 35]) {
  const t0 = (await look()).t;
  await hold('KeyW', 0.5);
  let steer = null, presses = 0;
  const snap = new Set(snaps);
  let won = null;
  for (let i = 0; i < 2000; i++) {
    const s = await look();
    if (s.dead) { log('player sunk', {}); break; }
    const t = s.t - t0;
    if (!s.e || s.e.done) { won = { seconds: +t.toFixed(1), presses, playerHull: s.hull }; log('WON', won); break; }
    const sg = Math.sign(s.e.b) || 1;
    const err = s.e.b - sg * (s.e.d > 220 ? 1.0 : 1.5);
    const key = err > 0.2 ? 'KeyA' : err < -0.2 ? 'KeyD' : null;
    if (key !== steer) { if (steer) await page.keyboard.up(steer); if (key) await page.keyboard.down(key); steer = key; }
    if (s.throttle < 0.6) await hold('KeyW', 0.15);
    if (s.e.d < 330) {
      if (s.e.b > 0.5 && s.e.b < 2.6 && s.L) { await page.keyboard.press('KeyQ'); presses++; }
      else if (s.e.b < -0.5 && s.e.b > -2.6 && s.R) { await page.keyboard.press('KeyE'); presses++; }
      else if (Math.abs(s.e.b) < 0.5 && s.F) { await page.keyboard.press('KeyF'); presses++; }
    }
    const sec = Math.floor(t);
    if (snap.has(sec)) { snap.delete(sec); await shot(`t${sec}`); }
    if (t > maxSeconds) { log('TIMEOUT', s); break; }
    await wait(0.25);
  }
  if (steer) await page.keyboard.up(steer);
  return won;
}

const scenarios = {
  async turn() {
    await hold('KeyW', 0.3); await wait(2.5);
    for (const key of ['KeyA', 'KeyD']) {
      const a = await look(); await page.keyboard.down(key); await wait(1.5); const b = await look(); await page.keyboard.up(key);
      log(key === 'KeyA' ? 'A' : 'D', { speed: +a.speed.toFixed(1), bowScreenX: [+a.bowX.toFixed(3), +b.bowX.toFixed(3)], headingChange: +(b.heading - a.heading).toFixed(2), onScreen: b.bowX < a.bowX ? 'left' : 'right' });
      await wait(2.5);
    }
  },
  async speed() {
    await hold('KeyS', 2); await wait(4);
    const t0 = (await look()).t; await page.keyboard.down('KeyW');
    for (let i = 0; i < 12; i++) { await wait(0.5); const s = await look(); log('W', { s: +(s.t - t0).toFixed(1), speed: +s.speed.toFixed(1), knots: Math.round(s.speed * 1.944), throttle: +s.throttle.toFixed(2), fov: s.fov }); }
    await page.keyboard.up('KeyW'); await shot('fast');
    const t1 = (await look()).t; await page.keyboard.down('KeyS');
    for (let i = 0; i < 8; i++) { await wait(0.5); const s = await look(); log('S', { s: +(s.t - t1).toFixed(1), speed: +s.speed.toFixed(1) }); }
    await page.keyboard.up('KeyS');
  },
  async abeam() {
    await countHits();
    let fired = 0;
    for (let i = 0; i < 60 && fired < 6; i++) {
      const s = await look();
      if (s.L && s.e.b > 0.6 && s.e.b < 2.5 && !s.e.done) { await page.keyboard.press('KeyQ'); fired++; log('Q', { range: Math.round(s.e.d), bearing: +s.e.b.toFixed(2), enemyHull: s.e.hull }); }
      await wait(0.5);
    }
    await wait(3);
    const h = await hits(); log('result', { ...h, hitRate: +(h.hits / Math.max(1, h.shots)).toFixed(2) });
  },
  async broadside() {
    await wait(3); await shot('before');
    await page.keyboard.press('KeyQ');
    for (const [dt, n] of [[0.3, '0.3s'], [0.5, '0.8s'], [0.5, '1.3s'], [1.1, '2.4s']]) { await wait(dt); await shot(n); }
  },
  async fight() { await countHits(); await fightOne(); log('hits', await hits()); await wait(1.5); await shot('won'); await wait(2.5); await shot('glamour'); },
  async board() {
    await fightOne();
    let steer = null;
    for (let i = 0; i < 480; i++) {
      const s = await look();
      const able = await page.evaluate(() => window.__bench.naval.boarding.target === null && !!window.__bench.naval['boardable']);
      if (able) { log('board prompt', { range: Math.round(s.e.d), speed: +s.speed.toFixed(1) }); break; }
      const key = s.e.b > 0.15 ? 'KeyA' : s.e.b < -0.15 ? 'KeyD' : null;
      if (key !== steer) { if (steer) await page.keyboard.up(steer); if (key) await page.keyboard.down(key); steer = key; }
      if (s.e.d < 90 && s.throttle > 0.2) await hold('KeyS', 0.2);
      else if (s.e.d >= 90 && s.throttle < 0.5) await hold('KeyW', 0.2);
      await wait(0.25);
    }
    if (steer) await page.keyboard.up(steer);
    await page.keyboard.press('KeyF');
    for (const [dt, n] of [[0.5, 'grapples'], [0.9, 'haul'], [1.0, 'flash'], [1.1, 'lashed']]) { await wait(dt); await shot(n); }
    log('log', await page.evaluate(() => window.__bench.status().log));
  },
  async battle() {
    await countHits();
    const t0 = (await look()).t;
    await hold('KeyW', 0.4);
    let steer = null, presses = 0;
    const snaps = new Set([6, 15, 25, 40, 60]);
    for (let i = 0; i < 800; i++) {
      const s = await look();
      if (s.dead) { log('player sunk', {}); break; }
      const t = s.t - t0;
      const left = await page.evaluate(() => window.__bench.squadron.filter((x) => x.alive && !x.surrendered).length);
      if (left === 0) { log('SQUADRON BEATEN', { seconds: +t.toFixed(1), presses, playerHull: s.hull }); break; }
      let key = null;
      if (s.e) {
        const sg = Math.sign(s.e.b) || 1;
        const err = s.e.b - sg * (s.e.d > 200 ? 1.0 : 1.5);
        key = err > 0.2 ? 'KeyA' : err < -0.2 ? 'KeyD' : null;
        if (s.e.d < 330) {
          if (s.e.b > 0.5 && s.e.b < 2.6 && s.L) { await page.keyboard.press('KeyQ'); presses++; }
          else if (s.e.b < -0.5 && s.e.b > -2.6 && s.R) { await page.keyboard.press('KeyE'); presses++; }
          else if (Math.abs(s.e.b) < 0.5 && s.F) { await page.keyboard.press('KeyF'); presses++; }
        }
      }
      if (key !== steer) { if (steer) await page.keyboard.up(steer); if (key) await page.keyboard.down(key); steer = key; }
      if (s.throttle < 0.6) await hold('KeyW', 0.15);
      const sec = Math.floor(t);
      if (snaps.has(sec)) { snaps.delete(sec); await shot(`t${sec}`); const st = await page.evaluate(() => window.__bench.status()); log('status', { t: st.t, player: st.player, ships: st.ships.map((x) => `${x.f}:${x.cls}:${x.hull}/${x.max}:${x.ai}:${x.d}m${x.fires ? ':burning' : ''}`), battle: st.battle }); }
      if (t > 150) { log('TIMEOUT', {}); break; }
      await wait(0.25);
    }
    if (steer) await page.keyboard.up(steer);
    log('hits', await hits());
    log('log', await page.evaluate(() => window.__bench.status().log));
  },
  async reef() {
    await hold('KeyW', 1.2);
    let called = false;
    for (let i = 0; i < 80; i++) {
      await wait(0.5);
      const s = await page.evaluate(() => window.__bench.status());
      if (!called && s.log.some((l) => l.includes('Shoals'))) { called = true; log('lookout', { t: s.t, player: s.player }); await shot('call'); }
      if (s.player?.aground) { log('aground', { t: s.t, player: s.player }); await wait(1); await shot('aground'); await wait(2); break; }
    }
    log('log', await page.evaluate(() => window.__bench.status()));
  },
  async boss() { await fightOne(150, [10, 40]); await wait(1); await shot('beaten'); log('log', await page.evaluate(() => window.__bench.status().log)); },
  async fort() {
    await hold('KeyW', 1.2);
    for (let i = 0; i < 40; i++) { await wait(0.5); const d = await page.evaluate(() => window.__bench.fort.position.distanceTo(window.__bench.naval.player.position)); if (d < 230) break; }
    await hold('KeyS', 0.8); await hold('KeyD', 1.6);
    const t0 = (await look()).t;
    for (let i = 0; i < 80; i++) {
      const s = await page.evaluate(() => { const b = window.__bench, p = b.naval.player, f = b.fort; return { b: p.bearingTo(f.position), L: p.reload.left <= 0, R: p.reload.right <= 0, hull: Math.round(f.hull), alive: f.alive, d: Math.round(f.position.distanceTo(p.position)), me: Math.round(p.hull) }; });
      if (!s.alive) { log('fort silenced', { seconds: +((await look()).t - t0).toFixed(1), playerHull: s.me }); break; }
      if (s.b > 0.5 && s.b < 2.6 && s.L) await page.keyboard.press('KeyQ');
      else if (s.b < -0.5 && s.b > -2.6 && s.R) await page.keyboard.press('KeyE');
      if (i === 8) await shot('duel');
      await wait(0.7);
    }
    await wait(1.5); await shot('silenced');
    log('log', await page.evaluate(() => window.__bench.status().log));
  },
};
await page.mouse.move(640, 360);
await wait(1);
if (!scenarios[scenario]) console.log(`No scenario "${scenario}". Have: ${Object.keys(scenarios).join(', ')}`);
else await scenarios[scenario]();
if (errors.length) log('errors', errors.slice(0, 8));
await browser.close();
