// Renders the website's media from the real game, through the cinema bench in headless Chrome.
// Start the bench server first (npm run bench, or PORT=5194 npx vite --config game/vite.config.ts).
//   node tools/render-media.mjs [--port 5190] [--only hero,sea,loop,char-rook] [--q ultra] [--settle 10] [--out public/media]
//                               [--res 4k] [--seconds 2]
// Jobs (default: all, core set first):
//   stills   hero sea land treasure port characters ship coop    1920x1080 JPEG (hero under 350 KB, the rest under 400 KB)
//   loop     hero.webm + hero.mp4                                  10 s seamless loop, each under 4 MB
//   clips    sea-loop land-loop treasure-loop -> <name>.webm      8 s seamless VP9 loops, each under 3 MB (desktop only)
//   portraits char-rook char-mags char-tamsin char-isolde char-hale   800x1000 JPEG under 160 KB
// --res 4k: the same stills and loops at 3840x2160 (the 1920x1080 view at device scale 2) in <out>/4k/: stills as WebP
// under 1.2 MB, loops as VP9 .webm plus HEVC .mp4 (for Safari), each under 12 MB (hero) or 8 MB (clips). No portraits.
// Rendering into public/media also rewrites components/site/media4k.ts, the list of 4K files the site may offer to large
// and high-density screens (everyone else keeps the 1080p files).
// --seconds shortens every loop (a quick test of the pipeline).
// Videos are rendered frame by frame on a fixed timestep (no dropped or doubled frames) and streamed straight into one
// ffmpeg process that writes every format at once: nothing goes to disk but the finished files.
import { chromium } from 'playwright';
import sharp from 'sharp';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i < 0 ? d : process.argv[i + 1]; };
const port = arg('port', process.env.PORT || '5190');
const q = arg('q', 'ultra');
const settle = Number(arg('settle', '10'));
const out = arg('out', 'public/media');
const uhd = arg('res', '1080p').toLowerCase() === '4k';
const seconds = arg('seconds', '');
const dir = uhd ? path.join(out, '4k') : out;
const FFMPEG = process.env.FFMPEG || '/opt/homebrew/bin/ffmpeg';
const KB = 1024, MB = 1024 * 1024;

const STILLS = ['hero', 'sea', 'land', 'treasure', 'port', 'characters', 'ship', 'coop'];
const CLIPS = ['sea', 'land', 'treasure'];
const CAST = ['rook', 'mags', 'tamsin', 'isolde', 'hale'];
const ALL = ['hero', 'loop', 'sea', 'land', 'treasure', 'port', 'characters', ...CLIPS.map((c) => `${c}-loop`), 'ship', 'coop', ...CAST.map((c) => `char-${c}`)];
const only = arg('only', ALL.filter((j) => !(uhd && j.startsWith('char-'))).join(',')).split(',');

fs.mkdirSync(dir, { recursive: true });
const browser = await chromium.launch({
  headless: true,
  channel: process.env.SHOT_CHANNEL || 'chrome',
  args: ['--enable-unsafe-webgpu', '--enable-gpu', '--use-angle=metal', '--ignore-gpu-blocklist', '--enable-features=Vulkan,WebGPU'],
});

async function open(params, width = 1920, height = 1080) {
  // 4K: the same layout at device scale 2, so the overlays and framing match the 1080p media exactly
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: uhd ? 2 : 1 });
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 300)); });
  page.on('pageerror', (e) => errors.push(e.message.slice(0, 300)));
  const res = uhd ? '&res=4k' : '';
  await page.goto(`http://127.0.0.1:${port}/dev/?m=cinema&q=${q}&fixedres${res}&hud=0&overlay=0&${params}`);
  await page.waitForFunction(() => window.__ready || window.__error, null, { timeout: 120000 });
  const err = await page.evaluate(() => window.__error);
  if (err) throw new Error(err);
  return { page, ctx, errors };
}

const stats = (page) => page.evaluate(() => {
  const e = window.__engine;
  return { fps: e.stats.fps, draws: e.stats.drawCalls, tris: e.stats.triangles, tier: e.quality.tier, canvas: `${e.canvas.width}x${e.canvas.height}` };
});

