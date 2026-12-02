"""Tests for tools/find_thumbnails.py (product thumbnails for the newest parts)."""

from __future__ import annotations

import io
import json
import sys
import tempfile
import unittest
from email.message import EmailMessage
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import find_thumbnails as ft  # noqa: E402


def png(width: int = 400, height: int = 300) -> bytes:
    from PIL import Image

    out = io.BytesIO()
    Image.new("RGB", (width, height), (200, 30, 30)).save(out, "PNG")
    return out.getvalue()


PAGE = '<html><head><meta property="og:image" content="/img/part.png"></head></html>'


class FakeFetcher:
    def __init__(self, routes: dict[str, bytes]):
        self.routes = routes
        self.asked: list[str] = []

    def get(self, url: str, limit: int = 0) -> bytes:
        self.asked.append(url)
        if url not in self.routes:
            raise OSError("HTTP 404")
        return self.routes[url]


def card(*parts: tuple[str, str, str]) -> dict:
    return {
        "parts": [
            {"id": pid, "manufacturer": "Acme", "mpn": pid.upper(), "productUrl": url, "added": added}
            for pid, url, added in parts
        ]
    }


class HelpersTests(unittest.TestCase):
    def test_image_url_from_html(self) -> None:
        self.assertEqual(ft.image_url_from_html(PAGE, "https://acme.example/p/x/"), "https://acme.example/img/part.png")
        tw = '<meta name="twitter:image" content="https://cdn.example/a.jpg?w=1&amp;h=2">'
        self.assertEqual(ft.image_url_from_html(tw, "https://acme.example/"), "https://cdn.example/a.jpg?w=1&h=2")
        self.assertIsNone(ft.image_url_from_html("<html></html>", "https://acme.example/"))

    def test_make_thumb_fits_the_box_as_webp(self) -> None:
        from PIL import Image

        thumb = ft.make_thumb(png(800, 400))
        self.assertTrue(ft.is_image(thumb))
        with Image.open(io.BytesIO(thumb)) as img:
            self.assertEqual(img.format, "WEBP")
            self.assertEqual(img.size, (160, 80))

    def test_newest_parts(self) -> None:
        c = card(("a", "", "2026-01-01T00:00:00Z"), ("b", "", "2026-03-01T00:00:00Z"), ("c", "", "2026-03-01T00:00:00Z"))
        self.assertEqual([p["id"] for p in ft.newest_parts(c, 2)], ["b", "c"])

    def test_saved_page_photos_from_an_mht(self) -> None:
        msg = EmailMessage()
        msg["Snapshot-Content-Location"] = "https://semiconductors.teledyne-e2v.com/products/qormino/?model=X"
        msg.make_mixed()
        page = EmailMessage()
        page.set_content('<meta property="og:image" content="https://semiconductors.teledyne-e2v.com/img/q.png">', subtype="html")
        page["Content-Location"] = "https://semiconductors.teledyne-e2v.com/products/qormino/?model=X"
        image = EmailMessage()
        image.set_content(png(), maintype="image", subtype="png")
        image["Content-Location"] = "https://semiconductors.teledyne-e2v.com/img/q.png"
        msg.attach(page)
        msg.attach(image)
        with tempfile.TemporaryDirectory() as tmp:
            (Path(tmp) / "qormino.mht").write_bytes(msg.as_bytes())
            photos = ft.saved_page_photos(Path(tmp))
        self.assertEqual(list(photos), ["semiconductors.teledyne-e2v.com/products/qormino"])
        self.assertTrue(ft.is_image(photos["semiconductors.teledyne-e2v.com/products/qormino"]))


class FindTests(unittest.TestCase):
    def setUp(self) -> None:
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.thumbs = Path(tmp.name)

    def run_find(self, linecard, records, fetcher, saved=None, newest=10, today="2027-01-10"):
        return ft.find(linecard, records, self.thumbs, saved or {}, fetcher, newest, today, log=lambda _: None)

    def test_a_product_page_photo_becomes_a_thumbnail(self) -> None:
        c = card(("a", "https://acme.example/p/a/", "2027-01-01T00:00:00Z"))
        fetcher = FakeFetcher({"https://acme.example/p/a/": PAGE.encode(), "https://acme.example/img/part.png": png()})
        records = self.run_find(c, {}, fetcher)
        r = records["a"]
        self.assertEqual(r["source"], "https://acme.example/img/part.png")
        self.assertTrue((self.thumbs / f"{r['sha256']}.webp").exists())
        # Checked recently: not asked again.
        fetcher.asked.clear()
        self.assertEqual(self.run_find(c, records, fetcher, today="2027-01-20"), records)
        self.assertEqual(fetcher.asked, [])
        # After 30 days it is.
        self.run_find(c, records, fetcher, today="2027-02-15")
        self.assertIn("https://acme.example/p/a/", fetcher.asked)

    def test_bot_check_sites_are_never_fetched(self) -> None:
        url = "https://semiconductors.teledyne-e2v.com/products/qormino/?model=X"
        c = card(("q", url, "2027-01-01T00:00:00Z"))
        fetcher = FakeFetcher({})
        records = self.run_find(c, {}, fetcher)
        self.assertEqual(fetcher.asked, [])
        self.assertIn("save the product page", records["q"]["note"])
        records = self.run_find(c, {}, fetcher, saved={"semiconductors.teledyne-e2v.com/products/qormino": png()})
        self.assertEqual(records["q"]["source"], "saved page")
        # The saved page deleted later: the photo stays.
        self.assertEqual(self.run_find(c, records, fetcher, today="2027-06-01")["q"], records["q"])

    def test_a_failure_keeps_the_last_thumbnail(self) -> None:
        c = card(("a", "https://acme.example/p/a/", "2027-01-01T00:00:00Z"))
        ok = FakeFetcher({"https://acme.example/p/a/": PAGE.encode(), "https://acme.example/img/part.png": png()})
        records = self.run_find(c, {}, ok)
        later = self.run_find(c, records, FakeFetcher({}), today="2027-03-01")
        self.assertEqual(later["a"]["sha256"], records["a"]["sha256"])
        self.assertIn("kept", later["a"]["note"])
        # A page that names no photo: no thumbnail, noted.
        none = self.run_find(card(("b", "https://acme.example/p/b/", "2027-01-02T00:00:00Z")), {},
                             FakeFetcher({"https://acme.example/p/b/": b"<html></html>"}))
        self.assertNotIn("sha256", none["b"])
        self.assertIn("names no photo", none["b"]["note"])

    def test_only_the_newest_parts_and_old_files_are_removed(self) -> None:
        c = card(("old", "https://acme.example/p/o/", "2026-01-01T00:00:00Z"),
                 ("new", "https://acme.example/p/n/", "2027-01-01T00:00:00Z"))
        (self.thumbs / f"{'0' * 64}.webp").write_bytes(b"x")
        fetcher = FakeFetcher({"https://acme.example/p/n/": PAGE.encode(), "https://acme.example/img/part.png": png()})
        records = self.run_find(c, {"old": {"sha256": "0" * 64}}, fetcher, newest=1)
        self.assertEqual(list(records), ["new"])
        self.assertEqual(ft.prune(self.thumbs, records), [f"{'0' * 64}.webp"])
        self.assertEqual(len(list(self.thumbs.glob("*.webp"))), 1)


if __name__ == "__main__":
    unittest.main()
