// DEMO ONLY: plays the detonation (nuke.js) inside the app's intro, after the
// logo. Called from src/ui/intro.js; loaded only then, so Three.js isn't part
// of the normal app start.
//
// One continuous shot (handoff.js): while the logo animates, the canvas
// (invisible) is sized and the finished intro is redrawn into textures. At
// the handover the canvas's first frame is identical to the page, so
// showing it changes nothing on screen; from there the logo heats up and
// becomes the detonation.

import { createNuke } from './nuke.js';
import { PRE, prepareHandoff } from './handoff.js';

/**
 * box: the intro element; delayMs: when the logo is done; leave(): ends the
 * intro (called when the sequence finishes). If WebGL 2 isn't available the
 * intro just carries on with the plain logo.
 */
export function playNuke(box, delayMs, leave) {
  const started = performance.now();
  const canvas = document.createElement('canvas');
  canvas.className = 'nuke-canvas';
  canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;opacity:0;z-index:2;pointer-events:none';
  box.append(canvas); // invisible for now, but laid out, so it has its size
  let nuke;
  try {
    nuke = createNuke(canvas); // builds the noise texture while the logo plays
    nuke.renderAt(0); // compiles the shaders now (off screen), not when the flash starts
  } catch {
    canvas.remove();
    setTimeout(leave, delayMs + 300); // no WebGL 2: the plain logo intro
    return;
  }
  const [w, h] = nuke.pixelSize();
  const ready = prepareHandoff(box, w, h).catch(() => null); // null: no handover, plain cut
  const watch = setInterval(() => {
    if (!box.isConnected) {
      clearInterval(watch);
      nuke.dispose();
    }
  }, 250);
  setTimeout(async () => {
    const handoff = await ready;
    if (!box.isConnected) return;
    nuke.setHandoff(handoff);
    const from = handoff ? -PRE : 0;
    nuke.renderAt(from); // the first frame: the intro exactly as it is on screen
    canvas.style.opacity = '1';
    canvas.style.pointerEvents = '';
    nuke.play(() => leave(), from);
  }, Math.max(0, delayMs - (performance.now() - started)));
}
