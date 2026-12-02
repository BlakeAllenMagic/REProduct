"""Review notes get the right category (tools/review_category.py)."""

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from review_category import CATEGORIES, categorize, with_category  # noqa: E402

# Real notes from the _Review tab, with the category each should get.
CASES = [
    ("Left out: pSemi lists it as Obsolete", "Omitted"),
    ("Not added: no specs published in a known section (https://psemi.com/products/x/)", "Omitted"),
    ("left out: not a generator (Power Supply 12 KW)", "Omitted"),
    ("Discontinued parts removed (14 ADCs, 4 DMUX). Datasheets: add Google Drive links when you have the PDFs.", "Omitted"),
    ("Some values aren't plain numbers; kept in Notes: Coupling: > 30", "Breaks sort/filter"),
    ("4 passbands; the band columns hold the first two, Notes has all", "Breaks sort/filter"),
    ("eliteRF lists only the part number: specs left blank", "Missing specs"),
    ("pSemi publishes no specs beyond the frequency: see the datasheet", "Missing specs"),
    ("No datasheet link published: the app links to the product page", "Missing datasheet"),
    ("no datasheet link on eliteRF's page", "Missing datasheet"),
    ("Datasheet: upload your PDF to Google Drive, share 'Anyone with the link', paste the link in Datasheet link.", "Missing datasheet"),
    ("description gives 0.04–3 GHz, the catalog's frequency field 400 MHz–31.5 GHz: check the datasheet", "Data to verify"),
    ("filter edges out of order: f30_low_ghz 9.5 > f3_low_ghz 8.8", "Data to verify"),
    ("UMS's 'Multiplier' table has a column without a heading (77); read as the upper end of the frequency range, please check", "Data to verify"),
    ("JFW's page says model 50T-554, but its name says 50T-743; used 50T-743", "Data to verify"),
    ("Part number has an optional part in brackets; check the exact orderable part numbers", "Part number"),
    ("Part number lists two versions; split it by hand if needed", "Part number"),
    ("catalog's frequency field says 'LTB' (Last Time Buy?): confirm the status", "Status"),
    ("Prototype / engineering models: confirm whether it can be quoted yet.", "Status"),
    ("Status unclear (one e2v listing may show EOL July 2010): confirm with e2v; delete the row if discontinued.", "Status"),
    ("Also listed under 'Driver Amplifiers'; kept once (under 'RF Power Amplifiers')", "Note"),
    ("Listed twice in Micropac's catalog: kept once", "Note"),
]


class Categorize(unittest.TestCase):
    def test_real_notes(self) -> None:
        for note, expected in CASES:
            with self.subTest(note=note):
                self.assertEqual(categorize(note), expected)

    def test_every_result_is_a_known_category(self) -> None:
        for note, _ in CASES:
            self.assertIn(categorize(note), CATEGORIES)
        self.assertEqual(categorize(""), "Note")

    def test_with_category_adds_a_column(self) -> None:
        rows = with_category([["Acme", "X-1", "no datasheet link on Acme's page"]])
        self.assertEqual(rows, [["Acme", "X-1", "no datasheet link on Acme's page", "Missing datasheet"]])


if __name__ == "__main__":
    unittest.main()
