// Which git branch this copy of the app was built from. Cloudflare Pages sets
// CF_PAGES_BRANCH while it builds; vite.config.js bakes it in as
// __APP_BRANCH__. `main` is production (what the rep uses); any other branch
// (`dev`) is a test build at its own preview address, labelled TEST so the
// two are never confused. Local builds and the automated tests have no
// branch, so they show no label.

/* global __APP_BRANCH__ */
export const BRANCH = typeof __APP_BRANCH__ === 'string' ? __APP_BRANCH__ : '';
export const IS_TEST_BUILD = BRANCH !== '' && BRANCH !== 'main';
