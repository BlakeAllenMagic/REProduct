// Unit tests for the browser-free parts of the app. Run: npm test
// Uses Node's built-in test runner, so no test framework dependency.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { diagramName, parseHash, hrefFor } from '../src/router.js';
import { specHeader, specValue, formatBytes, MISSING } from '../src/format.js';
import { indexLinecard } from '../src/data.js';
import { directionFor } from '../src/ui/transitions.js';
import { keySpecs } from '../src/ui/spec-list.js';
import { clampZoom, scrollToKeep, fitWidth, portraitFullWidth } from '../src/ui/diagram-zoom.js';

const linecard = JSON.parse(readFileSync(new URL('./fixtures/linecard.json', import.meta.url)));

test('routes: one manufacturer\'s parts of a category', () => {
  assert.deepEqual(parseHash('#/category/switch/Teledyne%20e2v'), { name: 'category', id: 'switch', manufacturer: 'Teledyne e2v' });
  assert.equal(hrefFor('category', 'switch', 'Teledyne e2v'), '#/category/switch/Teledyne%20e2v');
  assert.equal(hrefFor('category', 'switch'), '#/category/switch');
});

test('parseHash: known routes', () => {
  assert.deepEqual(parseHash('#/'), { name: 'home' });
  assert.deepEqual(parseHash(''), { name: 'home' });
  assert.deepEqual(parseHash('#/category/lna'), { name: 'category', id: 'lna' });
  assert.deepEqual(parseHash('#/part/acme-alm1234'), { name: 'part', id: 'acme-alm1234' });
  assert.deepEqual(parseHash('#/settings'), { name: 'settings' });
  assert.equal(hrefFor('settings'), '#/settings');
  assert.deepEqual(parseHash('#/rf'), { name: 'home', diagram: 'rf' });
  assert.deepEqual(parseHash('#/digital'), { name: 'home', diagram: 'digital' });
  assert.deepEqual(parseHash('#/power'), { name: 'home', diagram: 'power' });
  assert.equal(hrefFor('home', 'digital'), '#/digital');
  // Receiver and Transmitter were merged into RF: old links still work.
  assert.deepEqual(parseHash('#/receiver'), { name: 'home', diagram: 'rf' });
  assert.deepEqual(parseHash('#/transmitter'), { name: 'home', diagram: 'rf' });
  assert.equal(diagramName('transmitter'), 'rf');
  assert.equal(diagramName('toString'), null); // not fooled by built-in names
  assert.equal(diagramName(null), null);
  assert.equal(hrefFor('home'), '#/');
});

test('parseHash: junk goes home', () => {
  assert.deepEqual(parseHash('#/category'), { name: 'home' });
  assert.deepEqual(parseHash('#/rf/x'), { name: 'home' });
  assert.deepEqual(parseHash('#/toString'), { name: 'home' });
  assert.deepEqual(parseHash('#/nope/x'), { name: 'home' });
  assert.deepEqual(parseHash('#/part/a/b'), { name: 'home' });
});

test('hrefFor round-trips through parseHash', () => {
  const href = hrefFor('part', 'odd id/with slash');
  assert.deepEqual(parseHash(href), { name: 'part', id: 'odd id/with slash' });
  assert.equal(hrefFor('home'), '#/');
});

test('specHeader puts the unit in the header', () => {
  assert.equal(specHeader({ label: 'NF', unit: 'dB' }), 'NF (dB)');
  assert.equal(specHeader({ label: 'Package' }), 'Package');
});

test('specValue formats numbers and missing values', () => {
  const num = { type: 'number' };
  assert.equal(specValue(num, 0.6), '0.6');
  assert.equal(specValue(num, 18), '18');
  assert.equal(specValue(num, 1.565), '1.565');
  assert.equal(specValue(num, 0.1 + 0.2), '0.3');
  assert.equal(specValue(num, undefined), MISSING);
  assert.equal(specValue({ type: 'text' }, 'SAW'), 'SAW');
});

test('formatBytes', () => {
  assert.equal(formatBytes(500), '500 B');
  assert.equal(formatBytes(2048), '2 KB');
  assert.equal(formatBytes(2483112), '2.4 MB');
  assert.equal(formatBytes(1.5 * 1024 ** 3), '1.5 GB');
});

