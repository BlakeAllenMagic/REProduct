// Which parts the NPI carousel shows (config.npi in src/config.js). No
// screen code: unit tested in tests/npi.test.js.
//
// Newest first, by each part's "added" time (when it first joined the line
// card; build_linecard.py publishes it). Parts added at the same moment (a
// whole catalog loaded at once) are in line card order, so the carousel is
// the same every time.

/**
 * parts: in line card order; options: { latest, days, now (ms) }.
 * days set: the parts added within that many days, topped up to `latest`
 * with the next newest if there are fewer. days null: the `latest` newest.
 */
export function newParts(parts, { latest = 25, days = null, now = Date.now() } = {}) {
  const dated = parts
    .map((part, index) => ({ part, index, time: Date.parse(part.added ?? '') }))
    .filter((x) => Number.isFinite(x.time))
    .sort((a, b) => b.time - a.time || a.index - b.index);
  if (days) {
    const since = now - days * 24 * 60 * 60 * 1000;
    const recent = dated.filter((x) => x.time >= since);
    if (recent.length >= latest) return recent.map((x) => x.part);
  }
  return dated.slice(0, latest).map((x) => x.part);
}
