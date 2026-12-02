// In-app full screen for the parts table and the block diagram.
//
// Table: hides the app's top bar, the table toolbar and the download footer
// so more rows fit (a phone held sideways shows about three rows otherwise).
// Only the table and its header row stay. Diagram: only the drawing stays,
// filling the screen. Either way a small corner button brings everything
// back.
//
// It's on for the screen it was turned on in only: leaving that screen turns
// it off, so no other screen ever opens without its top bar (and Back
// button).
//
// "Force landscape" (Settings > Appearance, src/ui/landscape.js): while full
// screen is on and the screen is upright, the content is drawn turned 90°
// (CSS, see the end of base.css), so turning the iPad sideways shows it
// landscape. Browsers can lock the screen's orientation only on Android
// (screen.orientation.lock), not on iPad or Mac, so the rotation is done
// in the page.

import { getForceLandscape } from './landscape.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const ROTATE_CLASS = 'force-landscape'; // on <html> while full screen is on, if the setting is

/** Four corner arrows pointing out (enter) or in (exit). */
function icon(outward) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '20');
  svg.setAttribute('height', '20');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute(
    'd',
    outward
      ? 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5'
      : 'M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5',
  );
  path.setAttribute('fill', 'none');
  path.setAttribute('stroke', 'currentColor');
  path.setAttribute('stroke-width', '2');
  path.setAttribute('stroke-linecap', 'round');
  path.setAttribute('stroke-linejoin', 'round');
  svg.append(path);
  return svg;
}

function iconButton(label, outward, onClick, extraClass) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = `btn btn-icon ${extraClass}`;
  b.setAttribute('aria-label', label);
  b.append(icon(outward));
  b.addEventListener('click', onClick);
  return b;
}

/**
 * name: 'table' or 'diagram' (sets <html> class `${name}-fullscreen`);
 * onChange(on): called after it turns on or off (the diagram refits).
 * Returns { enter, exit, off }: the button that turns it on, the corner
 * button that turns it off (add both to the view), and a function that turns
 * it off without moving focus (call it when the view goes away).
 */
export function fullscreenMode({ name, enterLabel, exitLabel = 'Exit full screen', onChange }) {
  const cls = `${name}-fullscreen`;
  const root = document.documentElement;
  const apply = (on) => {
    root.classList.toggle(cls, on);
    root.classList.toggle(ROTATE_CLASS, on && getForceLandscape());
    exit.hidden = !on;
    onChange?.(on);
  };
  const set = (on) => {
    apply(on);
    if (on) exit.focus({ preventScroll: true });
    else enter.focus({ preventScroll: true });
  };
  const enter = iconButton(enterLabel, true, () => set(true), `${name}-fullscreen-enter`);
  const exit = iconButton(exitLabel, false, () => set(false), `${name}-fullscreen-exit fullscreen-exit`);
  exit.hidden = true;
  return {
    enter,
    exit,
    off() {
      if (root.classList.contains(cls)) apply(false);
    },
  };
}

/** The parts table's full screen (src/views/parts-table.js). */
export function tableFullscreen() {
  return fullscreenMode({ name: 'table', enterLabel: 'Full-screen table' });
}
