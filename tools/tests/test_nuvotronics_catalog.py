"""Tests for tools/nuvotronics/nuvotronics_catalog.py (Nuvotronics product pages -> sheet rows)."""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "nuvotronics"))

import nuvotronics_catalog as nuvo  # noqa: E402

HEAD = ["Product Name", "SKU", "Frequency (GHz)", "Dimensions", "Insertion Loss"]
PKG_HEAD = ["Product Name", "Frequency (GHz)", "Insertion Loss (AB)", "Return Loss (AB)", "Max Die Size (L x W x D)",
            "Package Size (L x W x D)", "DC Pins", "Lid #", "Data Sheet", "Buy"]


def page(cats: list[str], head: list[str], *rows: list[str], sku: str = "") -> str:
    th = "".join(f"<th>{h}</th>" for h in head)
    body = "".join("<tr>" + "".join(f"<td>{c}</td>" for c in r) + "</tr>" for r in rows)
    classes = " ".join(f"product_cat-{c}" for c in cats)
    sheet = f'<a href="/nuvotronics-{sku or rows[0][1]}-datasheet">Datasheet</a>'
    return f'<div class="product {classes}">{sheet}<script>x="<table>"</script><table><tr>{th}</tr>{body}</table></div>'


P = nuvo.SITE + "/product/"
PAGES = {
    P + "12-ghz-lowpass-filter/": page(["bandpass-filter", "low-pass-filters", "rf-filters"], HEAD,
                                         ["12 GHz Lowpass Filter", "PSFL12S", "12", "12.5 x 4.5 x 1.8 (mm)", "0.7 dB"],
                                         ["18 GHz Lowpass Filter", "PSFL18S", "18", "8.4 x 5.9 x 1.8 (mm)", "1.5 dB"]),
    P + "18-ghz-lowpass-filter/": page(["bandpass-filter", "low-pass-filters", "rf-filters"], HEAD,
                                         ["18 GHz Lowpass Filter", "PSFL18S", "18", "8.4 x 5.9 x 1.8 (mm)", "1.5 dB"]),
    P + "9-9-5-ghz-filter/": page(["4th-order-interdigital-filter", "bandpass-filter", "rf-filters"], HEAD,
                                    ["9 – 9.5 GHz 4th Order Interdigital Filter", "PSF1031758", "9 - 9.5 GHz", "9 x 7 x 1.7 (mm)", "1.4 dB"]),
    P + "4-channel/": page(["4-channel", "switched-filter-banks"], HEAD,
                            ["17.5 - 24 - 29.5 - 35 - 40 GHz 4-Channel", "PSB1030148", "17.5 - 24 - 29.5 - 35 - 40", "16.3 x 15.8 x 4 (mm)", "< 7.5 db"]),
    P + "3-channel-multiplexer/": page(["micro-multiplexers-mux"], HEAD,
                                         ["3-Channel Multiplexer", "PSM0206B3S", "0 - 2 - 3.5 - 6", "26.5 x 25.7 x 1.8 (mm)", "1.5 dB"]),
    P + "6-18-ghz-4-way-combiner/": page(["4-way-combiner", "rf-combiners"], HEAD,
                                           ["6 - 18 GHz 4-Way Combiner", "PSX12Q12W", "6 - 18", "49.7 x 13.9 x 1.6 (mm)", "0.5 dB"]),
    P + "18-60-ghz-spiral-antenna/": page(["wideband-antennas"], HEAD[:4],
                                            ["18 - 60 GHz Spiral Antenna", "PSA1850C", "18 - 60", "29.7 x 12.7 x 25.4 (mm)"]),
    P + "bridge/": page(["single-path-crossover"], HEAD,
                         ["Cross-Over Interconnect Bridge: PSTLC02S", "PSTLC02S", "DC - 67", "3 x 1.6 x 0.4 (mm)", "0.2 dB"]),
    P + "rf-mmwave-package-psp1028107/": page(["standard-mmwave-packages"], PKG_HEAD,
                                                ["PolyStrata® Package: PSP1028107", "55 - 90", "0.6 dB", "12", "2.71 x 2.55 x 0.1 (mm)",
                                                 "6 x 6 x 0.7 (mm)", "12", "1028940-004", "", ""], sku="PSP1028107"),
    P + "mystery/": page(["something-new"], HEAD, ["Thing", "PSZ1", "1 - 2", "", ""]),
}
SHEETS = {"PSFL12S": "https://www.nuvotronics.com/wp-content/uploads/PSFL12S.pdf"}


