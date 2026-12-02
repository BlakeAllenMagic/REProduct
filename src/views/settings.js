// Settings: what's on this device, downloads, storage, app info.

import { formatBytes } from '../format.js';
import { downloads, getSavedHashes, itemsForParts } from '../offline/downloads.js';
import { getShellVersion } from '../offline/register-sw.js';
import { getEstimate, getLastChecked, getLastSynced, isPersisted } from '../offline/storage.js';
import { checkForUpdates } from '../offline/updates.js';
import { hrefFor } from '../router.js';
import { downloadParts } from '../ui/download-actions.js';
import { button, el } from '../ui/dom.js';
import { showError } from '../ui/errors.js';
import { getTheme, setTheme, THEMES } from '../ui/theme.js';
import { BRANCH, IS_TEST_BUILD } from '../build-info.js';
import { getForceLandscape, setForceLandscape } from '../ui/landscape.js';
import { hasSavedOrders, resetAllOrders } from '../table-columns.js';
import { loadNewProducts, markNewsSeen, stillMissing } from '../new-products.js';
import {
  canPromptInstall,
  installInstructions,
  isInstalled,
  onInstallChange,
  platform,
  promptInstall,
} from '../ui/install.js';

export function renderSettings(container, ctx) {
  const screen = new SettingsScreen(container, ctx);
  screen.refresh();
  return {
    title: 'Settings',
    back: { href: hrefFor('home'), label: 'Diagram' },
    destroy: () => screen.destroy(),
  };
}

class SettingsScreen {
  constructor(container, ctx) {
    this.container = container;
    this.ctx = ctx;
    this.lastRun = null; // detail of the last 'finished' event while open
    this.onProgress = (e) => this.renderDownloads(e.detail);
    this.onFinished = (e) => {
      this.lastRun = e.detail;
      this.refresh();
    };
    // Recount saved files as they land, at most twice a second.
    this.onSaved = () => {
      if (this.refreshTimer) return;
      this.refreshTimer = setTimeout(() => {
        this.refreshTimer = null;
        this.refresh();
      }, 500);
    };
    downloads.addEventListener('progress', this.onProgress);
    downloads.addEventListener('finished', this.onFinished);
    downloads.addEventListener('saved', this.onSaved);
    this.stopInstallWatch = onInstallChange(() => this.renderInstall());
    this.onStorageChanged = () => this.refresh();
    window.addEventListener('linecard:storage-changed', this.onStorageChanged);

    this.sections = {
      datasheets: el('section', { class: 'card', 'aria-labelledby': 'h-datasheets' }),
      progress: el('div', { class: 'download-progress', 'aria-live': 'polite' }),
      sheet: el('section', { class: 'card', 'aria-labelledby': 'h-sheet' }),
      news: el('section', { class: 'card', 'aria-labelledby': 'h-news' }),
      storage: el('section', { class: 'card', 'aria-labelledby': 'h-storage' }),
      install: el('section', { class: 'card', 'aria-labelledby': 'h-install', hidden: true }),
      appearance: el('section', { class: 'card', 'aria-labelledby': 'h-appearance' }),
      about: el('section', { class: 'card', 'aria-labelledby': 'h-about' }),
    };
    container.append(el('div', { class: 'settings' }, ...Object.values(this.sections)));
    this.renderAppearance();
    // Once per visit (refresh() runs often during downloads, and redrawing
    // this would close the lists the rep opened).
    loadNewProducts()
      .then((report) => {
        if (!this.destroyed) this.renderNews(report);
      })
      .catch((error) => showError(error, "Couldn't read the new-product scan"));
  }

