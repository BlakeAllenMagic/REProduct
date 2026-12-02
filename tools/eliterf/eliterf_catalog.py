#!/usr/bin/env python3
"""eliteRF (Elite RF LLC) catalog -> rows for the line card tabs.

eliteRF's website (eliterf.com forwards to eliterfllc.com, a WordPress site)
has a page per product group ("2 GHz - 6 GHz", "RF Amplifier Modules", "Test
Equipment"...). Each holds one table: part number, frequency range (MHz),
Psat (watts), gain (dB), mode (CW or pulsed), supply voltage, size, and a
datasheet PDF link. The solid-state microwave generators have pages of their
own with a similar table.

- The pages are listed in the site's product-category sitemap. robots.txt
  allows everything; requests are 2 s apart.
- Many parts are listed on several pages (by band and by kind); their values
  are the same everywhere, so each part is kept once. A part that differs
  between pages is listed for review.
- Values are copied as published. MHz becomes GHz (÷1000). Psat is kept in
  watts as published and also given in dBm (10·log10(W×1000), 0.1 dB).
- Some parts are listed with a part number only. They're kept (with the page
  link) and listed for review; their specs aren't guessed from the part
  number, which doesn't follow one pattern.
- The generators' power supplies are left out and listed for review.

Usage:
  python3 tools/eliterf/eliterf_catalog.py --fetch --out build/eliterf
  python3 tools/eliterf/eliterf_catalog.py --pages saved/ --out build/eliterf
"""

from __future__ import annotations

import argparse
import csv
import html as htmllib
import json
import math
import re
import sys
import time
import urllib.parse
import urllib.request
from decimal import Decimal, InvalidOperation
from pathlib import Path
from typing import Any

MANUFACTURER = "eliteRF"
SITE = "https://eliterfllc.com"
SITEMAP = f"{SITE}/product-cat-sitemap.xml"
GENERATOR_PAGES = [
    f"{SITE}/2450mhz-solid-state-microwave-generators/",
    f"{SITE}/915mhz-solid-state-microwave-generators/",
    f"{SITE}/27-12mhz-microwave-generator/",
]
UA = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 "
    "(KHTML, like Gecko) Version/18.0 Safari/605.1.15"
)
DELAY_S = 2.0

# Part number prefix -> family. eliteRF's pages say "MB Series represents RF
# Amplifier Module | AB Series represents Rack Mount RF Amplifier | DB Series
# represents Rack Mount RF Amplifier with Display"; the other prefixes are
# placed by the pages that list them (modules, rack mount, high-power systems,
# low-noise amplifiers, mini package, test equipment).
FAMILIES: dict[str, str] = {
    "MA": "Module", "MB": "Module", "MP": "Module",
    "MM": "Mini module",
    "ML": "LNA",
    "AA": "Rack mount", "AB": "Rack mount", "AP": "Rack mount",
    "DA": "Rack mount w/ display", "DB": "Rack mount w/ display", "DP": "Rack mount w/ display",
    "HP": "High-power system", "HS": "High-power system",
}
TEST_FAMILIES = {"SPA": "S-Series", "SA": "S-Series", "SP": "S-Series Pro"}
# Pages whose name says something a table row doesn't.
PAGE_NOTES = {
    "rf-microwave-power-amplifiers-for-emc-testing": "For EMC testing",
}


def text_of(fragment: str) -> str:
    return re.sub(r"\s+", " ", htmllib.unescape(re.sub(r"<[^>]+>", " ", fragment))).strip()


def page_tables(page: str) -> list[dict[str, Any]]:
    """Every table on a page: [{heads, rows: [{cells, pdf}]}]."""
    page = re.sub(r"(?s)<(script|style)[^>]*>.*?</\1>", "", page)
    out = []
    for table in re.findall(r"(?s)<table.*?</table>", page):
        rows = re.findall(r"(?s)<tr.*?</tr>", table)
        if not rows:
            continue
        heads = [text_of(c) for c in re.findall(r"(?s)<t[hd][^>]*>(.*?)</t[hd]>", rows[0])]
        body = []
        for row in rows[1:]:
            cells = [text_of(c) for c in re.findall(r"(?s)<t[hd][^>]*>(.*?)</t[hd]>", row)]
            if not cells or not cells[0]:
                continue
            pdf = re.findall(r'href="([^"]+\.pdf)"', row, re.I)
            body.append({"cells": cells, "pdf": pdf[0] if pdf else ""})
        out.append({"heads": heads, "rows": body})
    return out


