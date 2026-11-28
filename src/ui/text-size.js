// Text size of the parts tables: the A− / A+ buttons (the middle button resets).
//
// One size for every table, remembered on this device. It's applied as the
// CSS variable --table-scale on <html>; table.css multiplies its font sizes
// and spacing by it. Row heights never drop below the 44 pt tap target (32 pt
// on phones).
//
// Phones and bigger screens have their own scale. The saved number is always
// the real scale (1 = 16 px text); the label is relative to the screen's
// default, so a phone's default (0.6, 9.6 px) reads "100%".

/** iPad, Mac and bigger: 60% to 120%, default 100%. */
export const TEXT_SIZE = { min: 0.6, max: 1.2, step: 0.1, default: 1 };
/** Phones: the default is 0.6 (shown as 100%), 70% to 130% of that. */
export const PHONE_TEXT_SIZE = { min: 0.42, max: 0.78, step: 0.06, default: 0.6 };
/** The phone screens from CLAUDE.md (under 700 px wide or under 500 px tall). */
export const PHONE_QUERY = '(max-width: 700px), (max-height: 500px)';
const STORAGE_KEY = 'linecard.tableScale';

/** The scale for this screen. */
export function textSizeProfile(isPhone = globalThis.matchMedia?.(PHONE_QUERY).matches ?? false) {
  return isPhone ? PHONE_TEXT_SIZE : TEXT_SIZE;
}

/** Keep a size within limits, rounded to whole percent. */
export function clampSize(value, profile = textSizeProfile()) {
  if (!Number.isFinite(value)) return profile.default;
  const clamped = Math.min(profile.max, Math.max(profile.min, value));
  return Math.round(clamped * 100) / 100;
}

/** What the buttons show: the size as a percentage of the screen's default. */
export function sizeLabel(size, profile = textSizeProfile()) {
  return `${Math.round((size / profile.default) * 100)}%`;
}

/** The saved size (kept within this screen's limits), or the default if none or storage is blocked. */
export function readTextSize(storage = globalThis.localStorage, profile = textSizeProfile()) {
  try {
    const saved = Number.parseFloat(storage?.getItem(STORAGE_KEY));
    return Number.isFinite(saved) ? clampSize(saved, profile) : profile.default;
  } catch {
    return profile.default;
  }
}

/** Save and apply a size; returns the size actually used. */
export function setTextSize(value, storage = globalThis.localStorage, profile = textSizeProfile()) {
  const size = clampSize(value, profile);
  applyTextSize(size);
  try {
    storage?.setItem(STORAGE_KEY, String(size));
  } catch {
    // Not saved: it still applies until the app is closed.
  }
  return size;
}

export function applyTextSize(size) {
  if (typeof document === 'undefined') return;
  document.documentElement.style.setProperty('--table-scale', String(size));
}