  /**
   * Night mode: Automatic / Light / Dark (src/ui/theme.js), and how full
   * screen (tables and the diagram) behaves on an upright screen
   * (src/ui/landscape.js).
   */
  renderAppearance() {
    const current = getTheme();
    const choices = el(
      'div',
      { class: 'theme-choices', role: 'group', 'aria-labelledby': 'h-appearance' },
      THEMES.map((theme) =>
        button(theme.label, () => {
          setTheme(theme.id);
          this.renderAppearance();
        }, { class: 'btn filter-chip', 'aria-pressed': String(theme.id === current) }),
      ),
    );
    const landscape = getForceLandscape();
    const fullChoices = el(
      'div',
      { class: 'theme-choices', role: 'group', 'aria-labelledby': 'h-fullscreen' },
      [
        { on: false, label: 'Follow the device' },
        { on: true, label: 'Force landscape' },
      ].map((choice) =>
        button(choice.label, () => {
          setForceLandscape(choice.on);
          this.renderAppearance();
        }, { class: 'btn filter-chip', 'aria-pressed': String(choice.on === landscape) }),
      ),
    );
    this.sections.appearance.replaceChildren(
      el('h2', { id: 'h-appearance' }, 'Appearance'),
      choices,
      el('p', { class: 'message-note' }, 'Automatic follows the light or dark setting of this device. Datasheets always show as printed.'),
      el('h3', { id: 'h-fullscreen', class: 'settings-subhead' }, 'Full screen (tables and diagram)'),
      fullChoices,
      el(
        'p',
        { class: 'message-note' },
        'Force landscape: on an upright screen, full screen turns the table or diagram sideways, so turning the iPad to the left shows it the wide way, even with Rotation Lock on.',
      ),
      el('h3', { id: 'h-columns', class: 'settings-subhead' }, 'Table columns'),
      button('Reset all column orders', () => {
        resetAllOrders();
        this.renderAppearance();
      }, { disabled: !hasSavedOrders() }),
      el(
        'p',
        { class: 'message-note' },
        hasSavedOrders()
          ? 'Puts every table back in its default column order. To reset just one table, use "Reset columns" above that table.'
          : 'Every table is in its default column order. Press and hold a column heading, then drag it, to move a column.',
      ),
    );
  }

  /** Re-read everything (saved files, storage) and redraw. */
  async refresh() {
    try {
      const [saved, estimate, persisted, shellVersion, sheetStatus] = await Promise.all([
        getSavedHashes(),
        getEstimate(),
        isPersisted(),
        getShellVersion(),
        loadSheetStatus(),
      ]);
      if (this.destroyed) return;
      this.saved = saved;
      this.renderDatasheets();
      this.renderDownloads(downloads.state);
      this.renderSheet(sheetStatus);
      this.renderStorage(estimate, persisted);
      this.renderInstall();
      this.renderAbout(shellVersion);
    } catch (error) {
      showError(error, `Couldn't read this device's storage`);
    }
  }

  renderDatasheets() {
    const all = itemsForParts(this.ctx.linecard.parts);
    const unique = new Map(all.map((i) => [i.sha, i]));
    const savedItems = [...unique.values()].filter((i) => this.saved.has(i.sha));
    const savedBytes = savedItems.reduce((sum, i) => sum + (i.bytes ?? 0), 0);
    const totalBytes = [...unique.values()].reduce((sum, i) => sum + (i.bytes ?? 0), 0);
    const allSaved = savedItems.length === unique.size;
    const lastSynced = getLastSynced();
    // Parts, not files: some parts share one datasheet.
    const parts = this.ctx.linecard.parts;
    const withDatasheet = parts.filter((p) => p.datasheet?.sha256).length;
    const percent = parts.length ? Math.round((withDatasheet / parts.length) * 100) : 0;

    // The progress area stays in place below this card's other contents
    // (moving it would detach the Cancel button mid-tap; see renderDownloads).
    if (!this.datasheetsBody) {
      this.datasheetsBody = el('div', { class: 'card-body' });
      this.sections.datasheets.replaceChildren(this.datasheetsBody, this.sections.progress);
    }
    this.datasheetsBody.replaceChildren(
      el('h2', { id: 'h-datasheets' }, 'Datasheets on this device'),
      el(
        'p',
        { class: 'big-stat' },
        `${savedItems.length} of ${unique.size}`,
        el('span', {}, ` saved (${formatBytes(savedBytes)} of ${formatBytes(totalBytes)})`),
      ),
      el(
        'p',
        { class: 'datasheet-coverage' },
        'Parts with a datasheet: ',
        el(
          'span',
          { class: 'nowrap' },
          el('strong', {}, `${withDatasheet.toLocaleString()} of ${parts.length.toLocaleString()}`),
          ` (${percent}%)`,
        ),
      ),
      el(
        'p',
        { class: 'muted' },
        lastSynced
          ? `Last synced ${lastSynced.toLocaleString()}.`
          : 'Not fully synced yet on this device.',
      ),
      button(unique.size === 0 ? 'No datasheets to download' : allSaved ? 'All datasheets saved' : 'Download all', () => downloadParts(this.ctx.linecard.parts), {
        primary: true,
        disabled: allSaved || downloads.running,
      }),
      this.renderUpdateCheck(),
    );
  }

