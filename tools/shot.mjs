// Screenshots of a bench, with console errors and draw stats. Start the bench server first (npm run bench).
//   node tools/shot.mjs --m sandbox [--p "q=high&foo=1"] [--t 1,3] [--out shots/x] [--size 1280x720] [--port 5190]
//                       [--eval "<js run in page after ready; may return JSON>"] [--gl] [--touch]
// Prints one JSON line per screenshot: { file, backend, fps, drawCalls, triangles, errors }.
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i < 0 ? d : process.argv[i + 1]; };
const flag = (k) => process.argv.includes(`--${k}`);
const port = arg('port', process.env.PORT || '5190');
const m = arg('m', 'sandbox');
const extra = arg('p', '');
const times = arg('t', '2').split(',').map(Number);
const out = arg('out', `shots/${m}`);
const [W, H] = arg('size', '1280x720').split('x').map(Number);
const url = `http://127.0.0.1:${port}/dev/?m=${m}${extra ? '&' + extra : ''}${flag('gl') ? '&gl=1' : ''}`;

fs.mkdirSync(out, { recursive: true });
const browser = await chromium.launch({
  headless: true,
  channel: process.env.SHOT_CHANNEL || 'chrome',
  args: ['--enable-unsafe-webgpu', '--enable-gpu', '--use-angle=metal', '--ignore-gpu-blocklist', '--enable-features=Vulkan,WebGPU'],
});
const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 1, hasTouch: flag('touch'), isMobile: flag('touch') });
const page = await ctx.newPage();
const errors = [];
page.on('console', (msg) => { if (msg.type() === 'error' || msg.type() === 'warning') errors.push(`${msg.type()}: ${msg.text()}`.slice(0, 400)); });
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`.slice(0, 400)));
await page.goto(url);
try {
  await page.waitForFunction(() => window.__ready || window.__error, null, { timeout: 90000 });
} catch { errors.push('timeout waiting for __ready'); }
const err = await page.evaluate(() => window.__error);
if (err) errors.push(`bench error: ${err}`);
let evalResult;
const code = arg('eval');
if (code) {
  try { evalResult = await page.evaluate(`(async () => { ${code} })()`); } catch (e) { errors.push(`eval: ${e.message}`); }
}
let prev = 0;
for (const t of times) {
  await page.waitForTimeout(Math.max(0, (t - prev) * 1000));
  prev = t;
  const file = path.join(out, `${m}-${t}s.jpg`);
  await page.screenshot({ path: file, type: 'jpeg', quality: 82 });
  const stats = await page.evaluate(() => { const e = window.__engine; return e ? { backend: e.stats.backend, tier: e.quality.tier, fps: e.stats.fps, drawCalls: e.stats.drawCalls, triangles: e.stats.triangles } : {}; });
  console.log(JSON.stringify({ file, ...stats, errors: errors.splice(0) }));
}
if (evalResult !== undefined) console.log(JSON.stringify({ eval: evalResult }));
await browser.close();