def plain(value: Decimal) -> str:
    """A decimal without an exponent or trailing zeros ("0.0003", "47", "12.4")."""
    text = format(value.normalize(), "f")
    return text.rstrip("0").rstrip(".") if "." in text else text


def decimal(value: str) -> Decimal | None:
    value = value.replace(",", "").strip()
    try:
        return Decimal(value)
    except InvalidOperation:
        return None


def ghz(mhz: str) -> str:
    d = decimal(mhz)
    return plain(d / 1000) if d is not None else ""


def watts(value: str) -> str:
    """'50' -> '50', '6 KW' -> '6000'."""
    m = re.fullmatch(r"([\d.,]+)\s*(k?w)?", value.strip(), re.I)
    if not m:
        return ""
    d = decimal(m.group(1))
    if d is None:
        return ""
    if (m.group(2) or "").lower() == "kw":
        d *= 1000
    return plain(d)


def dbm_from_w(w: str) -> str:
    d = decimal(w)
    if d is None or d <= 0:
        return ""
    return plain(Decimal(str(round(10 * math.log10(float(d) * 1000), 1))))


def w_from_dbm(dbm: str) -> str:
    """Watts to 3 significant figures, as plain text ('31' dBm -> '1.26')."""
    d = decimal(dbm)
    if d is None:
        return ""
    w = 10 ** (float(d) / 10) / 1000
    return plain(Decimal(f"{w:.3g}"))


def supply(value: str) -> str:
    """'28 (VDC)' -> '28 VDC', '100 - 240 VAC' -> '100-240 VAC'."""
    value = re.sub(r"\(([^)]*)\)", r"\1", value)
    value = re.sub(r"\s*[-–]\s*", "-", value)
    value = re.sub(r"(\d)(V[AD]C)", r"\1 \2", value)  # "220VAC" -> "220 VAC"
    return re.sub(r"\s+", " ", value).strip()


def mode(value: str) -> str:
    return {"CW": "CW", "PULSED": "Pulsed", "CW / PULSED": "CW / Pulsed", "CW/PULSE": "CW / Pulsed"}.get(
        re.sub(r"\s+", " ", value.strip().upper()), value.strip()
    )


def family_of(mpn: str) -> str:
    return FAMILIES.get(mpn[:2].upper(), "")


def page_name(url: str) -> str:
    return url.rstrip("/").rsplit("/", 1)[-1]


def collect(pages: dict[str, str]) -> tuple[dict[str, dict[str, Any]], list[list[str]]]:
    """{mpn: {values, pdf, pages}} over every page, and review rows for conflicts."""
    parts: dict[str, dict[str, Any]] = {}
    review: list[list[str]] = []
    for url, page in pages.items():
        for table in page_tables(page):
            for row in table["rows"]:
                values = {h: c for h, c in zip(table["heads"], row["cells"]) if h not in ("Datasheet", "Quote")}
                mpn = row["cells"][0]
                seen = parts.get(mpn)
                if seen is None:
                    parts[mpn] = {"values": values, "pdf": row["pdf"], "pages": [url]}
                    continue
                seen["pages"].append(url)
                seen["pdf"] = seen["pdf"] or row["pdf"]
                if values != seen["values"]:
                    review.append([MANUFACTURER, mpn, f"listed differently on {page_name(url)}; the first listing is used"])
    return parts, review


def best_page(urls: list[str], counts: dict[str, int]) -> str:
    """The most specific page listing a part: the one with the fewest parts."""
    return min(urls, key=lambda u: (counts.get(u, 0), u))


