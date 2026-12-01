"""Tests for tools/eliterf/eliterf_catalog.py (eliteRF's product pages -> sheet rows)."""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "eliterf"))

import eliterf_catalog as elite  # noqa: E402

HEADS = ["Part Number", "Freq-min (MHz)", "Freq-max (MHz)", "Psat (watts)", "Gain (dB)", "Mode", "Voltage",
         "Size (Inches)", "Datasheet", "Quote"]
GEN_HEADS = ["Part Number", "Freq Min. MHz", "Freq Max. MHz", "Psat (Watts)", "Mode", "Voltage", "Datasheet", "Quote"]
UP = "https://eliterfllc.com/wp-content/uploads/2024/05"


def table(heads: list[str], *rows: list[str]) -> str:
    th = "".join(f"<th>{h}</th>" for h in heads)
    body = ""
    for cells in rows:
        pdf = f'<a href="{UP}/{cells[0]}.pdf">PDF</a>' if not cells[0].startswith(("MB2.0018", "HPGPS")) else ""
        body += "<tr>" + "".join(f"<td>{c}</td>" for c in cells) + f"<td>{pdf}</td><td>Request Quote</td></tr>"
    return f"<html><script>var x='<table>';</script><table><tr>{th}</tr>{body}</table></html>"


BAND = table(HEADS,
             ["MB2.06.0G474728", "2000", "6000", "50", "47", "CW", "28 (VDC)", "7.9 x 4.7 x 1.0"],
             ["DB2.06.0G5757AC", "2000", "6000", "500", "57", "CW", "220 (VAC)", "8U"],
             ["MB2.0018G484828"])
MODULES = table(HEADS,
                ["MB2.06.0G474728", "2000", "6000", "50", "47", "CW", "28 (VDC)", "7.9 x 4.7 x 1.0"],
                ["MP8.510G5050", "8500", "10000", "100", "50", "PULSED", "50 (VDC)", ""],
                ["ML.03014G112415", "0.3", "14000", "0.025", "24", "CW", "15 (VDC)", "3.5 x 3.0 x 1.0"],
                ["ML0.3014G112415", "30", "14000", "0.025", "24", "CW", "15 (VDC)", "3.5 X 3.0 X 1.0"])
EMC = table(HEADS, ["DB2.06.0G5757AC", "2000", "6000", "500", "57", "CW", "220 (VAC)", "8U"])
TEST = table(HEADS + ["P1dB (watts)"], ["SP20", "0", "0", "", "", "", "100 - 240 (VAC)", ""],
             ["SPA1241", "0.1", "12400", "", "", "", "100 - 240 VAC", ""])
GENS = table(GEN_HEADS, ["HPG27.12M2KW", "25.764", "28.476", "2000", "CW/Pulse", "208VAC / 380VAC"],
             ["HPG2.45G6KWRF", "2400", "2500", "6 KW", "CW/Pulse", "50 VDC"],
             ["HPGPS5012KWAC", "Power Supply", "12 KW", "95", "Switching", "380-480 VAC"])
S = elite.SITE + "/product/"
PAGES = {
    S + "2-0-ghz-6-0-ghz-rf-poweramplifiers/": BAND,
    S + "rf-amplifier-modules/": MODULES,
    S + "rf-microwave-power-amplifiers-for-emc-testing/": EMC,
    S + "test-equipment/": TEST,
    elite.SITE + "/27-12mhz-microwave-generator/": GENS,
}


class Values(unittest.TestCase):
    def test_conversions(self) -> None:
        self.assertEqual(elite.ghz("2000"), "2")
        self.assertEqual(elite.ghz("0.3"), "0.0003")
        self.assertEqual(elite.watts("6 KW"), "6000")
        self.assertEqual(elite.dbm_from_w("50"), "47")
        self.assertEqual(elite.dbm_from_w("150"), "51.8")
        self.assertEqual(elite.w_from_dbm("31"), "1.26")
        self.assertEqual(elite.w_from_dbm("23"), "0.2")
        self.assertEqual(elite.supply("28 (VDC)"), "28 VDC")
        self.assertEqual(elite.supply("100 - 240 VAC"), "100-240 VAC")
        self.assertEqual(elite.supply("208VAC / 380VAC"), "208 VAC / 380 VAC")
        self.assertEqual(elite.mode("PULSED"), "Pulsed")


