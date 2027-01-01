// Plays the landbattle bench like a person: real key presses and mouse input through Playwright (headless Chrome on
// WebGPU), and checks the numbers. Start the bench server first (PORT=5191 npm run bench).
//   node tools/land-play.mjs [--port 5191] [--only move,look,melee,guns,hunt] [--out dir]
// Prints one JSON line per check and PASS/FAIL.
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i < 0 ? d : process.argv[i + 1]; };
const port = arg('port', '5191');
const only = arg('only', 'move,look,melee,guns,hunt').split(',');
const out = arg('out', 'shots/land-play');
fs.mkdirSync(out, { recursive: true });
const results = [];
const check = (name, ok, data) => { results.push({ name, ok }); console.log(JSON.stringify({ check: name, ok, ...data })); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await chromium.launch({
  headless: true, channel: 'chrome',
  args: ['--enable-unsafe-webgpu', '--enable-gpu', '--use-angle=metal', '--ignore-gpu-blocklist', '--enable-features=Vulkan,WebGPU'],
});

async function open(params) {
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 })).newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(`http://127.0.0.1:${port}/dev/?m=landbattle&fixedres&q=medium&traps=0&${params}`);
  await page.waitForFunction(() => window.__ready || window.__error, null, { timeout: 90000 });
  await sleep(1500);
  return { page, errors, state: () => page.evaluate(() => window.__bench.state()) };
}

/** Holds a key for `ms`. */
async function hold(page, key, ms) { await page.keyboard.down(key); await sleep(ms); await page.keyboard.up(key); }

/** Walks (with WASD, relative to the camera) until `near(state)` is true or time runs out. */
async function walkTo(page, state, goal, stop, ms = 20000, sprint = true) {
  const keys = new Set();
  const set = async (k, on) => { if (on && !keys.has(k)) { keys.add(k); await page.keyboard.down(k); } else if (!on && keys.has(k)) { keys.delete(k); await page.keyboard.up(k); } };
  const t0 = Date.now();
  let s = await state();
  while (Date.now() - t0 < ms) {
    s = await state();
    const g = goal(s);
    if (!g) break;
    const dx = g[0] - s.pos[0], dz = g[1] - s.pos[2], d = Math.hypot(dx, dz);
    if (d < stop) break;
    const [fx, fz] = s.camFwd, fl = Math.hypot(fx, fz);
    const f = [fx / fl, fz / fl], r = [-f[1], f[0]];
    const fw = (dx * f[0] + dz * f[1]) / d, rt = (dx * r[0] + dz * r[1]) / d;
    await set('KeyW', fw > 0.38); await set('KeyS', fw < -0.38); await set('KeyD', rt > 0.38); await set('KeyA', rt < -0.38);
    await set('ShiftLeft', sprint && d > 8);
    await sleep(80);
  }
  for (const k of [...keys]) await set(k, false);
  return s;
}

const lockPointer = async (page) => { await page.mouse.click(640, 360); await sleep(300); return page.evaluate(() => !!document.pointerLockElement); };

// ---------------------------------------------------------------- movement
if (only.includes('move')) {
  const { page, state, errors } = await open('marines=0&rivals=0&crew=0');
  await page.mouse.move(640, 360);
  // Screen X is sampled mid-move (the camera catches up afterwards); the world check uses the camera's right vector.
  const midMove = async (key) => { await page.keyboard.down(key); await sleep(450); const m = await state(); await sleep(450); await page.keyboard.up(key); await sleep(250); return m; };
  let a = await state();
  let mid = await midMove('KeyA');
  let b = await state();
  const right = [-a.camFwd[1], a.camFwd[0]];
  const moveA = [b.pos[0] - a.pos[0], b.pos[2] - a.pos[2]];
  check('A moves left on screen', mid.scr[0] < a.scr[0] - 0.02 && moveA[0] * right[0] + moveA[1] * right[1] < -1, { screenX: [a.scr[0], mid.scr[0]], worldAlongRight: +(moveA[0] * right[0] + moveA[1] * right[1]).toFixed(2) });
  a = await state();
  mid = await midMove('KeyD');
  b = await state();
  const moveD = [b.pos[0] - a.pos[0], b.pos[2] - a.pos[2]];
  const rD = [-a.camFwd[1], a.camFwd[0]];
  check('D moves right on screen', mid.scr[0] > a.scr[0] + 0.02 && moveD[0] * rD[0] + moveD[1] * rD[1] > 1, { screenX: [a.scr[0], mid.scr[0]], worldAlongRight: +(moveD[0] * rD[0] + moveD[1] * rD[1]).toFixed(2) });
  a = await state();
  await hold(page, 'KeyW', 900);
  await sleep(250);
  b = await state();
  const f = a.camFwd, fl = Math.hypot(f[0], f[1]);
  const along = ((b.pos[0] - a.pos[0]) * f[0] + (b.pos[2] - a.pos[2]) * f[1]) / fl;
  check('W moves away from the camera', along > 1.5 && b.scr[1] > a.scr[1] - 0.2, { metresAlongView: +along.toFixed(2), speed: +(along / 0.9).toFixed(2) });
  check('no page errors (move)', errors.length === 0, { errors });
  await page.context().close();
}