def convert(pages: dict[str, str]) -> tuple[dict[str, list[dict[str, str]]], list[list[str]]]:
    parts, review = collect(pages)
    counts: dict[str, int] = {}
    for p in parts.values():
        for u in p["pages"]:
            counts[u] = counts.get(u, 0) + 1
    rows: dict[str, list[dict[str, str]]] = {"amplifier": [], "test_system": [], "microwave_generator": []}

    ids: dict[str, str] = {}  # the app's part id ignores punctuation and case
    for mpn in sorted(parts, key=str.casefold):
        p = parts[mpn]
        key = re.sub(r"[^a-z0-9]", "", mpn.lower())
        if key in ids:
            review.append([MANUFACTURER, mpn, f"left out: differs from {ids[key]} only by punctuation; check which is right"])
            continue
        ids[key] = mpn
        v = p["values"]
        pdf = p["pdf"]
        page = best_page(p["pages"], counts)
        names = {page_name(u) for u in p["pages"]}
        base = {"manufacturer": MANUFACTURER, "mpn": mpn, "datasheet_url": pdf, "product_url": page}

        if "Freq Min. MHz" in v:  # the generator pages' table: a generator, or its power supply
            fmin = v.get("Freq Min. MHz", "")
            if decimal(fmin) is None:
                review.append([MANUFACTURER, mpn, f"left out: not a generator ({fmin} {v.get('Freq Max. MHz', '')})".strip()])
                continue
            power = watts(v.get("Psat (Watts)", "") or v.get("Power watts", ""))
            f1, f2 = ghz(fmin), ghz(v.get("Freq Max. MHz", ""))
            family = "RF module" if mpn.upper().endswith("RF") else "Generator"
            span = f"{f1} to {f2} GHz" if decimal(fmin) >= 1000 else f"{plain(decimal(fmin))} to {v.get('Freq Max. MHz', '')} MHz"
            rows["microwave_generator"].append({
                **base,
                "description": f"Solid-state microwave generator{' RF module' if family == 'RF module' else ''}, {span}, {power} W",
                "family": family,
                "freq_min_ghz": f1, "freq_max_ghz": f2, "power_w": power,
                "efficiency_pct": v.get("Efficiency %", ""),
                "mode": mode(v.get("Mode", "")), "supply": supply(v.get("Voltage", "")),
            })
            if not pdf:
                review.append([MANUFACTURER, mpn, "no datasheet link on eliteRF's page"])
            continue

        fmin, fmax = v.get("Freq-min (MHz)", ""), v.get("Freq-max (MHz)", "")
        if fmin == "0" and fmax == "0":  # eliteRF's "not applicable"
            fmin = fmax = ""
        f1, f2 = ghz(fmin), ghz(fmax)
        notes = [PAGE_NOTES[n] for n in sorted(names) if n in PAGE_NOTES]

        if "test-equipment" in names:
            prefix = next(k for k in sorted(TEST_FAMILIES, key=len, reverse=True) if mpn.upper().startswith(k))
            if v.get("Voltage"):
                notes.append(f"Supply {supply(v['Voltage'])}")
            span = f", {f1} to {f2} GHz" if f2 else ""
            rows["test_system"].append({
                **base,
                "description": f"Test Bench in a Box all-in-one RF test system ({TEST_FAMILIES[prefix]}){span}",
                "family": TEST_FAMILIES[prefix], "freq_min_ghz": f1, "freq_max_ghz": f2,
                "notes": "; ".join(notes),
            })
            if not pdf:
                review.append([MANUFACTURER, mpn, "no datasheet link on eliteRF's page"])
            continue

        family = family_of(mpn)
        if not family:
            review.append([MANUFACTURER, mpn, f"unknown series {mpn[:2]!r}; family left blank"])
        psat_w = watts(v.get("Psat (watts)", ""))
        m = mode(v.get("Mode", ""))
        if m:
            notes.insert(0, m)
        kind = "Low-noise amplifier" if family == "LNA" else "RF power amplifier"
        where = {"Module": "module", "Mini module": "mini module", "Rack mount": "rack mount",
                 "Rack mount w/ display": "rack mount with display", "High-power system": "system"}.get(family, "")
        desc = " ".join(x for x in [kind, where] if x)
        if f2:
            desc += f", {f1} to {f2} GHz"
        if psat_w and family != "LNA":
            desc += f", {psat_w} W"
        size = v.get("Size (Inches)", "")
        rows["amplifier"].append({
            **base,
            "description": desc,
            "family": family,
            "freq_min_ghz": f1, "freq_max_ghz": f2,
            "gain_db": v.get("Gain (dB)", "") if decimal(v.get("Gain (dB)", "")) is not None else "",
            "psat_dbm": dbm_from_w(psat_w), "psat_w": psat_w,
            "voltage": supply(v.get("Voltage", "")),
            "case": f"{size.lower()} in" if re.fullmatch(r"[\d.]+ x [\d.]+ x [\d.]+", size.lower()) else size,
            "notes": "; ".join(notes),
        })
        if not f2 and not psat_w:
            review.append([MANUFACTURER, mpn, "eliteRF lists only the part number: specs left blank"])
        elif not pdf:
            review.append([MANUFACTURER, mpn, "no datasheet link on eliteRF's page"])
    return rows, review


