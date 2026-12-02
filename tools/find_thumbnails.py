#!/usr/bin/env python3
"""Product thumbnails for the newest parts (the app's NPI carousel).

For each of the newest parts on the line card (by their "added" time), this
finds a product photo, shrinks it to a small square-ish WebP and saves it as
public/thumbs/<sha256>.webp. data/thumbs.json records what each part got, so
the next run doesn't ask again for 30 days. build_linecard.py publishes it as
each part's "thumb", which the app saves with the datasheets for offline use.

Where the photo comes from:
  - The part's product page: the photo the page names for link previews
    (<meta property="og:image">, or twitter:image / image_src). One request
    at a time per website, 2 s apart, with a browser User-Agent.
  - Teledyne e2v's sites sit behind a bot check, so they're never fetched.
    Their photos come from the part's datasheet instead: the PDF is read
    from our own datasheet site (rf-datasheets.pages.dev, never e2v's), and
    the product photo is picked from its first page (see datasheet_photo).
    Such a record is checked again only when the datasheet changes.
  - A product page the rep saved from a browser as an .mht file in
    data/saved-pages/ (a saved page includes its images) wins over both. A
    part uses the saved page whose address matches its product page
    (ignoring anything after "?"). A photo found that way is kept even after
    the saved page is deleted.

Parts that drop out of the newest ones lose their thumbnail (record and file).
Nothing here touches the Google Sheet or the datasheets.

  python3 tools/find_thumbnails.py              (updates thumbs, rebuilds linecard.json if anything changed)
  python3 tools/find_thumbnails.py --newest 50 --no-build
"""

from __future__ import annotations

import argparse
import email
import hashlib
import html
import io
import json
import re
import sys
import time
import urllib.parse
import urllib.request
from datetime import date, datetime, timedelta, timezone
from email import policy
from pathlib import Path
from typing import Any, Callable
from urllib.parse import urljoin, urlsplit

ROOT = Path(__file__).resolve().parents[1]
UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15"
INTERVAL = 2.0  # seconds between requests to one website
RECHECK_DAYS = 30
SIZE = 160  # px: the longest side (shown at about 44 px, sharp on 3x screens)
MAX_IMAGE_BYTES = 8 * 1024 * 1024
MAX_PDF_BYTES = 26 * 1024 * 1024  # the datasheet site holds files up to 25 MiB
DATASHEET_SITE = "https://rf-datasheets.pages.dev"
# Sites with a bot check: photos only from saved pages, never fetched.
SAVED_ONLY_HOSTS = ("teledyne-e2v.com", "teledynespaceimaging.com")

IMAGE_META = [
    re.compile(r"""<meta[^>]+(?:property|name)=["'](?:og:image(?::secure_url)?|twitter:image)["'][^>]*>""", re.I),
    re.compile(r"""<link[^>]+rel=["']image_src["'][^>]*>""", re.I),
]


def image_url_from_html(page: str, base: str) -> str | None:
    """The photo a product page names for link previews, as an absolute URL."""
    for pattern in IMAGE_META:
        for tag in pattern.findall(page):
            attr = re.search(r"""(?:content|href)=["']([^"']+)["']""", tag, re.I)
            if attr and attr.group(1).strip():
                return urljoin(base, html.unescape(attr.group(1).strip()))
    return None


def is_image(body: bytes) -> bool:
    return (
        body.startswith(b"\x89PNG")
        or body.startswith(b"\xff\xd8\xff")
        or (body[:4] == b"RIFF" and body[8:12] == b"WEBP")
        or body.startswith((b"GIF87a", b"GIF89a"))
    )


def make_thumb(body: bytes) -> bytes:
    """The photo shrunk to fit SIZE x SIZE, as WebP (transparency kept)."""
    from PIL import Image

    with Image.open(io.BytesIO(body)) as img:
        img.load()
        img = img.convert("RGBA") if img.mode in ("P", "LA", "RGBA") or "transparency" in img.info else img.convert("RGB")
        img.thumbnail((SIZE, SIZE), Image.LANCZOS)
        out = io.BytesIO()
        img.save(out, "WEBP", quality=82, method=6)
        return out.getvalue()


