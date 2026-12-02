// DEMO ONLY: plays the detonation (nuke.js) inside the app's intro, after the
// logo. Called from src/ui/intro.js; loaded only then, so Three.js isn't part
// of the normal app start.

import { createNuke } from './nuke.js';

/**
 * box: the intro element; delayMs: when the logo is done; leave(): ends the
 * intro (called when the sequence finishes). If WebGL 2 isn't available the
 * intro just carries on with the plain logo.
 */
export function playNuke(box, delayMs, leave) {
  const canvas = document.createElement('canvas');
  canvas.className = 'nuke-canvas';
  canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;opacity:0;z-index:2;background:#000';
  let nuke;
  try {
    nuke = createNuke(canvas); // builds the noise texture while the logo plays
    nuke.renderAt(0); // compiles the shaders now (off screen), not when the flash starts
  } catch {
    setTimeout(leave, delayMs + 300); // no WebGL 2: the plain logo intro
    return;
  }
  const watch = setInterval(() => {
    if (!box.isConnected) {
      clearInterval(watch);
      nuke.dispose();
    }
  }, 250);
  const started = performance.now();
  setTimeout(() => {
    if (!box.isConnected) return;
    box.append(canvas);
    canvas.style.opacity = '1';
    nuke.play(() => leave());
  }, Math.max(0, delayMs - (performance.now() - started)));
}
