// DEMO ONLY: ?debug mode for the intro (open the app as /?debug#/).
//
// - An on-screen frame-time graph (top right) from the moment the intro
//   starts: one bar per frame, with lines at 16.7 ms (60 fps) and 20 ms.
// - When the intro ends, frametimes.csv downloads: one row per frame with
//   its timestamp, frame time, the JS time spent drawing it, draw calls,
//   shader programs, how many volume samples the GPU had to take (a
//   hardware-independent stand-in for GPU load), and the phase.
// - Every WebGL shader compile/link and every main-thread long task (over
//   50 ms) is logged with its timestamp, in the CSV (as "event" rows) and
//   in DevTools (performance marks and measures named "nuke:...").
// window.__nukeDebug holds the same data for automated measurement.

export const DEBUG = typeof location !== 'undefined' && new URLSearchParams(location.search).has('debug');

const rec = {
  t0: 0,
  frames: [], // { ts, ms, js, calls, programs, samples, phase }
  events: [], // { ts, kind, ms, detail }
  done: false,
  glParallel: null,
};
let last = 0;
let pending = null; // what nuke.js reported for the frame being drawn
let phase = 'logo';
let graph = null;
let raf = 0;

const now = () => performance.now();
const rel = (t) => +(t - rec.t0).toFixed(2);

/** Log a named moment (also a DevTools performance mark). */
export function mark(name, detail = '') {
  if (!DEBUG) return;
  performance.mark(`nuke:${name}`);
  rec.events.push({ ts: rel(now()), kind: name, ms: '', detail });
}

/** Time a synchronous step (also a DevTools measure). */
export function timed(name, fn) {
  if (!DEBUG) return fn();
  const a = now();
  try {
    return fn();
  } finally {
    const ms = now() - a;
    performance.measure(`nuke:${name}`, { start: a, duration: ms });
    rec.events.push({ ts: rel(a), kind: name, ms: +ms.toFixed(2), detail: '' });
  }
}

export function setPhase(p) {
  if (DEBUG && p !== phase) {
    phase = p;
    mark(`phase:${p}`);
  }
}

/** nuke.js reports each drawn frame: JS ms, renderer.info, volume samples. */
let lastPrograms = 0;
export function noteFrame(info) {
  if (!DEBUG) return;
  pending = info;
  // A new shader program appeared during this frame: compiled on first use.
  if (lastPrograms && info.programs > lastPrograms) {
    rec.events.push({ ts: rel(now()), kind: 'new-shader-programs', ms: +info.js.toFixed(2), detail: `+${info.programs - lastPrograms} (${info.programs})` });
  }
  lastPrograms = Math.max(lastPrograms, info.programs);
}

// Wrap the WebGL calls where a shader compile can block the main thread.
// getProgramParameter(LINK_STATUS) and getShaderParameter(COMPILE_STATUS)
// wait for the compile to finish, so their time is the stall.
function instrumentGL() {
  const proto = window.WebGL2RenderingContext?.prototype;
  if (!proto || proto.__nukeWrapped) return;
  proto.__nukeWrapped = true;
  for (const name of ['linkProgram', 'getProgramParameter', 'getShaderParameter', 'compileShader']) {
    const orig = proto[name];
    proto[name] = function (...args) {
      const a = now();
      const r = orig.apply(this, args);
      const ms = now() - a;
      const blocking =
        (name === 'getProgramParameter' && args[1] === this.LINK_STATUS) ||
        (name === 'getShaderParameter' && args[1] === this.COMPILE_STATUS) ||
        name === 'linkProgram' ||
        name === 'compileShader';
      if (blocking && ms > 0.5) rec.events.push({ ts: rel(a), kind: `gl:${name}`, ms: +ms.toFixed(2), detail: '' });
      return r;
    };
  }
}