class Converting(unittest.TestCase):
    def setUp(self) -> None:
        self.rows, self.review = elite.convert(PAGES)

    def find(self, type_id: str, mpn: str) -> dict[str, str]:
        return next(r for r in self.rows[type_id] if r["mpn"] == mpn)

    def reviewed(self, mpn: str) -> list[str]:
        return [p for _, m, p in self.review if m == mpn]

    def test_amplifier_module(self) -> None:
        r = self.find("amplifier", "MB2.06.0G474728")
        self.assertEqual((r["family"], r["freq_min_ghz"], r["freq_max_ghz"], r["gain_db"]), ("Module", "2", "6", "47"))
        self.assertEqual((r["psat_w"], r["psat_dbm"], r["voltage"]), ("50", "47", "28 VDC"))
        self.assertEqual((r["case"], r["notes"]), ("7.9 x 4.7 x 1.0 in", "CW"))
        self.assertEqual(r["datasheet_url"], f"{UP}/MB2.06.0G474728.pdf")
        self.assertEqual(r["description"], "RF power amplifier module, 2 to 6 GHz, 50 W")

    def test_part_on_several_pages_is_kept_once(self) -> None:
        self.assertEqual([r["mpn"] for r in self.rows["amplifier"]].count("MB2.06.0G474728"), 1)
        self.assertEqual(self.reviewed("MB2.06.0G474728"), [])

    def test_page_note_and_most_specific_page(self) -> None:
        r = self.find("amplifier", "DB2.06.0G5757AC")
        self.assertEqual((r["family"], r["case"]), ("Rack mount w/ display", "8U"))
        self.assertEqual(r["notes"], "CW; For EMC testing")
        self.assertEqual(r["product_url"], S + "rf-microwave-power-amplifiers-for-emc-testing/")

    def test_lna_and_pulsed(self) -> None:
        self.assertEqual(self.find("amplifier", "ML.03014G112415")["family"], "LNA")
        self.assertEqual(self.find("amplifier", "MP8.510G5050")["notes"], "Pulsed")

    def test_part_number_only_is_kept_and_reviewed(self) -> None:
        r = self.find("amplifier", "MB2.0018G484828")
        self.assertEqual((r["freq_max_ghz"], r["psat_w"], r["family"]), ("", "", "Module"))
        self.assertIn("only the part number", self.reviewed("MB2.0018G484828")[0])

    def test_punctuation_twin_is_left_out(self) -> None:
        self.assertNotIn("ML0.3014G112415", [r["mpn"] for r in self.rows["amplifier"]])
        self.assertIn("only by punctuation", self.reviewed("ML0.3014G112415")[0])

    def test_test_equipment(self) -> None:
        r = self.find("test_system", "SP20")
        self.assertEqual((r["family"], r["freq_max_ghz"], r["notes"]), ("S-Series Pro", "", "Supply 100-240 VAC"))
        self.assertEqual(self.find("test_system", "SPA1241")["family"], "S-Series")
        self.assertEqual(self.find("test_system", "SPA1241")["freq_max_ghz"], "12.4")

    def test_generators_and_left_out_supply(self) -> None:
        r = self.find("microwave_generator", "HPG27.12M2KW")
        self.assertEqual((r["freq_min_ghz"], r["power_w"], r["mode"]), ("0.025764", "2000", "CW / Pulsed"))
        self.assertIn("25.764 to 28.476 MHz", r["description"])
        m = self.find("microwave_generator", "HPG2.45G6KWRF")
        self.assertEqual((m["family"], m["power_w"]), ("RF module", "6000"))
        self.assertNotIn("HPGPS5012KWAC", [x["mpn"] for rows in self.rows.values() for x in rows])
        self.assertIn("left out", self.reviewed("HPGPS5012KWAC")[0])


if __name__ == "__main__":
    unittest.main()
