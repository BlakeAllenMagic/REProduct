// The core flow from CLAUDE.md: diagram -> block -> parts table -> datasheet.

import { test, expect } from '@playwright/test';

// Any uncaught error or console error fails the test, so nothing breaks silently.
test.beforeEach(async ({ page }) => {
  const problems = [];
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(`console: ${message.text()}`);
  });
  test.info().problems = problems;
});

test.afterEach(async () => {
  expect(test.info().problems, 'errors in the browser').toEqual([]);
});

/** Tap on touch devices, click elsewhere. */
async function press(page, locator) {
  if (test.info().project.use.hasTouch) await locator.tap();
  else await locator.click();
}

test('diagram shows part counts and disables empty blocks', async ({ page }) => {
  await page.goto('#/');
  const badge = (block) => page.locator(`[data-block="${block}"] .block-badge text`);
  await expect(badge('lna')).toHaveText('4');
  await expect(badge('mixer')).toHaveText('3');
  await expect(badge('rf_filter')).toHaveText('4');
  await expect(badge('tx_mixer')).toHaveText('3'); // transmit is on the same RF drawing
  // Fixture categories only map lna, mixer and the filters; every other RF block is empty.
  for (const block of ['lo_synth', 'lo_split', 'fe_switch', 'rx_limiter', 'rx_atten', 'if_amp', 'rf_converter', 'tx_pa', 'tx_isolator', 'tx_coupler']) {
    await expect(page.locator(`[data-block="${block}"]`)).toHaveClass(/is-disabled/);
    await expect(badge(block)).toHaveCount(0);
  }
});