test('indexLinecard maps blocks to categories from categories.yaml', () => {
  const ctx = indexLinecard(linecard);
  assert.deepEqual(ctx.categoriesForBlock.get('lna').map((c) => c.id), ['lna']);
  assert.deepEqual(ctx.categoriesForBlock.get('rf_filter').map((c) => c.id), ['filter']);
  assert.equal(ctx.categoriesForBlock.get('rf_converter'), undefined);
  // A block listed under several categories ("ADC / DAC") stands for all of them.
  const shared = indexLinecard({
    ...linecard,
    categories: linecard.categories.map((c) => (c.id === 'lna' || c.id === 'mixer' ? { ...c, blocks: [...c.blocks, 'both'] } : c)),
  });
  assert.deepEqual(shared.categoriesForBlock.get('both').map((c) => c.id), ['lna', 'mixer']);
  assert.equal(ctx.partsByCategory.get('lna').length, 4);
  assert.equal(ctx.parts.get('acme-alm1234').mpn, 'ALM-1234');
});

test('the drawings and categories.yaml agree: every block opens something, every listed block exists', () => {
  const real = JSON.parse(readFileSync(new URL('../public/linecard.json', import.meta.url), 'utf8'));
  const listed = new Set(real.categories.flatMap((c) => c.blocks));
  const drawn = new Set();
  for (const name of ['rf', 'digital', 'power']) {
    const svg = readFileSync(new URL(`../src/diagram/${name}.svg`, import.meta.url), 'utf8');
    for (const [, id] of svg.matchAll(/<g data-block="([^"]+)"/g)) drawn.add(id);
  }
  assert.deepEqual([...drawn].filter((id) => !listed.has(id)), [], 'blocks no category lists');
  assert.deepEqual([...listed].filter((id) => !drawn.has(id)), [], 'listed blocks not in any drawing');
});

test('indexLinecard: groups for the product-type grid, empty when the data has none', () => {
  assert.deepEqual(indexLinecard(linecard).groups, []);
  assert.deepEqual(indexLinecard({ ...linecard, groups: ['RF', 'Power'] }).groups, ['RF', 'Power']);
});

test('indexLinecard rejects malformed data', () => {
  assert.throws(() => indexLinecard({}), /missing/);
});

test('parts with no link get a search of their maker\'s site', async () => {
  const { manufacturerSites, searchLinkFor } = await import('../src/data.js');
  const sites = manufacturerSites([
    { manufacturer: 'Marki Microwave', productUrl: null },
    { manufacturer: 'Marki Microwave', productUrl: 'https://www.markimicrowave.com/products/x/' },
  ]);
  assert.equal(sites.get('Marki Microwave'), 'markimicrowave.com');
  const link = new URL(searchLinkFor({ manufacturer: 'Marki Microwave', mpn: 'A-3567UC' }, sites));
  assert.equal(link.searchParams.get('q'), 'site:markimicrowave.com A-3567UC');
  const unknown = new URL(searchLinkFor({ manufacturer: 'Other Co', mpn: 'X-1' }, sites));
  assert.equal(unknown.searchParams.get('q'), 'Other Co X-1 datasheet');
});

test('specRows lists the maker, description and every non-empty spec with its unit', async () => {
  const { specRows } = await import('../src/ui/spec-list.js');
  const category = {
    specs: [
      { key: 'nf_db', label: 'NF', unit: 'dB', type: 'number' },
      { key: 'tune_min_ghz', label: 'Tune Min', unit: 'GHz', type: 'number' },
      { key: 'eccn', label: 'ECCN', type: 'text' },
    ],
  };
  const part = { manufacturer: 'Acme RF', description: 'An LNA', specs: { nf_db: 0.6, tune_min_ghz: null, eccn: 'EAR99' } };
  assert.deepEqual(specRows(part, category), [
    ['Manufacturer', 'Acme RF'],
    ['Description', 'An LNA'],
    ['NF (dB)', '0.6'],
    ['ECCN', 'EAR99'],
  ]);
});

test('diagram zoom: the point under the fingers stays put; zoom stays within 1× to 3×', () => {
  // Card padding 8 px, not scrolled, fingers 408 px in: drawing x = 400 units.
  // At 2× that point is 808 px in, so scroll 400 px to keep it under the fingers.
  assert.equal(scrollToKeep(0, 8, 408, 1, 2), 400);
  assert.equal(scrollToKeep(400, 8, 408, 2, 2), 400); // no change, no move
  assert.equal(scrollToKeep(400, 8, 408, 2, 1), 0); // back to 1×
  assert.equal(clampZoom(0.5), 1);
  assert.equal(clampZoom(5), 3);
  assert.equal(clampZoom(1.5), 1.5);
});

