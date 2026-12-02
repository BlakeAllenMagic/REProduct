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
const det = data.events.find((e) => e.kind === 'detonation')?.ts ?? 0;
// rAF frame times by phase (the debug log's phase for each frame).
const phaseOf = (ts) => {
  const f = data.frames.filter((x) => x.ts <= ts).pop();
  return f ? f.phase : 'loading';
};
const frames = data.sampler.map((f) => ({ ts: +(f.t - t0).toFixed(1), ms: +f.ms.toFixed(1) })).filter((f) => f.ts >= 0);
for (const f of frames) f.phase = f.ts < det ? 'loading' : phaseOf(f.ts);
console.log('KHR_parallel_shader_compile:', data.glParallel);
console.log(`\nDetonation starts at ${det} ms (dark screen before that, while loading).`);
console.log('\nFrame times by phase (rAF intervals; software GPU, so GPU-bound frames are slow here):');
for (const ph of ['loading', 'explosion', 'logo-forming', 'text-rising', 'hold']) {
  const ms = frames.filter((f) => f.phase === ph).map((f) => f.ms);
  if (ms.length) console.log(`  ${ph.padEnd(13)}`, stats(ms));
}
console.log('\nSetup steps and events (main thread):');
for (const e of data.events.filter((e) => !e.kind.startsWith('gl:') && e.kind !== 'longtask')) console.log(`  ${e.ts} ms  ${e.kind}${e.ms !== '' ? `  ${e.ms} ms` : ''}${e.detail ? '  ' + e.detail : ''}`);
const gl = data.events.filter((e) => e.kind.startsWith('gl:') && e.ts > det);
console.log(`\nShader compile/link stalls after the start: ${gl.length}`);
const drawn = data.frames.filter((f) => f.js !== '');
const after = drawn.filter((f) => f.ts > det);
console.log(`Shader programs after the start: ${[...new Set(after.map((f) => f.programs))].join('/')} (one value = nothing compiled mid-sequence)`);
console.log('\nPer phase (main thread, hardware-independent):');
for (const ph of ['explosion', 'logo-forming', 'text-rising', 'hold']) {
  const f = drawn.filter((x) => x.phase === ph);
  if (!f.length) continue;
  const js = f.map((x) => x.js);
  console.log(`  ${ph.padEnd(13)} frames ${f.length}; JS avg ${(js.reduce((a, b) => a + b, 0) / js.length).toFixed(2)} ms, p95 ${pct(js, 0.95).toFixed(2)}, max ${Math.max(...js).toFixed(2)}; draw calls ${[...new Set(f.map((x) => x.calls))].join('/')}`);
}
const lf = drawn.filter((x) => x.phase === 'logo-forming');
const spikes = lf.filter((x) => x.js > 4 || x.ms > 20);
console.log(`\nLogo forming (step 3): ${spikes.length} frames with JS > 4 ms or frame > 20 ms`);
for (const x of spikes.slice(0, 15)) console.log(`  ${x.ts} ms: frame ${x.ms} ms, JS ${x.js} ms, ${x.calls} draw calls`);
const lt = data.events.filter((e) => e.kind === 'longtask');
console.log('\nLong tasks (>50 ms):');
for (const e of lt) console.log(`  ${e.ts} ms (${phaseOf(e.ts)}): ${e.ms} ms`);
if (errors.length) console.log('\nPage errors:', errors);
