// Renders the website's media from the real game, through the cinema bench in headless Chrome.
// Start the bench server first (npm run bench, or PORT=5194 npx vite --config game/vite.config.ts).
//   node tools/render-media.mjs [--port 5190] [--only hero,sea,loop,char-rook] [--q ultra] [--settle 10] [--out public/media]
// Jobs (default: all, core set first):
//   stills   hero sea land treasure port characters ship coop    1920x1080 JPEG (hero under 350 KB, the rest under 400 KB)
//   loop     hero.webm + hero.mp4                                  10 s seamless loop, each under 4 MB
//   clips    sea-loop land-loop treasure-loop -> <name>.webm      8 s seamless VP9 loops, each under 3 MB (desktop only)
//   portraits char-rook char-mags char-tamsin char-isolde char-hale   800x1000 JPEG under 160 KB
// Videos are rendered frame by frame on a fixed timestep (no dropped or doubled frames); the tail is crossfaded into the
// head so the end runs straight on into the start. Temporary frames are deleted afterwards.
import { chromium } from 'playwright';
import sharp from 'sharp';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i < 0 ? d : process.argv[i + 1]; };
const port = arg('port', process.env.PORT || '5190');
const q = arg('q', 'ultra');
const settle = Number(arg('settle', '10'));
const out = arg('out', 'public/media');
const FFMPEG = process.env.FFMPEG || '/opt/homebrew/bin/ffmpeg';
const KB = 1024, MB = 1024 * 1024;

const STILLS = ['hero', 'sea', 'land', 'treasure', 'port', 'characters', 'ship', 'coop'];
const CLIPS = ['sea', 'land', 'treasure'];
const CAST = ['rook', 'mags', 'tamsin', 'isolde', 'hale'];
const ALL = ['hero', 'loop', 'sea', 'land', 'treasure', 'port', 'characters', ...CLIPS.map((c) => `${c}-loop`), 'ship', 'coop', ...CAST.map((c) => `char-${c}`)];
const only = arg('only', ALL.join(',')).split(',');

fs.mkdirSync(out, { recursive: true });
const browser = await chromium.launch({
  headless: true,
  channel: process.env.SHOT_CHANNEL || 'chrome',
  args: ['--enable-unsafe-webgpu', '--enable-gpu', '--use-angle=metal', '--ignore-gpu-blocklist', '--enable-features=Vulkan,WebGPU'],
});

async function open(params, width = 1920, height = 1080) {
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 300)); });
  page.on('pageerror', (e) => errors.push(e.message.slice(0, 300)));
  await page.goto(`http://127.0.0.1:${port}/dev/?m=cinema&q=${q}&fixedres&hud=0&overlay=0&${params}`);
  await page.waitForFunction(() => window.__ready || window.__error, null, { timeout: 120000 });
  const err = await page.evaluate(() => window.__error);
  if (err) throw new Error(err);
  return { page, ctx, errors };
}

const stats = (page) => page.evaluate(() => {
  const e = window.__engine;
  return { fps: e.stats.fps, draws: e.stats.drawCalls, tris: e.stats.triangles, tier: e.quality.tier };
});

/** JPEG at the highest quality that fits the budget. */
async function jpeg(png, file, max) {
  for (let quality = 90; quality >= 50; quality -= 4) {
    const buf = await sharp(png).jpeg({ quality, mozjpeg: true, chromaSubsampling: quality >= 80 ? '4:4:4' : '4:2:0' }).toBuffer();
    if (buf.length <= max || quality <= 54) { fs.writeFileSync(file, buf); return { quality, kb: Math.round(buf.length / KB) }; }
  }
}

async function still(params, file, max, width, height) {
  const t0 = Date.now();
  const { page, ctx, errors } = await open(params, width, height);
  await page.waitForTimeout(settle * 1000);
  const png = await page.screenshot({ type: 'png' });
  const r = await jpeg(png, path.join(out, file), max);
  console.log(JSON.stringify({ file, ...r, ...(await stats(page)), s: Math.round((Date.now() - t0) / 1000), errors }));
  await ctx.close();
}

