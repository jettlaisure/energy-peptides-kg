// Renders the favicon set from public/favicon.svg with Playwright's Chromium (no image libraries needed).
// Run from web/: node tools/favicons.mjs
//   favicon.ico (16, 32, 48 PNG frames), apple-touch-icon.png (180, square: iOS rounds it),
//   icon-192.png / icon-512.png (manifest), icon-mask-512.png (maskable: mark inside the 80% safe zone).
import { chromium } from 'playwright';
import { readFileSync, writeFileSync } from 'node:fs';

const svg = readFileSync('public/favicon.svg', 'utf8');
const square = svg.replace(/<rect [^>]*rx="112"[^>]*\/>/, '<rect width="512" height="512" fill="#11162A"/>');
const maskable = square.replace(/<g transform="translate\([^"]*\) scale\([^"]*\)">/, (m) => '<g transform="translate(51.2 51.2) scale(.8)">' + m).replace(/<\/g>\s*<\/svg>\s*$/, '</g></g>\n</svg>\n');

const browser = await chromium.launch();
const page = await browser.newPage();
async function png(markup, size) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<html><body style="margin:0;background:transparent">${markup.replace('<svg ', `<svg width="${size}" height="${size}" `)}</body></html>`);
  return page.locator('svg').screenshot({ omitBackground: true });
}
writeFileSync('public/apple-touch-icon.png', await png(square, 180));
writeFileSync('public/icon-192.png', await png(svg, 192));
writeFileSync('public/icon-512.png', await png(svg, 512));
writeFileSync('public/icon-mask-512.png', await png(maskable, 512));

const frames = await Promise.all([16, 32, 48].map(async (s) => [s, await png(svg, s)]));
const head = Buffer.alloc(6); head.writeUInt16LE(0, 0); head.writeUInt16LE(1, 2); head.writeUInt16LE(frames.length, 4);
let offset = 6 + 16 * frames.length;
const dir = frames.map(([s, buf]) => {
  const e = Buffer.alloc(16);
  e.writeUInt8(s, 0); e.writeUInt8(s, 1); e.writeUInt8(0, 2); e.writeUInt8(0, 3);
  e.writeUInt16LE(1, 4); e.writeUInt16LE(32, 6); e.writeUInt32LE(buf.length, 8); e.writeUInt32LE(offset, 12);
  offset += buf.length; return e;
});
writeFileSync('public/favicon.ico', Buffer.concat([head, ...dir, ...frames.map(([, b]) => b)]));
await browser.close();
console.log('favicons written');