test('RF / Digital / Power tabs: switch, open a block, come back to the same tab', async ({ page }) => {
  await page.goto('#/');
  const tab = (name) => page.getByRole('tab', { name });
  await expect(page.getByRole('tablist', { name: 'Diagram' }).getByRole('tab')).toHaveText(['RF', 'Digital', 'Power']);
  await expect(tab('RF')).toHaveAttribute('aria-selected', 'true');

  await press(page, tab('Digital'));
  await expect(page).toHaveURL(/#\/digital$/);
  await expect(tab('Digital')).toHaveAttribute('aria-selected', 'true');
  // The fixture has no digital parts: every Digital block is greyed out.
  for (const block of ['dg_converter', 'dg_dmux', 'dg_processor', 'dg_memory', 'dg_image_sensor', 'dg_fiber', 'dg_clock']) {
    await expect(page.locator(`[data-block="${block}"]`)).toHaveClass(/is-disabled/);
  }
  const box = await tab('Digital').boundingBox();
  expect(box.height).toBeGreaterThanOrEqual(44);
  await page.reload();
  await expect(tab('Digital')).toHaveAttribute('aria-selected', 'true');

  await press(page, tab('RF'));
  await press(page, page.locator('[data-block="tx_mixer"]'));
  await expect(page).toHaveURL(/#\/category\/mixer$/);
  await press(page, page.locator('#back')); // "‹ Diagram" goes to #/, which shows the last tab
  await expect(tab('RF')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('[data-block="lna"]')).toBeVisible();
});

test('old Receiver / Transmitter links and a remembered old tab open RF', async ({ page }) => {
  const tab = (name) => page.getByRole('tab', { name });
  for (const hash of ['#/receiver', '#/transmitter']) {
    await page.goto(hash);
    await expect(tab('RF')).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('[data-block="lna"]')).toBeVisible();
  }
  await page.evaluate(() => localStorage.setItem('linecard.diagram', 'transmitter'));
  await page.goto('#/');
  await expect(tab('RF')).toHaveAttribute('aria-selected', 'true');
});

test('a block with several product types: total badge, then a chooser that opens the right table', async ({ page }) => {
  // The fixture maps one type per block; here "Limiter / Bias Tee" stands for
  // Low Noise Amplifiers and Mixers, and "Switch / Diplexer" for LNAs only.
  await page.route('**/linecard.json', async (route) => {
    const card = await (await route.fetch()).json();
    for (const c of card.categories) {
      if (c.id === 'lna') c.blocks.push('rx_limiter', 'fe_switch');
      if (c.id === 'mixer') c.blocks.push('rx_limiter');
    }
    await route.fulfill({ json: card });
  });
  await page.goto('#/rf');
  const shared = page.locator('[data-block="rx_limiter"]');
  await expect(shared.locator('.block-badge text')).toHaveText('7'); // 4 LNAs + 3 mixers
  await expect(shared).toHaveAttribute('aria-label', /Limiter \/ Bias Tee: 4 Low Noise Amplifiers, 3 Mixers/);

  const chooser = page.getByRole('dialog');
  await press(page, shared);
  await expect(chooser).toBeVisible();
  await expect(chooser.locator('.block-chooser-title')).toHaveText('Limiter / Bias Tee');
  await expect(chooser.locator('.block-chooser-name')).toHaveText(['Low Noise Amplifiers', 'Mixers']);
  await expect(chooser.locator('.block-chooser-count')).toHaveText(['4', '3']);
  const option = (await chooser.locator('.block-chooser-option').first().boundingBox()).height;
  expect(option).toBeGreaterThanOrEqual(44);

  // Cancel, and Escape, close it without going anywhere.
  await press(page, chooser.getByRole('button', { name: 'Cancel' }));
  await expect(chooser).toHaveCount(0);
  await press(page, shared);
  await page.keyboard.press('Escape');
  await expect(chooser).toHaveCount(0);
  await expect(page).toHaveURL(/#\/rf$/);

  // Choosing one opens its table, and the chooser is gone.
  await press(page, shared);
  await press(page, chooser.getByRole('link', { name: /Mixers/ }));
  await expect(page).toHaveURL(/#\/category\/mixer$/);
  await expect(page.locator('.part-row')).toHaveCount(3);
  await expect(page.locator('dialog')).toHaveCount(0);

  // Only one of its types has parts: no chooser, straight to the table.
  await page.goto('#/rf');
  await press(page, page.locator('[data-block="fe_switch"]'));
  await expect(page).toHaveURL(/#\/category\/lna$/);
});

test('"By Product Type" lists every category with its count', async ({ page }) => {
  await page.goto('#/');
  const grid = page.getByRole('region', { name: 'Browse the line card' });
  await expect(page.getByRole('tab', { name: 'By Product Type' })).toHaveAttribute('aria-selected', 'true');
  await expect(grid.locator('.product-type')).toHaveCount(3);
  const filters = grid.getByRole('link', { name: 'Filters: 4 parts' });
  await expect(filters).toBeVisible();
  const box = await filters.boundingBox();
  expect(box.height).toBeGreaterThanOrEqual(44); // tap target
  await press(page, filters);
  await expect(page).toHaveURL(/#\/category\/filter$/);
  await expect(page.locator('.part-row')).toHaveCount(4);
});

test('"By Manufacturer": a manufacturer\'s product types open tables showing only its parts', async ({ page }) => {
  await page.goto('#/');
  await press(page, page.getByRole('tab', { name: 'By Manufacturer' }));
  const browse = page.getByRole('region', { name: 'Browse the line card' });
  // The sample line card: Acme RF makes parts in all three types.
  const acme = browse.locator('.product-group[data-group="Acme RF"]');
  await expect(acme.locator('.product-group-title')).toHaveText('Acme RF');
  const link = acme.getByRole('link', { name: /^Filters: \d+ parts$/ });
  const label = await link.getAttribute('aria-label');
  const count = Number(label.match(/(\d+) parts/)[1]);
  await press(page, link);
  await expect(page).toHaveURL(/#\/category\/filter\/Acme%20RF$/);
  await expect(page.locator('.part-row')).toHaveCount(count);
  for (const cell of await page.locator('.part-row td:nth-child(3)').all()) await expect(cell).toHaveText('Acme RF');
  await expect(page.locator('.table-scope')).toContainText('Acme RF only.');
  await press(page, page.getByRole('link', { name: /Show all manufacturers \(4\)/ }));
  await expect(page).toHaveURL(/#\/category\/filter$/);
  await expect(page.locator('.part-row')).toHaveCount(4);

  // The choice is remembered on this device.
  await page.goto('#/');
  await expect(page.getByRole('tab', { name: 'By Manufacturer' })).toHaveAttribute('aria-selected', 'true');
});

test('table text size: A+ / A−, remembered, rows stay tappable', async ({ page }) => {
  await page.goto('#/category/filter');
  const cell = page.locator('.part-row').first().locator('td').nth(1);
  const fontSize = async () => parseFloat(await cell.evaluate((td) => getComputedStyle(td).fontSize));
  const value = page.getByRole('button', { name: 'Reset table text size' });
  await expect(value).toHaveText('100%');
  const before = await fontSize();

  for (let i = 0; i < 2; i++) await press(page, page.getByRole('button', { name: 'Bigger table text' }));
  await expect(value).toHaveText('120%');
  await expect(page.getByRole('button', { name: 'Bigger table text' })).toBeDisabled(); // the cap
  expect(await fontSize()).toBeCloseTo(before * 1.2, 0);
  await page.reload();
  await expect(value).toHaveText('120%');

  // Smallest size: text shrinks, rows don't drop below the 44 pt tap target.
  for (let i = 0; i < 6; i++) await page.getByRole('button', { name: 'Smaller table text' }).click();
  await expect(value).toHaveText('60%');
  await expect(page.getByRole('button', { name: 'Smaller table text' })).toBeDisabled();
  const rowHeight = (await page.locator('.part-row').first().boundingBox()).height;
  expect(rowHeight).toBeGreaterThanOrEqual(44);

  await press(page, value);
  await expect(value).toHaveText('100%');
});

test('phone width: its own text scale (the bigger screens\' 60% is its 100%); rows may shrink to 32 pt, iPad keeps 44 pt', async ({ page }) => {
  const value = page.getByRole('button', { name: 'Reset table text size' });
  const cell = page.locator('.part-row').first().locator('td').nth(1);
  const fontSize = async () => parseFloat(await cell.evaluate((td) => getComputedStyle(td).fontSize));

  // Phone: 100% is 9.6 px text; 70% to 130% around it.
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto('#/category/filter');
  await expect(value).toHaveText('100%');
  expect(await fontSize()).toBeCloseTo(9.6, 0);
  const phoneRow = (await page.locator('.part-row').first().boundingBox()).height;
  expect(phoneRow).toBeGreaterThanOrEqual(32);
  expect(phoneRow).toBeLessThan(44);
  for (let i = 0; i < 3; i++) await page.getByRole('button', { name: 'Smaller table text' }).click();
  await expect(value).toHaveText('70%');
  await expect(page.getByRole('button', { name: 'Smaller table text' })).toBeDisabled();
  for (let i = 0; i < 6; i++) await page.getByRole('button', { name: 'Bigger table text' }).click();
  await expect(value).toHaveText('130%');
  await expect(page.getByRole('button', { name: 'Bigger table text' })).toBeDisabled();
  await value.click();
  await expect(value).toHaveText('100%');

  // iPad width: the same text (saved as one size) reads 60% there, rows 44 pt.
  await page.setViewportSize({ width: 820, height: 800 });
  await expect(value).toHaveText('60%');
  expect((await page.locator('.part-row').first().boundingBox()).height).toBeGreaterThanOrEqual(44);
});

test('top bar on a phone: shorter, and nothing overlaps or gets cut off', async ({ page }) => {
  const check = async (width, hash) => {
    await page.setViewportSize({ width, height: 700 });
    await page.goto(hash);
    await expect(page.locator('#title')).not.toHaveText('RF Line Card');
    await page.waitForTimeout(100); // let the fit run (one animation frame)
    const box = (sel) => page.locator(sel).boundingBox();
    const [back, title, actions] = [await box('#back'), await box('#title'), await box('.topbar-actions')];
    // No two of them overlap (side by side, or the title on its own line below).
    const apart = (a, b) =>
      a.x + a.width <= b.x + 1 || b.x + b.width <= a.x + 1 || a.y + a.height <= b.y + 1 || b.y + b.height <= a.y + 1;
    expect(apart(back, title), `${hash} @${width}: back/title`).toBe(true);
    expect(apart(title, actions), `${hash} @${width}: title/actions`).toBe(true);
    expect(apart(back, actions), `${hash} @${width}: back/actions`).toBe(true);
    const cut = await page.evaluate(() =>
      ['#title', '#back'].some((s) => {
        const e = document.querySelector(s);
        return e.scrollWidth > e.clientWidth + 1;
      }),
    );
    expect(cut, `${hash} @${width}: text cut off`).toBe(false);
    return (await box('.topbar')).height;
  };
  expect(await check(320, '#/category/lna')).toBeLessThanOrEqual(46); // 44 pt bar (+ border)
  await check(320, '#/part/acme-alm1234'); // "Email link" in the bar too
  expect(await check(1024, '#/category/lna')).toBeGreaterThanOrEqual(56); // iPad: unchanged
});

test('RF / Digital / Power tabs: 32 pt on a phone, 44 pt on an iPad', async ({ page }) => {
  const tabHeight = async (width, height) => {
    await page.setViewportSize({ width, height });
    await page.goto('#/');
    return (await page.getByRole('tab', { name: 'Digital' }).boundingBox()).height;
  };
  const phone = await tabHeight(390, 844);
  expect(phone).toBeGreaterThanOrEqual(32);
  expect(phone).toBeLessThan(44);
  expect(await tabHeight(844, 390)).toBeLessThan(44); // phone held sideways
  expect(await tabHeight(820, 1180)).toBeGreaterThanOrEqual(44);
});

test('the diagram fits the screen: no scrolling to see it all, and its blocks still open tables', async ({ page }) => {
  const fits = () =>
    page.evaluate(() => {
      const card = document.querySelector('.diagram');
      const box = card.getBoundingClientRect();
      return card.scrollWidth <= card.clientWidth + 1 && box.bottom <= window.innerHeight + 1;
    });
  // Phone (portrait), iPad landscape and portrait, and a phone held sideways.
  for (const [width, height, diagram] of [[390, 844, 'rf'], [1180, 820, 'rf'], [820, 1180, 'digital'], [844, 390, 'rf'], [844, 390, 'digital']]) {
    await page.setViewportSize({ width, height });
    await page.goto(`#/${diagram}`);
    await expect(page.locator('[data-block]').first()).toBeVisible();
    // The top bar sizes itself on the next frame and the drawing refits after it: wait for that.
    await expect.poll(fits, { message: `${diagram} at ${width} x ${height}` }).toBe(true);
  }
  // Small on a phone, but a tap still opens the table (pinch to enlarge first if needed).
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('#/rf');
  await page.locator('[data-block="mixer"]').click();
  await expect(page).toHaveURL(/#\/category\/mixer$/);
});

test('a part page lists its specs, with or without a datasheet', async ({ page }) => {
  // No datasheet file: the specs show under the message.
  await page.goto('#/part/kestrel-kln4020');
  await expect(page.getByRole('heading', { name: 'Specs' })).toBeVisible();
  await expect(page.locator('.spec-list')).toContainText('NF (dB)');
  await expect(page.locator('.spec-list')).toContainText('Kestrel Semiconductor');

  // Datasheet open: the Specs button shows and hides the list above the PDF.
  await page.goto('#/part/acme-alm1234');
  await press(page, page.getByRole('button', { name: 'Download now' }));
  await expect(page.locator('.viewer-label').first()).toHaveText('1 / 7');
  const panel = page.locator('.viewer-specs');
  await expect(panel).toBeHidden();
  await press(page, page.getByRole('button', { name: 'Specs', exact: true }));
  await expect(panel).toBeVisible();
  await expect(panel).toContainText('NF (dB)');
  await press(page, page.getByRole('button', { name: 'Specs', exact: true }));
  await expect(panel).toBeHidden();
});

test('table filters: choices, at most, covers, kept after opening a part, clear all', async ({ page }) => {
  await page.goto('#/category/filter');
  const count = page.locator('.table-count');
  const rows = page.locator('.part-row:visible');
  await expect(count).toHaveText('4 parts');
  await press(page, page.getByRole('button', { name: 'Filter', exact: true }));
  const panel = page.getByRole('region', { name: 'Filters' });
  await expect(panel).toBeVisible();

  await press(page, panel.getByRole('button', { name: 'bandpass' }));
  await expect(count).toHaveText('2 of 4 parts');
  await panel.getByLabel('IL (dB), at most').fill('1');
  await expect(count).toHaveText('1 of 4 parts');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('KSF-1575');
  await expect(page.getByRole('button', { name: 'Filter (2)' })).toBeVisible();

  // Opening a part and coming back keeps the filters (and the open panel).
  await press(page, rows.first().locator('td').first());
  await expect(page).toHaveURL(/#\/part\//);
  await press(page, page.locator('#back'));
  await expect(count).toHaveText('1 of 4 parts');
  await expect(panel.getByLabel('IL (dB), at most')).toHaveValue('1');

  await press(page, panel.getByRole('button', { name: 'Clear all' }));
  await expect(count).toHaveText('4 parts');
  await panel.getByLabel('Pass covers (GHz)').fill('5');
  await expect(count).toHaveText('2 of 4 parts'); // AFH-1000 (1 to 8) and NFL-6000 (0 to 6)
  await panel.getByLabel('Pass covers (GHz)').fill('50');
  await expect(page.getByText('No parts match these filters.')).toBeVisible();
});

test('phone: each filter row stays on one line', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await page.goto('#/category/filter');
  await page.getByRole('button', { name: 'Filter', exact: true }).click();
  const panel = page.getByRole('region', { name: 'Filters' });
  for (const [first, second] of [
    ['IL (dB), at least', 'IL (dB), at most'],
    ['Pass covers (GHz)', 'Pass covers, up to (GHz, optional)'],
  ]) {
    const a = await panel.getByLabel(first, { exact: true }).boundingBox();
    const b = await panel.getByLabel(second, { exact: true }).boundingBox();
    expect(Math.abs(a.y - b.y), `${first} / ${second} on one line`).toBeLessThan(2);
    expect(b.x + b.width).toBeLessThanOrEqual(360);
    expect(b.width).toBeGreaterThanOrEqual(56); // still easy to tap and type in
  }
});

test('home screen shows the logo in the top bar; other screens show their title', async ({ page }) => {
  await page.goto('#/');
  const logo = page.locator('#title img.topbar-logo');
  await expect(logo).toBeVisible();
  expect(await logo.evaluate((img) => img.complete && img.naturalWidth > 0)).toBe(true);
  const box = await logo.boundingBox();
  expect(box.height).toBeLessThanOrEqual(40);
  await expect(page.locator('#title')).toHaveText('Line Card'); // the logo stands in for "G2CMI"
  await expect(page.getByRole('heading', { level: 1 })).toHaveAccessibleName('G2CMI Line Card');
  await expect(page).toHaveTitle('G2CMI Line Card');
  await page.goto('#/category/filter');
  await expect(page.locator('#title')).toHaveText('Filters');
  await expect(page.locator('#title img')).toHaveCount(0);
});

test('By Product Type: chips filter the grid by group, and the choice is remembered', async ({ page }) => {
  // The sample line card has no groups; add two for this test.
  await page.route('**/linecard.json', async (route) => {
    const card = await (await route.fetch()).json();
    card.groups = ['RF', 'Power'];
    for (const c of card.categories) c.group = c.id === 'filter' ? 'Power' : 'RF';
    await route.fulfill({ json: card });
  });
  await page.goto('#/rf');
  const chip = (name) => page.locator('.product-group-filter').getByRole('button', { name, exact: true });
  const type = (name) => page.locator('.product-type-grid').getByRole('link', { name: new RegExp(name) });
  await expect(chip('All')).toHaveAttribute('aria-pressed', 'true');
  await expect(type('Filters')).toBeVisible();
  // A to Z within each group.
  for (const list of await page.locator('.product-type-grid').all()) {
    const names = await list.locator('.product-type-name').allTextContents();
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true })));
  }
  await expect(type('Mixers')).toBeVisible();

  await press(page, chip('Power'));
  await expect(chip('Power')).toHaveAttribute('aria-pressed', 'true');
  await expect(type('Filters')).toBeVisible();
  await expect(type('Mixers')).toBeHidden();

  await page.reload();
  await expect(chip('Power')).toHaveAttribute('aria-pressed', 'true'); // remembered on this device
  await expect(type('Mixers')).toBeHidden();
  await press(page, chip('All'));
  await expect(type('Mixers')).toBeVisible();
});

test('Power tab: its own diagram; blocks without parts are greyed out', async ({ page }) => {
  await page.goto('#/');
  await press(page, page.getByRole('tab', { name: 'Power' }));
  await expect(page).toHaveURL(/#\/power$/);
  await expect(page.getByRole('tab', { name: 'Power' })).toHaveAttribute('aria-selected', 'true');
  for (const block of ['pw_ssr', 'pw_load_switch', 'pw_dcdc', 'pw_ldo', 'pw_temp', 'pw_opto', 'pw_gate_driver', 'pw_fet']) {
    // The fixture line card has no power parts, so every block is disabled.
    await expect(page.locator(`[data-block="${block}"]`)).toHaveClass(/is-disabled/);
  }
  await expect(page.locator('[data-block="lna"]')).toHaveCount(0);
});

test('phone, crowded bar (Email link + Send datasheet): the part number gets its own readable line', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await page.goto('#/settings');
  await page.getByRole('button', { name: 'Download all' }).click();
  await expect(page.locator('.big-stat')).toContainText('5 of 5');
  await page.goto('#/part/acme-alm1234');
  await expect(page.getByRole('button', { name: 'Email link' })).toBeVisible();
  await expect(page.locator('.viewer-label').first()).toHaveText('1 / 7');
  // Test browsers can't share files, so "Send datasheet" stays hidden here;
  // a same-size stand-in crowds the bar the way it does on a phone. And a
  // long part number, like Micropac's IPC01-280VAC5A-ST.
  await page.evaluate(() => {
    const send = document.createElement('button');
    send.className = 'btn btn-primary';
    send.textContent = 'Send datasheet';
    document.querySelector('#actions').append(send);
    document.querySelector('#title').textContent = 'IPC01-280VAC5A-ST';
  });
  await expect(page.locator('.topbar')).toHaveClass(/topbar-wrap/);
  const title = await page.locator('#title').boundingBox();
  expect(title.width).toBeGreaterThan(150); // not squeezed letter by letter
  expect(title.height).toBeLessThan(30); // one line
  const actions = await page.locator('.topbar-actions').boundingBox();
  expect(title.y).toBeGreaterThanOrEqual(actions.y + actions.height - 1); // below the buttons
  // The PDF viewer fits under the taller bar. (Safari in a browser tab shows
  // an "Install for offline use" hint above it; the installed app doesn't.)
  await page.evaluate(() => document.querySelector('.install-hint')?.remove());
  const bar = await page.locator('.topbar').boundingBox();
  const viewer = await page.locator('.viewer').boundingBox();
  expect(Math.round(viewer.y + viewer.height)).toBeLessThanOrEqual(780 + 1);
  expect(viewer.y).toBeGreaterThanOrEqual(bar.y + bar.height - 1);
  // Phone toolbar: one row (Specs, page arrows, Fit); pinching replaces - / % / +.
  await expect(page.getByRole('button', { name: 'Zoom in' })).toBeHidden();
  await expect(page.locator('.viewer-info')).toBeHidden();
  await expect(page.getByRole('button', { name: 'Fit page width' })).toBeVisible();
  const toolbar = await page.locator('.viewer-toolbar').boundingBox();
  expect(toolbar.height).toBeLessThan(70);
  // And the fitting code stays quiet once done (it used to rerun every frame).
  const changes = await page.evaluate(
    () =>
      new Promise((done) => {
        let count = 0;
        const watcher = new MutationObserver((m) => (count += m.length));
        watcher.observe(document.querySelector('.topbar'), { attributes: true, subtree: true });
        setTimeout(() => {
          watcher.disconnect();
          done(count);
        }, 1000);
      }),
  );
  expect(changes).toBeLessThan(5);
});

test('pinching the diagram zooms the drawing in its card; the page and top bar stay put', async ({ page, browserName, context }) => {
  test.skip(browserName !== 'chromium', 'multi-touch simulation is Chromium-only');
  await page.setViewportSize({ width: 820, height: 1180 });
  await page.goto('#/rf');
  const svg = page.locator('.diagram-svg');
  const reset = page.getByRole('button', { name: 'Reset zoom' });
  await expect(reset).toBeHidden();
  const before = (await svg.boundingBox()).width;
  const card = await page.locator('.diagram').boundingBox();
  const cx = card.x + card.width / 2;
  const y = card.y + card.height / 2;
  const cdp = await context.newCDPSession(page);
  const touch = (type, points) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, py], id) => ({ x, y: py, id })) });
  await touch('touchStart', [[cx - 50, y], [cx + 50, y]]);
  for (let d = 60; d <= 100; d += 10) await touch('touchMove', [[cx - d, y], [cx + d, y]]);
  await touch('touchEnd', []);
  await expect(reset).toBeVisible();
  const after = (await svg.boundingBox()).width;
  expect(after / before).toBeGreaterThan(1.8); // fingers went from 100 px to 200 px apart
  expect(await page.evaluate(() => window.visualViewport.scale)).toBe(1); // the page didn't zoom
  expect(Math.round((await page.locator('.topbar').boundingBox()).y)).toBe(0);
  // The card kept its height and scrolls instead; the point between the fingers stayed put.
  expect(Math.round((await page.locator('.diagram').boundingBox()).height)).toBe(Math.round(card.height));
  expect(await page.locator('.diagram').evaluate((el) => el.scrollLeft)).toBeGreaterThan(100);

  await reset.click();
  await expect(reset).toBeHidden();
  expect(Math.round((await svg.boundingBox()).width)).toBe(Math.round(before));

  // Blocks still open their tables after zooming.
  await touch('touchStart', [[cx - 50, y], [cx + 50, y]]);
  await touch('touchMove', [[cx - 70, y], [cx + 70, y]]);
  await touch('touchEnd', []);
  await page.locator('[data-block="lna"]').scrollIntoViewIfNeeded();
  await press(page, page.locator('[data-block="lna"]'));
  await expect(page).toHaveURL(/#\/category\/lna$/);
});

