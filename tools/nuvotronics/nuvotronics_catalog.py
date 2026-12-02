#!/usr/bin/env python3
"""Nuvotronics catalog -> rows for the line card tabs.

Nuvotronics (PolyStrata) lists each product on its own page on
www.nuvotronics.com (a WordPress shop; the pages are in its product sitemap).
Every page has one spec table: product name, SKU, frequency (GHz),
dimensions and insertion loss; the mmWave package pages have a longer one.
A page sometimes lists a related product too; each SKU is kept once.

- The "Datasheet" button opens /nuvotronics-<SKU>-datasheet/, a short page
  that forwards to the PDF; the PDF's address is read from it.
- robots.txt is missing (404), so nothing is disallowed; requests are 2 s
  apart.
- Values are copied as published. A frequency is one number (a lowpass
  cutoff), a range ("17.7 - 20.2") or a list of band edges for a multiplexer
  or filter bank ("0 - 2 - 3.5 - 6"); "DC" is 0.

Usage:
  python3 tools/nuvotronics/nuvotronics_catalog.py --fetch --out build/nuvotronics
  python3 tools/nuvotronics/nuvotronics_catalog.py --pages saved/ --out build/nuvotronics
"""

from __future__ import annotations

import argparse
import csv
import html as htmllib
import json
import re
import sys
import time
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any

MANUFACTURER = "Nuvotronics"
SITE = "https://www.nuvotronics.com"
SITEMAP = f"{SITE}/product-sitemap.xml"
UA = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 "
    "(KHTML, like Gecko) Version/18.0 Safari/605.1.15"
)
DELAY_S = 2.0
NUM = r"\d+(?:\.\d+)?"


def text_of(fragment: str) -> str:
    return re.sub(r"\s+", " ", htmllib.unescape(re.sub(r"<[^>]+>", " ", fragment))).strip()


def page_info(page: str) -> dict[str, Any]:
    """The page's product categories, datasheet link and spec table rows."""
    cats = sorted(set(re.findall(r"product_cat-([a-z0-9-]+)", page)))
    sheet = re.search(r'href="([^"]*nuvotronics-[^"/]+-datasheet)/?"', page)
    body = re.sub(r"(?s)<(script|style|svg|noscript)[^>]*>.*?</\1>", "", page)
    table = re.search(r"(?s)<table.*?</table>", body)
    rows: list[dict[str, str]] = []
    if table:
        trs = re.findall(r"(?s)<tr.*?</tr>", table.group(0))
        cells = [[text_of(c) for c in re.findall(r"(?s)<t[hd][^>]*>(.*?)</t[hd]>", tr)] for tr in trs]
        if cells:
            rows = [dict(zip(cells[0], r)) for r in cells[1:] if r and r[0]]
    return {"cats": cats, "sheet": sheet.group(1) if sheet else "", "rows": rows}


def sku_of(row: dict[str, str]) -> str:
    if row.get("SKU"):
        return row["SKU"].strip()
    m = re.search(r":\s*([A-Z0-9-]+)\s*$", row.get("Product Name", ""))
    return m.group(1) if m else ""


def edges(freq: str) -> list[str]:
    """'17.7 - 20.2' -> ['17.7', '20.2'], 'DC - 67' -> ['0', '67'], '12' -> ['12']."""
    out = []
    freq = re.sub(r"\s*GHz\s*$", "", freq.strip(), flags=re.I)
    for part in re.split(r"\s*[-–]\s*", freq):
        part = part.strip()
        if part.upper() == "DC":
            out.append("0")
        elif re.fullmatch(NUM, part):
            out.append(part)
        else:
            return []
    return out


def first_number(value: str) -> str:
    m = re.search(NUM, value or "")
    return m.group(0) if m else ""


def size(value: str) -> str:
    """'12.5 x 4.5 x 1.8 (mm)' -> '12.5 x 4.5 x 1.8 mm'."""
    return re.sub(r"\s*\((mm|in)\)\s*$", r" \1", (value or "").strip())


def kind_of(cats: list[str], name: str) -> tuple[str, str]:
    """(product type, family) from the page's shop categories."""
    c = set(cats)
    if "switched-filter-banks" in c:
        return "filter", "Filter banks"
    if "wideband-antennas" in c:
        return "antenna", "Sinuous" if "sinuous" in name.lower() else "Spiral"
    if "rf-filters" in c or "bandpass-filter" in c:
        if "lowpass" in name.lower():
            return "filter", "Lowpass"
        if "4th-order-interdigital-filter" in c:
            return "filter", "Bandpass (interdigital)"
        if "wideband-filters" in c:
            return "filter", "Bandpass (wideband)"
        return "filter", "Bandpass"
    if "micro-multiplexers-mux" in c or "diplexer" in c:
        return "diplexer", "Diplexer" if "diplexer" in name.lower() else "Multiplexer"
    if "rf-combiners" in c:
        return "power_divider", "Combiner"
    if "rf-couplers" in c:
        return "coupler", "Directional coupler" if "directional" in name.lower() else "90° hybrid coupler"
    if "rf-mmwave-interconnect-transmission-lines-crossovers" in c or "single-path-crossover" in c:
        return "adapter", "Cross-over interconnect"
    if "standard-mmwave-packages" in c or "device-specific-mmwave-packages" in c:
        return "adapter", "MMIC package"
    return "", ""


