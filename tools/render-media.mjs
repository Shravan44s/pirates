// Renders the website's beauty stills and hero loop from the real game, through the cinema bench in headless Chrome.
// Start the bench server first (npm run bench, or PORT=5194 npx vite --config game/vite.config.ts).
//   node tools/render-media.mjs [--port 5190] [--only hero,sea,loop] [--q ultra] [--settle 10] [--out public/media]
// Stills: 1920x1080 JPEG, quality lowered step by step until each is under 400 KB.
// Loop: rendered frame by frame on a fixed timestep (no dropped or doubled frames), the tail crossfaded into the head so it
// loops seamlessly, encoded to VP9 WebM and H.264 MP4 (each under 4 MB). Temporary frames are deleted afterwards.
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
const only = arg('only', 'hero,sea,land,treasure,port,characters,loop').split(',');
const FFMPEG = process.env.FFMPEG || '/opt/homebrew/bin/ffmpeg';
const W = 1920, H = 1080;
const STILL_MAX = 400 * 1024, VIDEO_MAX = 4 * 1024 * 1024;

fs.mkdirSync(out, { recursive: true });
const browser = await chromium.launch({
  headless: true,
  channel: process.env.SHOT_CHANNEL || 'chrome',
  args: ['--enable-unsafe-webgpu', '--enable-gpu', '--use-angle=metal', '--ignore-gpu-blocklist', '--enable-features=Vulkan,WebGPU'],
});

async function open(params) {
  const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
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

/** JPEG at the highest quality that fits the budget. */
async function jpeg(png, file, max) {
  for (let quality = 90; quality >= 50; quality -= 4) {
    const buf = await sharp(png).jpeg({ quality, mozjpeg: true, chromaSubsampling: '4:4:4' }).toBuffer();
    if (buf.length <= max || quality <= 54) { fs.writeFileSync(file, buf); return { quality, kb: Math.round(buf.length / 1024) }; }
  }
}

for (const name of only.filter((n) => n !== 'loop')) {
  const t0 = Date.now();
  const { page, ctx, errors } = await open(`still=${name}`);
  await page.waitForTimeout(settle * 1000);
  const png = await page.screenshot({ type: 'png' });
  const r = await jpeg(png, path.join(out, `${name}.jpg`), STILL_MAX);
  const stats = await page.evaluate(() => { const e = window.__engine; return { fps: e.stats.fps, draws: e.stats.drawCalls, tris: e.stats.triangles, tier: e.quality.tier }; });
  console.log(JSON.stringify({ still: name, ...r, ...stats, s: Math.round((Date.now() - t0) / 1000), errors }));
  await ctx.close();
}

if (only.includes('loop')) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pirates-loop-'));
  try {
    const { page, ctx, errors } = await open('hero=1');
    await page.waitForTimeout(settle * 1000); // islands stream in, smoke builds, temporal AA settles
    const info = await page.evaluate(() => { const c = window.__bench.capture; c.start(); return { fps: c.fps, seconds: c.seconds, tail: c.tail }; });
    for (let i = 0; i < 20; i++) await page.evaluate(() => window.__bench.capture.step()); // warm the history buffers
    const frames = Math.round((info.seconds + info.tail) * info.fps);
    for (let i = 0; i < frames; i++) {
      await page.evaluate(() => window.__bench.capture.step());
      await page.screenshot({ type: 'jpeg', quality: 93, path: path.join(tmp, `f${String(i).padStart(4, '0')}.jpg`) });
      if (i % 60 === 0) console.log(`loop frame ${i}/${frames}`);
    }
    await ctx.close();
    if (errors.length) console.log(JSON.stringify({ loopErrors: errors }));
    // Seamless: the last `tail` seconds fade out over the first ones, so the end runs straight on into the start.
    const L = info.seconds, X = info.tail;
    const filter = `[0:v]split[a][b];[a]trim=0:${L},setpts=PTS-STARTPTS[main];` +
      `[b]trim=${L}:${L + X},setpts=PTS-STARTPTS,format=yuva444p,fade=t=out:st=0:d=${X}:alpha=1[tail];` +
      `[main][tail]overlay=eof_action=pass:format=auto,format=yuv420p[v]`;
    const input = ['-y', '-loglevel', 'error', '-framerate', String(info.fps), '-i', path.join(tmp, 'f%04d.jpg'), '-filter_complex', filter, '-map', '[v]'];
    const encode = (file, codec, quality) => {
      const args = codec === 'vp9'
        ? [...input, '-c:v', 'libvpx-vp9', '-crf', String(quality), '-b:v', '0', '-row-mt', '1', '-deadline', 'good', '-cpu-used', '2', '-an', file]
        : [...input, '-c:v', 'libx264', '-crf', String(quality), '-preset', 'slow', '-profile:v', 'high', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-an', file];
      const r = spawnSync(FFMPEG, args, { stdio: 'inherit' });
      if (r.status !== 0) throw new Error(`ffmpeg failed for ${file}`);
      return fs.statSync(file).size;
    };
    for (const [file, codec, start] of [[path.join(out, 'hero.webm'), 'vp9', 32], [path.join(out, 'hero.mp4'), 'h264', 22]]) {
      let crf = start, size = encode(file, codec, crf);
      while (size > VIDEO_MAX && crf < 45) { crf += 2; size = encode(file, codec, crf); }
      console.log(JSON.stringify({ video: file, crf, kb: Math.round(size / 1024), frames, fps: info.fps }));
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}
await browser.close();
