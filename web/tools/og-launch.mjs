// Renders public/og/launch.jpg (1200x630), the share card for the pre-launch lock page: what iMessage, Android
// Messages, WhatsApp and Slack show when the link is texted. Composition is centred so a square crop keeps the vials.
// Run from web/: node tools/og-launch.mjs
import { chromium } from 'playwright';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const pub = resolve('public');
const mark = readFileSync('src/assets/mark-navy.svg', 'utf8').replace(/<!--[\s\S]*?-->/, '');
const html = `<!doctype html><html><head><style>
@font-face { font-family: Playfair; font-weight: 900; src: url(file://${pub}/fonts/playfair-display-900.woff2); }
@font-face { font-family: Manrope; font-weight: 200 800; src: url(file://${pub}/fonts/manrope-variable.ttf); }
html, body { margin: 0; width: 1200px; height: 630px; overflow: hidden; }
body { background: #F4F0E7; color: #11162A; font-family: Manrope; display: flex; flex-direction: column; align-items: center; }
.mark { margin-top: 46px; height: 30px; color: #11162A; }
.mark svg { height: 30px; width: auto; display: block; }
.kicker { margin-top: 26px; font-size: 17px; font-weight: 600; letter-spacing: .32em; padding-left: .32em; text-transform: uppercase; color: #8A6410; }
h1 { margin: 14px 0 0; font-family: Playfair; font-weight: 900; font-size: 112px; line-height: 1; letter-spacing: -.05em; }
.shot { position: relative; margin-top: 18px; width: 420px; }
.shot img { display: block; width: 100%; position: relative; z-index: 1; }
.shot::after { content: ''; position: absolute; left: 12%; right: 12%; bottom: 2%; height: 9%; border-radius: 50%; background: radial-gradient(closest-side, rgba(17,22,42,.22), rgba(17,22,42,0)); }
.ruo { position: absolute; bottom: 22px; font-size: 11px; font-weight: 500; letter-spacing: .16em; text-transform: uppercase; color: #4D5869; }
</style></head><body>
<div class="mark">${mark}</div>
<div class="kicker">Opening 20 December</div>
<h1>Energy Peptides</h1>
<div class="shot"><img src="file://${pub}/img/brand/membership-satin-labels-1536.webp"></div>
<div class="ruo">For Research Use Only — Not for Human Consumption</div>
</body></html>`;
const dir = mkdtempSync(join(tmpdir(), 'og-')); writeFileSync(join(dir, 'card.html'), html);
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
await page.goto('file://' + join(dir, 'card.html'));
await page.evaluate(() => document.fonts.ready);
await page.waitForLoadState('networkidle');
await page.screenshot({ path: 'public/og/launch.jpg', type: 'jpeg', quality: 88 });
await browser.close();
console.log('og/launch.jpg written');