def convert(pages: dict[str, str], sheets: dict[str, str]) -> tuple[dict[str, list[dict[str, str]]], list[list[str]]]:
    """pages: {product page url: html}; sheets: {SKU: datasheet PDF url}."""
    rows: dict[str, list[dict[str, str]]] = {}
    review: list[list[str]] = []
    seen: dict[str, str] = {}
    # A page's own product is its first table row; others are related products
    # listed again. Read the own rows first so each SKU keeps its own page.
    infos = {url: page_info(page) for url, page in pages.items()}
    entries = []
    for url, info in infos.items():
        for i, row in enumerate(info["rows"]):
            entries.append((i, url, info, row))
    for _, url, info, row in sorted(entries, key=lambda e: (e[0], e[1])):
        sku = sku_of(row)
        if not sku or sku in seen:
            continue
        name = row.get("Product Name", "").replace("“", '"').replace("”", '"')
        type_id, family = kind_of(info["cats"], name)
        if not type_id:
            review.append([MANUFACTURER, sku, f"left out: unknown product category {info['cats']}"])
            continue
        seen[sku] = url
        f = edges(row.get("Frequency (GHz)", ""))
        il = first_number(row.get("Insertion Loss", "") or row.get("Insertion Loss (AB)", ""))
        dims = size(row.get("Dimensions", ""))
        base = {"manufacturer": MANUFACTURER, "mpn": sku, "datasheet_url": sheets.get(sku, ""),
                "product_url": url, "description": f"{name}, PolyStrata" if "PolyStrata" not in name else name,
                "family": family}
        if not f and not row.get("Matching Device"):
            review.append([MANUFACTURER, sku, f"frequency not read: {row.get('Frequency (GHz)', '')!r}"])
        if type_id == "filter":
            r = {**base, "package": "Surface mount", "case": dims, "insertion_loss_db": il}
            if family == "Lowpass" and len(f) == 1:
                r.update(pass_min_ghz="0", pass_max_ghz=f[0])
            elif len(f) >= 2:
                r.update(pass_min_ghz=f[0], pass_max_ghz=f[-1])
            if family == "Filter banks":
                r["bands"] = str(len(f) - 1)
                r["description"] = f"{len(f) - 1}-channel switched filter bank, {f[0]} to {f[-1]} GHz, PolyStrata"
        elif type_id == "diplexer":
            r = {**base, "package": "Surface mount", "case": dims,
                 "kind": family if family == "Diplexer" else f"{len(f) - 1}-channel multiplexer"}
            if len(f) >= 3:
                r.update(low_min_ghz=f[0], low_max_ghz=f[1], high_min_ghz=f[-2], high_max_ghz=f[-1])
                r["notes"] = "Bands: " + ", ".join(f"{a}–{b} GHz" for a, b in zip(f, f[1:]))
                if il:
                    r["notes"] += f"; insertion loss {il} dB"
        elif type_id == "power_divider":
            r = {**base, "package": "Surface mount", "case": dims, "kind": "Combiner",
                 "ways": first_number(re.search(r"(\d+)-Way", name).group(1)) if re.search(r"(\d+)-Way", name) else "",
                 "insertion_loss_db": il}
            if len(f) >= 2:
                r.update(freq_min_ghz=f[0], freq_max_ghz=f[-1])
        elif type_id == "coupler":
            r = {**base, "package": "Surface mount", "case": dims, "insertion_loss_db": il}
            if len(f) >= 2:
                r.update(freq_min_ghz=f[0], freq_max_ghz=f[-1])
        elif type_id == "antenna":
            r = {**base, "case": dims}
            if len(f) >= 2:
                r.update(freq_min_ghz=f[0], freq_max_ghz=f[-1])
        else:  # adapter: interconnect bridges and mmWave packages
            r = {**base, "package": "Surface mount"}
            if len(f) >= 2:
                r.update(freq_min_ghz=f[0], freq_max_ghz=f[-1])
            elif len(f) == 1:  # "50": up to 50 GHz
                r.update(freq_max_ghz=f[0])
            if family == "MMIC package":
                parts = []
                if row.get("Matching Device"):
                    parts.append(f"For {row.get('Manufacturer', '').strip()} {row['Matching Device']}".replace("For  ", "For "))
                    r["description"] = f"PolyStrata mmWave package for {row.get('Manufacturer', '')} {row['Matching Device']}".replace("  ", " ")
                else:
                    r["description"] = f"PolyStrata mmWave package, {row.get('Frequency (GHz)', '')} GHz"
                for label, key in (("IL", "Insertion Loss (AB)"), ("RL", "Return Loss (AB)"),
                                   ("max die", "Max Die Size (L x W x D)"), ("package", "Package Size (L x W x D)"),
                                   ("DC pins", "DC Pins"), ("lid", "Lid #")):
                    v = row.get(key, "").strip()
                    if v:
                        v = size(v)
                        if label == "RL" and re.fullmatch(NUM, v):
                            v += " dB"
                        parts.append(f"{label} {v}")
                r["details"] = "; ".join(parts)
            else:
                r["details"] = "; ".join(x for x in (f"IL {il} dB" if il else "", dims) if x)
        if not r["datasheet_url"]:
            review.append([MANUFACTURER, sku, "no datasheet found"])
        rows.setdefault(type_id, []).append(r)
    for items in rows.values():
        items.sort(key=lambda x: x["mpn"].casefold())
    return rows, review


