"""Tests for tools/micropowerdirect/mpd_catalog.py (MicroPower Direct series -> sheet rows)."""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "micropowerdirect"))

import mpd_catalog as mpd  # noqa: E402


def table(*rows: list[str]) -> str:
    return "<table>" + "".join("<tr>" + "".join(f"<td>{c}</td>" for c in r) + "</tr>" for r in rows) + "</table>"


SPEC = ["Parameter", "", "Min", "Typ", "Max", "Units"]
DIN = ("<p>Key Features</p><p>Up to 60W Output Power</p>"
       '<a href="https://micropowerdirect.com/wp-content/uploads/MDR-60SC.pdf">Datasheet</a>'
       '<a href="https://micropowerdirect.com/wp-content/uploads/MDR-60SC-UL-CoC.pdf">CoC</a>'
       + table(SPEC, ["Input Voltage Range", "", "85", "", "264", "VAC"], ["", "", "120", "", "370", "VDC"],
               ["Isolation Voltage", "", "", "4000", "", "VAC"], ["Operating Temp Range", "", "-40", "", "+70", "°C"],
               ["Case Size", "3.648 x 2.047 x 2.283", "", "", "", ""], ["Package Type", "DIN-Rail", "", "", "", ""])
       + table(["Model No.", "Output V", "Output I"], ["MDR-60SC-05", "5 VDC", "6.5 A"], ["MDR-60SC-48", "48 VDC", "1.25 A"]))
SIP = (table(SPEC, ["Input Voltage Range", "5VDC", "4.75", "5", "5.3", "VDC"], ["Isolation Voltage", "60 s", "1.5", "", "", "kVDC"],
             ["Case Size", "In", "0.722 x 0.398 x 0.236", "", "", ""])
       + table(["Model No.", "Input", "Output V", "Output I (mA)"], ["MD105S-03", "5 VDC", "3.3", "250"],
               ["MD105D-12", "5 VDC", "±12", "1,000"]))
SUPPLY = (table(SPEC, ["Isolation Voltage", "", "3,000", "", "", "VDC"])
          + table(["Model No.", "Input", "Output 1", "Output 2"], ["IG480-12W", "12 VDC", "15V @ 200 mA", "-9.0V @ 200 mA"]))
DRIVER = (table(SPEC, ["Operating Temp Range", "", "-40", "", "+70", "ºC"])
          + table(["Model No.", "Input", "Output V"], ["IGD962-8AC", "+18V/-15V", "+8A/-8A"]))
TYPES = {1: "ACDC DIN Rail", 2: "DCDC SIP", 3: "igbt drivers", 4: "IGBT DC/DC Converters", 5: "Mystery"}


def product(slug: str, title: str, type_id: int) -> dict:
    return {"slug": slug, "title": {"rendered": title}, "link": f"{mpd.SITE}/products/{slug}/",
            "product_type": [type_id], "product_main_category": []}


PRODUCTS = [product("mdr-60sc", "MDR-60SC", 1), product("md100", "MD100", 2), product("ig480rw-12w", "IG480RW &#8211; 12W", 3),
            product("igd962-8ac", "IGD962-8AC", 4), product("x", "X1", 5), product("md100i", "MD100(I)", 2)]
PAGES = {"mdr-60sc": DIN, "md100": SIP, "ig480rw-12w": SUPPLY, "igd962-8ac": DRIVER, "md100i": SIP}


class Converting(unittest.TestCase):
    def setUp(self) -> None:
        self.rows, self.review = mpd.convert(PRODUCTS, TYPES, PAGES)

    def find(self, type_id: str, mpn: str) -> dict[str, str]:
        return next(r for r in self.rows[type_id] if r["mpn"] == mpn)

    def reviewed(self, mpn: str) -> list[str]:
        return [p for _, m, p in self.review if m == mpn]

    def test_ac_dc_series(self) -> None:
        r = self.find("ac_dc", "MDR-60SC")
        self.assertEqual((r["family"], r["package"], r["vin_min_v"], r["vin_max_v"], r["input_type"]), ("DIN rail", "DIN rail", "85", "264", "VAC"))
        self.assertEqual((r["vout_min_v"], r["vout_max_v"], r["iout_max_a"], r["power_w"]), ("5", "48", "6.5", "60"))
        self.assertEqual((r["isolation"], r["temp_range"], r["case"]), ("4,000 VAC", "-40 to +70 °C", "3.648 x 2.047 x 2.283 in"))
        self.assertTrue(r["datasheet_url"].endswith("MDR-60SC.pdf"))  # not the certificate
        self.assertEqual(r["description"], "60 W AC-DC power supply, 85–264 VAC in, 5 to 48 V out")  # no model list

    def test_dc_dc_series_with_units_in_the_heading(self) -> None:
        r = self.find("dc_dc", "MD100")
        self.assertEqual((r["package"], r["topology"], r["vin_min_v"], r["vin_max_v"]), ("SIP", "Isolated", "4.75", "5.3"))
        self.assertEqual((r["vout_min_v"], r["vout_max_v"], r["iout_max_a"], r["isolation"]), ("3.3", "12", "1", "1,500 VDC"))

    def test_swapped_igbt_labels_follow_the_specs(self) -> None:
        s = self.find("dc_dc", "IG480RW-12W")
        self.assertEqual((s["family"], s["vout_min_v"], s["vout_max_v"], s["iout_max_a"]), ("IGBT gate-drive supply", "9", "15", "0.2"))
        d = self.find("gate_driver", "IGD962-8AC")
        self.assertEqual((d["family"], d["peak_source_a"], d["peak_sink_a"]), ("IGBT driver", "8", "8"))
        self.assertIn("Supply +18V/-15V", d["notes"])
        self.assertTrue(self.reviewed("IG480RW-12W") and self.reviewed("IGD962-8AC"))

    def test_unknown_type_and_repeated_models_are_reported(self) -> None:
        self.assertIn("left out", self.reviewed("X1")[0])
        self.assertIn("same models as MD100", self.reviewed("MD100(I)")[0])
        self.find("dc_dc", "MD100(I)")  # kept

    def test_values(self) -> None:
        self.assertEqual(mpd.isolation_text("1.5 kVDC"), "1,500 VDC")
        self.assertEqual(mpd.isolation_text("Not Isolated"), "Not Isolated")
        self.assertEqual(mpd.amps("1500 mA"), 1.5)
        self.assertIsNone(mpd.amps("500 VDC"))  # a unit typo isn't guessed


if __name__ == "__main__":
    unittest.main()