class Converting(unittest.TestCase):
    def setUp(self) -> None:
        self.rows, self.review = nuvo.convert(PAGES, SHEETS)

    def find(self, type_id: str, mpn: str) -> dict[str, str]:
        return next(r for r in self.rows[type_id] if r["mpn"] == mpn)

    def test_lowpass_filter(self) -> None:
        r = self.find("filter", "PSFL12S")
        self.assertEqual((r["family"], r["pass_min_ghz"], r["pass_max_ghz"], r["insertion_loss_db"]), ("Lowpass", "0", "12", "0.7"))
        self.assertEqual((r["case"], r["datasheet_url"]), ("12.5 x 4.5 x 1.8 mm", SHEETS["PSFL12S"]))

    def test_related_product_is_kept_once_with_its_own_page(self) -> None:
        self.assertEqual([r["mpn"] for r in self.rows["filter"]].count("PSFL18S"), 1)
        self.assertEqual(self.find("filter", "PSFL18S")["product_url"], P + "18-ghz-lowpass-filter/")

    def test_ghz_in_the_frequency_cell(self) -> None:
        r = self.find("filter", "PSF1031758")
        self.assertEqual((r["family"], r["pass_min_ghz"], r["pass_max_ghz"]), ("Bandpass (interdigital)", "9", "9.5"))

    def test_filter_bank(self) -> None:
        r = self.find("filter", "PSB1030148")
        self.assertEqual((r["family"], r["bands"], r["pass_min_ghz"], r["pass_max_ghz"], r["insertion_loss_db"]),
                         ("Filter banks", "4", "17.5", "40", "7.5"))

    def test_multiplexer(self) -> None:
        r = self.find("diplexer", "PSM0206B3S")
        self.assertEqual((r["kind"], r["low_min_ghz"], r["low_max_ghz"], r["high_min_ghz"], r["high_max_ghz"]),
                         ("3-channel multiplexer", "0", "2", "3.5", "6"))
        self.assertIn("2–3.5 GHz", r["notes"])

    def test_combiner_antenna_bridge_package(self) -> None:
        self.assertEqual(self.find("power_divider", "PSX12Q12W")["ways"], "4")
        a = self.find("antenna", "PSA1850C")
        self.assertEqual((a["family"], a["freq_min_ghz"], a["freq_max_ghz"]), ("Spiral", "18", "60"))
        b = self.find("adapter", "PSTLC02S")
        self.assertEqual((b["family"], b["freq_min_ghz"], b["freq_max_ghz"]), ("Cross-over interconnect", "0", "67"))
        k = self.find("adapter", "PSP1028107")
        self.assertEqual((k["family"], k["freq_min_ghz"], k["freq_max_ghz"]), ("MMIC package", "55", "90"))
        self.assertIn("DC pins 12", k["details"])

    def test_unknown_category_and_missing_datasheet_are_reported(self) -> None:
        self.assertTrue(any(m == "PSZ1" and "left out" in p for _, m, p in self.review))
        self.assertTrue(any(m == "PSA1850C" and "no datasheet" in p for _, m, p in self.review))

    def test_datasheet_forwarding_page(self) -> None:
        fwd = '<meta http-equiv="refresh" content="0;url=/wp-content/uploads/2025/06/Nuvotronics-PSTLC04W-Datasheet.pdf">'
        self.assertEqual(nuvo.pdf_from_forward(fwd), nuvo.SITE + "/wp-content/uploads/2025/06/Nuvotronics-PSTLC04W-Datasheet.pdf")


if __name__ == "__main__":
    unittest.main()
