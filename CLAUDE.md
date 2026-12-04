# CLAUDE.md: RF Line Card App

## What this is

An offline-first web app (PWA) that a manufacturer's sales rep uses during customer visits to present his line card. The rep firm focuses on RF front-end components.

**Core flow:**

1. The rep opens an interactive RF block diagram (a superheterodyne transceiver).
2. He taps a block, for example the LNA.
3. A table shows every line card part in that category with its key specs.
4. He taps a part, and its datasheet opens inside the app.
5. He taps "Send datasheet," and the PDF goes to the customer by email.

All of this must work with no internet connection. When the device is online, the app quietly checks for updated datasheets and asks before downloading the ones that changed (never downloads on its own).

## Users and context

- **Primary user:** one sales rep (the firm owner), often in secure customer facilities with no Wi-Fi or cell signal.
- **Audience:** customer engineers looking over his shoulder. It has to look professional and respond quickly.
- **Scale:** about 500 parts eventually. Plan for 500 to 1,000 parts and roughly 1.5 to 3 GB of datasheets.
- **Redistribution:** the rep has permission to redistribute every datasheet. Bundling and emailing PDFs is allowed.

## Target platforms (in priority order)

1. iPad, Safari, installed to the Home Screen (iPadOS 18 or newer)
2. Mac, Safari "Add to Dock" (macOS Sonoma or newer, with Safari 18 or newer); Chrome on Mac is a secondary option

The Safari 18 baseline comes from PDF.js, whose FAQ lists its legacy build as supporting Safari 18 and newer.

Do not add Android or Windows workarounds yet. Use standard web APIs so those platforms can be added later.

## Testing devices

- **Day to day:** no iPad or Mac is available for development, so testing happens on Windows in Chrome or Edge, plus automated tap-flow tests (`npm run test:e2e`) that run in Chromium and in WebKit, the engine inside Safari. Playwright runs WebKit on Windows too.
- **Windows is a test bench, not a target platform.** Never write code that only exists to make Windows work. If something works on Windows but would behave differently on an iPad, say so.
- **What Windows can't show:** Safari's pinch gesture events, Home Screen app storage, iOS storage limits and eviction, iPad canvas memory limits, and sharing from an installed iPad app. These are covered by the Apple device check below, which must pass on a real iPad (borrowed, or a cloud device service) before the rep relies on the app.

## Non-negotiables

- **Offline first.** Every feature in the core flow works in airplane mode once datasheets are downloaded. Network access is an enhancement and never a requirement.
- **No server at runtime.** The app is static files. The only "backend" is a scheduled build job (see Datasheet update pipeline).
- **Minimal dependencies.** Vanilla JS with ES modules, plain CSS, and an SVG diagram. Vite is allowed as the dev server and bundler. Do not use a UI framework unless I approve one. PDF.js is the only expected runtime library.
- **Never lose downloaded data.** A failed update must not delete or corrupt datasheets that are already cached.
- **Touch first.** Tap targets are at least 44x44 pt, nothing depends on hover, and it works in both portrait and landscape on iPad. One agreed exception: on phone screens (under 700 px wide or under 500 px tall, which no iPad is), parts table rows, top bar buttons and the RF / Digital / Power tabs may shrink to 32 pt (the top bar is 44 pt tall there). Phones also have their own table text scale (`src/ui/text-size.js`): their 100% is the bigger screens' 60% (9.6 px), adjustable from 70% to 130%. Also agreed: the block diagram always fits the screen, so on an upright phone its blocks are smaller than that; pinch-zoom enlarges the drawing for tapping.

## Architecture

### Data source of truth

