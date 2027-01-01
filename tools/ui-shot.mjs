// Screenshots of website pages at several viewports (start `next dev` first).
//   node tools/ui-shot.mjs --url /play?mockhud=1 --vp desktop,phone,land --name hud [--wait 1500] [--full]
//                          [--eval "<js run after load>"] [--scroll 900] [--port 3301] [--out <dir>]
// Viewports: desktop 1440x900, hd 1920x1080, laptop 1280x720, phone 390x844 (touch), land 844x390 (touch).
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i < 0 ? d : process.argv[i + 1]; };
const flag = (k) => process.argv.includes(`--${k}`);
const port = arg('port', '3301');
const url = `http://localhost:${port}${arg('url', '/')}`;
const out = arg('out', '/private/tmp/claude-501/s/424411912904/scratchpad/shots-ui');
const name = arg('name', 'shot');
const wait = Number(arg('wait', '1500'));
const VP = {
  desktop: { width: 1440, height: 900 },
  hd: { width: 1920, height: 1080 },
  laptop: { width: 1280, height: 720 },
  phone: { width: 390, height: 844, touch: true },
  land: { width: 844, height: 390, touch: true },
};
fs.mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ headless: true, channel: 'chrome' });
for (const v of arg('vp', 'desktop,phone').split(',')) {
  const vp = VP[v];
  const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, deviceScaleFactor: vp.touch ? 2 : 1, hasTouch: !!vp.touch, isMobile: !!vp.touch });
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 300)); });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`.slice(0, 300)));
  await page.goto(url, { waitUntil: 'networkidle' }).catch((e) => errors.push(String(e)));
  await page.waitForTimeout(wait);
  const code = arg('eval');
  if (code) { try { await page.evaluate(`(async () => { ${code} })()`); } catch (e) { errors.push(`eval: ${e.message}`); } await page.waitForTimeout(Number(arg('after', '900'))); }
  const sy = arg('scroll');
  if (sy) { await page.evaluate((y) => window.scrollTo(0, y), Number(sy)); await page.waitForTimeout(1400); }
  const file = path.join(out, `${name}-${v}.jpg`);
  await page.screenshot({ path: file, type: 'jpeg', quality: 80, fullPage: flag('full') });
  console.log(JSON.stringify({ file, errors }));
  await ctx.close();
}
await browser.close();