test('pinching a table does nothing: A− / A+ are the only way to resize it', async ({ page, browserName, context }) => {
  test.skip(browserName !== 'chromium', 'multi-touch simulation is Chromium-only');
  await page.setViewportSize({ width: 820, height: 1180 });
  await page.goto('#/category/filter');
  const value = page.getByRole('button', { name: 'Reset table text size' });
  await expect(value).toHaveText('100%');
  const box = await page.locator('.table-scroll').boundingBox();
  const y = box.y + 80;
  const cx = box.x + box.width / 2;
  const cdp = await context.newCDPSession(page);
  const touch = (type, points) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, py], id) => ({ x, y: py, id })) });
  await touch('touchStart', [[cx - 50, y], [cx + 50, y]]);
  for (let d = 60; d <= 100; d += 10) await touch('touchMove', [[cx - d, y], [cx + d, y]]);
  await touch('touchEnd', []);
  await page.waitForTimeout(200);
  await expect(value).toHaveText('100%'); // the table text didn't change
  expect(await page.evaluate(() => window.visualViewport.scale)).toBe(1); // and the page didn't zoom
  await page.getByRole('button', { name: 'Bigger table text' }).click();
  await expect(value).toHaveText('110%');
});

test('table: count, Filter, A− / A+ and the header row stay at the top, the download button at the bottom', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 320 }); // short, so the table scrolls
  await page.goto('#/category/filter');
  await expect(page.locator('.part-row').first()).toBeVisible();
  // Biggest phone text, so the short sample table is taller than the screen.
  for (let i = 0; i < 3; i++) await page.getByRole('button', { name: 'Bigger table text' }).click();
  await expect(page.getByRole('button', { name: 'Reset table text size' })).toHaveText('130%');
  // Under the top bar and the banners (Safari's install hint), not hidden behind them.
  const belowBars = () =>
    page.evaluate(() => {
      const t = document.querySelector('.table-toolbar').getBoundingClientRect().top;
      const bars = Math.max(
        document.querySelector('.topbar').getBoundingClientRect().bottom,
        document.querySelector('#banners').getBoundingClientRect().bottom,
      );
      return t >= bars - 1;
    });
  expect(await belowBars()).toBe(true);
  const scroller = page.locator('.table-scroll');
  const headerOffset = () =>
    page.evaluate(() => {
      const box = document.querySelector('.table-scroll').getBoundingClientRect().top;
      return Math.round(document.querySelector('.parts-table thead th').getBoundingClientRect().top - box);
    });
  expect(await headerOffset()).toBeLessThanOrEqual(1);
  await scroller.evaluate((el) => el.scrollTo(0, el.scrollHeight));
  await page.waitForTimeout(100);
  expect(await scroller.evaluate((el) => el.scrollTop)).toBeGreaterThan(50);
  expect(await page.evaluate(() => window.scrollY)).toBe(0); // the page itself didn't move
  expect(await headerOffset()).toBeLessThanOrEqual(1); // header row still at the top of the table
  await expect(page.locator('.parts-table thead th').first()).toBeInViewport();
  expect(await belowBars()).toBe(true);
  await expect(page.getByRole('button', { name: 'Filter', exact: true })).toBeInViewport();
  await expect(page.getByRole('button', { name: 'Bigger table text' })).toBeInViewport();
  const download = page.locator('.table-footer .btn');
  await expect(download).toBeInViewport();
  const footer = await page.locator('.table-footer').boundingBox();
  expect(Math.round(footer.y + footer.height)).toBeLessThanOrEqual(320 + 1);
});