- **The parts list is a Google Sheet, with one tab per category.** The rep edits it like any spreadsheet. It is shared as "Anyone with the link can view", and its link is the GitHub secret `GOOGLE_SHEET_URL`. Don't hard-code the link in the repo. The import does publish it, though (agreed, since the Sheet is view-only): it writes a clean `…/spreadsheets/d/<id>/edit` link into `public/import-status.json` as `sheetUrl`, and Settings > Parts sheet shows an "Open the Google Sheet" button.
  - A tab matches a category by its name or id (ignoring capitals). Tabs starting with `_` are notes and are ignored; any other unknown tab is reported as a problem.
  - Row 1 holds the headings: friendly ("Part number", "NF (dB)") or the short keys ("mpn", "nf_db"). Text columns should be formatted as Plain text so codes like `0603` keep their leading zero.
  - `tools/export_sheet_template.py` writes a starter sheet (Excel file) from the current data.
  - `tools/power/psemi.py` reads pSemi's published products (its public website data, 10 s between requests per its robots.txt) into rows for the power tabs and, through `tools/power/psemi_rf.py`, the RF tabs (Switches, Attenuators, Mixers, Limiters, Prescalers, Phase Shifters, Digital Tunable Capacitors, Front-End Modules); obsolete parts are left out, and Last Time Buy parts are kept with that status in Notes. `tools/power/micropac.py` reads Teledyne Micropac's catalog (embedded as data in its product pages on www.teledyne-ade.com) into SSRs and Power Controllers (solid-state relays and power controllers), Optocouplers, LEDs and LED Displays, Optical Sensors, Fiber-Optic Transceivers, Hall-Effect Sensors, Temperature Controllers and DC-DC Converters. `tools/power/hirel.py` reads Teledyne HiRel's catalog page (a data list embedded in its HTML) into rows for the RF and power tabs, including PLL Synthesizers and Prescalers; HiRel publishes few datasheets, so its parts link to the catalog page, and values read from descriptions that disagree with the catalog are listed for review, not changed. `tools/e2v/e2v_catalog.py` reads a Teledyne e2v Semiconductors product page that the rep saved from a browser (.mht or .html; e2v's site has a bot check, so nothing is fetched) into rows, adding a few values typed in from each datasheet's first page. `tools/jfw/jfw_catalog.py` reads JFW Industries' catalog (its shop's public product data, 100 products per request, 3 s apart) into the Attenuators, Switches, Power Dividers, Terminations, Couplers, Bias Tees and DC Blocks, Detectors and Adapters tabs, plus Test Systems (handover and transceiver test systems, switch matrices, rack and benchtop attenuator and switch assemblies); every JFW part links its datasheet on jfwindustries.com. `tools/ums/ums_catalog.py` reads UMS's products page (www.ums-rf.com/products/, one request; UMS blocks its WordPress data API, so that isn't used), whose 20 tables list every product with specs and a datasheet PDF, into the Amplifiers, Attenuators, Mixers, Multipliers, Oscillators, Phase Shifters, Switches, Power Dividers, Detectors and Front-End Modules tabs, plus RF Transistors (GaN and GaAs; on the RF diagram's PA block with Amplifiers). Decimal commas become points, UMS's status labels (New, Advanced information, Not recommended for new design) go to Notes, and an unlabelled column read as the upper frequency is listed for review. `tools/eliterf/eliterf_catalog.py` reads eliteRF's product pages (eliterf.com forwards to eliterfllc.com; the pages in its product-category sitemap plus the microwave generator pages, 2 s apart), whose tables list each amplifier's band (MHz, stored as GHz), Psat (W), gain, mode, supply and size with a datasheet PDF, into Amplifiers, Test Systems (the S-Series test sets) and Microwave Generators; a part listed on several pages is kept once, parts listed with a part number only are kept with blank specs and listed for review, and the generators' power supplies are left out. `tools/nuvotronics/nuvotronics_catalog.py` reads Nuvotronics' product pages (www.nuvotronics.com, listed in its product sitemap, 2 s apart) into Filters, Diplexers and Multiplexers, Power Dividers, Couplers, Antennas and Adapters and Accessories (mmWave MMIC packages and cross-over interconnect bridges); a page's "Datasheet" button opens a short page that forwards to the PDF, whose address is read from it. `tools/micropowerdirect/mpd_catalog.py` reads MicroPower Direct (micropowerdirect.com: its product list from the site's WordPress data, then each series page, 2 s apart) into DC-DC Converters, AC-DC Power Supplies and Gate Drivers, one row per series, whose description gives the specs its models share (not each model); MicroPower Direct's IGBT labels are swapped on a few series, so those follow their specs (outputs in volts: a gate-drive supply under DC-DC; outputs in amps: a gate driver) and are listed for review. Amplifiers keep Psat in both dBm and W: `build_linecard.py` fills in whichever one a part is missing (W to 3 significant figures, dBm to 0.1 dB) and warns when the Sheet's two values disagree by more than 0.2 dB. The power and Micropac product types were added to `categories.yaml` by hand, so a re-run of the Marki extractor must keep them.
  - `tools/marki/extract_catalogs.py` reads Marki Microwave's catalog PDFs and writes `categories.yaml`, the CSVs and an Excel sheet (with a `_Review` tab of rows to check). Every review row has a **Category** (column A of the Sheet's `_Review` tab, with a dropdown), set by `tools/review_category.py` from the note's wording and added by every catalog tool: Omitted, Breaks sort/filter, Missing specs, Missing datasheet, Data to verify, Part number, Status, Note (most serious first). It's a one-off helper for loading a manufacturer's line, run by hand; the Google Sheet stays the source of truth afterwards. Catalog values are typical values.
- Moving between screens slides (deeper: from the right; back: from the left) or cross-fades (RF / Digital / Power) with View Transitions (`src/ui/transitions.js`); the top bar stays put. Off with Reduce Motion, and the automated tests run with Reduce Motion on.
<!-- DEMO-START: dev branch only; demo/release-to-main.sh removes this from main -->
- DEMO, dev branch only (never on `main`): the intro is a ~14 s Three.js detonation instead of the logo animation: it starts on a dark screen, and near the end the G2CMI logo forms in the fallout (embers and smoke converging into the 3D logo, extruded from `src/brand/logo-animated.svg`), with a 3D title, "Nuking the competition", rising in below it as one lockup (`src/demo/nuke/`; `/?debug#/` shows a frame-time graph and downloads `frametimes.csv`, see `debug.js`; the title font is Inter Display Black, OFL, converted by `demo/make-font.py`; preview and frame tools in `demo/`, review log in `demo/ITERATIONS.md`). It's loaded only by `src/ui/intro.js` (the `DEMO_NUKE` lines; `const DEMO_NUKE = false;` brings back the plain logo intro), skipped with Reduce Motion and in automated tests; `three` is in package.json only for it.
<!-- DEMO-END -->
- Opening the app shows a short intro: the G2CMI logo assembles itself (`src/ui/intro.js`, `src/styles/intro.css`, `src/brand/logo-animated.svg`, a vector trace of `public/brand/logo.png`). About 2.5 s, a tap skips it, Reduce Motion shows it without movement, and automated tests skip it.
- The home screen shows the diagram, then the whole line card browsed "By Product Type" or "By Manufacturer" (`src/views/browse.js`), since most product types have no diagram block. By Product Type groups the types under headings (RF, Digital, Power, Misc, the same order as the diagram's tabs): `categories.yaml` lists the groups in order, and each category names its `group`. By Manufacturer lists each manufacturer's product types; they open `#/category/<id>/<manufacturer>`, the table showing only that manufacturer's parts.
- Microprocessors and Memory (Digital group) have no catalog tool: the rep fills their tabs in by hand. On the Digital tab they are the Processor block (between DMUX and Fiber Optic) and the Memory block below it. Image Sensors (Digital group; Teledyne e2v CMOS sensors upscreened for space) are filled in by hand too; on the Digital tab they are the Image Sensor block under Fiber Optic, feeding the Processor.
- Full screen (`src/ui/fullscreen.js`): parts tables and the block diagram each have a full-screen button (the diagram's on the card's right edge, level with the drawing's top row: `data-first-row` in each SVG places it; the RF drawing is shifted 64 units left, `left=64` in `tools/make_diagrams.py`, so the button fits beside the IF Amp, and Digital and Power are narrower than the card, so it never covers a block) that hides the top bar and everything but the table or drawing; leaving the screen turns it off. On an upright screen without Force landscape, the full-screen diagram fills the screen's height (at most twice its sideways size, `portraitFullWidth` in `src/ui/diagram-zoom.js`) and scrolls left and right, so its blocks are readable. Settings > Appearance > "Force landscape" (`src/ui/landscape.js`, saved on the device) draws full screen turned 90° (top toward the right edge) while the screen is upright, so the rep turns the iPad left for the wide view, even with Rotation Lock on. It's done in CSS (end of `base.css`), because browsers can lock screen orientation only on Android; the diagram's pinch-zoom converts finger positions for the turned card.
- **NPI** (`#/npi`, the "NPI" button left of the search icon; `src/views/npi.js`, `src/npi.js`): a swipeable carousel (CSS scroll snapping, plus arrows on bigger screens; it loops, using a copy of the last card before the first and of the first after the last) of the 25 parts added to the line card most recently (`config.npi`: `latest`, or `days` for "added in the last N days"), each card showing maker, part number (with a small product photo when there is one), product type, date added, key specs and datasheet status; a tap opens the part page. Each part's `added` time in `linecard.json` comes from `data/part-history.json` (part id: first-seen UTC time), filled once from git history by `tools/part_history.py` and kept up to date by `build_linecard.py` (a part it hasn't seen gets that build's time); the workflow commits it. A part renamed in the Sheet gets a new id, so it counts as new.
- Table columns can be reordered by dragging their headings (`src/ui/column-drag.js`; mouse: drag; touch: press and hold, then drag, so a swipe still scrolls). The part number and Datasheet stay first. The order is saved on the device per product type (`src/table-columns.js`); "Reset columns" in that table's toolbar (shown only when changed) or Settings > Appearance > "Reset all column orders" brings back the default, which is `categories.yaml`'s order (chosen per type: what it is, frequency, the specs a buyer picks by, secondary specs, physical details together, supply, quality, notes, ECCN last; see `tools/column_order_proposal.py`). Dragging is off while Force landscape turns the table.
- `data/categories.yaml` defines each category: id, display name, which diagram blocks map to it, and its spec columns (key, label, unit, sort direction, number or text). It stays in the repo: a new product type means a new category here first, then a new tab in the sheet.
- `tools/import_sheet.py` downloads the sheet (every tab, as one Excel file), converts each tab to `data/parts/<category>.csv`, and validates it. Those CSVs are a generated snapshot: never edit them by hand. If validation fails, nothing is published, and the problems are written to `public/import-status.json`, which the app shows under Settings > Parts sheet (e.g. "Filters tab, row 7: ...").
- `tools/build_linecard.py` validates the CSVs against `categories.yaml` and generates `public/linecard.json`. Validation fails loudly on unknown columns, missing required fields, duplicate part numbers, or bad units.

### linecard.json (generated, never hand-edited)

```json
{
  "dataVersion": "2026-11-18T14:00:00Z",
  "categories": [
    {
      "id": "lna",
      "name": "Low Noise Amplifiers",
      "specs": [
        { "key": "freq_min_ghz", "label": "Freq Min", "unit": "GHz", "type": "number" },
        { "key": "nf_db", "label": "NF", "unit": "dB", "type": "number", "sort": "asc" }
      ]
    }
  ],
  "parts": [
    {
      "id": "acme-alm1234",
      "category": "lna",
      "manufacturer": "Acme RF",
      "mpn": "ALM-1234",
      "description": "0.5 to 6 GHz LNA, 0.6 dB NF",
      "specs": { "freq_min_ghz": 0.5, "nf_db": 0.6 },
      "datasheet": {
        "sourceUrl": "https://manufacturer.example/ALM-1234.pdf",
        "file": "datasheets/<sha256>.pdf",
        "sha256": "<hex>",
        "bytes": 2483112,
        "updated": "2026-10-02",
        "changed": null
      }
    }
  ]
}
```

Datasheet files are content addressed: the filename is the SHA-256 of the PDF. When a datasheet changes, its URL changes. Cached files never go stale, and the app finds updates by comparing hash sets.

### Block diagram

- Three SVGs, `src/diagram/rf.svg`, `src/diagram/digital.svg` and `src/diagram/power.svg`, shown as RF / Digital / Power tabs (`#/rf`, `#/digital`, `#/power`; plain `#/` shows the last one used on the device; the old `#/receiver` and `#/transmitter` links open RF). They're generated by `tools/make_diagrams.py` (one grid and symbol set for all three): edit that, then run `python3 tools/make_diagrams.py src/diagram`. Each clickable block has `data-block="<block id>"`. The drawing's name (RF, Digital, Power) isn't in the SVG: `src/views/diagram.js` pins it to the card's top-left corner (`.diagram-name`), so it stays put however the drawing is centred, shifted or zoomed; each drawing keeps an empty band above its top row for it. Block ids are unique across all drawings (`rx_`, `tx_`, `lo_`, `fe_`, `rf_`, `dg_`, `pw_` prefixes).
- **RF** is one superheterodyne transceiver, kept uncluttered: receive left to right along the top, transmit right to left along the bottom, the Switch / Diplexer between them with receive going straight up from it and transmit coming straight up into it (mirror images), one Antenna block to its left, and a shared LO (Synthesizer, LO Divider) feeding both mixers. The ADC / DAC joins it to the digital side. **Digital**: ADC / DAC, DMUX, Processor (Microprocessors), Fiber Optic, Memory (under the Processor), Image Sensor (under Fiber Optic, feeding the Processor), and the sample Clock.
- **A block can stand for several product types** ("ADC / DAC", "Switch / Diplexer", "Synthesizer"): `categories.yaml` lists it under each. Its badge is their total; a tap opens a chooser (`src/ui/block-chooser.js`) listing the types that have parts, or goes straight to the table when only one does. A unit test checks that every drawn block is listed in `categories.yaml` and the other way round.
- `categories.yaml` decides which category each block opens, through each category's `blocks` list. The SVG holds no category ids, so remapping a block never means editing the drawing.
- A category can appear in more than one block (for example, amplifiers at RF and IF).
- Each block shows a part count badge, and blocks with zero parts look visibly disabled.
- Adapters, waveguide parts and the Micropac types with no place in a chain (LEDs, optical and Hall-effect sensors, fiber-optic transceivers) are reached from "By Product Type" under the diagram. Diplexers and terminations sit at the TX antenna and the isolator's third port; optocouplers sit between the PWM controller and the gate driver. Temperature (heater) controllers hang off the switched supply rail on the Power tab, which starts at an AC-DC block (AC-DC Power Supplies). On the RF tab the antenna is a standard-size block of its own (Antennas) to the left of the Switch / Diplexer, linked both ways.

## Offline strategy (most important section)

Use two separate caches with different lifecycles:

- **App shell cache (`shell-v<N>`):** HTML, CSS, JS, the SVG, icons, the PDF.js build, and `linecard.json`. It is precached in the service worker install event. It stays small, under 10 MB.
- **Datasheet cache (`datasheets`, not versioned):** PDFs keyed by their content-addressed URL. It is filled by an in-app download manager, never by the service worker install event. If one file fails during precache, the whole install fails, and with 1.5 GB that is guaranteed to happen.

**Download manager requirements:**

- "Download all" and "Download this category" buttons
- Concurrency of 3, retries with backoff, resumable. On restart it skips hashes that are already cached.
- Progress UI showing files done, total, and MB, plus a clear error list
- Before a large download, call `navigator.storage.estimate()` and warn if there isn't enough room
- After the first successful download, call `navigator.storage.persist()`
- Show storage used and a "last synced" timestamp on a Settings screen

**Update flow when online:**

1. Fetch `linecard.json` network-first, falling back to the cached copy.
2. Compare its datasheet hashes with what's in the datasheet cache.
3. Find only new or changed hashes, then **ask**: a bar says "12 new or updated datasheets (3.4 MB)" with Download and Later (`src/offline/updates.js`). Nothing downloads until Download is tapped. While an app or line card update is waiting for Reload, the question waits; after Reload the app checks again and asks then (Later on the update bar shows the question instead). Later isn't asked again for the same datasheets until the app is reopened or after 6+ hours; Settings > Check for updates always asks. Delete orphaned hashes only after the new files are cached successfully.
4. Mark parts whose datasheet changed in the last 30 days with an "Updated" badge. `changed` is the date a part's datasheet was replaced by a different file (null when it was only ever saved once), so a part whose datasheet was just added gets no badge.

**Service worker routing:**

- App shell: cache-first
- `linecard.json`: network-first with a cache fallback and a short timeout of about 3 seconds, so a weak signal doesn't hang the app
- `datasheets/*`: cache-first, with network fallback only when online

**iOS notes:**

- Safari has no install prompt. Show a one-time "Share, then Add to Home Screen" instruction when the app isn't running in standalone mode.
- Home Screen web apps get their own storage, separate from Safari. Datasheets must be downloaded inside the installed app, not in a Safari tab.

## PDF viewing

- Use a locally vendored PDF.js (`pdfjs-dist`) build, included in the app shell, so viewing works offline and looks the same on iPad and Mac. Do not rely on opening blob URLs in a new tab, because that behaves inconsistently in iOS standalone mode.
- Read the PDF from the datasheet cache, render with PDF.js, and support pinch zoom and page navigation.
- On phones (under 700 px wide) the viewer toolbar is one row (Specs, page arrows, Fit): the − / % / + zoom buttons and the maker and description line are left out, since pinching zooms and the Specs list has the rest.
- Every part page starts with its key specs as chips ("0.3–10.6 GHz", "IL 0.4 dB"; `keySpecs()` in `src/ui/spec-list.js`). A tap on a chip opens that product type's table with one filter set to parts like this one (`src/chip-filter.js`): a range finds parts covering the same range; a number finds parts at or better than it (the spec's `sort` in `categories.yaml`: asc = at most, desc = at least), or the same value when it has no better direction; text finds the same value. "All specs" at the end opens (or scrolls to) the full Specs list.
- If a datasheet isn't downloaded yet, show "Not downloaded." Offer to download it when online, or show the manufacturer link when offline.

## Send datasheet (email)

- **Primary:** `navigator.share({ files: [pdfFile], title, text })`, guarded by `navigator.canShare({ files })`. This works in iPad and Mac Safari and attaches the actual PDF through Mail or any other app.
- **Gotcha:** sharing requires a recent user gesture. Build the `File` object when the part is selected, not after the button tap, so the share call runs right away.
- **Fallback:** a `mailto:` link with the subject, part number, a short message, and the manufacturer's datasheet URL. mailto links cannot attach files.
- The default message text lives in one config file so the rep can edit it.
- **Shortlist** (`src/shortlist.js`, `src/views/shortlist.js`, `#/shortlist`): a ☆ next to each part number (tables and part pages) adds the part; the top bar shows "★ n". "Send all" shares every saved PDF in one share sheet, with an email listing all the parts (a link for those without a PDF on the device); "Email links" is the mailto fallback. The list is kept on the device until cleared, and the app offers to clear it after a successful send. Parts removed from the Sheet drop off the list.

## Datasheet update pipeline (build time, not in the app)

- One GitHub Action ("Update line card") runs every 2 hours and on manual dispatch. It first imports the Google Sheet; if the sheet changed and is valid (or on the weekly run, Mondays), it runs `tools/sync_datasheets.py`, which skips datasheets checked in the last 30 days. If the sheet is unchanged on a 2-hourly run, it stops after the import.
- For each part, download `sourceUrl` and compute its SHA-256. Each manufacturer website is checked by its own worker, in parallel (still one request at a time per website, 2 s apart), with progress and timings in the log. After an 80-minute time budget no new downloads start: unchecked datasheets keep the hosted version, new ones wait, and `data/sync-pending.json` makes the next 2-hourly run carry on (removed once a run checks everything), so every run finishes within the job's 120-minute limit and saves its work. A link checked in the last 30 days isn't downloaded from the manufacturer again (`--recheck-days 30`; the hosted copy is kept): each record in `data/datasheets.json` keeps `checked` (the date its link was last checked) and `url`, so new parts and changed links are always checked, and a record without `checked` uses its `updated` date. The Run workflow button's "check every datasheet" option checks them all. The datasheet site is uploaded as a complete set each run (a Pages deployment replaces the whole site), with every current PDF under `datasheets/<sha256>.pdf`. Wrangler skips files Cloudflare already has, so only new or changed PDFs are actually transferred.
- If a manufacturer download fails, copy that part's previous PDF from the live datasheet site by its hash, so it stays in the new upload. A failed download must never remove a datasheet from the site.
- Write the new hash, size, and date into the build data, then regenerate `linecard.json` and bump `dataVersion`.
- Some manufacturer sites block scripts or require a login. Log those failures, keep the previous version, and list them in a summary report. Never fail the whole run because of one part.
- A datasheet a manufacturer only gives out by request (e.g. Teledyne e2v) can be hosted on Google Drive: upload the PDF, share it as "Anyone with the link", and paste the share link in the Sheet's Datasheet column. `sync_datasheets.py` downloads Drive share links through Drive's direct-download address.
- Blank Datasheet links can be filled from Mouser: `tools/find_datasheet_links.py` runs in the same workflow when the `MOUSER_API_KEY` secret is set, looks up parts with no link in the Sheet (a capped number of requests per run, rechecked monthly), and saves the results in `data/datasheet-links.json`. `build_linecard.py` uses a found link only where the Sheet has none: the Sheet always wins. Results are accepted only when the manufacturer and part number match exactly.
- Send a real browser User-Agent, rate limit requests, and check that each response is actually a PDF (magic bytes `%PDF`) and not an HTML error page.
- Browsers can't fetch manufacturer PDFs directly because of CORS. That is why this happens at build time.

### Product thumbnails (newest parts)

- `tools/find_thumbnails.py` runs in the "Update line card" workflow (every run, after the datasheet step). For the 50 newest parts (by `added`) it reads the photo each product page names for link previews (`og:image`, `twitter:image` or `image_src`; one request at a time per website, 2 s apart), shrinks it to fit 160 px as WebP (Pillow; about 6 KB) and saves it as `public/thumbs/<sha256>.webp`. `data/thumbs.json` records each part's result (`sha256`, `bytes`, `source`, `page`, `checked`, or a `note` on why there's none); a part checked in the last 30 days isn't asked again, a failure keeps the last photo, and parts that drop out of the newest 50 lose theirs (file deleted). When a photo changed it rebuilds `linecard.json`, which `build_linecard.py` fills with each part's `thumb` (`file`, `sha256`, `bytes`).
- Teledyne e2v's sites (bot check) are never fetched: their photos are taken from the part's datasheet, read from our datasheet site (rf-datasheets.pages.dev). The photo is the largest image on page 1 that isn't a logo or banner (at most 2.5:1) or a full-frame scene (20 to 90 % of it is transparent or white), taken out of the PDF with its transparency (pypdfium2) and trimmed. Such a record is read again only when the datasheet changes. A part with no datasheet shares the photo of a part on the same product page. A product page saved as .mht in `data/saved-pages/` (see its README), matched by its address without the query, wins over the datasheet; a photo found that way is kept after the page is deleted.
- Thumbnails are small images, not PDFs, so they're committed to the repo and published with the app (both `main` and `dev`). They're not in the app shell: the shell build skips `thumbs/` (`tools/vite-sw-plugin.js`). They're saved in the `datasheets` cache under `<app>/thumbs/<sha256>.webp` by the same download manager, with the parts' datasheets ("Download all", "Download this category", the update question, which counts them as "product images"; never downloaded on their own), and the service worker serves them from there, else from the network. Old ones are tidied away with old datasheets. The NPI card hides an image that can't load.

### New-product scan (monthly)

- The "Scan manufacturers" GitHub Action (`.github/workflows/scan-manufacturers.yml`) runs on the 3rd of each month and on manual dispatch. One job per manufacturer, in parallel, runs that manufacturer's catalog tool with `--fetch` (the same tools listed under Data source of truth, at each site's own pace). A tool that fails or finds no products is reported as not checked, and its earlier findings are kept. Teledyne e2v (bot check) and Marki (PDF catalogs) aren't scanned.
- `tools/scan_new_products.py` compares the results with `public/linecard.json`: parts not on the line card (same manufacturer; letter case and spaces ignored), and product types a tool left out because no category fits (its review note says "not mapped", "unknown product type" and the like). It writes `public/new-products.json` and `data/scan-seen.json` (when each item was first reported) and commits them to `main`. An item is "new" in the scan that first reports it; a manufacturer's first scan only sets the baseline, so parts left out on purpose never count as new.
- The app (`src/new-products.js`) shows the report under Settings > "New on manufacturers' sites", one expandable row per manufacturer with product types first, then parts (linked to the product page), and "New" badges. Parts added to the Sheet since the scan drop off. A dot on the gear icon shows while a scan has something new that Settings hasn't shown yet. The report isn't in the service worker's caches (like `import-status.json`); the last copy read is kept in localStorage, so the list still shows offline. Nothing is added to the line card automatically: the rep adds parts in the Sheet, and a new product type still needs a category in `categories.yaml` first.