function drawGraph() {
  if (!graph) return;
  const ctx = graph.getContext('2d');
  const W = graph.width, H = graph.height, k = H / 50; // 50 ms full height
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = 'rgba(0,0,0,0.6)';
  ctx.fillRect(0, 0, W, H);
  const fr = rec.frames.slice(-W / 2);
  fr.forEach((f, i) => {
    ctx.fillStyle = f.ms > 20 ? '#ff4040' : f.ms > 16.9 ? '#ffc040' : '#40d060';
    const h = Math.min(H, f.ms * k);
    ctx.fillRect(i * 2, H - h, 2, h);
  });
  ctx.fillStyle = '#fff';
  for (const [ms, label] of [[16.7, '16.7'], [20, '20']]) {
    ctx.fillRect(0, H - ms * k, W, 1);
    ctx.fillText(label, 2, H - ms * k - 2);
  }
  const lastF = rec.frames[rec.frames.length - 1];
  if (lastF) ctx.fillText(`${lastF.phase} ${lastF.ms.toFixed(1)} ms · ${lastF.calls ?? '-'} calls`, 34, 11);
}

/** Start recording (the intro's start time is the "intro-start" mark). */
export function startDebug() {
  if (!DEBUG || rec.t0) return;
  rec.t0 = performance.getEntriesByName('intro-start')[0]?.startTime ?? now();
  window.__nukeDebug = rec;
  instrumentGL();
  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        rec.events.push({ ts: rel(e.startTime), kind: 'longtask', ms: +e.duration.toFixed(1), detail: '' });
      }
    }).observe({ type: 'longtask', buffered: true });
  } catch {
    // Safari has no long-task timing; frame times still show stalls.
  }
  graph = document.createElement('canvas');
  graph.width = 240;
  graph.height = 90;
  graph.style.cssText = 'position:fixed;top:8px;right:8px;z-index:1000;width:240px;height:90px;pointer-events:none;font:10px system-ui';
  document.body.append(graph);
  last = now();
  const tick = (t) => {
    const ms = t - last;
    last = t;
    const p = pending;
    pending = null;
    rec.frames.push({
      ts: rel(t),
      ms: +ms.toFixed(2),
      js: p ? +p.js.toFixed(2) : '',
      calls: p ? p.calls : '',
      programs: p ? p.programs : '',
      samples: p ? p.samples : '',
      phase,
    });
    drawGraph();
    if (!rec.done) raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);
}

export function setGLInfo(parallel) {
  if (DEBUG) rec.glParallel = parallel;
}

function percentile(values, p) {
  const v = [...values].sort((a, b) => a - b);
  return v.length ? v[Math.min(v.length - 1, Math.floor(p * v.length))] : 0;
}

/** End recording: summary on screen, frametimes.csv downloaded. */
export function finishDebug() {
  if (!DEBUG || rec.done) return;
  rec.done = true;
  cancelAnimationFrame(raf);
  const ms = rec.frames.slice(1).map((f) => f.ms);
  rec.summary = {
    frames: ms.length,
    avg: +(ms.reduce((a, b) => a + b, 0) / Math.max(ms.length, 1)).toFixed(2),
    p95: +percentile(ms, 0.95).toFixed(2),
    over16_7: ms.filter((m) => m > 16.7).length,
    over20: ms.filter((m) => m > 20).length,
    parallelShaderCompile: rec.glParallel,
  };
  const head = 'timestamp_ms,frame_ms,js_ms,draw_calls,shader_programs,volume_samples,phase,event,event_ms';
  const rows = rec.frames.map((f) => [f.ts, f.ms, f.js, f.calls, f.programs, f.samples, f.phase, '', ''].join(','));
  for (const e of rec.events) rows.push([e.ts, '', '', '', '', '', '', e.kind + (e.detail ? ` ${e.detail}` : ''), e.ms].join(','));
  rows.sort((a, b) => parseFloat(a) - parseFloat(b));
  const csv = [head, ...rows].join('\n');
  rec.csv = csv;
  try {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    a.download = 'frametimes.csv';
    document.body.append(a);
    a.click();
    a.remove();
  } catch {
    // The data is still in window.__nukeDebug.csv.
  }
  const s = rec.summary;
  const box = document.createElement('div');
  box.style.cssText = 'position:fixed;top:104px;right:8px;z-index:1000;background:rgba(0,0,0,0.75);color:#fff;font:12px/1.4 system-ui;padding:6px 8px;border-radius:6px;white-space:pre';
  box.textContent = `frames ${s.frames}  avg ${s.avg} ms  p95 ${s.p95} ms\n>16.7 ms: ${s.over16_7}  >20 ms: ${s.over20}\nparallel shader compile: ${s.parallelShaderCompile}\nframetimes.csv downloaded`;
  document.body.append(box);
  setTimeout(() => {
    box.remove();
    graph?.remove();
  }, 8000);
}
