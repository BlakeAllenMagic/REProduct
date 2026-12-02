// The NPI screen (#/npi, the top bar's "NPI" button): the parts added to the
// line card most recently, as a carousel of cards. Swipe (or use the arrows)
// to go from card to card (after the last comes the first again); a tap on a card opens that part's page, the same
// page a tap on its table row opens.
//
// The carousel is a horizontally scrolling row with CSS scroll snapping, so
// the swipe is the browser's own (smooth on iPad, with momentum), and each
// card settles in the middle. Which parts: src/npi.js and config.npi.

import { config } from '../config.js';
import { getSavedHashes } from '../offline/downloads.js';
import { newParts } from '../npi.js';
import { hrefFor } from '../router.js';
import { el } from '../ui/dom.js';
import { showError } from '../ui/errors.js';
import { keySpecs } from '../ui/spec-list.js';

const dateFormat = new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'short', day: 'numeric' });

export function renderNpi(container, ctx) {
  const parts = newParts(ctx.linecard.parts, config.npi);
  const days = config.npi.days;
  const heading = days ? `Added in the last ${days} days` : `The ${parts.length} parts added most recently`;
  const counter = el('p', { class: 'npi-counter', 'aria-live': 'polite' });
  const track = el('div', { class: 'npi-track', tabindex: '0', 'aria-label': 'New parts: swipe or use the arrow keys' });
  const cards = parts.map((part, i) => card(part, ctx, i, parts.length));
  // It loops: a copy of the last card sits before the first and a copy of
  // the first after the last. Swiping (or an arrow) onto a copy, then
  // settling, jumps without animation to the real card it copies, so going
  // past either end carries on from the other end.
  const n = cards.length;
  const loop = n > 1;
  const copy = (c) => {
    const twin = c.cloneNode(true);
    twin.classList.add('npi-copy');
    twin.setAttribute('aria-hidden', 'true');
    twin.tabIndex = -1;
    return twin;
  };
  const slides = loop ? [copy(cards[n - 1]), ...cards, copy(cards[0])] : cards;
  const real = (s) => (loop ? (s - 1 + n) % n : s); // slide index -> part index
  track.append(...slides);

  const prev = el('button', { type: 'button', class: 'btn btn-icon npi-arrow', 'aria-label': 'Previous part' }, '‹');
  const next = el('button', { type: 'button', class: 'btn btn-icon npi-arrow', 'aria-label': 'Next part' }, '›');
  const centre = (slide) => slide.offsetLeft - (track.clientWidth - slide.offsetWidth) / 2;
  const current = () => {
    // The slide whose middle is nearest the track's middle.
    const mid = track.scrollLeft + track.clientWidth / 2;
    const off = (i) => Math.abs(slides[i].offsetLeft + slides[i].offsetWidth / 2 - mid);
    let best = 0;
    slides.forEach((_, i) => {
      if (off(i) < off(best)) best = i;
    });
    return best;
  };
  const go = (s) => {
    const target = slides[Math.max(0, Math.min(slides.length - 1, s))];
    if (!target) return;
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    track.scrollTo({ left: centre(target), behavior: reduce ? 'auto' : 'smooth' });
  };
  let frame = 0;
  let settle = 0;
  const update = () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      const s = current();
      counter.textContent = n ? `${real(s) + 1} / ${n}` : '';
      if (!loop) {
        prev.disabled = s === 0;
        next.disabled = s === n - 1;
      }
      slides.forEach((c, k) => c.classList.toggle('is-current', k === s));
    });
    // Once the scrolling stops on a copy, swap to the real card.
    clearTimeout(settle);
    settle = setTimeout(() => {
      const s = current();
      if (loop && (s === 0 || s === n + 1)) {
        track.scrollTo({ left: centre(slides[s === 0 ? n : 1]), behavior: 'auto' });
      }
    }, 150);
  };
  prev.addEventListener('click', () => go(current() - 1));
  next.addEventListener('click', () => go(current() + 1));
  track.addEventListener('scroll', update, { passive: true });
  // A thumbnail that can't load (offline, not saved yet): no image rather than
  // a broken one. "error" doesn't bubble, so it's caught on the way down.
  track.addEventListener('error', (event) => event.target.matches?.('.npi-thumb') && event.target.remove(), true);
  track.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowRight') go(current() + 1);
    else if (event.key === 'ArrowLeft') go(current() - 1);
    else return;
    event.preventDefault();
  });
  window.addEventListener('resize', update);

  container.append(
    el(
      'div',
      { class: 'npi' },
      el('div', { class: 'npi-head' }, el('h2', {}, heading), counter),
      parts.length
        ? el('div', { class: 'npi-carousel' }, prev, track, next)
        : el('p', { class: 'message-note' }, 'No parts have been added recently.'),
    ),
  );
  // Start on the first real card (past the copy of the last one).
  const start = () => {
    if (loop) track.scrollTo({ left: centre(slides[1]), behavior: 'auto' });
    update();
  };
  start();
  requestAnimationFrame(start); // again once laid out, if it wasn't yet
  markSaved(slides);

  return {
    title: 'New products',
    back: { href: hrefFor('home'), label: 'Diagram' },
    destroy() {
      cancelAnimationFrame(frame);
      clearTimeout(settle);
      window.removeEventListener('resize', update);
    },
  };
}

/** One part as a card: the whole card is the link to its page. */
function card(part, ctx, i, total) {
  const category = ctx.categories.get(part.category);
  const chips = keySpecs(part, category, 4);
  const added = Date.parse(part.added ?? '');
  return el(
    'a',
    { class: 'npi-card', href: hrefFor('part', part.id), 'aria-label': `${i + 1} of ${total}: ${part.manufacturer} ${part.mpn}, ${category?.name ?? ''}` },
    el('p', { class: 'npi-maker' }, part.manufacturer),
    el(
      'div',
      { class: 'npi-title' },
      // The product photo, when the build found one (tools/find_thumbnails.py).
      // Served from the datasheet cache when saved (src/sw.js); one that can't
      // load (offline and not saved) is removed, see the track's error handler.
      part.thumb?.file
        ? el('img', { class: 'npi-thumb', src: part.thumb.file, alt: '', width: 44, height: 44, decoding: 'async' })
        : null,
      el('p', { class: 'npi-mpn' }, part.mpn),
    ),
    el('p', { class: 'npi-type' }, category?.name ?? '', Number.isFinite(added) ? ` · added ${dateFormat.format(added)}` : ''),
    chips.length ? el('div', { class: 'npi-chips' }, chips.map((c) => el('span', { class: 'key-spec' }, c.text))) : null,
    part.description ? el('p', { class: 'npi-desc' }, part.description) : null,
    el(
      'p',
      { class: 'npi-foot' },
      el('span', { class: 'npi-sheet', 'data-sha': part.datasheet?.sha256 ?? '' }, part.datasheet?.sha256 ? 'Datasheet: checking…' : 'No datasheet in the app'),
      el('span', { class: 'npi-open', 'aria-hidden': 'true' }, 'Open ›'),
    ),
  );
}

/** Each card says whether its datasheet is on this device (like the table's Datasheet column). */
async function markSaved(cards) {
  try {
    const saved = await getSavedHashes();
    for (const c of cards) {
      const label = c.querySelector('.npi-sheet');
      const sha = label?.dataset.sha;
      if (sha) label.textContent = saved.has(sha) ? 'Datasheet saved on this device' : 'Datasheet not downloaded yet';
    }
  } catch (error) {
    showError(error, "Couldn't check which datasheets are saved");
  }
}