  /** "Check for updates" button, last-checked time and the last result. */
  renderUpdateCheck() {
    const lastChecked = getLastChecked();
    const result = el('span', { class: 'muted', 'aria-live': 'polite' }, this.updateMessage ?? '');
    const check = button('Check for updates', async () => {
      check.disabled = true;
      result.textContent = 'Checking…';
      // ask: show the "Download datasheets?" bar even after an earlier "Later".
      const outcome = await checkForUpdates({ fetchLinecard: true, ask: true });
      const found = () => {
        const text = `${outcome.count} new or updated datasheet${outcome.count === 1 ? '' : 's'} (${formatBytes(outcome.bytes)}) to download.`;
        return outcome.waiting
          ? `${text} Reload for the update first; then the app asks about them.`
          : `${text} Tap Download in the bar at the top.`;
      };
      this.updateMessage = {
        offline: 'Offline. Updates are checked automatically when you are back online.',
        'up-to-date': 'Everything is up to date.',
        available: outcome.status === 'available' ? found() : '',
        downloading: 'Datasheets are downloading.',
        error: 'The check failed (see the message at the top).',
      }[outcome.status];
      if (!this.destroyed) this.refresh();
    });
    return el(
      'div',
      { class: 'update-check' },
      check,
      el('span', { class: 'muted' }, lastChecked ? `Last checked ${lastChecked.toLocaleString()}.` : 'Not checked yet.'),
      result,
    );
  }

  // The progress area is built once and then only updated in place. Redrawing
  // it (every time a file finishes, and twice a second while files land) used
  // to replace the Cancel button, and a tap that started on the old button and
  // ended on the new one was lost.
  renderDownloads(state) {
    const box = this.sections.progress;
    if (!state.running && !this.lastRun) {
      box.replaceChildren();
      return;
    }
    if (!this.dl) {
      const title = el('strong', {});
      const counts = el('span', {});
      const bar = el('progress', { max: 100, value: 0, 'aria-label': 'Download progress' });
      const cancel = button('Cancel', () => {
        cancel.disabled = true; // feedback right away; the run ends within a moment
        title.textContent = 'Cancelling…';
        downloads.cancel();
      });
      this.dl = { line: el('div', { class: 'progress-line' }, title, counts), title, counts, bar, cancel, extra: el('div', {}) };
    }
    const { line, title, counts, bar, cancel, extra } = this.dl;
    if (box.firstChild !== line) box.replaceChildren(line, bar, cancel, extra);

    const s = state.running ? state : this.lastRun;
    const percent = s.bytesTotal ? Math.round((s.bytesDone / s.bytesTotal) * 100) : 100;
    if (!(state.running && downloads.cancelled)) title.textContent = state.running ? 'Downloading…' : summary(s);
    counts.textContent = `${s.done} / ${s.total} files · ${formatBytes(s.bytesDone)} / ${formatBytes(s.bytesTotal)}`;
    bar.value = Math.min(percent, 100);
    cancel.hidden = !state.running;
    if (state.running && !downloads.cancelled) cancel.disabled = false;

    const children = [];
    if (s.error) children.push(el('p', { class: 'error-text' }, s.error));
    if (s.quotaExceeded) {
      children.push(
        el(
          'p',
          { class: 'error-text' },
          'The device ran out of storage space. Datasheets already saved are kept. ' +
            'Free up space on the device, then tap "Retry failed".',
        ),
      );
    }
    if (s.failed.length) {
      children.push(
        el('h3', {}, `${s.failed.length} failed`),
        el(
          'ul',
          { class: 'error-list' },
          s.failed.map((f) => el('li', {}, el('strong', {}, f.label), ` ${f.error}`)),
        ),
      );
      if (!state.running) children.push(button('Retry failed', () => downloads.retryFailed()));
    }
    extra.replaceChildren(...children);
  }

