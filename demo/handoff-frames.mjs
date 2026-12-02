// DEMO ONLY: frames of the logo-to-detonation handover for the review loop
// (demo/ITERATIONS.md, part 3).
//   npm run dev            (in another terminal)
//   node demo/handoff-frames.mjs [http://localhost:5173] [out folder] [WxH]
// Writes frames/h-dom.png (the app's intro, finished logo) and h-0.60.png
// ... h+0.80.png: every 0.1 s from the start of the handover (-0.6 s) to
// 0.8 s after the flash (the afterimage peaks at +0.10).
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';

const base = process.argv[2] || 'http://localhost:5173';
const out = process.argv[3] || 'frames';
const [w, h] = (process.argv[4] || '1920x1080').split('x').map(Number);
const times = [];
for (let i = -6; i <= 8; i++) times.push(i / 10);
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: w, height: h } });
page.on('pageerror', (e) => console.error('page error:', e.message));
page.on('console', (m) => { if (m.type() === 'error') console.error('console:', m.text()); });
const shot = async (url, name) => {
  await page.goto(`${base}/demo/nuke.html?${url}`);
  await page.waitForSelector('body[data-ready="1"]', { timeout: 120000 });
  await page.screenshot({ path: `${out}/${name}.png` });
  console.log('wrote', name);
};
await shot('dom=1', 'h-dom');
for (const t of times) {
  const name = `h${t < 0 ? '-' : '+'}${Math.abs(t).toFixed(2)}`;
  await shot(`handoff=1&t=${t}`, name);
}
await browser.close();