def _background_share(img: Any) -> float:
    """The share of an image that is transparent or near white (64 px sample)."""
    small = img.convert("RGBA")
    small.thumbnail((64, 64))
    px = list(small.get_flattened_data() if hasattr(small, "get_flattened_data") else small.getdata())
    return sum(1 for r, g, b, a in px if a < 40 or min(r, g, b) > 225) / max(len(px), 1)


def _trim(img: Any) -> Any:
    """The image cropped to what isn't background, with a small margin."""
    from PIL import Image, ImageChops

    rgba = img.convert("RGBA")
    white = Image.new("RGBA", rgba.size, (255, 255, 255, 255))
    flat = Image.alpha_composite(white, rgba).convert("RGB")
    diff = ImageChops.difference(flat, Image.new("RGB", rgba.size, (255, 255, 255))).convert("L")
    box = diff.point(lambda v: 255 if v > 30 else 0).getbbox()
    if not box:
        return rgba
    pad = round(max(box[2] - box[0], box[3] - box[1]) * 0.03)
    return rgba.crop((max(box[0] - pad, 0), max(box[1] - pad, 0),
                      min(box[2] + pad, rgba.width), min(box[3] + pad, rgba.height)))


def datasheet_photo(pdf: bytes) -> bytes | None:
    """The product photo on a datasheet's first page, as PNG, or None.

    Datasheets put the product photo on the front page, next to logos,
    banners and (for image sensors) example scenes. The photo is the largest
    image that is
      - not long and thin (at most 2.5 times as wide as tall, or the other
        way round): that leaves out logos and banners;
      - at least 40 pt on each side: that leaves out icons;
      - a cutout: 20 to 90 % of it is transparent or white around the
        product. Scene photos fill their frame (under 10 %).
    The image is taken out of the PDF as it is stored (with its transparency),
    not rendered from the page, so text or banners behind it don't come along.
    """
    import pypdfium2 as pdfium
    import pypdfium2.raw as pdfium_raw

    best: tuple[float, Any] | None = None
    doc = pdfium.PdfDocument(pdf)
    try:
        if len(doc) == 0:
            return None
        for obj in doc[0].get_objects(filter=[pdfium_raw.FPDF_PAGEOBJ_IMAGE]):
            left, bottom, right, top = obj.get_bounds()
            w, h = right - left, top - bottom
            if min(w, h) < 40 or max(w, h) > 2.5 * min(w, h):
                continue
            try:
                img = obj.get_bitmap(render=True).to_pil()
            except Exception:  # an image pdfium can't decode: skip it
                continue
            if not 0.2 <= _background_share(img) <= 0.9:
                continue
            if best is None or w * h > best[0]:
                best = (w * h, img)
    finally:
        doc.close()
    if best is None:
        return None
    out = io.BytesIO()
    _trim(best[1]).save(out, "PNG")
    return out.getvalue()


def page_key(url: str) -> str:
    """A product page address without its query, for matching saved pages."""
    parts = urlsplit(url)
    return f"{parts.netloc.lower()}{parts.path.rstrip('/')}"


def saved_page_photos(folder: Path) -> dict[str, bytes]:
    """{page key: photo bytes} from the .mht pages saved in `folder`."""
    photos: dict[str, bytes] = {}
    for path in sorted(folder.glob("*.mht*")) if folder.is_dir() else []:
        msg = email.message_from_bytes(path.read_bytes(), policy=policy.default)
        page_url = msg.get("Snapshot-Content-Location", "")
        parts = {str(p.get("Content-Location", "")): p for p in msg.walk() if not p.is_multipart()}
        page_html = next(
            (p.get_content() for p in parts.values() if p.get_content_type() == "text/html"), ""
        )
        if not page_url:
            page_url = next((loc for loc, p in parts.items() if p.get_content_type() == "text/html"), "")
        image = image_url_from_html(page_html, page_url) if page_html else None
        part = parts.get(image or "")
        if part is None and image:
            # Saved pages may store the address percent-encoded differently.
            want = urllib.parse.unquote(image)
            part = next((p for loc, p in parts.items() if urllib.parse.unquote(loc) == want), None)
        if part is not None:
            body = part.get_payload(decode=True) or b""
            if is_image(body):
                photos[page_key(page_url)] = body
    return photos