  /**
   * The Google Sheet import, from public/import-status.json (written by
   * tools/import_sheet.py): when the parts list last changed, or the
   * problems that stop the sheet from being imported.
   */
  renderSheet(status) {
    const children = [
      el('h2', { id: 'h-sheet' }, 'Parts sheet'),
      el('p', { class: 'muted' }, 'The parts list is edited in the Google Sheet. Changes appear here within about 2 hours.'),
    ];
    // Only a Google Sheets address is turned into a link (the status file is data).
    const sheetUrl = /^https:\/\/docs\.google\.com\/spreadsheets\//.test(status?.sheetUrl ?? '') ? status.sheetUrl : null;
    if (sheetUrl) {
      children.push(
        el('p', {}, el('a', { class: 'btn', href: sheetUrl, target: '_blank', rel: 'noopener' }, 'Open the Google Sheet')),
        el('p', { class: 'muted' }, 'Needs an internet connection.'),
      );
    }
    const when = (iso) => (iso ? new Date(iso).toLocaleString() : null);
    if (!status) {
      children.push(el('p', { class: 'muted' }, 'Import status not available.'));
    } else if (status.ok) {
      children.push(
        el(
          'p',
          { class: 'sheet-ok' },
          status.importedAt ? `Up to date. Last change imported ${when(status.importedAt)}.` : 'Up to date.',
        ),
      );
    } else {
      const count = status.problems.length;
      children.push(
        el(
          'p',
          { class: 'error-text' },
          el('strong', {}, `The sheet has ${count} problem${count === 1 ? '' : 's'} to fix. `),
          'Until they are fixed, the app keeps showing the last good version of the parts list',
          status.importedAt ? ` (from ${when(status.importedAt)}).` : '.',
        ),
        el('ul', { class: 'error-list sheet-problems' }, status.problems.map((p) => el('li', {}, p))),
      );
    }
    if (status?.warnings?.length) {
      children.push(
        el('p', {}, el('strong', {}, 'Worth checking:')),
        el('ul', { class: 'sheet-warnings' }, status.warnings.map((w) => el('li', {}, w))),
      );
    }
    this.sections.sheet.replaceChildren(...children);
  }

  /**
   * The monthly scan of manufacturers' websites (src/new-products.js): what
   * they sell that isn't on the line card. Showing it here clears the dot on
   * the gear icon.
   */
  renderNews(raw) {
    const children = [el('h2', { id: 'h-news' }, "New on manufacturers' sites")];
    if (!raw) {
      children.push(
        el('p', { class: 'muted' }, "No scan yet. Once a month the manufacturers' websites are checked for products that aren't on the line card."),
      );
      this.sections.news.replaceChildren(...children);
      return;
    }
    const report = stillMissing(raw, this.ctx.linecard.parts);
    const date = new Date(report.scanned);
    children.push(
      el(
        'p',
        { class: 'muted' },
        `Last scan: ${Number.isNaN(date.getTime()) ? report.scanned : date.toLocaleDateString()}. `,
        'Products on these sites that are not on the line card. To add one, add it to the Google Sheet.',
      ),
    );
    const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
    for (const m of report.manufacturers) {
      if (m.status !== 'ok') {
        children.push(
          el('details', { class: 'news-maker' }, el('summary', {}, el('span', { class: 'news-name' }, m.name), el('span', { class: 'error-text' }, ' Not checked this time')), el('p', { class: 'muted' }, m.error ?? '')),
        );
        continue;
      }
      const newParts = m.newParts.filter((p) => p.new).length;
      const newTypes = m.newTypes.filter((t) => t.new).length;
      const counts = [];
      if (m.newTypes.length) counts.push(plural(m.newTypes.length, 'product type'));
      if (m.newParts.length) counts.push(plural(m.newParts.length, 'part'));
      const fresh = newParts + newTypes;
      const summary = el(
        'summary',
        {},
        el('span', { class: 'news-name' }, m.name),
        ' ',
        counts.length ? counts.join(', ') : 'Everything is on the line card',
        fresh ? el('span', { class: 'news-badge' }, `${fresh} new`) : null,
      );
      const body = [];
      if (m.baseline && counts.length) {
        body.push(el('p', { class: 'muted' }, 'First scan of this site: these are the starting point, not marked new. Later scans mark what appears after today.'));
      }
      if (m.newTypes.length) {
        body.push(
          el('p', { class: 'settings-subhead' }, 'Product types the line card has no category for'),
          el(
            'ul',
            { class: 'news-list' },
            m.newTypes.map((t) =>
              el('li', {}, el('strong', {}, t.name), t.new ? el('span', { class: 'news-badge' }, 'New') : null, el('span', { class: 'muted' }, ` ${plural(t.count, 'product')}, e.g. ${t.examples.join(', ')}`)),
            ),
          ),
        );
      }
      if (m.newParts.length) {
        body.push(
          el('p', { class: 'settings-subhead' }, 'Parts not on the line card'),
          el(
            'ul',
            { class: 'news-list' },
            m.newParts.map((p) => {
              // Only web addresses become links (the report is data).
              const name = /^https?:\/\//.test(p.url ?? '') ? el('a', { href: p.url, target: '_blank', rel: 'noopener' }, p.mpn) : el('strong', {}, p.mpn);
              return el('li', {}, name, p.new ? el('span', { class: 'news-badge' }, 'New') : null, el('span', { class: 'muted' }, ` ${p.categoryName}${p.description ? `: ${p.description}` : ''}`));
            }),
          ),
        );
      }
      children.push(el('details', { class: 'news-maker', ...(fresh ? { open: '' } : {}) }, summary, ...body));
    }
    this.sections.news.replaceChildren(...children);
    markNewsSeen(raw);
  }

