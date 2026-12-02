// The monthly new-product scan, as the app reads it (src/new-products.js).

import { test } from 'node:test';
import assert from 'node:assert/strict';

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};
globalThis.window = globalThis.window ?? new EventTarget();

const { stillMissing, newCount, hasUnseenNews, markNewsSeen } = await import('../src/new-products.js');

const report = {
  scanned: '2027-01-03T04:30:00Z',
  manufacturers: [
    {
      name: 'UMS',
      status: 'ok',
      newParts: [
        { mpn: 'CHS9000', new: true },
        { mpn: 'CHS5200', new: false },
      ],
      newTypes: [{ name: 'Doublers', new: true, count: 2, examples: [] }],
    },
    { name: 'pSemi', status: 'failed', error: 'HTTP 503' },
  ],
};

test('parts added to the line card since the scan drop off; letter case and spaces ignored', () => {
  const left = stillMissing(report, [{ manufacturer: 'UMS', mpn: 'chs 9000' }, { manufacturer: 'pSemi', mpn: 'CHS5200' }]);
  assert.deepEqual(left.manufacturers[0].newParts.map((p) => p.mpn), ['CHS5200']);
  assert.deepEqual(left.manufacturers[1].newParts, []); // a failed site has no lists
  assert.equal(newCount(left), 1); // Doublers
});

test('the dot shows until Settings has shown that scan', () => {
  const r = stillMissing(report, []);
  assert.equal(newCount(r), 2);
  assert.equal(hasUnseenNews(r), true);
  markNewsSeen(report);
  assert.equal(hasUnseenNews(r), false);
  assert.equal(hasUnseenNews({ ...r, scanned: '2027-02-03T04:30:00Z' }), true); // the next scan
});

test('nothing new: no dot', () => {
  const quiet = { scanned: 'x', manufacturers: [{ name: 'UMS', status: 'ok', newParts: [{ mpn: 'A', new: false }], newTypes: [] }] };
  assert.equal(hasUnseenNews(stillMissing(quiet, [])), false);
});

test('the update question names datasheets and product images', async () => {
  const { describeOffer } = await import('../src/offline/updates.js');
  assert.equal(describeOffer(2, 3), '2 new or updated datasheets and 3 product images');
  assert.equal(describeOffer(0, 1), '1 new product image');
});
