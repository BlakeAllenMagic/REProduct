// Pinch-to-zoom for the block diagram, inside its card (like a map), so the
// page itself never zooms and the top bar and tabs stay put.
//
// - The drawing is made wider (its width in px), not transformed: the card
//   then scrolls natively in both directions, and taps still land on the
//   right block at any zoom.
// - The card's height is locked while zoomed, so it scrolls instead of growing.
// - Pinch detection (Safari gesture events, touch, trackpad) is shared with
//   the PDF viewer: src/pdf/pinch.js.
// - A "Reset zoom" button shows while zoomed in.
// - At 1× the drawing fits the screen: as wide as its card allows, but no
//   taller than the space left below it, so no scrolling is needed to see it
//   all (fitWidth). Pinching zooms in from there.
// - Full screen (src/ui/fullscreen.js): the card fills the screen, so the
//   fit uses the card's own height. On an upright screen (unless Force
//   landscape turns it), the drawing is made bigger than the screen is wide
//   and scrolls left and right (portraitFullWidth). With "force landscape" the card may be
//   drawn turned 90°: finger positions are converted to its own layout
//   coordinates before zooming around them.

import { attachPinch } from '../pdf/pinch.js';
import { isTurned, toTurned } from './landscape.js';

export const DIAGRAM_ZOOM = { min: 1, max: 3 };

export function clampZoom(scale) {
  return Math.min(DIAGRAM_ZOOM.max, Math.max(DIAGRAM_ZOOM.min, scale));
}

/**
 * Where to scroll so the drawing point under the fingers stays under them.
 * scroll0: scroll offset when the pinch started; pad: where the drawing
 * started inside the card (its padding, plus any centring margin); point:
 * finger position inside the card's box; from / to: zoom before and after;
 * padAfter: where the drawing starts at the new zoom (centring shrinks as it
 * grows). One axis at a time.
 */
export function scrollToKeep(scroll0, pad, point, from, to, padAfter = pad) {
  const drawingUnits = (scroll0 + point - pad) / from;
  return padAfter + drawingUnits * to - point;
}

/** Drawings are designed on a 1000-unit-wide grid; narrower ones (Power) keep the same scale. */
const DESIGN_WIDTH = 1000;
/** Never shrink below this height to fit a very short window (a phone held sideways). */
const MIN_HEIGHT = 180;

/**
 * The drawing's width in px at 1×: as wide as the card allows (a 1000-unit
 * drawing fills it), but short enough to fit the height from its top to the
 * bottom of the window. Pure, for tests.
 */
export function fitWidth({ viewBoxWidth, viewBoxHeight, innerWidth, availableHeight }) {
  const byWidth = innerWidth / DESIGN_WIDTH;
  const byHeight = Math.max(availableHeight, MIN_HEIGHT) / viewBoxHeight;
  return Math.floor(viewBoxWidth * Math.min(byWidth, byHeight));
}

/** How much bigger than its sideways (landscape) size the drawing may get in portrait full screen. */
const PORTRAIT_MAX = 2;

/**
 * Full screen on an upright screen (not turned by Force landscape): the
 * drawing fills the screen's height and scrolls left and right, so the
 * blocks are big enough to read instead of shrunk to fit the narrow width.
 * Capped at PORTRAIT_MAX times its size with the screen held sideways (so
 * an iPad shows the RF chain about 2.6 screens wide, not 3.3). Never
 * smaller than the normal fit. Pure, for tests.
 */
export function portraitFullWidth({ viewBoxWidth, viewBoxHeight, innerWidth, innerHeight }) {
  const normal = fitWidth({ viewBoxWidth, viewBoxHeight, innerWidth, availableHeight: innerHeight });
  // As if the screen were turned: its height becomes the width.
  const sideways = fitWidth({ viewBoxWidth, viewBoxHeight, innerWidth: innerHeight, availableHeight: innerWidth });
  const fillHeight = Math.floor((viewBoxWidth * innerHeight) / viewBoxHeight);
  return Math.max(normal, Math.min(fillHeight, sideways * PORTRAIT_MAX));
}

/**
 * card: the scrolling box (.diagram) holding one <svg>; reset: the button.
 * Returns a function that removes the listeners; its .refit() starts over at
 * 1× (call it when full screen turns on or off).
 */