/** JPEG (1080p) or WebP (4K) at the highest quality that fits the budget. */
async function encodeStill(png, file, max) {
  for (let quality = 90; quality >= 50; quality -= 4) {
    const img = sharp(png);
    const buf = uhd
      ? await img.webp({ quality, effort: 6, smartSubsample: true }).toBuffer()
      : await img.jpeg({ quality, mozjpeg: true, chromaSubsampling: quality >= 80 ? '4:4:4' : '4:2:0' }).toBuffer();
    if (buf.length <= max || quality <= 54) { fs.writeFileSync(file, buf); return { quality, kb: Math.round(buf.length / KB) }; }
  }
}

async function still(params, name, max, width, height) {
  const t0 = Date.now();
  const { page, ctx, errors } = await open(params, width, height);
  await page.waitForTimeout(settle * 1000);
  const png = await page.screenshot({ type: 'png' });
  const file = `${name}.${uhd ? 'webp' : 'jpg'}`;
  const r = await encodeStill(png, path.join(dir, file), max);
  console.log(JSON.stringify({ file: path.join(dir, file), ...r, ...(await stats(page)), s: Math.round((Date.now() - t0) / 1000), errors }));
  await ctx.close();
}

/**
 * One ffmpeg process reading JPEG frames on stdin and writing every output at once. A size cap cannot be met by
 * re-encoding (the frames are not kept), so each codec runs at constant quality under a bitrate ceiling that fits
 * `maxBytes` over the clip with a margin for the container.
 */