test('table: the header row stays put on an iPad too, and a short table keeps the button at the bottom', async ({ page }) => {
  await page.setViewportSize({ width: 820, height: 1180 });
  await page.goto('#/category/filter');
  await expect(page.locator('.part-row').first()).toBeVisible();
  const footer = await page.locator('.table-footer').boundingBox();
  expect(Math.round(footer.y + footer.height)).toBeGreaterThanOrEqual(1180 - 1);
  expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThanOrEqual(1180 + 1);
});

/** The movable column headings' texts, in order. */
const headings = (page) => page.locator('.parts-table thead th[data-col]').allTextContents();

test('columns: drag a heading to a new place; it stays there; Reset columns puts it back', async ({ page }) => {
  await page.setViewportSize({ width: 1180, height: 820 });
  await page.goto('#/category/filter');
  await expect(page.locator('.part-row').first()).toBeVisible();
  const before = await headings(page);
  const moving = before[2];
  // The first row's cell under the third movable heading, to check the cells move too.
  const cellText = (i) => page.locator('.part-row').first().locator('td').nth(1 + i).textContent(); // td 0 is Datasheet
  const movingCell = await cellText(2);

  // Drag the third movable heading onto the first one (mouse: press, move, release).
  const from = await page.locator('.parts-table thead th[data-col]').nth(2).boundingBox();
  const to = await page.locator('.parts-table thead th[data-col]').nth(0).boundingBox();
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  for (let i = 1; i <= 8; i++) await page.mouse.move(from.x + from.width / 2 + ((to.x + 4 - from.x - from.width / 2) * i) / 8, from.y + from.height / 2);
  await expect(page.locator('.col-drop-marker')).toBeVisible();
  await page.mouse.up();

  const after = await headings(page);
  expect(after[0]).toBe(moving);
  expect(after.slice().sort()).toEqual(before.slice().sort()); // nothing lost
  expect(await cellText(0)).toBe(movingCell); // the cells moved with the heading
  await expect(page.locator('.col-drag-ghost')).toHaveCount(0);
  const reset = page.getByRole('button', { name: 'Reset columns' });
  await expect(reset).toBeVisible();

  // Kept on this device.
  await page.reload();
  await expect(page.locator('.part-row').first()).toBeVisible();
  expect(await headings(page)).toEqual(after);

  // Reset columns: back to the default, and the button goes away.
  await press(page, page.getByRole('button', { name: 'Reset columns' }));
  expect(await headings(page)).toEqual(before);
  await expect(page.getByRole('button', { name: 'Reset columns' })).toBeHidden();
});

