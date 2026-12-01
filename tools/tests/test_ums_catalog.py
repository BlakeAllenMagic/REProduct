"""Tests for tools/ums/ums_catalog.py (UMS's products page -> sheet rows)."""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "ums"))

import ums_catalog as ums  # noqa: E402

BW = "RF Bandwidth (GHz)\n\t\t<span>(Min)</span>"
BW_MAX = "RF Bandwidth (GHz)\n\t\t<span>(Max)</span>"


def table(n: int, caption: str, heads: list[str], *rows: list[str], pdf: bool = True) -> str:
    th = "".join(f"<th>{h}</th>" for h in heads)
    body = ""
    for cells in rows:
        ref = cells[0].split(" ")[0].lower()
        first = f'<a href="https://www.ums-rf.com/products/{ref}/">{cells[0]}</a>'
        if pdf:
            first += f' <a href="https://www.ums-rf.com/wp-content/uploads/{ref}-Full.pdf"></a>'
        body += "<tr><td>" + first + "</td>" + "".join(f"<td>{c}</td>" for c in cells[1:]) + "</tr>"
    return (f'<p id="table-caption-{n}">Products table for {caption}.\n\t\t{len(rows)} products available.</p>'
            f'<table class="product-table" role="table" aria-labelledby="table-caption-{n}">'
            f"<tr>{th}</tr>{body}</table>")


PAGE = "".join([
    table(1, "Amplifier - HPA",
          ["Reference", "Description", "Bias (mA)", "Bias (V)", "Gain (dB)", "IP3 (dBm)", "P-1dB OUT (dBm)", BW, BW_MAX,
           "Sat. Output Power (dBm)", "Case"],
          ["CHA5659-98F", "36-43.5GHz Power Amplifier", "800", "6", "22", "38.5", "30", "36", "43.5", "31", "Die"],
          ["CHA6220-QGB New", "2 -20 GHz High Power Amplifier", "-", "-", "22", "ACPR:29dBc@29dBm", "-", "2", "20", "-",
           "DFN"]),
    table(2, "Attenuator Digital",
          ["Reference", "Description", "Amplitude Control (dB)", "Attenuation error (dB)", "Control voltage (V)",
           "Insertion Loss (dB)", "Number of Bits", "P-1dB IN (dBm)", BW, BW_MAX, "Case"],
          ["CHT3029-99F", "DC-35GHz 4 bit Digital Attenuator", "15", "+/-0.5", "0/3.3 or 5", "4.5", "4", "20", "DC",
           "35", "Die"]),
    table(3, "Multiplier",
          ["Reference", "Description", "", "Bias (mA)", "Bias (V)", "Input Bandwidth (GHz)", "Input Power (dBm)",
           "Output Bandwidth (GHz)", "Output Power (dBm)", "Xn", "Case"],
          ["CHU2277-99F", "W band Multiplier", "77", "180", "4.5", "38", "5", "76", "13", "X2", "Die"]),
    table(4, "GaN Power Transistor",
          ["Reference", "Description", "Bias (mA)", "Bias (V)", "Glin (dB) @Freq (GHz)", "Operating Frequency (GHz)",
           "PAE (%) @Freq (GHz)", "Saturated Power (W)", "Case"],
          ["CHK015AaQIA", "15W Power Packaged Transistor", "100", "50", "18 @ 2.9", "Up to 4", "55 @ 2.9", "20", "QFN"]),
    table(5, "Oscillator - VCO",
          ["Reference", "Description", "Bias (mA)", "Bias (V)", "Central Output Freq", "Noise @100KHz (dBc/Hz)",
           "Output Power (dBm)", "Tuning Bandwidth (GHz)", "Case"],
          ["CHV2241-QDG", "C band VCO", "40", "5", "5,725", "-90", "5", "0.3", "QFN"], pdf=False),
    table(6, "Something New", ["Reference", "Description"], ["XYZ-1", "New thing"]),
])


