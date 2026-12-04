// Home screen: the RF, Digital or Power block diagram (tabs), then every product type.
//
// The SVG is inserted inline (not as an <img>) so CSS can style it and each
// block can receive taps. For every block, categories.yaml (via linecard.json)
// decides which category it opens; blocks without parts are disabled. A
// block listed under several categories ("ADC / DAC") shows their total and,
// when more than one has parts, offers a choice (src/ui/block-chooser.js).
// Most product types have no block (couplers, attenuators...), so a grid of
// buttons below the diagram lists them all.

import rfSvg from '../diagram/rf.svg?raw';
import digitalSvg from '../diagram/digital.svg?raw';
import powerSvg from '../diagram/power.svg?raw';
import { DIAGRAMS, diagramName, hrefFor } from '../router.js';
import { openBlockChooser } from '../ui/block-chooser.js';
import { attachDiagramZoom } from '../ui/diagram-zoom.js';
import { browseSection } from './browse.js';
import { blockPinch } from '../ui/block-pinch.js';
import { fullscreenMode } from '../ui/fullscreen.js';

const DRAWINGS = { rf: rfSvg, digital: digitalSvg, power: powerSvg };
const TAB_NAMES = { rf: 'RF', digital: 'Digital', power: 'Power' };
const STORAGE_KEY = 'linecard.diagram';

const SVG_NS = 'http://www.w3.org/2000/svg';

export function renderDiagram(container, ctx, route = {}) {
  // #/rf, #/digital or #/power picks one; plain #/ (e.g. "‹ Diagram" from a
  // parts table) shows the one used last on this device.
  const which = DIAGRAMS.includes(route.diagram) ? route.diagram : lastDiagram();
  rememberDiagram(which);

  container.append(diagramTabs(which));
  const wrap = document.createElement('div');
  wrap.className = 'diagram';
  wrap.id = 'diagram-panel';
  wrap.setAttribute('role', 'tabpanel');
  wrap.innerHTML = DRAWINGS[which];
  // Pinching zooms the drawing inside its card; the page itself doesn't zoom
  // here, so the top bar and tabs stay put (src/ui/diagram-zoom.js).
  const reset = document.createElement('button');
  reset.type = 'button';
  reset.className = 'btn diagram-zoom-reset';
  reset.textContent = 'Reset zoom';
  const frame = document.createElement('div');
  frame.className = 'diagram-frame';
  // Full screen: only the drawing, filling the screen (and turned to
  // landscape on an upright screen if Settings asks; src/ui/fullscreen.js).
  // The drawing is refitted to the new space either way.
  const fullscreen = fullscreenMode({
    name: 'diagram',
    enterLabel: 'Full-screen diagram',
    onChange: () => detachZoom?.refit(),
  });
  // The drawing's name, pinned to the card's top-left corner (not drawn in the
  // SVG, which moves: narrower drawings are centred, and pinching zooms it).
  // The tabs already say which drawing this is to a screen reader.
  const name = document.createElement('p');
  name.className = 'diagram-name';
  name.setAttribute('aria-hidden', 'true');
  name.textContent = TAB_NAMES[which];
  frame.append(wrap, name, reset, fullscreen.enter, fullscreen.exit);
  // The full-screen button sits on the right, level with the drawing's top row.
  const firstRow = Number(wrap.querySelector('svg')?.dataset.firstRow);
  if (firstRow) frame.style.setProperty('--diagram-first-row', String(firstRow));
  container.append(frame);
  const detachZoom = attachDiagramZoom(wrap, reset);
  const detachPagePinch = blockPinch(document);
  document.documentElement.classList.add('no-page-zoom');

  for (const block of wrap.querySelectorAll('[data-block]')) {
    setUpBlock(block, ctx);
  }

  container.append(browseSection(ctx));
  // The top bar shows the firm's logo followed by "Line Card" (see main.js).
  return {
    title: 'G2CMI Line Card',
    logo: { alt: 'G2CMI', text: 'Line Card' },
    destroy() {
      fullscreen.off();
      detachZoom();
      detachPagePinch();
      document.documentElement.classList.remove('no-page-zoom');
    },
  };
}

