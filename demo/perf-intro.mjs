// DEMO ONLY: measures the intro (logo, handover, explosion start) in the real
// app with ?debug (src/demo/nuke/debug.js) and prints a report.
//   npm run dev            (in another terminal)
//   node demo/perf-intro.mjs [http://localhost:5173] [seconds=6] [out.json]
// Runs in Chromium with a software GPU (SwiftShader), so GPU-heavy frames
// are far slower than on an iPad: read the frame times as "where the stalls
// are", and the main-thread numbers (JS time, shader compiles, long tasks,
// setup steps, allocations) as the real findings.
import { chromium } from 'playwright';
import { writeFileSync } from 'node:fs';

const base = process.argv[2] || 'http://localhost:5173';
const seconds = Number(process.argv[3] || 6);
const outFile = process.argv[4];
const browser = await chromium.launch({
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-precise-memory-info'],
});
const page = await browser.newPage({ viewport: { width: Number(process.env.W || 480), height: Number(process.env.H || 360) } });
await page.addInitScript(() => {
  localStorage.setItem('linecard.intro', 'show');
  // Our own frame sampler from the very start (before the app's code runs),
  // with the JS heap size per frame: growth between frames = allocations.
  const s = (window.__sampler = { frames: [] });
  let last = performance.now();
  const tick = (t) => {
    s.frames.push({ t, ms: t - last, heap: performance.memory?.usedJSHeapSize ?? 0 });
    last = t;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
});
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.goto(`${base}/?debug#/`);
await page.waitForTimeout(seconds * 1000);
const data = await page.evaluate(() => {
  const d = window.__nukeDebug;
  return { t0: d?.t0, frames: d?.frames ?? [], events: d?.events ?? [], glParallel: d?.glParallel, sampler: window.__sampler.frames };
});
await browser.close();
if (outFile) writeFileSync(outFile, JSON.stringify(data));

const pct = (v, p) => {
  const a = [...v].sort((x, y) => x - y);
  return a.length ? a[Math.min(a.length - 1, Math.floor(p * a.length))] : 0;
};
const stats = (ms) => ({
  n: ms.length,
  avg: +(ms.reduce((a, b) => a + b, 0) / Math.max(1, ms.length)).toFixed(1),
  p95: +pct(ms, 0.95).toFixed(1),
  max: +Math.max(0, ...ms).toFixed(1),
  over16_7: ms.filter((m) => m > 16.7).length,
  over20: ms.filter((m) => m > 20).length,
});
const t0 = data.t0 ?? 0;
const handover = data.events.find((e) => e.kind === 'handover')?.ts ?? Infinity;
const frames = data.sampler.map((f) => ({ ts: +(f.t - t0).toFixed(1), ms: +f.ms.toFixed(1), heap: f.heap })).filter((f) => f.ts >= 0);
const logoStart = data.events.find((e) => e.kind === 'logo-start')?.ts ?? 0;
const held = frames.filter((f) => f.ts < logoStart);
const logo = frames.filter((f) => f.ts >= logoStart && f.ts < handover);
const trans = frames.filter((f) => f.ts >= handover && f.ts < handover + 600);
const boom = frames.filter((f) => f.ts >= handover + 600 && f.ts < handover + 1600);
console.log('KHR_parallel_shader_compile:', data.glParallel);
console.log('\nFrame times (rAF intervals; software GPU):');
if (held.length) console.log('  held card (0 .. logo start)   ', stats(held.slice(1).map((f) => f.ms)), '(logo not moving yet)');
console.log('  logo animating (.. handover)  ', stats(logo.slice(1).map((f) => f.ms)));
console.log('  transition (handover .. +0.6 s)', stats(trans.map((f) => f.ms)));
console.log('  explosion  (first 1 s)         ', stats(boom.map((f) => f.ms)));
console.log('\nFrames over 16.7 ms while the logo animates (timestamp from intro start):');
for (const f of logo.slice(1)) if (f.ms > 16.7) console.log(`  ${f.ts} ms: ${f.ms} ms`);
console.log('\nSetup steps and events (main thread):');
for (const e of data.events.filter((e) => !e.kind.startsWith('gl:') && e.kind !== 'longtask')) console.log(`  ${e.ts} ms  ${e.kind}${e.ms !== '' ? `  ${e.ms} ms` : ''}`);
const gl = data.events.filter((e) => e.kind.startsWith('gl:'));
const glMs = gl.reduce((a, e) => a + e.ms, 0);
console.log(`\nShader compile/link stalls: ${gl.length} calls, ${glMs.toFixed(0)} ms total`);
const buckets = {};
for (const e of gl) {
  const k = e.ts < handover ? 'during logo' : e.ts < handover + 600 ? 'during transition' : 'after detonation';
  buckets[k] = (buckets[k] ?? 0) + e.ms;
}
console.log('  by phase (ms):', Object.fromEntries(Object.entries(buckets).map(([k, v]) => [k, +v.toFixed(0)])));
for (const e of gl.filter((e) => e.ts >= handover)) console.log(`  after load: ${e.ts} ms ${e.kind} ${e.ms} ms`);
console.log('\nLong tasks (>50 ms):');
for (const e of data.events.filter((e) => e.kind === 'longtask')) console.log(`  ${e.ts} ms: ${e.ms} ms`);
const nf = data.frames.filter((f) => f.js !== '');
const byPhase = (p) => nf.filter((f) => f.phase === p);
for (const p of ['transition', 'explosion']) {
  const f = byPhase(p);
  if (!f.length) continue;
  console.log(`\nDrawn frames, ${p}: ${f.length}; JS per frame avg ${(f.reduce((a, x) => a + x.js, 0) / f.length).toFixed(2)} ms, p95 ${pct(f.map((x) => x.js), 0.95).toFixed(2)} ms; draw calls ${[...new Set(f.map((x) => x.calls))].join('/')}; programs ${[...new Set(f.map((x) => x.programs))].join('/')}; volume samples/frame ${[...new Set(f.map((x) => x.samples))].slice(0, 3).join('/')}`);
}
const heapGrowth = (fr) => {
  let g = 0;
  for (let i = 1; i < fr.length; i++) if (fr[i].heap > fr[i - 1].heap) g += fr[i].heap - fr[i - 1].heap;
  return fr.length > 1 ? Math.round(g / (fr.length - 1)) : 0;
};
console.log(`\nJS heap growth per frame (allocation proxy): logo ${heapGrowth(logo)} B, transition ${heapGrowth(trans)} B, explosion ${heapGrowth(boom)} B`);
if (errors.length) console.log('\nPage errors:', errors);
