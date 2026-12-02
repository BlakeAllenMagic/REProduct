// The NPI carousel's parts (src/npi.js).

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { newParts } from '../src/npi.js';

const p = (id, added) => ({ id, added });
const parts = [
  p('a', '2026-11-18T10:00:00Z'),
  p('b', '2026-12-01T09:00:00Z'),
  p('c', '2026-12-01T09:00:00Z'), // same moment as b: line card order
  p('d', '2026-12-02T08:00:00Z'),
  p('e', undefined), // no time: never shown
];
const ids = (list) => list.map((x) => x.id);

test('the latest N, newest first; ties in line card order', () => {
  assert.deepEqual(ids(newParts(parts, { latest: 3 })), ['d', 'b', 'c']);
  assert.deepEqual(ids(newParts(parts, { latest: 25 })), ['d', 'b', 'c', 'a']);
});

test('days: everything added in that many days, topped up to latest when fewer', () => {
  const now = Date.parse('2026-12-03T00:00:00Z');
  assert.deepEqual(ids(newParts(parts, { latest: 0, days: 5, now })), ['d', 'b', 'c']);
  assert.deepEqual(ids(newParts(parts, { latest: 4, days: 1, now })), ['d', 'b', 'c', 'a']);
});
