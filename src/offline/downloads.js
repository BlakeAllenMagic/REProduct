// The app's one download manager, wired to the real browser, plus helpers
// the screens use to ask "what's on this device?".

import { config } from '../config.js';
import { DATASHEET_CACHE, datasheetKey, datasheetUrl, savedHashes, thumbKey } from './caches.js';
import { DownloadManager, sha256Hex, sleep } from './download-manager.js';
import { rememberSaved } from './saved-parts.js';
import { requestPersist } from './storage.js';

// Downloaded from the datasheet site (config.datasheetBase), but always saved
// under the same key on this device, whichever site it came from.
// Thumbnails (item.kind 'thumb') come from the app's own website and are
// saved under that same address.
const urlFor = (sha, item) =>
  item?.kind === 'thumb' ? thumbKey(sha, document.baseURI) : datasheetUrl(sha, config.datasheetBase, document.baseURI);
const keyFor = (sha, item) => (item?.kind === 'thumb' ? thumbKey(sha, document.baseURI) : datasheetKey(sha, document.baseURI));
const openCache = () => caches.open(DATASHEET_CACHE);

export const downloads = new DownloadManager({
  fetch: (url, init) => fetch(url, init),
  openCache,
  urlFor,
  keyFor,
  sha256: sha256Hex,
  sleep,
  onFirstSave: () => requestPersist(),
  // "Last synced" is set by updates.js, when every datasheet is on the device.
});

// Remember which parts each saved file belongs to (see saved-parts.js).
// Datasheets only: that record is what keeps an older datasheet showing
// during an update, and a thumbnail isn't a datasheet.
downloads.addEventListener('saved', (event) => {
  if (event.detail.item?.kind !== 'thumb') rememberSaved(event.detail.item?.partIds, event.detail.sha);
});

/**
 * Download items for a list of parts. Parts without a datasheet are
 * skipped; parts sharing one PDF become one item listing all their ids.
 */
export function itemsForParts(parts) {
  const bySha = new Map();
  for (const part of parts) {
    const sha = part.datasheet?.sha256;
    if (!sha) continue;
    const item = bySha.get(sha);
    if (item) item.partIds.push(part.id);
    else bySha.set(sha, { sha, bytes: part.datasheet.bytes, label: part.mpn, partIds: [part.id] });
  }
  return [...bySha.values()];
}

/**
 * Download items for the product thumbnails of a list of parts (only the
 * newest parts have one). Saved with the datasheets, so they show offline.
 */
export function thumbItemsForParts(parts) {
  const bySha = new Map();
  for (const part of parts) {
    const sha = part.thumb?.sha256;
    if (!sha) continue;
    const item = bySha.get(sha);
    if (item) item.partIds.push(part.id);
    else bySha.set(sha, { sha, bytes: part.thumb.bytes, label: `${part.mpn} image`, partIds: [part.id], kind: 'thumb', type: 'image/webp' });
  }
  return [...bySha.values()];
}

/** Set of datasheet (and thumbnail) hashes on this device. Empty if storage isn't available. */
export async function getSavedHashes() {
  if (!('caches' in window)) return new Set();
  return savedHashes(await openCache());
}

/** The saved PDF with this hash as a Response, or undefined. */
export async function getSavedFile(sha) {
  if (!sha || !('caches' in window)) return undefined;
  const cache = await openCache();
  return cache.match(keyFor(sha));
}

/** The saved PDF for a part's current datasheet, or undefined. */
export function getSavedDatasheet(part) {
  return getSavedFile(part.datasheet?.sha256);
}

/**
 * Delete saved PDFs by hash. Only updates.js calls this, and only for old
 * versions that nothing needs any more.
 */
export async function deleteSavedFiles(shas) {
  if (!shas.length || !('caches' in window)) return;
  const cache = await openCache();
  for (const sha of shas) {
    await cache.delete(keyFor(sha));
    await cache.delete(thumbKey(sha, document.baseURI)); // an old thumbnail (only one key exists)
  }
}