## Hosting

- **App:** Cloudflare Pages, free tier, connected to GitHub. Two branches:
  - `main` is **production**: every push to it publishes the live app the rep and his customers see.
  - `dev` is for **testing**: Cloudflare builds it as a preview at its own address (`dev.<project>.pages.dev`), so nothing on it reaches the client. It's a different web address, so it has its own storage, offline copy and datasheet downloads; installing it to the Home Screen gives a second, separate app. Builds from any branch but `main` show a red "TEST · dev" label in the corner and a line in Settings > About (`src/build-info.js`, from Cloudflare's `CF_PAGES_BRANCH`).
  - The scheduled "Update line card" workflow runs on `main` only, so new parts data lands in production directly (the Google Sheet is the same for both). `dev` picks it up when `main` is merged into it.
  - `dev` holds files that must never reach `main` (the dev-only demo: its two folders, the `three` package, and marked blocks in shared files; `demo/strip-demo.mjs` lists them). So `dev` is never merged into `main` by hand: releases go through `demo/release-to-main.sh` (on `dev`), which merges, removes those files and blocks, runs both test suites, pushes `main`, then records the release on `dev` without removing anything there.
- **Datasheets:** a second Cloudflare Pages project, free tier, used only for the PDFs (e.g. `rf-datasheets.pages.dev`). It is a Direct Upload project, not connected to Git: the weekly GitHub Action uploads to it with Wrangler. A `_headers` file in the upload sets CORS so the app's origin may download the PDFs.
  - Chosen over R2 because it needs no payment card and no domain for a single user. Free-plan limits: 20,000 files per site and 25 MiB per file. A datasheet over 25 MiB is not uploaded; the app falls back to the manufacturer link for it, and the sync report lists it.
  - Revisit R2 (with a custom domain) if the line card outgrows these limits.