test('columns: on touch, press and hold a heading to drag it; a quick swipe only scrolls', async ({ page, browserName, context }) => {
  test.skip(browserName !== 'chromium', 'touch simulation is Chromium-only');
  await page.setViewportSize({ width: 820, height: 1180 });
  await page.goto('#/category/filter');
  await expect(page.locator('.part-row').first()).toBeVisible();
  const before = await headings(page);
  const cdp = await context.newCDPSession(page);
  const touch = (type, points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
  const from = await page.locator('.parts-table thead th[data-col]').nth(1).boundingBox();
  const to = await page.locator('.parts-table thead th[data-col]').nth(0).boundingBox();
  const y = from.y + from.height / 2;

  // A quick swipe (no hold): not a drag.
  await touch('touchStart', [[from.x + from.width / 2, y]]);
  for (let i = 1; i <= 5; i++) await touch('touchMove', [[from.x + from.width / 2 - i * 20, y]]);
  await touch('touchEnd', []);
  expect(await headings(page)).toEqual(before);
  await page.waitForTimeout(1200); // let the swipe's momentum scroll finish (a scroll in progress keeps the finger)
  await page.locator('.table-scroll').evaluate((e) => (e.scrollLeft = 0)); // the swipe scrolled it: back to the start

  // Press and hold, then drag onto the first heading.
  await touch('touchStart', [[from.x + from.width / 2, y]]);
  await page.waitForTimeout(500);
  await expect(page.locator('.col-drag-ghost')).toBeVisible(); // lifted
  const steps = 8;
  for (let i = 1; i <= steps; i++) await touch('touchMove', [[from.x + from.width / 2 + ((to.x + 4 - from.x - from.width / 2) * i) / steps, y]]);
  await touch('touchEnd', []);
  const after = await headings(page);
  expect(after[0]).toBe(before[1]);
  expect(after[1]).toBe(before[0]);
});

test('Settings: Reset all column orders', async ({ page }) => {
  await page.goto('#/category/filter');
  await expect(page.locator('.part-row').first()).toBeVisible();
  const before = await headings(page);
  await page.evaluate((keys) => localStorage.setItem('linecard.columns', JSON.stringify({ filter: keys })),
    await page.locator('.parts-table thead th[data-col]').evaluateAll((ths) => ths.map((t) => t.dataset.col).reverse()));
  await page.goto('#/settings');
  const resetAll = page.getByRole('button', { name: 'Reset all column orders' });
  await expect(resetAll).toBeEnabled();
  await press(page, resetAll);
  await expect(resetAll).toBeDisabled();
  await page.goto('#/category/filter');
  await expect(page.locator('.part-row').first()).toBeVisible();
  expect(await headings(page)).toEqual(before);
});

test('full-screen table: hides the top bar, toolbar and footer for more rows; the corner button brings them back', async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 }); // a phone held sideways
  await page.goto('#/category/filter');
  await expect(page.locator('.part-row').first()).toBeVisible();
  const tableTop = () => page.locator('.table-scroll').evaluate((e) => e.getBoundingClientRect().top);
  const before = await tableTop();
  await press(page, page.getByRole('button', { name: 'Full-screen table' }));
  await expect(page.locator('.topbar')).toBeHidden();
  await expect(page.locator('.table-footer')).toBeHidden();
  await expect(page.getByRole('button', { name: 'Filter', exact: true })).toBeHidden();
  await expect(page.locator('.parts-table thead th').first()).toBeVisible(); // the header row stays
  expect(await tableTop()).toBeLessThan(before - 100); // the table starts near the top of the screen

  await press(page, page.getByRole('button', { name: 'Exit full screen' }));
  await expect(page.locator('.topbar')).toBeVisible();
  await expect(page.locator('.table-footer')).toBeVisible();

  // Leaving the table always turns it off: no other screen opens without its top bar.
  await press(page, page.getByRole('button', { name: 'Full-screen table' }));
  await page.locator('.part-row').first().click();
  await expect(page).toHaveURL(/#\/part\//);
  await expect(page.locator('.topbar')).toBeVisible();
});

/** The angle (degrees) an element is drawn turned by, from its computed transform. */
const turnedBy = (locator) =>
  locator.evaluate((e) => {
    const m = new DOMMatrix(getComputedStyle(e).transform);
    return Math.round((Math.atan2(m.b, m.a) * 180) / Math.PI);
  });

