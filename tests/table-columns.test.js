// Unit tests for the saved column order (src/table-columns.js).

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { applyOrder, hasSavedOrders, isCustomOrder, resetAllOrders, resetOrder, saveOrder, savedOrder } from '../src/table-columns.js';

const cols = (...keys) => keys.map((key) => ({ key }));
const keys = (columns) => columns.map((c) => c.key);

/** A stand-in for localStorage. */
function memoryStorage() {
  const data = new Map();
  return { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, String(v)), removeItem: (k) => data.delete(k) };
}

test('applyOrder: no saved order keeps the default', () => {
  const c = cols('a', 'b', 'c');
  assert.deepEqual(keys(applyOrder(c, null)), ['a', 'b', 'c']);
});

test('applyOrder: follows the saved order', () => {
  assert.deepEqual(keys(applyOrder(cols('a', 'b', 'c'), ['c', 'a', 'b'])), ['c', 'a', 'b']);
});

test('applyOrder: a new column goes after its default neighbour; a removed one is ignored', () => {
  // Default a, b, new, c; saved (from before "new" existed, and with a gone column "x"): c, x, a, b.
  assert.deepEqual(keys(applyOrder(cols('a', 'b', 'new', 'c'), ['c', 'x', 'a', 'b'])), ['c', 'a', 'b', 'new']);
  // A new first column goes first.
  assert.deepEqual(keys(applyOrder(cols('new', 'a', 'b'), ['b', 'a'])), ['new', 'b', 'a']);
});

test('isCustomOrder', () => {
  const c = cols('a', 'b');
  assert.equal(isCustomOrder(c, applyOrder(c, ['a', 'b'])), false);
  assert.equal(isCustomOrder(c, applyOrder(c, ['b', 'a'])), true);
});

test('save, read and reset per category, and reset all', () => {
  const s = memoryStorage();
  assert.equal(savedOrder('filter', s), null);
  assert.equal(hasSavedOrders(s), false);
  saveOrder('filter', ['b', 'a'], s);
  saveOrder('mixer', ['x'], s);
  assert.deepEqual(savedOrder('filter', s), ['b', 'a']);
  assert.equal(hasSavedOrders(s), true);
  resetOrder('filter', s);
  assert.equal(savedOrder('filter', s), null);
  assert.deepEqual(savedOrder('mixer', s), ['x']);
  resetAllOrders(s);
  assert.equal(hasSavedOrders(s), false);
});
