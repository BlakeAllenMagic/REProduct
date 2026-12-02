// Key-spec chips find similar parts (src/ui/spec-list.js keySpecs + src/chip-filter.js).

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { keySpecs } from '../src/ui/spec-list.js';
import { chipFilter } from '../src/chip-filter.js';
import { filtersFor, matches } from '../src/table-filter.js';
import { columnsFor } from '../src/table-sort.js';

const category = {
  id: 'lna',
  specs: [
    { key: 'freq_min_ghz', label: 'Freq Min', unit: 'GHz', type: 'number' },
    { key: 'freq_max_ghz', label: 'Freq Max', unit: 'GHz', type: 'number' },
    { key: 'nf_db', label: 'NF', unit: 'dB', type: 'number', sort: 'asc' },
    { key: 'gain_db', label: 'Gain', unit: 'dB', type: 'number', sort: 'desc' },
    { key: 'voltage', label: 'Voltage', unit: 'V', type: 'number' },
    { key: 'configuration', label: 'Configuration', type: 'text' },
  ],
};
const part = (mpn, specs) => ({ mpn, manufacturer: 'M', description: '', specs });
const parts = [
  part('A', { freq_min_ghz: 0.5, freq_max_ghz: 6, nf_db: 0.6, gain_db: 20, voltage: 5, configuration: 'Single' }),
  part('B', { freq_min_ghz: 0.1, freq_max_ghz: 8, nf_db: 0.5, gain_db: 22, voltage: 5, configuration: 'Single' }), // covers A's band, better
  part('C', { freq_min_ghz: 2, freq_max_ghz: 18, nf_db: 1.2, gain_db: 15, voltage: 3.3, configuration: 'Dual' }), // doesn't cover, worse
  part('D', { freq_min_ghz: 0.5, freq_max_ghz: 6, nf_db: 0.6, gain_db: 20, voltage: 3.3, configuration: 'Dual' }),
];
const filters = filtersFor(columnsFor(category, parts), parts);
const found = (chip) => parts.filter((p) => matches(p, filters, chipFilter(chip, category, parts))).map((p) => p.mpn);
const chip = (text) => keySpecs(parts[0], category).find((c) => c.text === text);

test('a range chip finds parts covering the same range', () => {
  const c = chip('0.5–6 GHz');
  assert.deepEqual(chipFilter(c, category, parts), { 'range:freq': { from: '0.5', to: '6' } });
  assert.deepEqual(found(c), ['A', 'B', 'D']);
});

test('lower is better: at most; higher is better: at least', () => {
  assert.deepEqual(chipFilter(chip('NF 0.6 dB'), category, parts), { 'number:nf_db': { max: '0.6' } });
  assert.deepEqual(found(chip('NF 0.6 dB')), ['A', 'B', 'D']);
  assert.deepEqual(found(chip('Gain 20 dB')), ['A', 'B', 'D']);
  assert.equal(chip('Gain 20 dB').like.says, 'Gain 20 dB or more');
});

test('a number with no better direction finds the same value', () => {
  assert.deepEqual(chipFilter(chip('Voltage 5 V'), category, parts), { 'number:voltage': { min: '5', max: '5' } });
  assert.deepEqual(found(chip('Voltage 5 V')), ['A', 'B']);
});

test('a text chip finds the same value', () => {
  assert.deepEqual(chipFilter(chip('Single'), category, parts), { 'choice:configuration': ['Single'] });
  assert.deepEqual(found(chip('Single')), ['A', 'B']);
});

test('no matching table filter: no link', () => {
  assert.equal(chipFilter({ text: 'x' }, category, parts), null);
  assert.equal(chipFilter({ like: { kind: 'number', id: 'number:nope', value: { min: 1 } } }, category, parts), null);
});