test('full-screen diagram: only the drawing, blocks still open, the corner button brings the rest back', async ({ page }) => {
  await page.setViewportSize({ width: 1180, height: 820 });
  await page.goto('#/');
  await press(page, page.getByRole('button', { name: 'Full-screen diagram' }));
  await expect(page.locator('.topbar')).toBeHidden();
  await expect(page.locator('.diagram-tabs').first()).toBeHidden();
  await expect(page.locator('.product-types')).toBeHidden();
  const svg = await page.locator('.diagram-svg').boundingBox();
  expect(svg.width).toBeGreaterThan(1000); // fills the screen's width
  expect(await turnedBy(page.locator('.diagram-frame'))).toBe(0); // landscape screen, setting off: not turned
  await press(page, page.getByRole('button', { name: 'Exit full screen' }));
  await expect(page.locator('.topbar')).toBeVisible();
  await expect(page.locator('.product-types')).toBeVisible();

  // Leaving the diagram (opening a block) always turns full screen off.
  await press(page, page.getByRole('button', { name: 'Full-screen diagram' }));
  await press(page, page.locator('[data-block="lna"]'));
  await expect(page).toHaveURL(/#\/category\/lna/);
  await expect(page.locator('.topbar')).toBeVisible();
});

test('full-screen diagram on an upright screen: bigger than the screen, scrolls left and right', async ({ page }) => {
  await page.setViewportSize({ width: 768, height: 1024 }); // an upright iPad, Force landscape off
  await page.goto('#/rf');
  const normal = await page.locator('.diagram-svg').boundingBox();
  await press(page, page.getByRole('button', { name: 'Full-screen diagram' }));
  const card = page.locator('.diagram');
  const svg = await page.locator('.diagram-svg').boundingBox();
  expect(svg.width).toBeGreaterThan(normal.width * 2); // much bigger than the normal fit
  expect(svg.height).toBeLessThan(1024); // still fits the screen's height
  const sizes = await card.evaluate((e) => ({ scroll: e.scrollWidth, client: e.clientWidth, scrollH: e.scrollHeight, clientH: e.clientHeight }));
  expect(sizes.scroll).toBeGreaterThan(sizes.client * 1.5); // scrolls left and right
  expect(sizes.scrollH).toBeLessThanOrEqual(sizes.clientH + 1); // but not up and down
  await card.evaluate((e) => (e.scrollLeft = e.scrollWidth)); // scroll to the right end...
  await press(page, page.locator('[data-block="tx_mixer"]')); // ...and a block there still opens
  await expect(page).toHaveURL(/#\/category\/mixer/);
});

test('force landscape: full screen turns the diagram and tables sideways on an upright screen only', async ({ page }) => {
  await page.setViewportSize({ width: 768, height: 1024 }); // an upright iPad
  await page.goto('#/settings');
  const force = page.getByRole('button', { name: 'Force landscape' });
  await press(page, force);
  await expect(force).toHaveAttribute('aria-pressed', 'true');

  // Diagram: turned 90° (top toward the right edge) and covering the screen.
  await page.goto('#/');
  await press(page, page.getByRole('button', { name: 'Full-screen diagram' }));
  const frame = page.locator('.diagram-frame');
  expect(await turnedBy(frame)).toBe(90);
  const box = await frame.boundingBox();
  expect(Math.round(box.x)).toBe(0);
  expect(Math.round(box.y)).toBe(0);
  expect(Math.round(box.width)).toBe(768);
  expect(Math.round(box.height)).toBe(1024);
  const svg = await page.locator('.diagram-svg').boundingBox();
  expect(svg.height).toBeGreaterThan(900); // the drawing runs along the long side
  await press(page, page.locator('[data-block="lna"]')); // taps still land on the right block
  await expect(page).toHaveURL(/#\/category\/lna/);

  // Table: turned too; the header row runs down the right edge.
  await page.goto('#/category/filter');
  await expect(page.locator('.part-row').first()).toBeVisible();
  await press(page, page.getByRole('button', { name: 'Full-screen table' }));
  const view = page.locator('.view');
  expect(await turnedBy(view)).toBe(90);
  const header = await page.locator('.parts-table thead th').first().boundingBox();
  expect(header.x).toBeGreaterThan(600);
  await press(page, page.getByRole('button', { name: 'Exit full screen' }));
  expect(await turnedBy(view)).toBe(0);
  await expect(page.locator('.topbar')).toBeVisible();

  // A screen that's already landscape isn't turned.
  await page.setViewportSize({ width: 1024, height: 768 });
  await press(page, page.getByRole('button', { name: 'Full-screen table' }));
  expect(await turnedBy(view)).toBe(0);

  // Back to "Follow the device": an upright screen stays upright.
  await page.goto('#/settings');
  await press(page, page.getByRole('button', { name: 'Follow the device' }));
  await page.setViewportSize({ width: 768, height: 1024 });
  await page.goto('#/category/filter');
  await press(page, page.getByRole('button', { name: 'Full-screen table' }));
  expect(await turnedBy(view)).toBe(0);
});

test('force landscape: pinching the turned diagram zooms it around the fingers', async ({ page, browserName, context }) => {
  test.skip(browserName !== 'chromium', 'multi-touch simulation is Chromium-only');
  await page.setViewportSize({ width: 768, height: 1024 });
  await page.addInitScript(() => localStorage.setItem('linecard.forceLandscape', '1'));
  await page.goto('#/');
  await press(page, page.getByRole('button', { name: 'Full-screen diagram' }));
  const lna = page.locator('[data-block="lna"]');
  const before = await lna.boundingBox();
  const cx = before.x + before.width / 2, cy = before.y + before.height / 2;
  const cdp = await context.newCDPSession(page);
  const touch = (type, points) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
  // Fingers spread along the screen's vertical, the turned drawing's horizontal.
  await touch('touchStart', [[cx, cy - 40], [cx, cy + 40]]);
  for (let d = 50; d <= 110; d += 10) await touch('touchMove', [[cx, cy - d], [cx, cy + d]]);
  await touch('touchEnd', []);
  await expect(page.getByRole('button', { name: 'Reset zoom' })).toBeVisible();
  const after = await lna.boundingBox();
  expect(after.height).toBeGreaterThan(before.height * 1.5); // bigger
  // ...and still under the fingers (within a block's size).
  expect(Math.abs(after.x + after.width / 2 - cx)).toBeLessThan(before.width);
  expect(Math.abs(after.y + after.height / 2 - cy)).toBeLessThan(before.height);
});

test('page zoomed in from the diagram: pinches on a table zoom the page, not the table', async ({ page, browserName, context }) => {
  test.skip(browserName !== 'chromium', 'page zoom and multi-touch simulation are Chromium-only');
  await page.setViewportSize({ width: 820, height: 1180 });
  await page.goto('#/');
  const cdp = await context.newCDPSession(page);
  await cdp.send('Emulation.setPageScaleFactor', { pageScaleFactor: 2 }); // like pinching the diagram
  await page.goto('#/category/filter');
  const scroller = page.locator('.table-scroll');
  await expect(scroller).toHaveClass(/page-zoomed/);
  const value = page.getByRole('button', { name: 'Reset table text size' });

  const box = await scroller.boundingBox();
  const y = box.y + 40;
  const cx = box.x + box.width / 2;
  const touch = (type, points) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, py], id) => ({ x, y: py, id })) });
  await touch('touchStart', [[cx - 50, y], [cx + 50, y]]);
  for (let d = 60; d <= 75; d += 5) await touch('touchMove', [[cx - d, y], [cx + d, y]]);
  await touch('touchEnd', []);
  await expect(value).toHaveText('100%'); // the table text didn't change

  // Back at normal page zoom, pinches resize the table again.
  await cdp.send('Emulation.setPageScaleFactor', { pageScaleFactor: 1 });
  await expect(scroller).not.toHaveClass(/page-zoomed/);
});

