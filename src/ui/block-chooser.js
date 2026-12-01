// The chooser for a diagram block that stands for several product types
// ("ADC / DAC", "Switch / Diplexer"): a small dialog listing them with their
// part counts. Tapping one opens its table; Cancel, Escape or a tap outside
// closes it.
//
// It's a native <dialog> opened with showModal() (Safari 15.4 and newer): the
// browser handles the dimmed backdrop, Escape, keeping focus inside, and
// putting it on top of everything, so there's no overlay code to maintain.

import { hrefFor } from '../router.js';
import { button, el } from './dom.js';

/**
 * title: the block's label ("ADC / DAC"); choices: [{ category, count }] with
 * at least one part each. Returns the dialog (open), removed again when closed.
 */
export function openBlockChooser(title, choices) {
  const close = () => dialog.close();
  const dialog = el(
    'dialog',
    { class: 'block-chooser', 'aria-label': `${title}: choose a product type` },
    el(
      'div',
      { class: 'block-chooser-body' },
      el('h2', { class: 'block-chooser-title' }, title),
      el(
        'ul',
        { class: 'block-chooser-list' },
        choices.map(({ category, count }) =>
          el(
            'li',
            {},
            // A link, so it behaves like every other way into a table (Back works).
            el(
              'a',
              { class: 'block-chooser-option', href: hrefFor('category', category.id) },
              el('span', { class: 'block-chooser-name' }, category.name),
              el('span', { class: 'block-chooser-count' }, String(count)),
            ),
          ),
        ),
      ),
      button('Cancel', close, { class: 'btn block-chooser-cancel' }),
    ),
  );
  // A tap on the backdrop lands on the <dialog> itself (it has no padding;
  // everything visible is inside .block-chooser-body), so that closes it too.
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) close();
  });
  // Following a link changes the hash; close then (not in the link's own click,
  // which would remove the link before the browser follows it).
  window.addEventListener('hashchange', close, { once: true });
  dialog.addEventListener('close', () => {
    window.removeEventListener('hashchange', close);
    dialog.remove();
  });
  document.body.append(dialog);
  dialog.showModal();
  return dialog;
}