class Fetcher:
    """One request at a time per website, INTERVAL seconds apart."""

    def __init__(self, interval: float = INTERVAL, opener: Callable[..., Any] = urllib.request.urlopen):
        self.interval = interval
        self.opener = opener
        self.last: dict[str, float] = {}

    def get(self, url: str, limit: int = MAX_IMAGE_BYTES) -> bytes:
        url = urllib.parse.quote(url, safe=":/?#[]@!$&'()*+,;=%~")
        host = urlsplit(url).netloc.lower()
        wait = self.last.get(host, 0) + self.interval - time.monotonic()
        if wait > 0:
            time.sleep(wait)
        try:
            request = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "*/*"})
            with self.opener(request, timeout=60) as resp:
                body = resp.read(limit + 1)
        finally:
            self.last[host] = time.monotonic()
        if len(body) > limit:
            raise ValueError("too big")
        return body


def newest_parts(linecard: dict[str, Any], count: int) -> list[dict[str, Any]]:
    """The `count` newest parts, newest first (ties in line card order)."""
    dated = [(p.get("added") or "", i, p) for i, p in enumerate(linecard.get("parts", [])) if p.get("added")]
    dated.sort(key=lambda t: (t[0], -t[1]), reverse=True)
    return [p for _, _, p in dated[:count]]


def find(
    linecard: dict[str, Any],
    records: dict[str, dict[str, Any]],
    thumbs_dir: Path,
    saved_pages: dict[str, bytes],
    fetcher: Fetcher,
    newest: int,
    today: str,
    log: Callable[[str], None] = print,
    datasheet_site: str = DATASHEET_SITE,
) -> dict[str, dict[str, Any]]:
    """The updated records. Writes new thumbnails into thumbs_dir."""
    since = (date.fromisoformat(today) - timedelta(days=RECHECK_DAYS)).isoformat()
    out: dict[str, dict[str, Any]] = {}
    from_pdf: dict[str, bytes | None] = {}  # datasheet sha -> photo (parts can share a datasheet)

    def photo_from_datasheet(sha: str) -> bytes | None:
        if sha not in from_pdf:
            url = f"{datasheet_site.rstrip('/')}/datasheets/{sha}.pdf"
            pdf = fetcher.get(url, MAX_PDF_BYTES)
            if not pdf.startswith(b"%PDF"):
                raise OSError("the datasheet site didn't return a PDF")
            from_pdf[sha] = datasheet_photo(pdf)
        return from_pdf[sha]

    for part in newest_parts(linecard, newest):
        pid, page = part["id"], part.get("productUrl") or ""
        old = records.get(pid)
        saved_only = any(urlsplit(page).netloc.lower().endswith(h) for h in SAVED_ONLY_HOSTS)
        saved = saved_pages.get(page_key(page)) if page else None
        # Bot-check sites: the photo comes from the datasheet, so the record
        # depends on which datasheet it is, not on when it was checked.
        sheet = ((part.get("datasheet") or {}).get("sha256") or None) if saved_only else None
        # A photo from a saved page is kept (the page may have been deleted since).
        if old and old.get("source") == "saved page" and not saved and (thumbs_dir / f"{old['sha256']}.webp").exists():
            out[pid] = old
            continue
        if saved_only:
            fresh = old and old.get("page") == page and "datasheet" in old and old["datasheet"] == sheet
        else:
            fresh = old and old.get("page") == page and old.get("checked", "") >= since
        if fresh and not saved and (not old.get("sha256") or (thumbs_dir / f"{old['sha256']}.webp").exists()):
            out[pid] = old
            continue
        record: dict[str, Any] = {"page": page, "checked": today}
        try:
            if saved:
                body, record["source"] = saved, "saved page"
            elif not page:
                raise LookupError("no product page")
            elif saved_only:
                record["datasheet"] = sheet
                if not sheet:
                    raise LookupError("site has a bot check and there's no datasheet to take a photo from")
                body = photo_from_datasheet(sheet)
                if body is None:
                    raise LookupError("no product photo on the datasheet's first page")
                record["source"] = "datasheet"
            else:
                found = image_url_from_html(fetcher.get(page, 4 * 1024 * 1024).decode("utf-8", "replace"), page)
                if not found:
                    raise LookupError("the product page names no photo")
                body, record["source"] = fetcher.get(found), found
            if not is_image(body):
                raise LookupError("not an image")
            thumb = make_thumb(body)
            sha = hashlib.sha256(thumb).hexdigest()
            (thumbs_dir / f"{sha}.webp").write_bytes(thumb)
            record.update(sha256=sha, bytes=len(thumb))
            log(f"THUMB    {part['manufacturer']} {part['mpn']}: {len(thumb) / 1024:.1f} KB")
        except Exception as error:  # one part never stops the run
            if old and old.get("sha256") and (thumbs_dir / f"{old['sha256']}.webp").exists():
                record = {**old, "checked": today, "note": f"kept: {error}"}
                log(f"KEPT     {part['manufacturer']} {part['mpn']}: {error}")
            else:
                record["note"] = str(error)
                log(f"NONE     {part['manufacturer']} {part['mpn']}: {error}")
            if saved_only:
                # Nothing to find on this datasheet: not asked again until it
                # changes. A download that failed: tried again next run.
                if isinstance(error, LookupError):
                    record["datasheet"] = sheet
                else:
                    record.pop("datasheet", None)
        out[pid] = record

    # A bot-check part with no datasheet (e.g. a memory size of a module whose
    # datasheet is filed under another size) shares the photo of a part on the
    # same product page. Worked out again every run, so it follows that photo.
    by_id = {p["id"]: p for p in linecard.get("parts", [])}
    for pid, record in out.items():
        if "datasheet" not in record or record["datasheet"] or record.get("source") == "saved page":
            continue
        donor = next((
            (by_id[other]["mpn"], r) for other, r in out.items()
            if other != pid and r.get("page") == record["page"] and r.get("source") == "datasheet" and r.get("sha256")
        ), None)
        if donor:
            out[pid] = {"page": record["page"], "checked": record["checked"], "datasheet": None,
                        "source": f"same product page as {donor[0]}",
                        "sha256": donor[1]["sha256"], "bytes": donor[1]["bytes"]}
        elif record.get("source", "").startswith("same product page"):
            out[pid] = {"page": record["page"], "checked": record["checked"], "datasheet": None,
                        "note": "site has a bot check and there's no datasheet to take a photo from"}
    return out