export function attachDiagramZoom(card, reset) {
  const svg = card.querySelector('svg');
  let zoom = 1;
  let baseWidth = 0; // the drawing's width in px at 1×
  let start = null; // { zoom, left, top } when the current pinch began

  let fitTop = null; // where the card started when the fit was worked out
  const applyFit = () => {
    const style = getComputedStyle(card);
    const pad = (a, b) => parseFloat(style[a]) + parseFloat(style[b]);
    const box = svg.viewBox.baseVal;
    const top = card.getBoundingClientRect().top + window.scrollY;
    fitTop = top;
    const full = document.documentElement.classList.contains('diagram-fullscreen');
    const innerWidth = card.clientWidth - pad('paddingLeft', 'paddingRight');
    if (full && !isTurned() && window.innerHeight > window.innerWidth) {
      baseWidth = portraitFullWidth({
        viewBoxWidth: box.width,
        viewBoxHeight: box.height,
        innerWidth,
        innerHeight: card.clientHeight - pad('paddingTop', 'paddingBottom'),
      });
      svg.style.width = `${baseWidth}px`;
      svg.style.minWidth = '0';
      return;
    }
    baseWidth = fitWidth({
      viewBoxWidth: box.width,
      viewBoxHeight: box.height,
      innerWidth: card.clientWidth - pad('paddingLeft', 'paddingRight'),
      // Full screen: the card already fills the screen, so fit inside it.
      availableHeight: full
        ? card.clientHeight - pad('paddingTop', 'paddingBottom')
        : window.innerHeight - top - pad('paddingTop', 'paddingBottom') - card.clientTop * 2 - 12,
    });
    svg.style.width = `${baseWidth}px`;
    svg.style.minWidth = '0';
  };

  // Where the drawing's top-left corner sits inside the card's padding box:
  // the padding plus its centring margin (browsers report "auto" margins in
  // px). Layout values, so the same whether or not the card is turned.
  const drawingAt = () => {
    const c = getComputedStyle(card), d = getComputedStyle(svg);
    return {
      offLeft: parseFloat(c.paddingLeft) + (parseFloat(d.marginLeft) || 0),
      offTop: parseFloat(c.paddingTop) + (parseFloat(d.marginTop) || 0),
    };
  };

  const setZoom = (next, clientX, clientY, from = start) => {
    next = clampZoom(next);
    if (next === zoom && !from) return;
    if (zoom === 1) {
      card.style.height = `${card.offsetHeight}px`;
      card.classList.add('is-zoomed');
    }
    const style = getComputedStyle(card);
    let x, y;
    if (isTurned()) {
      // The frame fills the screen turned 90°; the card sits inside it.
      const p = toTurned(clientX, clientY);
      const frame = card.offsetParent;
      x = p.x - (frame ? card.offsetLeft : 0) - card.clientLeft;
      y = p.y - (frame ? card.offsetTop : 0) - card.clientTop;
    } else {
      const rect = card.getBoundingClientRect();
      x = clientX - rect.left - card.clientLeft;
      y = clientY - rect.top - card.clientTop;
    }
    const origin = from ?? { zoom, left: card.scrollLeft, top: card.scrollTop, ...drawingAt() };
    zoom = next;
    svg.style.width = `${baseWidth * zoom}px`;
    svg.style.minWidth = '0';
    const now = drawingAt();
    card.scrollLeft = scrollToKeep(origin.left, origin.offLeft ?? parseFloat(style.paddingLeft), x, origin.zoom, zoom, now.offLeft);
    card.scrollTop = scrollToKeep(origin.top, origin.offTop ?? parseFloat(style.paddingTop), y, origin.zoom, zoom, now.offTop);
    reset.hidden = false;
  };

  const resetZoom = () => {
    zoom = 1;
    start = null;
    card.style.height = '';
    card.classList.remove('is-zoomed');
    card.scrollLeft = 0;
    card.scrollTop = 0;
    reset.hidden = true;
    applyFit();
  };

  const detachPinch = attachPinch(card, {
    onChange(scale, x, y) {
      start ??= { zoom, left: card.scrollLeft, top: card.scrollTop, ...drawingAt() };
      setZoom(start.zoom * scale, x, y);
    },
    onEnd() {
      start = null;
      if (zoom < 1.02) resetZoom(); // back to (about) full view: tidy up
    },
  });

  reset.addEventListener('click', resetZoom);
  // A rotation or a narrower/wider window changes the fit: start over.
  // (Only the width: a Safari tab also "resizes" its height when its toolbar
  // slides away while scrolling, and the drawing shouldn't jump then.)
  let width = window.innerWidth;
  const onResize = () => {
    if (window.innerWidth === width) return;
    width = window.innerWidth;
    resetZoom();
  };
  window.addEventListener('resize', onResize);
  // Something above the diagram changed height after it was drawn (the
  // "Update ready" bar or the install hint appeared, the top bar wrapped):
  // refit, so the drawing still ends on screen. Only when the card moved,
  // so a refit (which changes the page height) doesn't trigger another.
  // The refit waits for the next frame: resizing the drawing inside the
  // observer's own callback changes the page again before the browser has
  // finished reporting sizes, which WebKit reports as a "ResizeObserver loop"
  // error.
  let frame = 0;
  const watcher = new ResizeObserver(() => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      if (zoom !== 1 || !card.isConnected) return;
      if (document.documentElement.classList.contains('diagram-fullscreen')) return; // fits the card, not the page
      const top = card.getBoundingClientRect().top + window.scrollY;
      if (fitTop === null || Math.abs(top - fitTop) > 1) applyFit();
    });
  });
  watcher.observe(document.body);
  resetZoom();

  const detach = () => {
    watcher.disconnect();
    cancelAnimationFrame(frame);
    detachPinch();
    reset.removeEventListener('click', resetZoom);
    window.removeEventListener('resize', onResize);
  };
  detach.refit = () => {
    if (card.isConnected) resetZoom();
  };
  return detach;
}
