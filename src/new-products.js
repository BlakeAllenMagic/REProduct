// The monthly scan of manufacturers' websites (public/new-products.json,
// written by tools/scan_new_products.py from the "Scan manufacturers"
// workflow): parts and product types they sell that aren't on the line card.
// Settings > "New on manufacturers' sites" lists them, and the gear icon gets
// a dot while a scan has something new that hasn't been looked at yet.
//
// The report is read from the network like import-status.json (it isn't in
// the service worker's caches), and the last copy read is kept in
// localStorage, so the list still shows offline. It's small: a few hundred
// rows at most.

const REPORT = 'linecard.newProducts'; // the last report read
const SEEN = 'linecard.newProductsSeen'; // the "scanned" time of the report last looked at
export const NEWS_CHANGED = 'linecard:news-changed';

function read(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Not saved (private browsing, storage full): it's fetched again next time.
  }
}

function valid(report) {
  return report && typeof report.scanned === 'string' && Array.isArray(report.manufacturers) ? report : null;
}

/** The newest report: from the network if it can be reached, else the last one read. Null if none. */
export async function loadNewProducts() {
  try {
    const response = await fetch('./new-products.json', { cache: 'no-cache' });
    if (response.ok) {
      const report = valid(await response.json());
      if (report) {
        write(REPORT, JSON.stringify(report));
        return report;
      }
    }
  } catch {
    // Offline, or no scan published yet: use the saved copy.
  }
  try {
    return valid(JSON.parse(read(REPORT) ?? 'null'));
  } catch {
    return null;
  }
}

/**
 * The report without what's on the line card by now (the rep may have added
 * a part to the Sheet since the scan). Pure, for tests.
 */
export function stillMissing(report, parts) {
  const onCard = new Set();
  for (const part of parts) onCard.add(`${part.manufacturer}|${normalize(part.mpn)}`);
  return {
    ...report,
    manufacturers: report.manufacturers.map((m) => ({
      ...m,
      newParts: (m.newParts ?? []).filter((p) => !onCard.has(`${m.name}|${normalize(p.mpn)}`)),
      newTypes: m.newTypes ?? [],
    })),
  };
}

function normalize(mpn) {
  return String(mpn).replace(/\s+/g, '').toLowerCase();
}

/** How many items the scan reported for the first time. */
export function newCount(report) {
  return report.manufacturers.reduce(
    (sum, m) => sum + m.newParts.filter((p) => p.new).length + m.newTypes.filter((t) => t.new).length,
    0,
  );
}

/** True while this report has something new that Settings hasn't shown yet. */
export function hasUnseenNews(report) {
  return Boolean(report) && newCount(report) > 0 && read(SEEN) !== report.scanned;
}

/** Settings showed this report: the gear's dot goes away until the next scan. */
export function markNewsSeen(report) {
  if (!report || read(SEEN) === report.scanned) return;
  write(SEEN, report.scanned);
  window.dispatchEvent(new Event(NEWS_CHANGED));
}

/** Keeps the dot on the gear icon in step with the report. */
export async function installNewsDot(settingsLink, ctx) {
  const report = await loadNewProducts();
  const update = () => {
    const show = report ? hasUnseenNews(stillMissing(report, ctx.linecard.parts)) : false;
    settingsLink.classList.toggle('has-news', show);
    settingsLink.setAttribute('aria-label', show ? "Settings (new products on manufacturers' sites)" : 'Settings');
  };
  update();
  window.addEventListener(NEWS_CHANGED, update);
}
