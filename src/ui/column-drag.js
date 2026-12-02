// Reorder table columns by dragging their headings.
//
// - Mouse or trackpad: press a heading and drag. A click without moving still
//   sorts by that column.
// - Touch: press and hold a heading (about a third of a second) until it
//   lifts, then drag. A quick swipe still scrolls the table sideways, so the
//   hold is what tells "move this column" apart from "scroll".
// While dragging, a copy of the heading follows the pointer, a bar shows
// where it will land, and the table scrolls by itself near its left and
// right edges. Dropping calls onDrop(from, to) with positions among the
// movable headings; the caller moves the cells and saves the order.
//
// Off while Force landscape turns the table (src/ui/landscape.js): screen
// and table axes differ there, and taps still sort.

import { isTurned } from './landscape.js';

const HOLD_MS = 350;
const SLOP = 8; // px a finger may wander during the hold before it counts as a scroll
const EDGE = 48; // px from the scroller's edge where it starts scrolling by itself

/**
 * thead: the table head; scroller: the element that scrolls the table;
 * onDrop(from, to): indexes among the movable headings (th[data-col]).
 * Returns a function that removes the listeners.
 */
export function attachColumnDrag(thead, scroller, onDrop) {
  let pending = null; // { id, x, y, th, type, timer }
  let drag = null; // { id, th, ghost, marker, dx, from, to, raf, lastX }
  let swallowClick = false;

  const movable = () => [...thead.querySelectorAll('th[data-col]')];

  const start = () => {
    const { th, x } = pending;
    clearTimeout(pending.timer);
    const rect = th.getBoundingClientRect();
    const ghost = th.cloneNode(true);
    ghost.classList.add('col-drag-ghost');
    ghost.removeAttribute('data-col');
    ghost.style.cssText = `left:${rect.left}px;top:${rect.top}px;width:${rect.width}px;height:${rect.height}px`;
    const marker = document.createElement('div');
    marker.className = 'col-drop-marker';
    document.body.append(ghost, marker);
    th.classList.add('is-dragging');
    thead.closest('table')?.classList.add('is-reordering');
    const from = movable().indexOf(th);
    drag = { id: pending.id, th, ghost, marker, dx: x - rect.left, from, to: from, raf: 0, lastX: x };
    pending = null;
    try {
      th.setPointerCapture(drag.id);
    } catch {
      // The pointer may already be gone; pointerup/cancel will tidy up.
    }
    place(drag.lastX);
    autoScroll();
  };

  // Where the column would land for a pointer at clientX, and the marker there.
  const place = (x) => {
    const heads = movable();
    const others = heads.filter((h) => h !== drag.th);
    let to = others.length;
    for (let i = 0; i < others.length; i++) {
      const r = others[i].getBoundingClientRect();
      if (x < r.left + r.width / 2) {
        to = i;
        break;
      }
    }
    drag.to = to;
    drag.ghost.style.left = `${x - drag.dx}px`;
    const s = scroller.getBoundingClientRect();
    const edge = to < others.length ? others[to].getBoundingClientRect().left : others.at(-1)?.getBoundingClientRect().right ?? s.left;
    const markerX = Math.min(Math.max(edge, s.left), s.right);
    const head = thead.getBoundingClientRect();
    drag.marker.style.cssText = `left:${markerX - 2}px;top:${head.top}px;height:${Math.max(0, s.bottom - head.top)}px`;
  };

  // Near an edge: scroll the table a little every frame, and re-place.
  const autoScroll = () => {
    if (!drag) return;
    const s = scroller.getBoundingClientRect();
    const x = drag.lastX;
    const speed = x < s.left + EDGE ? -(s.left + EDGE - x) : x > s.right - EDGE ? x - (s.right - EDGE) : 0;
    if (speed) {
      scroller.scrollLeft += Math.max(-24, Math.min(24, speed / 2));
      place(x);
    }
    drag.raf = requestAnimationFrame(autoScroll);
  };

  const finish = (drop) => {
    if (pending) clearTimeout(pending.timer);
    pending = null;
    if (!drag) return;
    const { th, ghost, marker, from, to, raf } = drag;
    cancelAnimationFrame(raf);
    ghost.remove();
    marker.remove();
    th.classList.remove('is-dragging');
    thead.closest('table')?.classList.remove('is-reordering');
    drag = null;
    swallowClick = true; // the click that follows a drag isn't a sort
    setTimeout(() => (swallowClick = false), 400);
    if (drop && to !== from) onDrop(from, to);
  };

  const onDown = (event) => {
    const th = event.target.closest('th[data-col]');
    if (!th || drag || pending || event.button > 0 || isTurned()) return;
    pending = { id: event.pointerId, x: event.clientX, y: event.clientY, th, type: event.pointerType };
    if (event.pointerType !== 'mouse') pending.timer = setTimeout(start, HOLD_MS);
  };
  const onMove = (event) => {
    if (drag && event.pointerId === drag.id) {
      drag.lastX = event.clientX;
      place(event.clientX);
      return;
    }
    if (!pending || event.pointerId !== pending.id) return;
    const moved = Math.hypot(event.clientX - pending.x, event.clientY - pending.y);
    if (pending.type === 'mouse') {
      if (moved > 6) {
        pending.x = event.clientX;
        start();
      }
    } else if (moved > SLOP) {
      clearTimeout(pending.timer); // a swipe: let the table scroll
      pending = null;
    }
  };
  const onUp = (event) => {
    if (drag && event.pointerId === drag.id) finish(true);
    else if (pending && event.pointerId === pending.id) finish(false);
  };
  const onCancel = (event) => {
    if ((drag && event.pointerId === drag.id) || (pending && event.pointerId === pending.id)) finish(false);
  };
  // Once a drag has started, the finger moves the column, not the page.
  const onTouchMove = (event) => {
    if (drag) event.preventDefault();
  };
  const onClick = (event) => {
    if (swallowClick) {
      event.stopPropagation();
      event.preventDefault();
      swallowClick = false;
    }
  };
  const onKey = (event) => {
    if (drag && event.key === 'Escape') finish(false);
  };
  // A long press opens the browser's own menu on some devices; not here.
  const onContextMenu = (event) => {
    if (drag || pending) event.preventDefault();
  };

  thead.addEventListener('pointerdown', onDown);
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onCancel);
  thead.addEventListener('touchmove', onTouchMove, { passive: false });
  thead.addEventListener('click', onClick, true);
  thead.addEventListener('contextmenu', onContextMenu);
  window.addEventListener('keydown', onKey);
  return () => {
    finish(false);
    thead.removeEventListener('pointerdown', onDown);
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onCancel);
    thead.removeEventListener('touchmove', onTouchMove);
    thead.removeEventListener('click', onClick, true);
    thead.removeEventListener('contextmenu', onContextMenu);
    window.removeEventListener('keydown', onKey);
  };
}

/** Move one column (from, to: indexes among the movable cells, which start at `first`) in every row. */
export function moveColumn(table, from, to, first) {
  if (from === to) return;
  for (const row of table.rows) {
    const cell = row.cells[first + from];
    const before = row.cells[first + to + (to > from ? 1 : 0)] ?? null;
    if (cell) row.insertBefore(cell, before);
  }
}