/** Frame-by-frame capture of a looping scene, crossfaded and encoded to each requested codec under `max` bytes. */
async function loop(params, outputs, max) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pirates-loop-'));
  try {
    const t0 = Date.now();
    const { page, ctx, errors } = await open(params);
    await page.waitForTimeout(settle * 1000); // islands stream in, smoke builds, temporal AA settles
    const info = await page.evaluate(() => { const c = window.__bench.capture; c.start(); return { fps: c.fps, seconds: c.seconds, tail: c.tail }; });
    for (let i = 0; i < 20; i++) await page.evaluate(() => window.__bench.capture.step()); // warm the history buffers
    const frames = Math.round((info.seconds + info.tail) * info.fps);
    for (let i = 0; i < frames; i++) {
      await page.evaluate(() => window.__bench.capture.step());
      await page.screenshot({ type: 'jpeg', quality: 93, path: path.join(tmp, `f${String(i).padStart(4, '0')}.jpg`) });
      if (i % 90 === 0) console.log(`${params}: frame ${i}/${frames}`);
    }
    const st = await stats(page);
    await ctx.close();
    if (errors.length) console.log(JSON.stringify({ params, errors }));
    // Seamless: the last `tail` seconds fade out over the first ones, so the end runs straight on into the start.
    const L = info.seconds, X = info.tail;
    const filter = `[0:v]split[a][b];[a]trim=0:${L},setpts=PTS-STARTPTS[main];` +
      `[b]trim=${L}:${L + X},setpts=PTS-STARTPTS,format=yuva444p,fade=t=out:st=0:d=${X}:alpha=1[tail];` +
      `[main][tail]overlay=eof_action=pass:format=auto,format=yuv420p[v]`;
    const input = ['-y', '-loglevel', 'error', '-framerate', String(info.fps), '-i', path.join(tmp, 'f%04d.jpg'), '-filter_complex', filter, '-map', '[v]'];
    const encode = (file, codec, crf) => {
      const args = codec === 'vp9'
        ? [...input, '-c:v', 'libvpx-vp9', '-crf', String(crf), '-b:v', '0', '-row-mt', '1', '-deadline', 'good', '-cpu-used', '2', '-an', file]
        : [...input, '-c:v', 'libx264', '-crf', String(crf), '-preset', 'slow', '-profile:v', 'high', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-an', file];
      const r = spawnSync(FFMPEG, args, { stdio: 'inherit' });
      if (r.status !== 0) throw new Error(`ffmpeg failed for ${file}`);
      return fs.statSync(file).size;
    };
    for (const [name, codec] of outputs) {
      const file = path.join(out, name);
      let crf = codec === 'vp9' ? 32 : 22, size = encode(file, codec, crf);
      while (size > max && crf < 50) { crf += 3; size = encode(file, codec, crf); }
      console.log(JSON.stringify({ file: name, crf, kb: Math.round(size / KB), frames, fps: info.fps, ...st, s: Math.round((Date.now() - t0) / 1000) }));
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

for (const job of only) {
  if (STILLS.includes(job)) await still(`still=${job}`, `${job}.jpg`, job === 'hero' ? 350 * KB : 400 * KB);
  else if (job === 'loop') await loop('hero=1', [['hero.webm', 'vp9'], ['hero.mp4', 'h264']], 4 * MB);
  else if (job.endsWith('-loop') && CLIPS.includes(job.slice(0, -5))) await loop(`clip=${job.slice(0, -5)}&seconds=8`, [[`${job.slice(0, -5)}.webm`, 'vp9']], 3 * MB);
  else if (job.startsWith('char-') && CAST.includes(job.slice(5))) await still(`portrait=${job.slice(5)}`, `${job}.jpg`, 160 * KB, 800, 1000);
  else console.log(`unknown job ${job}; have ${ALL.join(', ')}`);
}
await browser.close();
