// The NPI screen (#/npi, the top bar's "NPI" button): the parts added to the
// line card most recently, as a carousel of cards. Swipe (or use the arrows)
// to go from card to card; a tap on a card opens that part's page, the same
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
  track.append(...cards);

  const prev = el('button', { type: 'button', class: 'btn btn-icon npi-arrow', 'aria-label': 'Previous part' }, '‹');
  const next = el('button', { type: 'button', class: 'btn btn-icon npi-arrow', 'aria-label': 'Next part' }, '›');
  const current = () => {
    // The card whose middle is nearest the track's middle.
    const mid = track.scrollLeft + track.clientWidth / 2;
    let best = 0;
    cards.forEach((c, i) => {
      if (Math.abs(c.offsetLeft + c.offsetWidth / 2 - mid) < Math.abs(cards[best].offsetLeft + cards[best].offsetWidth / 2 - mid)) best = i;
    });
    return best;
  };
  const go = (i) => {
    const target = cards[Math.max(0, Math.min(cards.length - 1, i))];
    if (!target) return;
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    track.scrollTo({ left: target.offsetLeft - (track.clientWidth - target.offsetWidth) / 2, behavior: reduce ? 'auto' : 'smooth' });
  };
  let frame = 0;
  const update = () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      const i = current();
      counter.textContent = parts.length ? `${i + 1} / ${parts.length}` : '';
      prev.disabled = i === 0;
      next.disabled = i === parts.length - 1;
      cards.forEach((c, k) => c.classList.toggle('is-current', k === i));
    });
  };
  prev.addEventListener('click', () => go(current() - 1));
  next.addEventListener('click', () => go(current() + 1));
  track.addEventListener('scroll', update, { passive: true });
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
  update();
  markSaved(parts, cards);

  return {
    title: 'New products',
    back: { href: hrefFor('home'), label: 'Diagram' },
    destroy() {
      cancelAnimationFrame(frame);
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
    el('p', { class: 'npi-mpn' }, part.mpn),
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
async function markSaved(parts, cards) {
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
