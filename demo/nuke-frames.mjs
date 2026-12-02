// DEMO ONLY: renders explosion frames for the review loop (demo/ITERATIONS.md).
//   npm run dev            (in another terminal)
//   node demo/nuke-frames.mjs [http://localhost:5173] [out folder]
// Writes demo/frames/t00.1.png, t01.png, t03.png, t06.png, t08.png, t09.png, t10.png, t12.png at 1920x1080.
// Frames are deterministic: the same t always gives the same picture.
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';

const base = process.argv[2] || 'http://localhost:5173';
const out = process.argv[3] || 'demo/frames';
const times = [0.1, 1, 3, 6, 8, 9, 10, 12];
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
page.on('pageerror', (e) => console.error('page error:', e.message));
page.on('console', (m) => { if (m.type() === 'error') console.error('console:', m.text()); });
for (const t of times) {
  await page.goto(`${base}/demo/nuke.html?t=${t}`);
  await page.waitForSelector('body[data-ready="1"]', { timeout: 120000 });
  const name = `${out}/t${String(t).padStart(t < 1 ? 4 : 2, '0')}.png`;
  await page.screenshot({ path: name });
  console.log('wrote', name);
}
await browser.close();
