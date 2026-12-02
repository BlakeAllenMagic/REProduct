"""Tests for tools/scan_new_products.py (the monthly new-product scan)."""

from __future__ import annotations

import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import scan_new_products as s  # noqa: E402

LINECARD = {
    "categories": [{"id": "switch", "name": "Switches"}, {"id": "attenuator", "name": "Attenuators"}],
    "parts": [{"manufacturer": "UMS", "mpn": "CHS 5104", "category": "switch"}],
}


class ScanTests(unittest.TestCase):
    def setUp(self) -> None:
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dir = Path(tmp.name)

    def tool_output(self, rows: dict[str, list[str]], review: list[list[str]] | None = None) -> None:
        folder = self.dir / "ums"
        folder.mkdir(exist_ok=True)
        for old in folder.iterdir():
            old.unlink()
        for cid, mpns in rows.items():
            lines = ["manufacturer,mpn,description,datasheet_url,product_url"]
            lines += [f"UMS,{m},desc {m},,https://ums.example/{m}" for m in mpns]
            (folder / f"ums-{cid}.csv").write_text("\n".join(lines) + "\n", encoding="utf-8")
        (folder / "ums-review.json").write_text(json.dumps(review or []), encoding="utf-8")

    def run_scan(self, seen: dict, previous: dict, today: str) -> tuple[dict, dict]:
        return s.scan(self.dir, ["ums"], LINECARD, seen, previous, today)

    def test_first_scan_is_a_baseline_and_parts_on_the_card_are_skipped(self) -> None:
        self.tool_output({"switch": ["chs5104", "CHS5200"], "attenuator": ["CHT3091"]})
        report, seen = self.run_scan({}, {}, "2026-12-01")
        m = report["manufacturers"][0]
        self.assertEqual(m["status"], "ok")
        self.assertTrue(m["baseline"])
        # "chs5104" is "CHS 5104" on the card (case and spaces ignored).
        self.assertEqual(sorted(p["mpn"] for p in m["newParts"]), ["CHS5200", "CHT3091"])
        self.assertFalse(any(p["new"] for p in m["newParts"]))
        self.assertEqual(m["newParts"][0]["url"], "https://ums.example/CHT3091")
        self.assertEqual(len(seen), 3)  # the two parts, and when UMS was first scanned
        self.assertEqual(seen["UMS|scanned"], "2026-12-01")

    def test_a_later_scan_flags_only_what_it_reports_first(self) -> None:
        self.tool_output({"switch": ["CHS5200"]})
        report, seen = self.run_scan({}, {}, "2026-12-01")
        self.tool_output({"switch": ["CHS5200", "CHS9000"]})
        report, seen = self.run_scan(seen, report, "2027-01-01")
        m = report["manufacturers"][0]
        self.assertFalse(m["baseline"])
        by_mpn = {p["mpn"]: p for p in m["newParts"]}
        self.assertTrue(by_mpn["CHS9000"]["new"])
        self.assertFalse(by_mpn["CHS5200"]["new"])
        self.assertEqual(by_mpn["CHS5200"]["firstReported"], "2026-12-01")
        self.assertEqual(m["newParts"][0]["mpn"], "CHS9000")  # new ones first

    def test_a_baseline_that_found_nothing_still_counts(self) -> None:
        self.tool_output({"switch": ["CHS5104"]})  # everything already on the card
        report, seen = self.run_scan({}, {}, "2026-12-01")
        self.assertEqual(report["manufacturers"][0]["newParts"], [])
        self.tool_output({"switch": ["CHS5104", "CHS9000"]})
        report, seen = self.run_scan(seen, report, "2027-01-01")
        self.assertTrue(report["manufacturers"][0]["newParts"][0]["new"])

    def test_unmapped_products_become_new_product_types(self) -> None:
        self.tool_output({"switch": ["CHS5200"]})
        report, seen = self.run_scan({}, {}, "2026-12-01")
        review = [
            ["UMS", "CHX1", "table 'Doublers' isn't mapped to a product type; left out", "Omitted"],
            ["UMS", "CHX2", "table 'Doublers' isn't mapped to a product type; left out", "Omitted"],
            ["UMS", "CHS5200", "listed twice (also under Switches); kept once", "Note"],
        ]
        self.tool_output({"switch": ["CHS5200"]}, review)
        report, seen = self.run_scan(seen, report, "2027-01-01")
        types = report["manufacturers"][0]["newTypes"]
        self.assertEqual(len(types), 1)
        self.assertEqual(types[0]["name"], "Doublers")
        self.assertEqual(types[0]["count"], 2)
        self.assertEqual(types[0]["examples"], ["CHX1", "CHX2"])
        self.assertTrue(types[0]["new"])

    def test_a_failed_or_empty_scan_keeps_last_findings(self) -> None:
        self.tool_output({"switch": ["CHS5200"]})
        report, seen = self.run_scan({}, {}, "2026-12-01")
        self.tool_output({})  # no products at all: treated as a failure
        report2, seen2 = self.run_scan(seen, report, "2027-01-01")
        m = report2["manufacturers"][0]
        self.assertEqual(m["status"], "failed")
        self.assertIn("no products", m["error"])
        self.assertEqual([p["mpn"] for p in m["newParts"]], ["CHS5200"])
        self.assertEqual(seen2, seen)
        (self.dir / "ums" / "FAILED").write_text("HTTP 503", encoding="utf-8")
        report3, _ = self.run_scan(seen, report, "2027-01-01")
        self.assertEqual(report3["manufacturers"][0]["error"], "HTTP 503")

    def test_type_label(self) -> None:
        self.assertEqual(s.type_label("Category 'Relays' not mapped: left out"), "Relays")
        self.assertEqual(s.type_label("not in a known JFW section (rf-cables); left out"), "rf-cables")
        self.assertEqual(s.type_label("left out: unknown product category ['Lenses']"), "Lenses")
        note = "Not added: no specs published in a known section (https://www.psemi.com/products/integrated-products/switch-lna/)"
        self.assertTrue(s.UNMAPPED.search(note))
        self.assertEqual(s.type_label(note), "switch-lna")


if __name__ == "__main__":
    unittest.main()
