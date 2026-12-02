# Saved product pages (for thumbnails)

Some manufacturer sites (Teledyne e2v) have a bot check, so the build can't
read their product photos. `tools/find_thumbnails.py` takes those from the
part's datasheet instead. When a datasheet has no product photo (or the wrong
one), save the product page from a browser and put it here: a saved page wins
over the datasheet.

1. Open the part's product page (its Product page link in the Sheet).
2. Save it as a single file: Chrome or Edge: Save page as > "Webpage, Single File" (.mhtml).
3. Put the file in this folder and commit it.

One page covers every part whose product page is that address (anything after
"?" is ignored). Once a photo is found, the page may be deleted: the photo is
kept. Pages only matter for parts among the newest on the line card.