test('full tap flow: block, table, datasheet, and back', async ({ page }) => {
  await page.goto('#/');

  await press(page, page.locator('[data-block="lna"]'));
  await expect(page).toHaveURL(/#\/category\/lna$/);
  await expect(page.locator('#title')).toHaveText('Low Noise Amplifiers');
  await expect(page.locator('.part-row')).toHaveCount(4);
  await expect(page.locator('.parts-table thead')).toContainText('NF (dB)');

  await press(page, page.locator('.part-row', { hasText: 'ALM-1234' }).locator('td').first());
  await expect(page).toHaveURL(/#\/part\/acme-alm1234$/);
  await expect(page.locator('#title')).toHaveText('ALM-1234');

  // Fresh browser: nothing saved yet, so download it from the viewer.
  await expect(page.getByRole('heading', { name: 'Not downloaded' })).toBeVisible();
  await press(page, page.getByRole('button', { name: 'Download now' }));

  // The PDF loads and the first page is drawn.
  const pageLabel = page.locator('.viewer-label').first();
  const zoomLabel = page.locator('.viewer-label').nth(1);
  await expect(pageLabel).toHaveText('1 / 7');
  await expect(page.locator('.pdf-page[data-page="1"] canvas')).toHaveCount(1);
  expect(await canvasHasInk(page, 1)).toBe(true);

  // Page navigation.
  await press(page, page.getByRole('button', { name: 'Next page' }));
  await expect(pageLabel).toHaveText('2 / 7');
  await press(page, page.getByRole('button', { name: 'Previous page' }));
  await expect(pageLabel).toHaveText('1 / 7');

  // Zoom buttons.
  await press(page, page.getByRole('button', { name: 'Zoom in' }));
  await expect(zoomLabel).toHaveText('125%');
  await press(page, page.getByRole('button', { name: 'Fit page width' }));
  await expect(zoomLabel).toHaveText('100%');

  // Back to the table, then the diagram.
  await press(page, page.locator('#back'));
  await expect(page).toHaveURL(/#\/category\/lna$/);
  await press(page, page.locator('#back'));
  await expect(page).toHaveURL(/#\/$/);
});

test('only pages near the screen keep a canvas', async ({ page }) => {
  await downloadAll(page);
  await page.goto('#/part/acme-alm1234');
  await expect(page.locator('.viewer-label').first()).toHaveText('1 / 7');
  for (let i = 0; i < 6; i++) await page.getByRole('button', { name: 'Next page' }).click();
  await expect(page.locator('.viewer-label').first()).toHaveText('7 / 7');
  await expect(page.locator('.pdf-page[data-page="7"] canvas')).toHaveCount(1);
  await expect(page.locator('.pdf-page[data-page="1"] canvas')).toHaveCount(0);
});

test('a part without a datasheet file says so and links to the maker', async ({ page }) => {
  await page.goto('#/part/kestrel-kln4020');
  await expect(page.getByRole('heading', { name: 'No datasheet in the app' })).toBeVisible();
  await expect(page.getByRole('link', { name: /Kestrel Semiconductor website/ })).toHaveAttribute(
    'href',
    'https://kestrel.example/pdf/KLN-4020.pdf',
  );
});

test('the website link prefers the product page when there is one', async ({ page }) => {
  await page.goto('#/part/acme-alm2280'); // fixture part: product page, no datasheet file
  await expect(page.getByRole('heading', { name: 'No datasheet in the app' })).toBeVisible();
  await expect(page.getByRole('link', { name: /Acme RF website/ })).toHaveAttribute(
    'href',
    'https://manufacturer.example/products/alm-2280',
  );
});

test('unknown links show a clear message', async ({ page }) => {
  await page.goto('#/category/nope');
  await expect(page.getByRole('heading', { name: 'Category not found' })).toBeVisible();
  await page.goto('#/part/nope');
  await expect(page.getByRole('heading', { name: 'Part not found' })).toBeVisible();
});

test('two-finger pinch zooms the datasheet', async ({ page, browserName, context }) => {
  // Synthetic multi-touch needs Chrome's DevTools protocol. Safari's own
  // pinch events can only be tested on a real Apple device.
  test.skip(browserName !== 'chromium', 'multi-touch simulation is Chromium-only');
  await page.setViewportSize({ width: 820, height: 1180 });
  await downloadAll(page);
  await page.goto('#/part/acme-amx0750');
  const zoomLabel = page.locator('.viewer-label').nth(1);
  await expect(zoomLabel).toHaveText('100%');

  const cdp = await context.newCDPSession(page);
  const touch = (type, points) =>
    cdp.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: points.map(([x, y], id) => ({ x, y, id })),
    });
  await touch('touchStart', [
    [350, 600],
    [470, 600],
  ]);
  for (let d = 70; d <= 150; d += 10) {
    await touch('touchMove', [
      [410 - d, 600],
      [410 + d, 600],
    ]);
  }
  await touch('touchEnd', []);
  await expect(zoomLabel).toHaveText('250%'); // fingers went from 120 px to 300 px apart
});

test('intro: the animated logo shows when the app opens, then leaves on its own or on a tap', async ({ page }) => {
  // Automated tests normally skip the intro; this one asks for it.
  await page.addInitScript(() => localStorage.setItem('linecard.intro', 'show'));
  await page.goto('#/rf');
  const intro = page.locator('#intro');
  await expect(intro.locator('svg.intro-logo')).toBeVisible();
  for (const part of ['lg-frame', 'lg-dish', 'lg-two', 'lg-wave-outer', 'lg-m', 'lg-i']) {
    await expect(intro.locator(`.${part}`)).toHaveCount(1);
  }
  await expect(intro).toHaveCount(0, { timeout: 5000 }); // gone after about 2.9 s
  await press(page, page.locator('[data-block="lna"]')); // and the app underneath works
  await expect(page).toHaveURL(/#\/category\/lna$/);

  // A tap skips it.
  await page.goto('#/rf');
  await page.reload();
  await expect(intro.locator('svg.intro-logo')).toBeVisible();
  await intro.click();
  await expect(intro).toHaveCount(0, { timeout: 1000 });
});
test('intro: a late start still plays to the end (the 5 s safety net is cancelled)', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('linecard.intro', 'show'));
  await page.goto('#/');
  const intro = page.locator('#intro');
  await expect(intro.locator('svg.intro-logo')).toBeVisible();
  // Once the code runs, only the code removes the intro.
  expect(await intro.evaluate((el) => getComputedStyle(el).animationName)).toBe('none');
  await expect(intro).toHaveCount(0, { timeout: 5000 });
});


test('part page: key specs as chips above the datasheet; "All specs" opens the full list', async ({ page }) => {
  await page.goto('#/settings');
  await page.getByRole('button', { name: 'Download all' }).click();
  await expect(page.locator('.big-stat')).toContainText('5 of 5');
  await page.goto('#/part/acme-alm1234');
  const strip = page.locator('.key-specs');
  await expect(strip).toBeVisible();
  await expect(strip.locator('.key-spec').first()).toContainText('GHz'); // a frequency range first
  await expect(page.locator('.viewer-specs')).toBeHidden();
  await press(page, strip.getByRole('button', { name: 'All specs' }));
  await expect(page.locator('.viewer-specs')).toBeVisible();

  // A part with no datasheet in the app shows the strip too.
  await page.goto('#/part/kestrel-kln4020');
  await expect(page.getByRole('heading', { name: 'No datasheet in the app' })).toBeVisible();
  await expect(page.locator('.key-specs .key-spec').first()).toBeVisible();
});

test('part page: a key-spec chip opens the table filtered to similar parts', async ({ page }) => {
  await page.goto('#/part/acme-alm1234'); // ALM-1234: 0.5–6 GHz, NF 0.6 dB, gain 18 dB
  const strip = page.locator('.key-specs');
  // Gain: higher is better, so "18 dB or more": ALM-1234 (18), ALM-2280 (22), KLN-4020 (21); not NLA-0310 (17).
  await press(page, strip.getByRole('button', { name: 'Gain 18 dB' }));
  await expect(page).toHaveURL(/#\/category\/lna$/);
  await expect(page.locator('.table-count')).toHaveText('3 of 4 parts');
  await expect(page.getByRole('textbox', { name: /Gain.*at least/ })).toHaveValue('18');
  await expect(page.locator('.part-row:visible')).toHaveCount(3);

  // Back to the part; a range chip finds parts covering the same band.
  await page.goBack();
  await expect(page).toHaveURL(/#\/part\/acme-alm1234/);
  await press(page, page.locator('.key-specs').getByRole('button', { name: '0.5–6 GHz' }));
  await expect(page.locator('.table-count')).toHaveText('1 of 4 parts');
  // The chip's filter replaced the earlier one.
  await expect(page.getByRole('button', { name: 'Filter (1)' })).toBeVisible();
});

test('screen transitions: forward into a table, back out of it (Reduce Motion off)', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.addInitScript(() => {
    window.__nav = [];
    const start = document.startViewTransition?.bind(document);
    if (start) {
      document.startViewTransition = (update) => {
        window.__nav.push(document.documentElement.dataset.nav);
        return start(update);
      };
    }
  });
  await page.goto('#/rf');
  test.skip(!(await page.evaluate(() => typeof document.startViewTransition === 'function')), 'no View Transitions here');
  await press(page, page.locator('[data-block="lna"]'));
  await expect(page).toHaveURL(/#\/category\/lna$/);
  await expect(page.locator('.part-row').first()).toBeVisible();
  await page.goBack();
  await expect(page.locator('[data-block="lna"]')).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.__nav)).toEqual(['forward', 'back']);
});

test('night mode: Automatic follows the device, Dark and Light stick after a reload', async ({ page }) => {
  const background = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('#/settings');
  const choice = (name) => page.getByRole('group', { name: 'Appearance' }).getByRole('button', { name });
  await expect(choice('Automatic')).toHaveAttribute('aria-pressed', 'true');
  const darkBg = await background(); // Automatic + a dark device
  await page.emulateMedia({ colorScheme: 'light' });
  const lightBg = await background(); // Automatic + a light device
  expect(darkBg).not.toBe(lightBg);

  await press(page, choice('Dark'));
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  expect(await background()).toBe(darkBg); // dark even though the device is light
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark'); // remembered
  await expect(choice('Dark')).toHaveAttribute('aria-pressed', 'true');

  await press(page, choice('Automatic'));
  await expect(page.locator('html')).not.toHaveAttribute('data-theme', /./);
  expect(await background()).toBe(lightBg);
});

test('Settings: Download all saves every datasheet', async ({ page }) => {
  await page.goto('#/settings');
  await expect(page.locator('.big-stat')).toContainText('0 of 5');
  await press(page, page.getByRole('button', { name: 'Download all' }));
  await expect(page.locator('.download-progress')).toContainText('Download complete');
  await expect(page.locator('.download-progress')).toContainText('5 / 5 files');
  await expect(page.locator('.big-stat')).toContainText('5 of 5');
  await expect(page.getByText(/Last synced/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'All datasheets saved' })).toBeDisabled();
});

