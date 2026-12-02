// DEMO ONLY: plays the detonation (nuke.js) inside the app's intro, after the
// logo. Called from src/ui/intro.js; loaded only then, so Three.js isn't part
// of the normal app start.
//
// Smoothness: everything heavy happens BEFORE the logo starts moving.
// intro.js holds the logo's animation at its first frame (an empty white
// card) until startLogo() is called here, after:
//   - the noise texture's data is built (in a worker, off the main thread),
//   - Three.js is set up and the finished intro is redrawn into textures,
//   - every shader is compiled and every texture uploaded, by drawing one
//     of each kind of frame at 1 x 1 pixel (canvas not yet on the page),
//   - the canvas is put on the page (hidden), its full-size buffers are
//     allocated and the handover's first frame is drawn into it, so
//     showing it later costs nothing.
// Shader compiling can't be moved off the main thread in Safari (as far as
// we know it lacks the extension for that), so any compile while the logo
// moves would make it stutter; done on the still card, it can't be seen.
// The logo then plays untouched, and nothing heavy runs until the handover.
//
// One continuous shot (handoff.js): at the handover the canvas's first frame
// is identical to the page, so showing it changes nothing on screen; from
// there the logo heats up and becomes the detonation.

import { createNuke } from './nuke.js';
import { buildNoiseData } from './noise.js';
import { PRE, prepareHandoff } from './handoff.js';
import { finishDebug, mark, startDebug, timed } from './debug.js';

/**
 * box: the intro element; delayMs: how long the logo animation takes;
 * leave(): ends the intro; startLogo(): lets the held logo animation play.
 * If WebGL 2 isn't available the intro carries on with the plain logo.
 */
export async function playNuke(box, delayMs, leave, startLogo = () => {}) {
  startDebug();
  mark('chunk-loaded');
  const canvas = document.createElement('canvas');
  canvas.className = 'nuke-canvas';
  canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;z-index:2;opacity:0';
  let nuke, handoff;
  try {
    const noiseData = await buildNoiseData();
    mark('noise-ready');
    nuke = timed('createNuke', () => createNuke(canvas, { noiseData })); // off the page: 1 x 1
    const [w, h] = nuke.pixelSizeFor(box.clientWidth, box.clientHeight);
    handoff = await prepareHandoff(box, w, h).catch(() => null); // null: no handover, plain cut
    mark('prepare-done');
    timed('setHandoff', () => nuke.setHandoff(handoff));
    timed('warm-up', () => nuke.warmUp());
    box.append(canvas); // laid out at full size, hidden until the handover
    timed('allocate', () => nuke.allocate());
    timed('warm-up-handover-frame', () => nuke.renderAt(handoff ? -PRE : 0)); // the first frame, ready
  } catch {
    canvas.remove();
    startLogo();
    setTimeout(leave, delayMs + 300); // no WebGL 2: the plain logo intro
    return;
  }
  if (!box.isConnected) {
    nuke.dispose();
    return;
  }
  mark('logo-start');
  startLogo();
  const watch = setInterval(() => {
    if (!box.isConnected) {
      clearInterval(watch);
      finishDebug();
      nuke.dispose();
    }
  }, 250);
  setTimeout(() => {
    if (!box.isConnected) return;
    const from = handoff ? -PRE : 0;
    mark('handover');
    timed('handover-first-frame', () => nuke.renderAt(from)); // the intro exactly as it is on screen
    canvas.style.opacity = '1';
    nuke.play(() => leave(), from);
  }, delayMs);
}
