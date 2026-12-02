// Settings the rep (or a later phase) may want to change, kept in one place.

// Vite fills in import.meta.env; plain Node (unit tests) has none.
const env = import.meta.env ?? {};

export const config = {
  // Where datasheet PDFs are downloaded from. A part's file is
  // `${datasheetBase}${sha256}.pdf`.
  //   npm run dev:    ./datasheets/ (the dev server serves dev-datasheets/)
  //   built app:      the datasheet Pages site, filled by the weekly sync job
  //   built-app tests: set VITE_DATASHEET_BASE to use a local copy
  datasheetBase:
    env.VITE_DATASHEET_BASE ??
    (env.DEV ? './datasheets/' : 'https://rf-datasheets.pages.dev/datasheets/'),

  // NPI (new product introductions), the top bar's "NPI" button: a carousel
  // of the parts added to the line card most recently (by the "added" time
  // in linecard.json, from data/part-history.json).
  //   latest: how many of the newest parts to show.
  //   days:   null, or a number of days (e.g. 30): then every part added in
  //           that many days is shown, topped up to `latest` with the next
  //           newest if there are fewer (set latest to 0 for exactly those).
  // While the line card is new almost everything is "new", so it shows the
  // latest 25; switch to days: 30 once it has settled.
  npi: { latest: 25, days: null },

  // The app's data file, relative to the page.
  linecardUrl: './linecard.json',

  // ---------------------------------------------------------------------
  // "Send datasheet" email text. Edit freely.
  //
  // These words are replaced for each part:
  //   {mpn}           part number, e.g. ALM-1234
  //   {manufacturer}  e.g. Acme RF
  //   {description}   the description from the parts spreadsheet
  //   {datasheetUrl}  the manufacturer's link to the datasheet
  // Use \n for a new line. After editing, rebuild and publish the app.
  // ---------------------------------------------------------------------
  email: {
    subject: '{mpn} datasheet ({manufacturer})',

    // Used when the PDF itself is attached (Send datasheet).
    bodyWithAttachment:
      'Hello,\n\nAs discussed, attached is the datasheet for the {manufacturer} {mpn} ({description}).\n\nBest regards,',

    // Used when only a link is sent (Email link, or a browser that can't attach files).
    bodyWithLink:
      'Hello,\n\nAs discussed, here is the datasheet for the {manufacturer} {mpn} ({description}):\n{datasheetUrl}\n\nBest regards,',

    // The shortlist ("Send all"): one email for several parts. {count} is the
    // number of parts. The parts are listed under the intro, each with
    // "(attached)" or its link.
    shortlistSubject: 'Datasheets: {count} parts',
    shortlistIntro: 'Hello,\n\nAs discussed, here are the datasheets for these parts:',
    shortlistClosing: 'Best regards,',

    // Added under "Best regards," in every email. For example:
    // 'Jane Smith\nSmith RF Sales\n+1 555 0100'
    signature: '',
  },
};