function encoder(outputs, fps, seconds, maxBytes) {
  // 18% under the cap: the first keyframe and the encoders' rate control run over on short clips
  const kbps = Math.floor(((maxBytes * 8) / seconds / 1000) * 0.82);
  // Chrome's JPEGs are full-range BT.601; browsers read HD video as limited-range BT.709, so convert and say so.
  const colour = ['-vf', 'scale=in_range=pc:out_range=tv:out_color_matrix=bt709,format=yuv420p,' +
    'setparams=range=tv:colorspace=bt709:color_primaries=bt709:color_trc=bt709'];
  const args = ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-c:v', 'mjpeg', '-framerate', String(fps), '-i', 'pipe:0'];
  for (const [file, codec] of outputs) {
    args.push('-map', '0:v', ...colour);
    if (codec === 'vp9') {
      args.push('-c:v', 'libvpx-vp9', '-crf', uhd ? '28' : '32', '-b:v', `${kbps}k`, '-row-mt', '1', '-tile-columns', uhd ? '3' : '2',
        '-deadline', 'good', '-cpu-used', uhd ? '3' : '2', '-an', file);
    } else if (codec === 'hevc') {
      // 'hvc1' is the tag Safari plays
      args.push('-c:v', 'libx265', '-crf', '24', '-preset', 'medium', '-tag:v', 'hvc1',
        '-x265-params', `vbv-maxrate=${kbps}:vbv-bufsize=${kbps * 2}:log-level=error`, '-movflags', '+faststart', '-an', file);
    } else {
      args.push('-c:v', 'libx264', '-crf', '22', '-maxrate', `${kbps}k`, '-bufsize', `${kbps * 2}k`, '-preset', 'slow', '-profile:v', 'high',
        '-movflags', '+faststart', '-an', file);
    }
  }
  const ff = spawn(FFMPEG, args, { stdio: ['pipe', 'inherit', 'inherit'] });
  const done = new Promise((resolve, reject) => {
    ff.on('error', reject);
    ff.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg exited with ${code}`))));
  });
  return {
    /** Resolves once ffmpeg has room for more (it sets the pace when the encoders are slower than the capture). */
    write: (buf) => new Promise((resolve, reject) => {
      if (ff.stdin.write(buf)) resolve();
      else { ff.stdin.once('drain', resolve); done.catch(reject); }
    }),
    end: () => { ff.stdin.end(); return done; },
  };
}

/** `over` faded in at `alpha` over `under`, both JPEGs of the same size, back as a JPEG for the pipe. */
async function blend(under, over, alpha) {
  const [a, b] = await Promise.all([sharp(under).raw().toBuffer({ resolveWithObject: true }), sharp(over).raw().toBuffer()]);
  const px = a.data;
  for (let i = 0; i < px.length; i++) px[i] = px[i] + (b[i] - px[i]) * alpha + 0.5;
  // 4:2:0 like Chrome's own frames, so the decoder's pixel format stays the same through the stream
  return sharp(px, { raw: { width: a.info.width, height: a.info.height, channels: a.info.channels } }).jpeg({ quality: 95, chromaSubsampling: '4:2:0' }).toBuffer();
}

/**
 * Frame-by-frame capture of a looping scene, streamed into the encoders. Seamless: the clip is the cycle of frames
 * 0..L-1 with the last `tail` seconds (L..L+X-1) fading out over the first ones. It starts at frame X, so only the head
 * (0..X-1) waits in memory: X..L-1 go straight out, then the tail blended over the head, which runs into X at the wrap.
 */
async function loop(params, outputs, maxBytes, nominal) {
  const t0 = Date.now();
  const { page, ctx, errors } = await open(params);
  await page.waitForTimeout(settle * 1000); // islands stream in, smoke builds, temporal AA settles
  const info = await page.evaluate(() => { const c = window.__bench.capture; c.start(); return { fps: c.fps, seconds: c.seconds, tail: c.tail }; });
  for (let i = 0; i < 20; i++) await page.evaluate(() => window.__bench.capture.step()); // warm the history buffers
  // Playwright's screenshot keeps the device scale (a raw protocol capture returns CSS pixels, or re-emulates the
  // density with a scaled clip, which resizes the canvas every frame)
  const grab = async () => {
    await page.evaluate(() => window.__bench.capture.step());
    return page.screenshot({ type: 'jpeg', quality: 95, scale: 'device', caret: 'initial' });
  };
  const L = Math.round(info.seconds * info.fps);
  const X = Math.min(L, Math.round(info.tail * info.fps));
  // the bitrate ceiling is set by the full-length clip, so a shortened test run shows the real quality
  const enc = encoder(outputs.map(([name, codec]) => [path.join(dir, name), codec]), info.fps, nominal, maxBytes);
  const head = [];
  try {
    for (let i = 0; i < L + X; i++) {
      const jpg = await grab();
      if (i < X) head.push(jpg);
      else if (i < L) await enc.write(jpg);
      else { const k = i - L; await enc.write(await blend(head[k], jpg, 1 - k / X)); head[k] = null; }
      if (i % 90 === 0) console.log(`${params}: frame ${i}/${L + X}`);
    }
  } finally {
    await enc.end();
  }
  const st = await stats(page);
  await ctx.close();
  if (errors.length) console.log(JSON.stringify({ params, errors }));
  for (const [name] of outputs) {
    const size = fs.statSync(path.join(dir, name)).size;
    console.log(JSON.stringify({ file: path.join(dir, name), kb: Math.round(size / KB), over: size > maxBytes, frames: L, videoFps: info.fps, ...st, s: Math.round((Date.now() - t0) / 1000) }));
  }
}

/** The site offers a 4K file only once it exists: list public/media/4k for components/site/CineMedia.tsx. */
function writeManifest() {
  if (path.resolve(out) !== path.resolve('public/media')) return;
  const files = fs.readdirSync(dir).filter((f) => /\.(webp|webm|mp4)$/.test(f)).sort();
  const body = files.map((f) => `  '${f}',`).join('\n');
  fs.writeFileSync('components/site/media4k.ts', '// Written by tools/render-media.mjs --res 4k: the files in public/media/4k/ (3840x2160 renders).\n' +
    `export const MEDIA_4K: readonly string[] = [${files.length ? `\n${body}\n` : ''}];\n`);
  console.log(`components/site/media4k.ts: ${files.length} files`);
}

const sec = seconds ? `&seconds=${seconds}` : '';
for (const job of only) {
  if (STILLS.includes(job)) await still(`still=${job}`, job, uhd ? 1.2 * MB : job === 'hero' ? 350 * KB : 400 * KB);
  else if (job === 'loop') await loop(`hero=1${sec}`, [['hero.webm', 'vp9'], ['hero.mp4', uhd ? 'hevc' : 'h264']], uhd ? 12 * MB : 4 * MB, 10);
  else if (job.endsWith('-loop') && CLIPS.includes(job.slice(0, -5))) {
    const name = job.slice(0, -5);
    await loop(`clip=${name}&seconds=${seconds || 8}`, uhd ? [[`${name}.webm`, 'vp9'], [`${name}.mp4`, 'hevc']] : [[`${name}.webm`, 'vp9']], uhd ? 8 * MB : 3 * MB, 8);
  } else if (job.startsWith('char-') && CAST.includes(job.slice(5)) && !uhd) await still(`portrait=${job.slice(5)}`, job, 160 * KB, 800, 1000);
  else console.log(`unknown job ${job}; have ${ALL.join(', ')}${uhd ? ' (no portraits at 4K)' : ''}`);
}
await browser.close();
if (uhd) writeManifest();
