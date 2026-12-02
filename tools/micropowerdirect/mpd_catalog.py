#!/usr/bin/env python3
"""MicroPower Direct catalog -> rows for the line card tabs (one row per series).

MicroPower Direct (micropowerdirect.com, a WordPress site) publishes its
product list as data (wp-json/wp/v2/products, with each series' category and
type). Each series page has a spec table (Parameter / Min / Typ / Max / Units),
a model table (Model No., input, output voltage and current) and a datasheet
PDF.

- One row per series. The description gives the specs the series' models
  share (power, input range, output range), not the individual models.
- Vin is the series' input range (VAC for AC-DC), Vout the lowest and highest
  output voltage across its models (sign ignored), Iout the highest output
  current, power the "Up to N W" in its key features.
- robots.txt allows the product pages; requests are 2 s apart.

Usage:
  python3 tools/micropowerdirect/mpd_catalog.py --fetch --out build/mpd
  python3 tools/micropowerdirect/mpd_catalog.py --pages saved/ --out build/mpd
    (saved/ holds products.json, product_type.json, product_main_category.json
    and prod/<slug>.html)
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

MANUFACTURER = "MicroPower Direct"
SITE = "https://micropowerdirect.com"
UA = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 "
    "(KHTML, like Gecko) Version/18.0 Safari/605.1.15"
)
DELAY_S = 2.0
NUM = r"[-+±]?\d[\d,]*(?:\.\d+)?|[-+±]?\.\d+"

# MicroPower Direct product type -> (line card type, family, package).
TYPES: dict[str, tuple[str, str, str]] = {
    "DCDC SIP": ("dc_dc", "Isolated DC-DC", "SIP"),
    "DC/DC DIP": ("dc_dc", "Isolated DC-DC", "DIP"),
    "DC/DC SMD Package": ("dc_dc", "Isolated DC-DC", "SMD"),
    "DCDC Modules": ("dc_dc", "Isolated DC-DC", "Module"),
    "Medical DCDC": ("dc_dc", "Medical DC-DC", ""),
    "DCDC PHOTOVOLTAIC": ("dc_dc", "Photovoltaic DC-DC", "Module"),
    "DCDC Railway": ("dc_dc", "Railway DC-DC", "Module"),
    "POL Board Mount": ("dc_dc", "POL regulator", "Board mount"),
    "IGBT DC/DC Converters": ("dc_dc", "IGBT gate-drive supply", ""),
    "igbt drivers": ("gate_driver", "IGBT driver", ""),
    "ACDC Power Modules": ("ac_dc", "Encapsulated module", "Encapsulated module"),
    "ACDC DIN Rail": ("ac_dc", "DIN rail", "DIN rail"),
    "ACDC Enclosed": ("ac_dc", "Enclosed", "Enclosed"),
    "ACDC Open Frame": ("ac_dc", "Open frame", "Open frame"),
    "ACDC U Channel": ("ac_dc", "U-channel", "U-channel"),
    "Medical ACDC": ("ac_dc", "Medical", ""),
}
# When a series has several types, the more specific family wins.
FAMILY_FIRST = ["Medical ACDC", "Medical DCDC", "DCDC Railway", "DCDC PHOTOVOLTAIC"]


def text_of(fragment: str) -> str:
    return re.sub(r"\s+", " ", htmllib.unescape(re.sub(r"<[^>]+>", " ", fragment))).strip()


def tables(page: str) -> list[list[list[str]]]:
    body = re.sub(r"(?s)<(script|style|svg|noscript)[^>]*>.*?</\1>", "", page)
    out = []
    for t in re.findall(r"(?s)<table.*?</table>", body):
        rows = [[text_of(c) for c in re.findall(r"(?s)<t[hd][^>]*>(.*?)</t[hd]>", r)] for r in re.findall(r"(?s)<tr.*?</tr>", t)]
        out.append([r for r in rows if any(r)])
    return out


def num(value: str) -> float | None:
    m = re.search(NUM, value or "")
    if not m:
        return None
    try:
        return float(m.group(0).replace(",", "").replace("±", "").replace("+", ""))
    except ValueError:
        return None


def fmt(value: float | None) -> str:
    if value is None:
        return ""
    return f"{value:.4f}".rstrip("0").rstrip(".")


def blocks(spec: list[list[str]]) -> dict[str, list[dict[str, str]]]:
    """Parameter table -> {parameter: [{cond, min, typ, max, unit}]}; continuation rows join the one above."""
    if not spec:
        return {}
    head = spec[0]
    idx = {h: i for i, h in enumerate(head) if h in ("Min", "Typ", "Max", "Units")}
    out: dict[str, list[dict[str, str]]] = {}
    current = ""
    for row in spec[1:]:
        if row and row[0]:
            current = re.sub(r"\s*\(.*$", "", row[0]).strip()
        if not current:
            continue
        get = lambda k: row[idx[k]].strip() if k in idx and idx[k] < len(row) else ""
        first = min(idx.values()) if idx else len(row)
        cond = " ".join(c for c in row[1:first] if c).strip()
        out.setdefault(current, []).append({"cond": cond, "min": get("Min"), "typ": get("Typ"), "max": get("Max"),
                                            "unit": get("Units"), "cells": " ".join(row[1:])})
    return out


def input_range(params: dict[str, list[dict[str, str]]], ac: bool) -> tuple[float | None, float | None, str]:
    rows = params.get("Input Voltage Range", [])
    unit = ""
    found: dict[str, list[float]] = {}
    for r in rows:
        unit = r["unit"] or unit
        u = "VAC" if ("AC" in r["cond"].upper() and "DC" not in r["cond"].upper()) else r["unit"] or unit
        lo, hi = num(r["min"]), num(r["max"])
        if lo is None and hi is None:
            continue
        found.setdefault(u or "VDC", []).extend(v for v in (lo, hi) if v is not None)
    want = "VAC" if ac and "VAC" in found else ("VDC" if "VDC" in found else next(iter(found), ""))
    if want and found.get(want):
        vals = found[want]
        return min(vals), max(vals), want
    return None, None, ""


def first_value(params: dict[str, list[dict[str, str]]], name: str) -> str:
    for r in params.get(name, []):
        for k in ("min", "typ", "max"):
            v = r[k]
            if v:
                unit = r["unit"] if not re.search(r"[A-Za-z]", v) else ""  # "5,000 VAC" has its own
                return f"{v} {unit}".strip() if num(v) is not None else v
    return ""


def isolation_text(value: str) -> str:
    """'4000 VAC' / '4,000 VAC' / '1.5 kVDC' -> '4,000 VAC' / '1,500 VDC'; other text as is."""
    m = re.fullmatch(r"([\d,.]+)\s*(k?)(V(?:AC|DC|rms)?)", value.strip(), re.I)
    if not m:
        return value
    v = num(m.group(1))
    if v is None:
        return value
    if m.group(2).lower() == "k":
        v *= 1000
    unit = m.group(3)[0].upper() + m.group(3)[1:].upper() if m.group(3).lower() != "vrms" else "Vrms"
    return f"{v:,.0f} {unit}" if float(v).is_integer() else f"{v:,} {unit}"


def temp_range(params: dict[str, list[dict[str, str]]]) -> str:
    for r in params.get("Operating Temp Range", []):
        lo, hi = num(r["min"]), num(r["max"])
        if lo is not None and hi is not None:
            return f"{fmt(lo)} to {'+' if hi > 0 else ''}{fmt(hi)} °C"
    return ""


def case_size(params: dict[str, list[dict[str, str]]]) -> str:
    for r in params.get("Case Size", []):
        m = re.search(r"\d*\.?\d+\s*x\s*\d*\.?\d+(?:\s*x\s*\d*\.?\d+)?", r["cells"])
        if m:
            unit = "mm" if r["cond"].lower() == "mm" else "in"
            return f"{re.sub(r'\s+', ' ', m.group(0))} {unit}"
    return ""


def package_type(params: dict[str, list[dict[str, str]]]) -> str:
    for r in params.get("Package Type", []):
        v = (r["cond"] or r["min"] or r["cells"]).strip()
        if v:
            return v
    return ""


def amps(value: str) -> float | None:
    v = (value or "").strip()
    n = num(v)
    if n is None:
        return None
    if re.search(r"\bmA\b", v, re.I):
        return abs(n) / 1000
    if re.search(r"\bA\b|\dA", v):
        return abs(n)
    return None  # a typo in the unit ("500 VDC" for a current): not guessed


def models(table: list[list[str]]) -> tuple[list[str], list[float], list[float], list[str], bool]:
    """(model numbers, |output volts|, output amps, input texts, outputs are currents only).

    Output columns are "Output V" / "Output I", or "Output 1" / "Output 2"
    holding both ("15V @ 200 mA"). A heading may carry the unit
    ("Output I (mA)") with bare numbers below it.
    """
    if not table:
        return [], [], [], [], False
    head = table[0]
    cols = lambda *names: [i for i, h in enumerate(head) if any(n.lower() in h.lower() for n in names)]
    vcols, icols = cols("Output V", "Output 1", "Output 2"), cols("Output I", "Output Current", "Output 1", "Output 2")
    vi = next(iter(cols("Input")), None)
    names, volts, currents, inputs = [], [], [], []
    amps_only = True
    for row in table[1:]:
        if not row or not row[0].strip() or row[0] == head[0]:
            continue
        names.append(row[0].strip())
        cell = lambda i: row[i] if i is not None and i < len(row) else ""
        for c in vcols:
            vtext = cell(c)
            if "V" in vtext.upper():
                found = re.findall(rf"({NUM})\s*V", vtext)
                # "+15/-5 VDC": every number before the unit is a voltage
                found += re.findall(rf"({NUM})\s*/", vtext) if re.search(rf"{NUM}\s*/\s*{NUM}\s*V", vtext) else []
            elif re.search(r"\dA|\bA\b", vtext):
                found = []
            else:
                found = re.findall(NUM, vtext)  # bare numbers under an "Output V" heading
            if found:
                amps_only = False
            for m in found:
                v = num(m)
                if v is not None and v != 0:
                    volts.append(abs(v))
        for c in icols:
            itext = cell(c).split("@")[-1].split("/")[0]
            if itext and num(itext) is not None and not re.search(r"[A-Za-z]", itext):
                itext += " mA" if "(mA)" in head[c] else (" A" if "(A)" in head[c] else "")
            a = amps(itext)
            if a is not None:
                currents.append(a)
        if cell(vi):
            inputs.append(cell(vi))
    return names, volts, currents, inputs, amps_only and bool(names)


def power_from(page: str) -> str:
    text = text_of(page)
    m = re.search(r"Up to (\d+(?:\.\d+)?)\s*W(?:atts?)?\b", text, re.I) or re.search(r"\b(\d+(?:\.\d+)?)\s*W(?:att)?s? Output Power", text, re.I)
    return m.group(1) if m else ""


def datasheet(page: str) -> str:
    pdfs = sorted(set(re.findall(r'href="([^"]+\.pdf)"', page)))
    pdfs = [p for p in pdfs if not re.search(r"CoC|Overview|Certificate|Cert\b", p, re.I)]
    best = [p for p in pdfs if "datasheet" in p.lower()] or pdfs
    return best[0] if best else ""


def convert(products: list[dict[str, Any]], types: dict[int, str], pages: dict[str, str]) -> tuple[dict[str, list[dict[str, str]]], list[list[str]]]:
    rows: dict[str, list[dict[str, str]]] = {}
    review: list[list[str]] = []
    seen_models: dict[tuple[str, ...], str] = {}
    for p in sorted(products, key=lambda x: htmllib.unescape(x["title"]["rendered"]).casefold()):
        series = re.sub(r"\s*[–-]\s*", "-", htmllib.unescape(p["title"]["rendered"]).strip())  # "IG480RW – 12W"
        page = pages.get(p["slug"], "")
        names_t = [types.get(i, "") for i in p.get("product_type", [])]
        known = [n for n in names_t if n in TYPES]
        if not known:
            review.append([MANUFACTURER, series, f"left out: unknown product type {names_t}"])
            continue
        base_t = next((n for n in known if n not in FAMILY_FIRST), known[0])
        type_id, family, package = TYPES[base_t]
        fam_t = next((n for n in FAMILY_FIRST if n in known), None)
        if fam_t:
            family = TYPES[fam_t][1] if TYPES[fam_t][0] != "ac_dc" else "Medical"
        if not page:
            review.append([MANUFACTURER, series, "product page not read; specs left blank"])
        tabs = tables(page)
        spec = tabs[0] if tabs and tabs[0] and tabs[0][0] and tabs[0][0][0] == "Parameter" else []
        model_t = tabs[-1] if tabs and tabs[-1] and tabs[-1][0] and re.match(r"M?odel No", tabs[-1][0][0]) else []  # "odel No." on one page
        params = blocks(spec)
        names, volts, currents, inputs, drives = models(model_t)
        # MicroPower Direct's IGBT labels are swapped on some series: one whose
        # outputs are currents (+8A/-8A) is a gate driver; one with output
        # voltages ("15V @ 200 mA") is a gate-drive supply (DC-DC).
        if type_id == "gate_driver" and volts:
            type_id, family = "dc_dc", "IGBT gate-drive supply"
            review.append([MANUFACTURER, series, "listed by MicroPower Direct as an IGBT driver; its outputs are voltages, so it's under DC-DC Converters"])
        elif type_id == "dc_dc" and drives:
            type_id, family = "gate_driver", "IGBT driver"
            review.append([MANUFACTURER, series, "listed by MicroPower Direct as an IGBT DC-DC converter; its outputs are currents (±A), so it's under Gate Drivers"])
        if names and tuple(names) in seen_models:  # kept: may be a page copied by mistake, or a real variant
            review.append([MANUFACTURER, series, f"its page lists the same models as {seen_models[tuple(names)]}; check the product page"])
        elif names:
            seen_models[tuple(names)] = series
        ac = type_id == "ac_dc"
        vin_lo, vin_hi, vin_unit = input_range(params, ac)
        if vin_lo is None and inputs:  # from the model table ("4.5 - 36 VDC")
            vals = [num(x) for s in inputs for x in re.findall(NUM, s)]
            vals = [abs(v) for v in vals if v is not None]
            if vals:
                vin_lo, vin_hi = min(vals), max(vals)
                vin_unit = "VAC" if any("VAC" in s for s in inputs) else "VDC"
        power = power_from(page)
        iso = isolation_text(first_value(params, "Isolation Voltage"))
        temp = temp_range(params)
        case = case_size(params)
        pkg = package or package_type(params)  # the category's name, spelled one way
        notes = []
        if "Medically Approved" in [types.get(i, "") for i in p.get("product_main_category", [])] or fam_t in ("Medical ACDC", "Medical DCDC"):
            notes.append("Medical approved")
        vo = f"{fmt(min(volts))} to {fmt(max(volts))} V" if volts and min(volts) != max(volts) else (f"{fmt(volts[0])} V" if volts else "")
        kind = {"ac_dc": "AC-DC power supply", "gate_driver": "IGBT gate driver"}.get(type_id, f"{family}" if family != "Isolated DC-DC" else "Isolated DC-DC converter")
        desc = kind
        if power:
            desc = f"{power} W {desc[0].lower() + desc[1:] if not desc.startswith(('AC', 'DC', 'IGBT', 'POL')) else desc}"
        if vin_lo is not None:
            desc += f", {fmt(vin_lo)}–{fmt(vin_hi)} {vin_unit} in"
        if vo and type_id != "gate_driver":
            desc += f", {vo} out"
        r: dict[str, str] = {"manufacturer": MANUFACTURER, "mpn": series, "description": desc,
                             "datasheet_url": datasheet(page), "product_url": p["link"], "family": family}
        if type_id == "gate_driver":
            r.update(package=pkg, case=case)
            out_cell = " ".join(" ".join(row[1:]) for row in model_t[1:])
            peaks = [abs(v) for v in (num(x) for x in re.findall(rf"({NUM})\s*A\b", out_cell)) if v is not None]
            if peaks:
                r.update(peak_source_a=fmt(max(peaks)), peak_sink_a=fmt(max(peaks)))
            supply = ", ".join(sorted(set(inputs)))
            notes += [x for x in (f"Supply {supply}" if supply else "", f"Isolation {iso}" if iso else "", temp) if x]
        else:
            r.update(package=pkg, vin_min_v=fmt(vin_lo), vin_max_v=fmt(vin_hi),
                     vout_min_v=fmt(min(volts)) if volts else "", vout_max_v=fmt(max(volts)) if volts else "",
                     iout_max_a=fmt(max(currents)) if currents else "", power_w=power, isolation=iso, case=case)
            if type_id == "ac_dc":
                r.update(input_type=vin_unit, temp_range=temp)
            else:
                r["topology"] = "Non-isolated" if family == "POL regulator" or iso.lower().startswith("not") else "Isolated"
                if temp:
                    notes.append(f"Operating {temp}")
        r["notes"] = "; ".join(notes)
        if not r["datasheet_url"]:
            review.append([MANUFACTURER, series, "no datasheet link on the product page"])
        if page and type_id != "gate_driver" and (vin_lo is None or not volts):
            review.append([MANUFACTURER, series, "input or output voltage not read; check the product page"])
        rows.setdefault(type_id, []).append(r)
    return rows, review


def get(url: str) -> str:
    # Links read from pages can hold non-ASCII letters (e.g. "ω"): send them
    # percent-encoded, as a browser does (characters already encoded stay).
    url = urllib.parse.quote(url, safe=":/?#[]@!$&'()*+,;=%~")
    request = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(request, timeout=90) as resp:
        return resp.read().decode("utf-8", errors="replace")


def fetch() -> tuple[list[dict[str, Any]], dict[int, str], dict[str, str]]:
    products: list[dict[str, Any]] = []
    for page_no in range(1, 20):
        batch = json.loads(get(f"{SITE}/wp-json/wp/v2/products?per_page=100&page={page_no}"))
        products += batch
        time.sleep(DELAY_S)
        if len(batch) < 100:
            break
    types: dict[int, str] = {}
    for tax in ("product_type", "product_main_category"):
        types.update({t["id"]: t["name"] for t in json.loads(get(f"{SITE}/wp-json/wp/v2/{tax}?per_page=100"))})
        time.sleep(DELAY_S)
    pages: dict[str, str] = {}
    for p in products:
        time.sleep(DELAY_S)
        try:
            pages[p["slug"]] = get(p["link"])
        except OSError as e:
            print(f"failed {p['link']}: {e}", file=sys.stderr)
    return products, types, pages


def write(rows: dict[str, list[dict[str, str]]], out: Path, categories: Path) -> None:
    import yaml

    cats = {c["id"]: c for c in yaml.safe_load(categories.read_text(encoding="utf-8"))["categories"]}
    out.mkdir(parents=True, exist_ok=True)
    for cid, items in rows.items():
        keys = ["manufacturer", "mpn", "description", "datasheet_url", "product_url"] + [s["key"] for s in cats[cid]["specs"]]
        missing = {k for item in items for k, v in item.items() if v} - set(keys)
        if missing:
            raise SystemExit(f"{cid}: categories.yaml has no column for {sorted(missing)}")
        with (out / f"mpd-{cid}.csv").open("w", encoding="utf-8", newline="") as f:
            w = csv.DictWriter(f, fieldnames=keys, extrasaction="ignore", lineterminator="\n")
            w.writeheader()
            w.writerows(items)


def main(argv: list[str] | None = None) -> int:
    repo = Path(__file__).resolve().parents[2]
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    source = ap.add_mutually_exclusive_group(required=True)
    source.add_argument("--fetch", action="store_true", help="download the product list and pages (2 s apart)")
    source.add_argument("--pages", type=Path, help="a folder of saved copies instead")
    ap.add_argument("--out", type=Path, required=True)
    ap.add_argument("--categories", type=Path, default=repo / "data" / "categories.yaml")
    a = ap.parse_args(argv)
    if a.fetch:
        products, types, pages = fetch()
    else:
        products = json.loads((a.pages / "products.json").read_text(encoding="utf-8"))
        types = {}
        for tax in ("product_type", "product_main_category"):
            types.update({t["id"]: t["name"] for t in json.loads((a.pages / f"{tax}.json").read_text(encoding="utf-8"))})
        pages = {f.stem: f.read_text(encoding="utf-8", errors="replace") for f in (a.pages / "prod").glob("*.html") if f.stat().st_size}
    rows, review = convert(products, types, pages)
    write(rows, a.out, a.categories)
    # Each row gets its category (tools/review_category.py) for the Sheet's _Review tab.
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
    from review_category import with_category

    (a.out / "mpd-review.json").write_text(json.dumps(with_category(review), indent=1), encoding="utf-8")
    for cid, items in sorted(rows.items()):
        print(f"{cid}: {len(items)} parts")
    print(f"{len(review)} rows to review")
    return 0


if __name__ == "__main__":
    sys.exit(main())
