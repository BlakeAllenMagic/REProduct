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
  - Teledyne e2v's sites sit behind a bot check, so they're never fetched:
    their photos come from product pages the rep saved from a browser as
    .mht files in data/saved-pages/ (a saved page includes its images). A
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
) -> dict[str, dict[str, Any]]:
    """The updated records. Writes new thumbnails into thumbs_dir."""
    since = (date.fromisoformat(today) - timedelta(days=RECHECK_DAYS)).isoformat()
    out: dict[str, dict[str, Any]] = {}
    for part in newest_parts(linecard, newest):
        pid, page = part["id"], part.get("productUrl") or ""
        old = records.get(pid)
        saved_only = any(urlsplit(page).netloc.lower().endswith(h) for h in SAVED_ONLY_HOSTS)
        saved = saved_pages.get(page_key(page)) if page else None
        # A photo from a saved page is kept (the page may have been deleted since).
        if old and old.get("source") == "saved page" and not saved and (thumbs_dir / f"{old['sha256']}.webp").exists():
            out[pid] = old
            continue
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
                raise LookupError("site has a bot check: save the product page as .mht in data/saved-pages/")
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
        out[pid] = record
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
    ap.add_argument("--no-build", action="store_true", help="don't rebuild linecard.json")
    a = ap.parse_args(argv)

    records_path = a.data / "thumbs.json"
    records = json.loads(records_path.read_text(encoding="utf-8")) if records_path.exists() else {}
    linecard = json.loads(a.linecard.read_text(encoding="utf-8"))
    a.thumbs.mkdir(parents=True, exist_ok=True)
    today = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    updated = find(linecard, records, a.thumbs, saved_page_photos(a.saved_pages), Fetcher(), a.newest, today)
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