// ---------------------------------------------------------------- look
if (only.includes('look')) {
  const { page, state } = await open('marines=0&rivals=0&crew=0');
  const locked = await lockPointer(page);
  const a = await state();
  for (let i = 0; i < 10; i++) { await page.mouse.move(640 + (i + 1) * 20, 360); await sleep(16); }
  await sleep(300);
  const b = await state();
  const r = [-a.camFwd[1], a.camFwd[0]];
  const turn = b.camFwd[0] * r[0] + b.camFwd[1] * r[1];
  check('mouse right turns the view right', locked && turn > 0.1, { pointerLock: locked, turnTowardsRight: +turn.toFixed(3), camYaw: [a.camYaw, b.camYaw] });
  await page.context().close();
}

// ---------------------------------------------------------------- melee
if (only.includes('melee')) {
  const { page, state, errors } = await open('marines=3&rivals=0&crew=0&level=1');
  await page.mouse.move(640, 360);
  // Walk up to the nearest marine.
  let s = await walkTo(page, state, (x) => x.nearest && [x.nearest.x, x.nearest.z], 4.5, 30000);
  s = await state();
  const before = s.nearest, tally0 = s.tally;
  await page.mouse.down({ button: 'left' }); await sleep(40); await page.mouse.up({ button: 'left' });
  await sleep(700);
  let t = await state();
  check('an attack press locks on and hits the nearest enemy', t.tally.hits > tally0.hits, { startDistance: before?.d, hpBefore: before?.hp, hpAfter: t.foes.map((f) => f.hp), hits: t.tally.hits - tally0.hits });
  // Mash: a full combo and finisher.
  const c0 = t.tally;
  const combos = [];
  for (let i = 0; i < 8; i++) { await page.mouse.down({ button: 'left' }); await sleep(30); await page.mouse.up({ button: 'left' }); await sleep(230); combos.push((await state()).combo); }
  await sleep(1500);
  t = await state();
  check('mashing chains the combo (steps seen) and lands hits', Math.max(...combos) >= 2 && t.tally.hits - c0.hits >= 3, { comboSteps: combos, hits: t.tally.hits - c0.hits, kills: t.myKills });
  // Fight on until the marines are down (button-mashing only).
  const t0 = Date.now();
  while (Date.now() - t0 < 45000) {
    t = await state();
    if (!t.nearest) break;
    if (t.nearest.d > 4.5) await walkTo(page, state, (x) => x.nearest && [x.nearest.x, x.nearest.z], 4, 4000);
    await page.mouse.down({ button: 'left' }); await sleep(30); await page.mouse.up({ button: 'left' }); await sleep(220);
  }
  t = await state();
  check('a normal fight is won by pressing attack', t.foes.length === 0 && t.deaths === 0, { seconds: Math.round((Date.now() - t0) / 1000), kills: t.myKills, hpLeft: t.hp, deaths: t.deaths, swings: t.tally.swings, hits: t.tally.hits });
  check('no page errors (melee)', errors.length === 0, { errors: errors.slice(0, 3) });
  await page.context().close();
}

