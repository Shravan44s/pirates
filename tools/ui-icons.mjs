// Renders the emblem (public/emblem.svg) into the PWA icons, the apple-touch-icon and the tab icon.
//   node tools/ui-icons.mjs
import sharp from 'sharp';
import fs from 'node:fs';

const src = fs.readFileSync('public/emblem.svg');
const BG = { r: 8, g: 17, b: 22, alpha: 1 };
fs.mkdirSync('public/icons', { recursive: true });

/** The emblem centred on a full-bleed dark square; `k` is the emblem's share of the side. */
async function square(size, k, out) {
  const inner = Math.round(size * k);
  const emblem = await sharp(src, { density: 300 }).resize(inner, inner).png().toBuffer();
  await sharp({ create: { width: size, height: size, channels: 4, background: BG } })
    .composite([{ input: emblem, gravity: 'center' }])
    .png({ compressionLevel: 9 })
    .toFile(out);
  console.log(out);
}

await square(192, 0.92, 'public/icons/icon-192.png');
await square(512, 0.92, 'public/icons/icon-512.png');
// Maskable icons are cropped to a circle of 80% of the side by some launchers.
await square(512, 0.76, 'public/icons/icon-maskable-512.png');
await square(180, 0.9, 'app/apple-icon.png');
fs.copyFileSync('public/emblem.svg', 'app/icon.svg');
console.log('app/icon.svg');
