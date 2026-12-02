// The in-app update flow (CLAUDE.md, "Update flow when online").
//
// When the device is online, the app quietly:
//   1. loads the latest linecard.json (the service worker tries the network
//      first, with a 3 second limit, then falls back to the saved copy);
//   2. compares its datasheet hashes with what's saved on the device;
//   3. ASKS before downloading the changed (or, in keep-everything mode, new)
//      ones: "12 new or updated datasheets (3.4 MB) [Download] [Later]".
//      Download uses the same verified download manager as "Download all";
//   4. deletes old versions only once nothing needs them any more.
//
// While an app update is waiting ("A new version of the app is ready" or
// "The line card was updated"), the question waits: after Reload the app
// starts again, checks again with the new app and line card, and asks then.
// "Later" on the update bar lets the question appear instead.
//
// It runs when the app starts, when the device comes back online, when the
// app is reopened after 6+ hours, and from Settings > Check for updates.

import { config } from '../config.js';
import { formatBytes } from '../format.js';
import { downloadParts } from '../ui/download-actions.js';
import { button, el } from '../ui/dom.js';
import { showError } from '../ui/errors.js';
import { deleteSavedFiles, downloads, getSavedHashes, itemsForParts, thumbItemsForParts } from './downloads.js';
import { filesToDelete, hasEverything, partsToUpdate } from './update-plan.js';
import { backfillSavedParts, readSavedParts } from './saved-parts.js';
import { getKeepEverything, getLastChecked, setKeepEverything, setLastChecked, setLastSynced } from './storage.js';

const RECHECK_AFTER_MS = 6 * 60 * 60 * 1000;

let ctx; // the line card the screens are showing
let latest; // the newest line card seen (may be newer than ctx until reload)
let banners;
let running = null;
let offer = null; // { key, parts, count, images, bytes }: found by the last check, not answered yet
let declined = null; // the offer key the rep said "Later" to (asked again when it changes)
let offerBar = null;

/** Call once at startup, after the line card has loaded. */
export function installUpdates(loadedCtx, bannerContainer) {
  ctx = loadedCtx;
  latest = loadedCtx.linecard;
  banners = bannerContainer;

  // Whenever a download run ends, check whether the device now has
  // everything ("last synced", keep-everything mode) and tidy old versions.
  downloads.addEventListener('finished', () => tidyUp().catch((error) => showError(error, 'Update cleanup failed')));

  window.addEventListener('online', () => checkForUpdates({ fetchLinecard: true }));
  document.addEventListener('visibilitychange', () => {
    const last = getLastChecked();
    if (document.visibilityState === 'visible' && (!last || Date.now() - last.getTime() > RECHECK_AFTER_MS)) {
      declined = null; // back after 6+ hours: ask again even about the same datasheets
      checkForUpdates({ fetchLinecard: true });
    }
  });
  // Update bars come and go (one can appear a moment after the question, or
  // be dismissed with Later): show or hold the question to match.
  new MutationObserver(renderOffer).observe(banners, { childList: true });

  // At startup the line card was just loaded (network first), so no refetch.
  checkForUpdates({ fetchLinecard: false });
}

/**
 * Check for updated datasheets and, if there are any, ask whether to download
 * them. Safe to call any time; calls while one is running share it. `ask`
 * (Settings > Check for updates) asks even after an earlier "Later".
 * Resolves to a short summary for Settings.
 */
export function checkForUpdates({ fetchLinecard = true, ask = false } = {}) {
  running ??= run(fetchLinecard).finally(() => {
    running = null;
  });
  return running.then((result) => {
    if (ask && result.status === 'available') {
      declined = null;
      renderOffer();
    }
    return { ...result, waiting: updateWaiting() };
  });
}

