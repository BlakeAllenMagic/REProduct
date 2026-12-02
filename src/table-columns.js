// Column order per product type, chosen by dragging column headings
// (src/ui/column-drag.js). Saved on this device only, as a list of column
// keys per category. The default order comes from categories.yaml (via
// columnsFor in table-sort.js); "Reset columns" in the table's toolbar, or
// Settings > Appearance > "Reset all column orders", goes back to it.
//
// The part number and the Datasheet column never move: the part number is
// what every row is about, and it stays pinned at the left edge.

const KEY = 'linecard.columns';

function readAll(storage = globalThis.localStorage) {
  try {
    const saved = JSON.parse(storage?.getItem(KEY) ?? '{}');
    return saved && typeof saved === 'object' ? saved : {};
  } catch {
    return {};
  }
}

function writeAll(all, storage = globalThis.localStorage) {
  try {
    if (Object.keys(all).length) storage.setItem(KEY, JSON.stringify(all));
    else storage.removeItem(KEY);
  } catch {
    // Not saved (private browsing, storage full): the order still applies until the table closes.
  }
}

/** The saved order (column keys) for a category, or null for the default. */
export function savedOrder(categoryId, storage) {
  const keys = readAll(storage)[categoryId];
  return Array.isArray(keys) ? keys : null;
}

export function saveOrder(categoryId, keys, storage) {
  const all = readAll(storage);
  all[categoryId] = keys;
  writeAll(all, storage);
}

export function resetOrder(categoryId, storage) {
  const all = readAll(storage);
  delete all[categoryId];
  writeAll(all, storage);
}

export function resetAllOrders(storage) {
  writeAll({}, storage);
}

export function hasSavedOrders(storage) {
  return Object.keys(readAll(storage)).length > 0;
}

/**
 * The movable columns in the saved order. Columns the saved list doesn't
 * know (a new spec added to the Sheet since) go where the default order
 * puts them: right after the column they follow by default. Saved keys
 * that no longer exist are ignored. Pure, for tests.
 */
export function applyOrder(columns, keys) {
  if (!keys?.length) return [...columns]; // a copy: callers rearrange it
  const byKey = new Map(columns.map((c) => [c.key, c]));
  const ordered = keys.filter((k) => byKey.has(k)).map((k) => byKey.get(k));
  const placed = new Set(ordered.map((c) => c.key));
  columns.forEach((column, i) => {
    if (placed.has(column.key)) return;
    // After its default predecessor (if that one is placed), else first.
    const before = columns.slice(0, i).reverse().find((c) => placed.has(c.key));
    const at = before ? ordered.indexOf(before) + 1 : 0;
    ordered.splice(at, 0, column);
    placed.add(column.key);
  });
  return ordered;
}

/** True when this order differs from the default. */
export function isCustomOrder(columns, ordered) {
  return columns.some((c, i) => c.key !== ordered[i]?.key);
}
