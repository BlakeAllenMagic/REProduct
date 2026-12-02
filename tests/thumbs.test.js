// Product thumbnails, saved with the datasheets (src/offline/).

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { hashFromUrl, thumbKey } from '../src/offline/caches.js';
import { filesToDelete } from '../src/offline/update-plan.js';

const A = 'a'.repeat(64);
const T = 'b'.repeat(64);
const OLD_T = 'c'.repeat(64);

test('a thumbnail is saved under the app address and counts as saved', () => {
  assert.equal(thumbKey(T, 'https://app.example/x/'), `https://app.example/x/thumbs/${T}.webp`);
  assert.equal(hashFromUrl(thumbKey(T, 'https://app.example/')), T);
});

test('current thumbnails are kept; one no part uses any more is tidied away', () => {
  const parts = [{ id: 'p', datasheet: { sha256: A }, thumb: { sha256: T } }];
  assert.deepEqual(filesToDelete(parts, new Set([A, T, OLD_T]), { p: A }), [OLD_T]);
});
