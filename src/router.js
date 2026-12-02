// Hash-based routing: #/  #/shortlist  #/npi  #/rf  #/digital  #/power  #/category/<id>
// #/category/<id>/<manufacturer> (one manufacturer's parts)  #/part/<id>
//
// Why the hash: the part after # never goes to a server, so a static host
// needs no rewrite rules, reloads keep your place, and the browser's Back
// button and Safari's swipe-back gesture work for free.

export const DIAGRAMS = ['rf', 'digital', 'power'];
/** Tabs that were merged into RF; their old links (and remembered tab) open RF. */
const OLD_DIAGRAMS = { receiver: 'rf', transmitter: 'rf' };

/** A diagram's current name, from a current or old one; null if it isn't one. */
export function diagramName(name) {
  if (DIAGRAMS.includes(name)) return name;
  return Object.hasOwn(OLD_DIAGRAMS, name) ? OLD_DIAGRAMS[name] : null;
}

/** Turn a location hash into a route object. Unknown hashes go home. */
export function parseHash(hash) {
  const path = (hash || '').replace(/^#\/?/, '');
  const [kind, rawId, ...rest] = path.split('/');
  if (kind === 'settings' && !rawId) return { name: 'settings' };
  if (kind === 'shortlist' && !rawId) return { name: 'shortlist' };
  if (kind === 'npi' && !rawId) return { name: 'npi' };
  // The home screen with a chosen diagram. Plain #/ shows the last one used.
  if (diagramName(kind) && !rawId) return { name: 'home', diagram: diagramName(kind) };
  // One manufacturer's parts of a category ("By Manufacturer" on the home screen).
  if (kind === 'category' && rawId && rest.length === 1 && rest[0]) {
    return { name: 'category', id: decodeURIComponent(rawId), manufacturer: decodeURIComponent(rest[0]) };
  }
  if (rest.length === 0 && rawId) {
    const id = decodeURIComponent(rawId);
    if (kind === 'category') return { name: 'category', id };
    if (kind === 'part') return { name: 'part', id };
  }
  return { name: 'home' };
}

/** Build a hash for a route. */
export function hrefFor(name, id, manufacturer) {
  if (name === 'home') return id ? `#/${id}` : '#/';
  if (name === 'settings') return '#/settings';
  if (name === 'shortlist') return '#/shortlist';
  if (name === 'npi') return '#/npi';
  const base = `#/${name}/${encodeURIComponent(id)}`;
  return manufacturer ? `${base}/${encodeURIComponent(manufacturer)}` : base;
}

/** Call onRoute now and on every hash change. */
export function startRouter(onRoute) {
  const handle = () => onRoute(parseHash(location.hash));
  window.addEventListener('hashchange', handle);
  handle();
}