  renderStorage(estimate, persisted) {
    const lines = [];
    if (estimate) {
      lines.push(
        el('p', {}, `Used by this app: ${formatBytes(estimate.usage)}`),
        el('p', {}, `Available to this app: ${formatBytes(Math.max(estimate.quota - estimate.usage, 0))}`),
      );
    } else {
      lines.push(el('p', { class: 'muted' }, 'This browser does not report storage use.'));
    }
    const persistText = {
      true: 'On. The browser will not clear saved datasheets to free up space.',
      false:
        'Off. The browser may clear saved datasheets if the device runs low on space. ' +
        'It turns on automatically after the first download where the browser allows it ' +
        '(installing the app helps).',
      null: 'Not supported by this browser.',
    }[String(persisted)];
    lines.push(el('p', {}, el('strong', {}, 'Keep data: '), persistText));
    this.sections.storage.replaceChildren(el('h2', { id: 'h-storage' }, 'Storage'), ...lines);
  }

  renderInstall() {
    const section = this.sections.install;
    section.hidden = false;
    const children = [el('h2', { id: 'h-install' }, 'Install')];
    if (isInstalled()) {
      children.push(el('p', {}, 'Running as an installed app.'));
    } else {
      children.push(
        el('p', {}, 'Not installed. Installing gives the app its own window and keeps it working offline.'),
      );
      if (canPromptInstall()) children.push(button('Install app', () => promptInstall(), { primary: true }));
      const howTo = installInstructions();
      if (howTo) children.push(el('p', { class: 'muted' }, howTo));
      if (platform() === 'ipad') {
        children.push(
          el(
            'p',
            { class: 'error-text' },
            'Datasheets downloaded in this Safari tab will not be in the installed app. Install first, then download.',
          ),
        );
      }
    }
    section.replaceChildren(...children);
  }

  renderAbout(shellVersion) {
    const version = this.ctx.linecard.dataVersion;
    const date = new Date(version);
    let appLine;
    if (import.meta.env.DEV) appLine = 'Development build: offline mode is off (it runs in the built app only).';
    else if (shellVersion) appLine = `App version ${shellVersion}, saved for offline use.`;
    else appLine = 'App not saved for offline use yet. Reload once while online.';
    this.sections.about.replaceChildren(
      el('h2', { id: 'h-about' }, 'About'),
      el('p', {}, appLine),
      ...(IS_TEST_BUILD ? [el('p', {}, `Test build from the "${BRANCH}" branch (not what the client sees).`)] : []),
      el('p', {}, `Line card data: ${Number.isNaN(date.getTime()) ? version : date.toLocaleString()}`),
      el('p', {}, `${this.ctx.linecard.parts.length} parts in ${this.ctx.categories.size} categories`),
    );
  }

  destroy() {
    this.destroyed = true;
    downloads.removeEventListener('progress', this.onProgress);
    downloads.removeEventListener('finished', this.onFinished);
    downloads.removeEventListener('saved', this.onSaved);
    this.stopInstallWatch();
    window.removeEventListener('linecard:storage-changed', this.onStorageChanged);
    clearTimeout(this.refreshTimer);
  }
}

/** public/import-status.json, or null if it can't be read. */
async function loadSheetStatus() {
  try {
    const response = await fetch('./import-status.json', { cache: 'no-cache' });
    if (!response.ok) return null;
    const status = await response.json();
    return Array.isArray(status?.problems) ? status : null;
  } catch {
    return null; // offline before the first install, for example
  }
}

function summary(s) {
  if (s.cancelled) return 'Download cancelled';
  if (s.quotaExceeded) return 'Stopped: storage full';
  if (s.error) return 'Download stopped';
  if (s.failed.length) return 'Finished with errors';
  return 'Download complete';
}