class Reading(unittest.TestCase):
    def test_tables_heads_rows_and_links(self) -> None:
        t = ums.tables(PAGE)
        self.assertEqual(list(t)[:2], ["Amplifier - HPA", "Attenuator Digital"])
        self.assertIn("RF Bandwidth (GHz) (Min)", t["Amplifier - HPA"]["heads"])
        self.assertEqual(t["Amplifier - HPA"]["rows"][0]["cells"][0], "CHA5659-98F")
        self.assertEqual(len(t["Amplifier - HPA"]["rows"][0]["links"]), 2)

    def test_values(self) -> None:
        self.assertEqual(ums.clean("43,5"), "43.5")  # a decimal comma
        self.assertEqual(ums.clean("-"), "")  # UMS's "no value"
        self.assertEqual(ums.number("18 @ 2.9"), "18")
        self.assertEqual(ums.number("Up to 4"), "4")
        self.assertEqual(ums.number("> 14"), "14")
        self.assertEqual(ums.number("DC"), "0")
        self.assertEqual(ums.span("DC-12"), ("0", "12"))
        self.assertEqual(ums.span("34.5-44"), ("34.5", "44"))
        self.assertEqual(ums.configuration("23-26GHz reflective SP4T Switch"), "SP4T")
        self.assertEqual(ums.ways("8-22GHz, 2-Way Power Divider"), "2")


class Converting(unittest.TestCase):
    def setUp(self) -> None:
        self.rows, self.review = ums.convert(ums.tables(PAGE))

    def find(self, type_id: str, mpn: str) -> dict[str, str]:
        return next(r for r in self.rows[type_id] if r["mpn"] == mpn)

    def test_amplifier(self) -> None:
        r = self.find("amplifier", "CHA5659-98F")
        self.assertEqual((r["family"], r["package"], r["freq_min_ghz"], r["freq_max_ghz"]), ("HPA", "Die", "36", "43.5"))
        self.assertEqual((r["gain_db"], r["op1db_dbm"], r["psat_dbm"], r["oip3_dbm"]), ("22", "30", "31", "38.5"))
        self.assertEqual((r["voltage"], r["current"]), ("6", "800"))
        self.assertEqual(r["datasheet_url"], "https://www.ums-rf.com/wp-content/uploads/cha5659-98f-Full.pdf")
        self.assertEqual(r["product_url"], "https://www.ums-rf.com/products/cha5659-98f/")

    def test_status_label_and_text_values_go_to_notes(self) -> None:
        r = self.find("amplifier", "CHA6220-QGB")  # "CHA6220-QGB New"
        self.assertIn("Status: New", r["notes"])
        self.assertIn("ACPR:29dBc@29dBm", r["notes"])
        self.assertEqual(r.get("oip3_dbm", ""), "")

    def test_digital_attenuator(self) -> None:
        r = self.find("attenuator", "CHT3029-99F")
        self.assertEqual((r["freq_min_ghz"], r["freq_max_ghz"], r["bits"]), ("0", "35", "4"))
        self.assertEqual((r["attenuation_range"], r["accuracy_db"]), ("0–15", "0.5"))
        self.assertIn("P1dB in 20 dBm", r["note"])

    def test_unlabelled_column_is_the_upper_frequency_and_is_reported(self) -> None:
        r = self.find("multiplier", "CHU2277-99F")
        self.assertEqual((r["kind"], r["input_min_ghz"], r["input_max_ghz"]), ("×2", "38", ""))
        self.assertEqual((r["output_min_ghz"], r["output_max_ghz"]), ("76", "77"))
        self.assertTrue(any(m == "CHU2277-99F" and "without a heading" in p for _, m, p in self.review))

    def test_rf_transistor(self) -> None:
        r = self.find("rf_transistor", "CHK015AaQIA")
        self.assertEqual((r["family"], r["freq_max_ghz"], r["power_w"], r["gain_db"], r["pae_pct"]),
                         ("GaN", "4", "20", "18", "55"))
        self.assertEqual(r["bias_v"], "50 V, 100 mA")
        self.assertIn("18 @ 2.9", r["notes"])  # the full text is kept

    def test_vco_with_a_decimal_comma_and_no_datasheet(self) -> None:
        r = self.find("oscillator", "CHV2241-QDG")
        self.assertEqual((r["freq_ghz"], r["tuning_bw_ghz"]), ("5.725", "0.3"))
        self.assertIn(["UMS", "CHV2241-QDG", "no datasheet link in UMS's table"], self.review)

    def test_unknown_table_is_left_out_and_reported(self) -> None:
        self.assertTrue(any("Something New" in m for _, m, _ in self.review))
        self.assertNotIn("XYZ-1", [r["mpn"] for rows in self.rows.values() for r in rows])


if __name__ == "__main__":
    unittest.main()