def get(url: str) -> str:
    # Links read from pages can hold non-ASCII letters (e.g. "ω"): send them
    # percent-encoded, as a browser does (characters already encoded stay).
    url = urllib.parse.quote(url, safe=":/?#[]@!$&'()*+,;=%~")
    request = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(request, timeout=90) as resp:
        return resp.read().decode("utf-8", errors="replace")


def fetch() -> dict[str, str]:
    urls = re.findall(r"<loc>([^<]+)</loc>", get(SITEMAP)) + GENERATOR_PAGES
    pages = {}
    for url in urls:
        time.sleep(DELAY_S)
        pages[url] = get(url)
        print(f"read {url}", file=sys.stderr)
    return pages


def saved(folder: Path) -> dict[str, str]:
    """Saved copies, named after each page's last path part (<name>.html)."""
    return {
        f"{SITE}/{'' if '-generator' in f.stem else 'product/'}{f.stem}/": f.read_text(encoding="utf-8", errors="replace")
        for f in sorted(folder.glob("*.html"))
    }


def write(rows: dict[str, list[dict[str, str]]], out: Path, categories: Path) -> None:
    import yaml

    cats = {c["id"]: c for c in yaml.safe_load(categories.read_text(encoding="utf-8"))["categories"]}
    out.mkdir(parents=True, exist_ok=True)
    for cid, items in rows.items():
        keys = ["manufacturer", "mpn", "description", "datasheet_url", "product_url"] + [s["key"] for s in cats[cid]["specs"]]
        missing = {k for item in items for k, v in item.items() if v} - set(keys)
        if missing:
            raise SystemExit(f"{cid}: categories.yaml has no column for {sorted(missing)}")
        with (out / f"eliterf-{cid}.csv").open("w", encoding="utf-8", newline="") as f:
            w = csv.DictWriter(f, fieldnames=keys, extrasaction="ignore", lineterminator="\n")
            w.writeheader()
            w.writerows(items)


def main(argv: list[str] | None = None) -> int:
    repo = Path(__file__).resolve().parents[2]
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    source = ap.add_mutually_exclusive_group(required=True)
    source.add_argument("--fetch", action="store_true", help="download the product pages (2 s apart)")
    source.add_argument("--pages", type=Path, help="a folder of saved copies instead")
    ap.add_argument("--out", type=Path, required=True)
    ap.add_argument("--categories", type=Path, default=repo / "data" / "categories.yaml")
    a = ap.parse_args(argv)
    pages = fetch() if a.fetch else saved(a.pages)
    rows, review = convert(pages)
    write(rows, a.out, a.categories)
    # Each row gets its category (tools/review_category.py) for the Sheet's _Review tab.
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
    from review_category import with_category

    (a.out / "eliterf-review.json").write_text(json.dumps(with_category(review), indent=1), encoding="utf-8")
    for cid, items in sorted(rows.items()):
        print(f"{cid}: {len(items)} parts")
    print(f"{len(review)} rows to review")
    return 0


if __name__ == "__main__":
    sys.exit(main())