// ---------------------------------------------------------------- guns
if (only.includes('guns')) {
  const { page, state, errors } = await open('marines=0&rivals=0&crew=0');
  await page.mouse.move(640, 360);
  for (const [key, gun] of [['Digit2', 'pistol'], ['Digit3', 'musket']]) {
    await page.keyboard.press(key);
    await sleep(300);
    let s = await state();
    const shots0 = s.tally.shots;
    await page.mouse.down({ button: 'right' });
    await sleep(350);
    const aimed = (await state()).aiming;
    const tClick = Date.now();
    await page.mouse.down({ button: 'left' }); await sleep(30); await page.mouse.up({ button: 'left' });
    // The shot lands on the next fixed step; allow for a slow frame in headless Chrome, and report the delay.
    let fired = await state();
    while (fired.tally.shots === shots0 && Date.now() - tClick < 1500) { await sleep(30); fired = await state(); }
    const shotMs = Date.now() - tClick;
    await page.mouse.up({ button: 'right' });
    // Press fire again while loading: nothing may come out. Stop clicking the moment it is loaded.
    const stages = new Set();
    let blocked = true, clicks = 0;
    const t0 = Date.now();
    let loadedAt = null;
    while (Date.now() - t0 < 7000) {
      const x = await state();
      if (x.loaded) { loadedAt = Date.now() - t0; break; }
      if (x.stage) {
        stages.add(x.stage);
        await page.mouse.down({ button: 'left' }); await sleep(20); await page.mouse.up({ button: 'left' });
        clicks++;
        if ((await state()).tally.shots !== fired.tally.shots) blocked = false;
      }
      await sleep(100);
    }
    s = await state();
    check(`${gun}: aim, fire, then the loading cycle blocks firing until done`, aimed && fired.tally.shots === shots0 + 1 && !fired.loaded && blocked && loadedAt !== null && stages.size >= 3,
      { weapon: fired.weapon, aimed, shotMs, loadedAfterShot: fired.loaded, stages: [...stages], reloadSeconds: loadedAt && +(loadedAt / 1000).toFixed(2), clicksWhileLoading: clicks, blockedWhileLoading: blocked });
  }
  check('no page errors (guns)', errors.length === 0, { errors: errors.slice(0, 3) });
  await page.context().close();
}

// ---------------------------------------------------------------- treasure hunt
if (only.includes('hunt')) {
  const { page, state, errors } = await open('marines=0&rivals=0&crew=0');
  await page.mouse.move(640, 360);
  const info = await page.evaluate(() => ({ site: window.__bench.site.pos.toArray() }));
  const map = await page.evaluate(() => window.__bench.map());
  // Walk to the circle's centre (what the map shows), then search, then follow the gauge.
  let s = await walkTo(page, state, () => [map.x, map.z], 3, 40000);
  s = await state();
  const heat0 = s.hunt;
  await hold(page, 'KeyE', 1100);
  await sleep(200);
  s = await state();
  const firstVerdict = s.verdict;
  // Follow the heat to the chest, searching again when close.
  s = await walkTo(page, state, () => [info.site[0], info.site[2]], 1.6, 30000, false);
  await page.keyboard.down('KeyE');
  await sleep(8500);
  await page.keyboard.up('KeyE');
  s = await state();
  const dug = s.dig;
  await sleep(1800);
  await page.keyboard.press('KeyE');
  await sleep(4500);
  s = await state();
  await page.screenshot({ path: path.join(out, 'hunt-end.jpg'), type: 'jpeg', quality: 80 });
  check('treasure hunt: map circle, hot/cold gauge, search, dig, open', !!heat0 && s.searches >= 2 && (dug === 'closed' || dug === 'rising' || dug === 'opening' || dug === 'carried') && s.chests === 1,
    { map: { x: Math.round(map.x), z: Math.round(map.z), r: map.radius, landmarks: map.landmarks.length, outline: map.outline?.length }, heatAtCircle: heat0, firstVerdict, lastVerdict: s.verdict, searches: s.searches, digAfterHold: dug, digNow: s.dig, chests: s.chests });
  check('no page errors (hunt)', errors.length === 0, { errors: errors.slice(0, 3) });
  await page.context().close();
}

await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(failed.length ? `FAIL ${failed.length}/${results.length}: ${failed.map((f) => f.name).join('; ')}` : `PASS ${results.length}/${results.length}`);
