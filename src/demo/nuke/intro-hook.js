// DEMO ONLY: plays the detonation (nuke.js) as the app's intro. Called from
// src/ui/intro.js; loaded only then, so Three.js isn't part of the normal
// app start. The G2CMI logo now forms in the fallout near the end (title.js),
// so there's no logo animation before it.
//
// Smoothness: everything heavy happens on the dark screen before the
// detonation starts:
//   - the noise texture's data is built in a worker (off the main thread),
//   - every shader is compiled and every texture uploaded, by drawing one of
//     each kind of frame at 1 x 1 pixel (canvas not yet on the page),
//   - the canvas is put on the page (invisible), its full-size buffers are
//     allocated and the first frame is drawn into it.
// Shader compiling can't be moved off the main thread in Safari (as far as
// we know it lacks the extension for that), so it's done here, where a
// pause can't be seen, rather than in the middle of the explosion.

import { createNuke } from './nuke.js';
import { buildNoiseData } from './noise.js';
import { finishDebug, mark, startDebug, timed } from './debug.js';

/**
 * box: the intro element (dark until this starts); leave(): ends the intro;
 * plainIntro(): falls back to the plain logo intro (no WebGL 2).
 */
export async function playNuke(box, leave, plainIntro) {
  startDebug();
  mark('chunk-loaded');
  const canvas = document.createElement('canvas');
  canvas.className = 'nuke-canvas';
  canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;z-index:2;opacity:0';
  let nuke;
  try {
    const noiseData = await buildNoiseData();
    mark('noise-ready');
    if (!box.isConnected) return;
    nuke = timed('createNuke', () => createNuke(canvas, { noiseData })); // off the page: 1 x 1
    timed('warm-up', () => nuke.warmUp());
    box.append(canvas); // laid out at full size, invisible until the start
    timed('allocate', () => nuke.allocate());
    timed('first-frame', () => nuke.renderAt(0));
  } catch {
    canvas.remove();
    nuke?.dispose();
    plainIntro();
    return;
  }
  const watch = setInterval(() => {
    if (!box.isConnected) {
      clearInterval(watch);
      finishDebug();
      nuke.dispose();
    }
  }, 250);
  if (!box.isConnected) return;
  mark('detonation');
  canvas.style.opacity = '1';
  nuke.play(() => leave(), 0);
}