- Do not commit PDFs to git. 1.5 GB or more doesn't belong in a repo. Keep `datasheets/` in `.gitignore`. For local development, use a small sample set in `dev-datasheets/`.

## Project structure

```
/
├── CLAUDE.md
├── data/
│   ├── categories.yaml
│   └── parts/*.csv
├── tools/
│   ├── build_linecard.py
│   └── sync_datasheets.py
├── public/
│   ├── manifest.webmanifest
│   ├── icons/
│   └── linecard.json        (generated)
├── src/
│   ├── main.js
│   ├── sw.js                (service worker)
│   ├── diagram/
│   ├── views/               (diagram, parts table, viewer, settings)
│   ├── offline/             (download manager, cache helpers, storage)
│   ├── share/
│   └── styles/
├── vendor/pdfjs/
└── dev-datasheets/          (small sample set, about 5 PDFs)
```

## Build phases

Do one phase at a time, and don't start the next until the current one's "done when" passes. "Done when" is checked on Windows (see Testing devices); the Apple device check is separate and must pass before the rep uses the app.

| Phase | Scope | Done when |
|---|---|---|
| 0 | Schema, `categories.yaml`, 3 categories (LNA, mixer, filter) with 3 to 5 sample parts each, `build_linecard.py` | `linecard.json` builds and validation catches a deliberately broken CSV |
| 1 | SVG diagram, parts table, PDF.js viewer, local sample PDFs | Full tap flow works in Chrome or Edge on Windows, and the tap-flow tests pass in Chromium and WebKit |
| 2 | Manifest, service worker, app shell cache, download manager, Settings screen | Installed from Chrome or Edge on Windows, all sample PDFs downloaded, full flow works offline after closing and reopening the app |
| 3 | Send datasheet (Web Share plus mailto fallback) | On Windows, the share sheet attaches the PDF while offline, and the mailto fallback opens a prefilled email |
| 4 | `sync_datasheets.py`, GitHub Action, upload to the datasheet Pages site, in-app update flow | Changing a sample PDF upstream leads to exactly one re-download on the test device |
| 5 | Search by part number, sort and filter, compare, branding, more diagrams | As agreed per feature |