test('diagram fit: fills the width unless that would be taller than the space below it', () => {
  // Wide window: RF (1000 x 404) fills the 1000 px card.
  assert.equal(fitWidth({ viewBoxWidth: 1000, viewBoxHeight: 404, innerWidth: 1000, availableHeight: 900 }), 1000);
  // Short window: a 1000 x 532 drawing gets 400 px of height -> 751 px wide.
  assert.equal(fitWidth({ viewBoxWidth: 1000, viewBoxHeight: 532, innerWidth: 1000, availableHeight: 400 }), 751);
  // Power (840 units) keeps the same scale as the others: 840 px in a 1000 px card.
  assert.equal(fitWidth({ viewBoxWidth: 840, viewBoxHeight: 404, innerWidth: 1000, availableHeight: 900 }), 840);
  // Never squeezed below 180 px tall, however short the window.
  assert.equal(fitWidth({ viewBoxWidth: 1000, viewBoxHeight: 404, innerWidth: 1000, availableHeight: 50 }), 445);
});

test('portrait full screen: the diagram fills the height, up to twice its sideways size', () => {
  // Upright iPad (card about 752 x 1000): RF (1000 x 404) would fill the
  // height at 2475 px wide; capped at twice its sideways size (1000 px).
  assert.equal(portraitFullWidth({ viewBoxWidth: 1000, viewBoxHeight: 404, innerWidth: 752, innerHeight: 1000 }), 2000);
  // Digital (680 x 276): sideways it's 680 px, so at most 1360.
  assert.equal(portraitFullWidth({ viewBoxWidth: 680, viewBoxHeight: 276, innerWidth: 752, innerHeight: 1000 }), 1360);
  // A short, wide screen never gets smaller than the normal fit.
  const normal = fitWidth({ viewBoxWidth: 1000, viewBoxHeight: 404, innerWidth: 752, availableHeight: 300 });
  assert.ok(portraitFullWidth({ viewBoxWidth: 1000, viewBoxHeight: 404, innerWidth: 752, innerHeight: 300 }) >= normal);
});

test('screen transitions: deeper slides forward, shallower back, same level fades', () => {
  assert.equal(directionFor({ name: 'home' }, { name: 'category' }), 'forward');
  assert.equal(directionFor({ name: 'category' }, { name: 'part' }), 'forward');
  assert.equal(directionFor({ name: 'part' }, { name: 'category' }), 'back');
  assert.equal(directionFor({ name: 'shortlist' }, { name: 'home' }), 'back');
  assert.equal(directionFor({ name: 'home' }, { name: 'home' }), 'fade'); // RF -> Digital
});

test('key specs: ranges joined, make-up specs left out, text labelled unless it reads alone', () => {
  const category = {
    specs: [
      { key: 'family', label: 'Family', type: 'text' },
      { key: 'configuration', label: 'Configuration', type: 'text' },
      { key: 'freq_min_ghz', label: 'Freq Min', unit: 'GHz', type: 'number' },
      { key: 'freq_max_ghz', label: 'Freq Max', unit: 'GHz', type: 'number' },
      { key: 'insertion_loss_db', label: 'IL', unit: 'dB', type: 'number' },
      { key: 'channels', label: 'Channels', type: 'text' },
      { key: 'package', label: 'Package', type: 'text' },
      { key: 'eccn', label: 'ECCN', type: 'text' },
    ],
  };
  const part = {
    specs: { family: 'Broadband', configuration: 'SPDT reflective', freq_min_ghz: 0.3, freq_max_ghz: 10.6,
      insertion_loss_db: 0.4, channels: '1, 2, 4', package: 'Surface mount', eccn: 'EAR99' },
  };
  assert.deepEqual(keySpecs(part, category).map((c) => c.text),
    ['SPDT reflective', '0.3–10.6 GHz', 'IL 0.4 dB', 'Channels 1, 2, 4']);
  assert.equal(keySpecs(part, category, 2).length, 2);
  assert.deepEqual(keySpecs({ specs: {} }, category), []);
});