def prune(thumbs_dir: Path, records: dict[str, dict[str, Any]]) -> list[str]:
    """Delete thumbnails no part uses any more. Returns their names."""
    used = {f"{r['sha256']}.webp" for r in records.values() if r.get("sha256")}
    gone = [p.name for p in thumbs_dir.glob("*.webp") if p.name not in used]
    for name in gone:
        (thumbs_dir / name).unlink()
    return gone


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--newest", type=int, default=50, help="how many of the newest parts get a thumbnail")
    ap.add_argument("--linecard", type=Path, default=ROOT / "public" / "linecard.json")
    ap.add_argument("--data", type=Path, default=ROOT / "data")
    ap.add_argument("--thumbs", type=Path, default=ROOT / "public" / "thumbs")
    ap.add_argument("--saved-pages", type=Path, default=ROOT / "data" / "saved-pages")
    ap.add_argument("--datasheet-site", default=DATASHEET_SITE, help="where datasheets are read from (bot-check sites only)")
    ap.add_argument("--no-build", action="store_true", help="don't rebuild linecard.json")
    a = ap.parse_args(argv)

    records_path = a.data / "thumbs.json"
    records = json.loads(records_path.read_text(encoding="utf-8")) if records_path.exists() else {}
    linecard = json.loads(a.linecard.read_text(encoding="utf-8"))
    a.thumbs.mkdir(parents=True, exist_ok=True)
    today = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    updated = find(linecard, records, a.thumbs, saved_page_photos(a.saved_pages), Fetcher(), a.newest, today,
                   datasheet_site=a.datasheet_site)
    removed = prune(a.thumbs, updated)

    with_photo = sum(1 for r in updated.values() if r.get("sha256"))
    print(f"Thumbnails: {with_photo} of the {len(updated)} newest parts have one; {len(removed)} old files removed.")
    if updated == records:
        print("No change.")
        return 0
    records_path.write_text(json.dumps(dict(sorted(updated.items())), indent=1) + "\n", encoding="utf-8")
    thumbs_changed = {pid: r.get("sha256") for pid, r in updated.items()} != {pid: r.get("sha256") for pid, r in records.items()}
    if thumbs_changed and not a.no_build:
        sys.path.insert(0, str(ROOT / "tools"))
        import build_linecard  # noqa: E402

        return build_linecard.main(["--data", str(a.data), "--out", str(a.linecard)])
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