**Current phase: 5**

## Coding conventions

- ES modules and modern JS (Safari 18 baseline), no transpiling unless needed.
- Small, single-purpose modules. Keep service worker logic in `sw.js` and cache helpers in `src/offline/`.
- All async errors are caught and shown in the UI, never swallowed silently.
- Python tools use the standard library first. If a third-party package is needed, list it in `tools/requirements.txt`. Use type hints and argparse.
- No secrets in the repo. The Cloudflare API token and account ID come from GitHub Action secrets only.

## Testing checklist (run before calling a phase done)

- [ ] `npm test` and `npm run test:e2e` pass (Chromium and WebKit)
- [ ] Chrome or Edge dev tools: service worker is active and the caches contain what's expected
- [ ] Network set to Offline, then a hard reload: app still loads
- [ ] Installed from Chrome or Edge on Windows, offline, app closed and reopened: full flow works
- [ ] Interrupt a "Download all" halfway, then resume: no duplicate files and no corrupted files
- [ ] Simulate a storage quota error: the app shows a clear message and doesn't crash
- [ ] Dev tools device emulation, iPad size, portrait and landscape: layout works and tap targets are big enough

## Apple device check (real iPad, before the rep relies on the app)

- [ ] Safari tab: full tap flow, pinch zoom on a datasheet
- [ ] Installed to the Home Screen, datasheets downloaded inside the installed app
- [ ] Airplane mode, force-quit, reopen: full flow works
- [ ] Send datasheet while offline composes an email with the PDF attached
- [ ] In Mail, the share's title shows up as the email subject (if not, note it; the rep types a subject)
- [ ] NPI: swiping the carousel moves card by card and settles in the middle; a tap opens the part
- [ ] Shortlist "Send all" with 3 or more parts: Mail attaches every PDF, and the parts list is in the body
- [ ] Portrait and landscape layouts
- [ ] Search: tapping the magnifier opens the on-screen keyboard right away
- [ ] Diagram: pinching zooms only the drawing inside its card (the top bar and tabs stay put), one finger pans it, blocks still open, Reset zoom returns to the full view
- [ ] Full-screen diagram, iPad upright, Force landscape off: the drawing is bigger than the screen and one finger scrolls it left and right; blocks open
- [ ] Force landscape on (Settings > Appearance), iPad upright with Rotation Lock on: full-screen table and diagram turn sideways; scrolling the turned table and pinching / panning the turned diagram move the right way; the exit button works
- [ ] Parts table: press and hold a column heading, then drag it to a new place (a quick swipe still scrolls); no text-selection menu appears
- [ ] Parts table: pinching resizes the table text (A− / A+ show the new size), and the page itself doesn't zoom
- [ ] Screen transitions: smooth slide into a table and a datasheet and back; the top bar doesn't move
- [ ] Intro animation: smooth when the installed app opens; a tap skips it; with Reduce Motion on, the logo appears without movement
- [ ] A long real datasheet (50+ pages): scroll through it, no blank pages
- [ ] Mac Safari (if available): Add to Dock, same flow, trackpad pinch