/** RF | Digital | Power switch. Links, so Back and swipe-back move between them. */
function diagramTabs(current) {
  const tabs = document.createElement('div');
  tabs.className = 'diagram-tabs';
  tabs.setAttribute('role', 'tablist');
  tabs.setAttribute('aria-label', 'Diagram');
  for (const name of DIAGRAMS) {
    const tab = document.createElement('a');
    tab.className = 'diagram-tab';
    tab.href = hrefFor('home', name);
    tab.textContent = TAB_NAMES[name];
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-controls', 'diagram-panel');
    tab.setAttribute('aria-selected', String(name === current));
    // Replace rather than add a history entry: switching tabs back and forth
    // shouldn't make Back step through every switch.
    tab.addEventListener('click', (event) => {
      event.preventDefault();
      location.replace(tab.href);
    });
    tabs.append(tab);
  }
  return tabs;
}

/**
 * The last diagram shown, kept in this device's localStorage. A convenience
 * only: if storage is blocked (private mode), it just starts on RF. A device
 * that last showed the old Receiver or Transmitter tab gets RF.
 */
function lastDiagram() {
  try {
    return diagramName(localStorage.getItem(STORAGE_KEY)) ?? DIAGRAMS[0];
  } catch {
    return DIAGRAMS[0];
  }
}

function rememberDiagram(name) {
  try {
    localStorage.setItem(STORAGE_KEY, name);
  } catch {
    // Not saved; nothing else depends on it.
  }
}

function setUpBlock(block, ctx) {
  const label = blockLabel(block);
  // Only the categories that have parts are offered.
  const choices = (ctx.categoriesForBlock.get(block.dataset.block) ?? [])
    .map((category) => ({ category, count: ctx.partsByCategory.get(category.id).length }))
    .filter((choice) => choice.count > 0)
    .sort((a, b) => a.category.name.localeCompare(b.category.name));
  const count = choices.reduce((sum, choice) => sum + choice.count, 0);

  if (count === 0) {
    block.classList.add('is-disabled');
    block.setAttribute('aria-disabled', 'true');
    block.setAttribute('aria-label', `${label}: no parts on the line card`);
    return;
  }

  block.setAttribute('role', choices.length === 1 ? 'link' : 'button');
  block.setAttribute('tabindex', '0');
  block.setAttribute('aria-label', `${label}: ${choices.map((c) => `${c.count} ${c.category.name}`).join(', ')}`);
  if (choices.length > 1) block.setAttribute('aria-haspopup', 'dialog');
  block.append(makeBadge(block, count));

  const open = () => {
    if (choices.length === 1) location.hash = hrefFor('category', choices[0].category.id);
    else openBlockChooser(label, choices);
  };
  // `click` fires for mouse, trackpad and touch, so nothing depends on hover.
  block.addEventListener('click', open);
  block.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      open();
    }
  });
}

/** The block's label as one line: "Limiter / Bias Tee" (two-line labels are two <tspan>s). */
function blockLabel(block) {
  const text = block.querySelector('.block-label');
  if (!text) return block.dataset.block;
  const lines = [...text.querySelectorAll('tspan')].map((t) => t.textContent.trim());
  return (lines.length ? lines.join(' ') : text.textContent).replace(/\s+/g, ' ').trim();
}

/** A count bubble on the block's top-right corner. */
function makeBadge(block, count) {
  const rect = block.querySelector('.block-bg');
  const x = Number(rect.getAttribute('x')) + Number(rect.getAttribute('width')) - 4;
  const y = Number(rect.getAttribute('y')) + 4;

  const badge = document.createElementNS(SVG_NS, 'g');
  badge.setAttribute('class', 'block-badge');
  badge.setAttribute('aria-hidden', 'true');

  const circle = document.createElementNS(SVG_NS, 'circle');
  circle.setAttribute('cx', x);
  circle.setAttribute('cy', y);
  circle.setAttribute('r', count >= 100 ? 20 : 16); // room for "445"

  const text = document.createElementNS(SVG_NS, 'text');
  text.setAttribute('x', x);
  text.setAttribute('y', y);
  text.textContent = String(count);

  badge.append(circle, text);
  return badge;
}