async function run(fetchLinecard) {
  if (!navigator.onLine) return { status: 'offline' };
  try {
    if (fetchLinecard) await refreshLinecard();
    const parts = latest.parts;
    const saved = await getSavedHashes();
    const savedParts = backfillSavedParts(parts, saved);
    const keepEverything = getKeepEverything();
    const todo = partsToUpdate(parts, saved, savedParts, keepEverything);
    // Product thumbnails (newest parts only) not on the device yet, for parts
    // whose datasheet is saved (or all of them, once everything was downloaded):
    // asked about with the datasheets, never downloaded on their own.
    const thumbParts = parts.filter(
      (p) => p.thumb?.sha256 && !saved.has(p.thumb.sha256) && (keepEverything || saved.has(p.datasheet?.sha256)),
    );
    setLastChecked();
    if (todo.length === 0 && thumbParts.length === 0) {
      offer = null;
      renderOffer();
      await tidyUp();
      return { status: 'up-to-date' };
    }
    if (downloads.running) return { status: 'downloading' };
    // Ask, never download on its own (the rep may be on a metered connection,
    // or in the middle of a demo).
    const items = itemsForParts(todo);
    const thumbs = thumbItemsForParts(thumbParts);
    const all = [...items, ...thumbs];
    offer = {
      key: all.map((i) => i.sha).sort().join(','),
      parts: [...new Set([...todo, ...thumbParts])],
      count: items.length,
      images: thumbs.length,
      bytes: all.reduce((sum, i) => sum + (i.bytes ?? 0), 0),
    };
    renderOffer();
    return { status: 'available', count: offer.count, images: offer.images, bytes: offer.bytes };
  } catch (error) {
    showError(error, `Couldn't check for updated datasheets`);
    return { status: 'error' };
  }
}

/** Fetch linecard.json; if it's newer than what's on screen, offer a reload. */
async function refreshLinecard() {
  const response = await fetch(config.linecardUrl, { cache: 'no-cache' });
  if (!response.ok) return;
  const fresh = await response.json();
  if (!Array.isArray(fresh?.parts) || fresh.dataVersion === latest.dataVersion) return;
  latest = fresh;
  if (fresh.dataVersion !== ctx.linecard.dataVersion) showReloadBar();
}

/** After downloads: record "everything saved", delete unneeded old versions. */
async function tidyUp() {
  if (downloads.running) return; // wait until the whole run is over
  const parts = latest.parts;
  const saved = await getSavedHashes();
  if (hasEverything(parts, saved)) {
    setLastSynced();
    setKeepEverything();
  }
  await deleteSavedFiles(filesToDelete(parts, saved, readSavedParts()));
  // Settings listens for this to refresh its counts and "Last synced".
  window.dispatchEvent(new Event('linecard:storage-changed'));
}

/** "12 new or updated datasheets and 3 product images", either part left out when 0. */
export function describeOffer(count, images = 0) {
  const sheets = count ? `${count} new or updated datasheet${count === 1 ? '' : 's'}` : '';
  const pics = images ? `${images} ${count ? '' : 'new '}product image${images === 1 ? '' : 's'}` : '';
  return [sheets, pics].filter(Boolean).join(' and ');
}

/** The phone-width version: "12 datasheets", or "3 images" when there are only images. */
function shortOffer(count, images) {
  return count ? `${count} datasheet${count === 1 ? '' : 's'}` : `${images} image${images === 1 ? '' : 's'}`;
}

function showReloadBar() {
  if (!banners || banners.querySelector('.linecard-update')) return;
  const bar = el(
    'div',
    { class: 'update-bar linecard-update', role: 'status' },
    el('span', {}, 'The line card was updated.'),
    button('Reload', () => window.location.reload(), { primary: true }),
    button('Later', () => bar.remove()),
  );
  banners.append(bar);
}

/** True while an app or line card update is waiting for a Reload. */
function updateWaiting() {
  return Boolean(banners?.querySelector('.update-bar:not(.datasheet-offer):not(.install-hint)'));
}

/**
 * Show the "Download datasheets?" bar when there's something to ask about,
 * the rep hasn't said Later to it, nothing is downloading, and no update is
 * waiting; otherwise make sure it's hidden. Safe to call any time.
 */
function renderOffer() {
  if (!banners) return;
  const show = offer && offer.key !== declined && !downloads.running && !updateWaiting();
  if (!show) {
    offerBar?.remove();
    offerBar = null;
    return;
  }
  if (offerBar?.dataset.key === offer.key) {
    if (!offerBar.isConnected) banners.append(offerBar);
    return;
  }
  offerBar?.remove();
  const { count, images, bytes, parts, key } = offer;
  offerBar = el(
    'div',
    { class: 'update-bar datasheet-offer', role: 'status', 'data-key': key },
    // Phones show the short text so the bar stays on one line (settings.css).
    el(
      'span',
      { class: 'update-text' },
      el('span', { class: 'update-text-long' }, `${describeOffer(count, images)} (${formatBytes(bytes)}).`),
      el('span', { class: 'update-text-short' }, shortOffer(count, images)),
    ),
    button(
      'Download',
      () => {
        offer = null;
        renderOffer();
        downloadParts(parts); // checks for space first; errors show at the top
      },
      { primary: true },
    ),
    button('Later', () => {
      declined = key;
      renderOffer();
    }),
  );
  banners.append(offerBar);
}
