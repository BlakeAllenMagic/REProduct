// Unit tests for the parts-table text size (src/ui/text-size.js).

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { clampSize, PHONE_TEXT_SIZE, readTextSize, setTextSize, sizeLabel, TEXT_SIZE } from '../src/ui/text-size.js';

function memoryStorage() {
  const data = new Map();
  return { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, String(v)) };
}

test('sizes stay between 60% and 120%, rounded to whole percent', () => {
  assert.equal(clampSize(0.5, TEXT_SIZE), 0.6);
  assert.equal(clampSize(3, TEXT_SIZE), 1.2);
  assert.equal(clampSize(1.123, TEXT_SIZE), 1.12);
  assert.equal(clampSize(NaN, TEXT_SIZE), 1);
  assert.equal(sizeLabel(1, TEXT_SIZE), '100%');
  assert.equal(sizeLabel(0.6, TEXT_SIZE), '60%');
});

test('phones: the old 60% is the new 100%, with 70% to 130% around it', () => {
  const phone = PHONE_TEXT_SIZE;
  assert.equal(sizeLabel(phone.default, phone), '100%');
  assert.equal(phone.default, 0.6);
  assert.equal(clampSize(0.1, phone), 0.42);
  assert.equal(sizeLabel(clampSize(0.1, phone), phone), '70%');
  assert.equal(clampSize(1, phone), 0.78); // a size saved on a bigger screen
  assert.equal(sizeLabel(0.78, phone), '130%');
  // Each A− / A+ step is 10% on the label.
  assert.equal(sizeLabel(clampSize(phone.default + phone.step, phone), phone), '110%');
  // A size already saved on the phone (60%) keeps the same text: shown as 100%.
  const storage = memoryStorage();
  storage.setItem('linecard.tableScale', '0.6');
  assert.equal(sizeLabel(readTextSize(storage, phone), phone), '100%');
  assert.equal(readTextSize(memoryStorage(), phone), 0.6);
});

test('the size is saved and read back', () => {
  const storage = memoryStorage();
  assert.equal(readTextSize(storage, TEXT_SIZE), 1);
  assert.equal(setTextSize(0.7, storage, TEXT_SIZE), 0.7);
  assert.equal(readTextSize(storage, TEXT_SIZE), 0.7);
  storage.setItem('linecard.tableScale', 'nonsense');
  assert.equal(readTextSize(storage, TEXT_SIZE), 1);
});

test('blocked storage falls back to 100% without throwing', () => {
  const blocked = {
    getItem() { throw new Error('SecurityError'); },
    setItem() { throw new Error('QuotaExceededError'); },
  };
  assert.equal(readTextSize(blocked, TEXT_SIZE), 1);
  assert.equal(setTextSize(1.1, blocked, TEXT_SIZE), 1.1);
});