## How to work with me

- I want to understand and own this code. Explain the reasoning behind design choices, especially for service workers, caching, and storage.
- Start every phase in plan mode. Propose the approach and file changes, and wait for my approval.
- Make small, reviewable changes. After each step, tell me how to test it.
- If a requirement here conflicts with what I ask for in a prompt, point out the conflict instead of quietly choosing one.
- If you're unsure about a browser API's support in Safari, say so and suggest a quick test rather than guessing.
- Work on `dev`, not `main`. Before starting, merge `main` into `dev` (the workflow commits new data to `main` every 2 hours; on a `public/linecard.json` conflict, rebuild it with `tools/build_linecard.py`). Run `npm test` and `npm run test:e2e` before each push and don't push if anything fails. After pushing, tell me how to test it on the dev preview.
- Release to production only when I say so ("release", "ship it", "push to production"): on `dev`, run `bash demo/release-to-main.sh`. It merges `dev` into `main` without the dev-only demo, runs both test suites (and stops if anything fails), pushes `main`, and records the release on `dev`. Cloudflare Pages publishes it to the live app. Never merge `dev` into `main` any other way, and never put the demo on `main`.
- A change to `data/categories.yaml` on `dev` doesn't start the workflow (it only runs for `main`): rebuild `public/linecard.json` with `tools/build_linecard.py` on `dev`; the workflow runs once it's released.
- Before pushing a change to how datasheets or caches are stored (service worker, cache names, download manager), say what changes so I can stop it. It matters most on release: that's when it reaches the rep's installed app.

## Out of scope for now

- User accounts, login, or multiple reps
- Analytics or tracking of customer views
- Native App Store apps
- Android or Windows specific work
- Editing parts inside the app (the Google Sheet is the source of truth)
