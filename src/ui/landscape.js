// "Force landscape" for full screen (Settings > Appearance). When on, the
// full-screen table or diagram is drawn turned 90° while the screen is
// upright (top of the content toward the right edge), so the rep can turn
// the iPad sideways and get the wide view even with Rotation Lock on.
// Saved on this device only, like the theme. src/ui/fullscreen.js applies it.

const KEY = 'linecard.forceLandscape';

export function getForceLandscape() {
  try {
    return localStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
}

export function setForceLandscape(on) {
  try {
    if (on) localStorage.setItem(KEY, '1');
    else localStorage.removeItem(KEY);
  } catch {
    // Not saved (private browsing): it just stays as it was.
  }
}

/** True while full-screen content is actually drawn turned (see base.css). */
export function isTurned() {
  return (
    document.documentElement.classList.contains('force-landscape') &&
    window.matchMedia('(orientation: portrait)').matches
  );
}

/**
 * A screen point (clientX, clientY) in the turned content's own layout
 * coordinates (as if it weren't turned): the content's x axis runs down the
 * screen and its y axis runs right to left, starting at the screen's top
 * right corner.
 */
export function toTurned(clientX, clientY) {
  return { x: clientY, y: window.innerWidth - clientX };
}