test('parts table: download one category and see its status', async ({ page }) => {
  await page.goto('#/category/filter');
  const row = (mpn) => page.locator('.part-row', { hasText: mpn }).locator('td.status');
  await expect(row('AFB-2450')).toHaveText('Not saved');
  await expect(row('AFH-1000')).toHaveText('–'); // no datasheet file
  await press(page, page.getByRole('button', { name: /Download this category \(2\)/ }));
  await expect(row('AFB-2450')).toHaveText('Saved');
  await expect(row('KSF-1575')).toHaveText('Saved');
  await expect(page.getByRole('button', { name: 'All datasheets saved' })).toBeDisabled();

  // Other categories were not downloaded.
  await page.goto('#/settings');
  await expect(page.locator('.big-stat')).toContainText('2 of 5');
});

test('storage full: clear message and the app keeps working', async ({ page, browserName, context }) => {
  test.skip(browserName !== 'chromium', 'storage quota simulation is Chromium-only');
  await page.goto('#/settings');
  const cdp = await context.newCDPSession(page);
  await cdp.send('Storage.overrideQuotaForOrigin', {
    origin: new URL(page.url()).origin,
    quotaSize: 12 * 1024, // 12 KB: room for some of the 23 KB of samples
  });
  await page.reload();

  // The space check warns first; say "download anyway".
  page.once('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: 'Download all' }).click();
  await expect(page.locator('.download-progress')).toContainText('Stopped: storage full');
  await expect(page.getByText(/ran out of storage space/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Retry failed' })).toBeVisible();
  // The app still works.
  await page.goto('#/category/lna');
  await expect(page.locator('.part-row')).toHaveCount(4);
});

async function downloadAll(page) {
  await page.goto('#/settings');
  await page.getByRole('button', { name: 'Download all' }).click();
  await expect(page.locator('.big-stat')).toContainText('5 of 5');
}

/** True if the page's canvas has any non-white pixels (it really drew). */
async function canvasHasInk(page, pageNumber) {
  return page.locator(`.pdf-page[data-page="${pageNumber}"] canvas`).evaluate((canvas) => {
    const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
    for (let i = 0; i < data.length; i += 4) {
      if (data[i] < 200 || data[i + 1] < 200 || data[i + 2] < 200) return true;
    }
    return false;
  });
}

test('NPI: the top bar button shows the newest parts as cards that loop; a card opens its part page', async ({ page }) => {
  await page.goto('#/');
  await press(page, page.locator('#npi-link'));
  await expect(page).toHaveURL(/#\/npi$/);
  const real = page.locator('.npi-card:not(.npi-copy)');
  await expect(real).toHaveCount(11);
  await expect(page.locator('.npi-counter')).toHaveText('1 / 11');
  // The fixture parts were all added in one build, so they keep line card order.
  await expect(page.locator('.npi-card.is-current .npi-mpn')).toHaveText('ALM-1234');
  const next = page.getByRole('button', { name: 'Next part' });
  const prev = page.getByRole('button', { name: 'Previous part' });
  // Before the first comes the last, and after the last the first again.
  await press(page, prev);
  await expect(page.locator('.npi-counter')).toHaveText('11 / 11');
  await expect(page.locator('.npi-card.is-current:not(.npi-copy)')).toHaveCount(1); // settled on the real card
  await press(page, next);
  await expect(page.locator('.npi-counter')).toHaveText('1 / 11');
  await expect(page.locator('.npi-card.is-current:not(.npi-copy)')).toHaveCount(1);
  await press(page, next);
  await expect(page.locator('.npi-counter')).toHaveText('2 / 11');
  await press(page, page.locator('.npi-card.is-current'));
  await expect(page).toHaveURL(/#\/part\//);
});

test('the full-screen button sits on the right, level with the top row, the name stays top left, and neither covers a block', async ({ page }) => {
  for (const [width, height] of [[1180, 820], [820, 1180], [1024, 768], [390, 844], [844, 390], [320, 560]]) {
    await page.setViewportSize({ width, height });
    for (const tab of ['rf', 'digital', 'power']) {
      await page.goto(`#/${tab}`);
      await expect(page.locator('.diagram-svg [data-block]').first()).toBeVisible();
      const result = await page.evaluate(() => {
        const btn = document.querySelector('.diagram-fullscreen-enter').getBoundingClientRect();
        const card = document.querySelector('.diagram').getBoundingClientRect();
        const covered = [...document.querySelectorAll('.diagram-svg [data-block]')]
          .filter((b) => {
            const r = b.getBoundingClientRect();
            return !(r.right <= btn.left || r.left >= btn.right || r.bottom <= btn.top || r.top >= btn.bottom);
          })
          .map((b) => b.dataset.block);
        // The top row: the blocks nearest the top of the drawing.
        const rects = [...document.querySelectorAll('.diagram-svg .block-bg')].map((b) => b.getBoundingClientRect());
        const topRow = Math.min(...rects.map((r) => r.top));
        const row = rects.find((r) => r.top - topRow < 1);
        const middle = (btn.top + btn.bottom) / 2;
        // The drawing's name stays in the card's top-left corner and covers no block either.
        const name = document.querySelector('.diagram-name').getBoundingClientRect();
        const nameCovers = [...document.querySelectorAll('.diagram-svg [data-block]')]
          .filter((b) => {
            const r = b.getBoundingClientRect();
            return !(r.right <= name.left || r.left >= name.right || r.bottom <= name.top || r.top >= name.bottom);
          })
          .map((b) => b.dataset.block);
        return {
          covered,
          right: card.right - btn.right < 20,
          level: middle > row.top && middle < row.bottom,
          nameCovers,
          nameTopLeft: name.left - card.left < 20 && name.top - card.top < 20,
          nameText: document.querySelector('.diagram-name').textContent,
        };
      });
      expect(result.nameCovers, `${tab} @${width}x${height}: name`).toEqual([]);
      expect(result.nameTopLeft, `${tab} @${width}x${height}: name top left`).toBe(true);
      expect(result.nameText.toLowerCase()).toBe(tab);
      expect(result.covered, `${tab} @${width}x${height}`).toEqual([]);
      expect(result.right, `${tab} @${width}x${height}: right edge`).toBe(true);
      expect(result.level, `${tab} @${width}x${height}: level with the top row`).toBe(true);
    }
  }
});