def get(url: str) -> str:
    # Links read from pages can hold non-ASCII letters (e.g. "ω"): send them
    # percent-encoded, as a browser does (characters already encoded stay).
    url = urllib.parse.quote(url, safe=":/?#[]@!$&'()*+,;=%~")
    request = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(request, timeout=90) as resp:
        return resp.read().decode("utf-8", errors="replace")


def pdf_from_forward(page: str) -> str:
    m = re.search(r'url=([^"\'\s>]+\.pdf)', page) or re.search(r'href="([^"]+\.pdf)"', page)
    if not m:
        return ""
    link = m.group(1)
    return SITE + link if link.startswith("/") else link


def fetch() -> tuple[dict[str, str], dict[str, str]]:
    urls = [SITE + u if u.startswith("/") else u for u in re.findall(r"<loc>([^<]+)</loc>", get(SITEMAP))]
    pages: dict[str, str] = {}
    for url in (u for u in urls if "/product/" in u):
        time.sleep(DELAY_S)
        pages[url] = get(url)
        print(f"read {url}", file=sys.stderr)
    sheets: dict[str, str] = {}
    for info in (page_info(p) for p in pages.values()):
        link = info["sheet"]
        sku = re.search(r"nuvotronics-([^/]+)-datasheet", link)
        if not sku or sku.group(1) in sheets:
            continue
        time.sleep(DELAY_S)
        forward = (SITE + link if link.startswith("/") else link).rstrip("/") + "/"
        sheets[sku.group(1)] = pdf_from_forward(get(forward))
    return pages, sheets


def write(rows: dict[str, list[dict[str, str]]], out: Path, categories: Path) -> None:
    import yaml

    cats = {c["id"]: c for c in yaml.safe_load(categories.read_text(encoding="utf-8"))["categories"]}
    out.mkdir(parents=True, exist_ok=True)
    for cid, items in rows.items():
        keys = ["manufacturer", "mpn", "description", "datasheet_url", "product_url"] + [s["key"] for s in cats[cid]["specs"]]
        missing = {k for item in items for k, v in item.items() if v} - set(keys)
        if missing:
            raise SystemExit(f"{cid}: categories.yaml has no column for {sorted(missing)}")
        with (out / f"nuvotronics-{cid}.csv").open("w", encoding="utf-8", newline="") as f:
            w = csv.DictWriter(f, fieldnames=keys, extrasaction="ignore", lineterminator="\n")
            w.writeheader()
            w.writerows(items)


def main(argv: list[str] | None = None) -> int:
    repo = Path(__file__).resolve().parents[2]
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    source = ap.add_mutually_exclusive_group(required=True)
    source.add_argument("--fetch", action="store_true", help="download the product pages (2 s apart)")
    source.add_argument("--pages", type=Path, help="a folder of saved pages (<slug>.html) and sheets.json")
    ap.add_argument("--out", type=Path, required=True)
    ap.add_argument("--categories", type=Path, default=repo / "data" / "categories.yaml")
    a = ap.parse_args(argv)
    if a.fetch:
        pages, sheets = fetch()
    else:
        pages = {f"{SITE}/product/{f.stem}/": f.read_text(encoding="utf-8", errors="replace")
                 for f in sorted(a.pages.glob("*.html"))}
        sheets = json.loads((a.pages / "sheets.json").read_text(encoding="utf-8"))
    rows, review = convert(pages, sheets)
    write(rows, a.out, a.categories)
    # Each row gets its category (tools/review_category.py) for the Sheet's _Review tab.
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
    from review_category import with_category

    (a.out / "nuvotronics-review.json").write_text(json.dumps(with_category(review), indent=1), encoding="utf-8")
    for cid, items in sorted(rows.items()):
        print(f"{cid}: {len(items)} parts")
    print(f"{len(review)} rows to review")
    return 0


if __name__ == "__main__":
    sys.exit(main())
