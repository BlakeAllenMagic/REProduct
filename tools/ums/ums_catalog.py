#!/usr/bin/env python3
"""UMS (United Monolithic Semiconductors) catalog -> rows for the line card tabs.

UMS's products page (www.ums-rf.com/products/) lists every product in one
table per product line ("Amplifier - LNA", "Down Converter", "GaN Power
Transistor"...), with its specs, its product page and its datasheet PDF.

- One page, fetched once. robots.txt allows it. (UMS blocks its WordPress
  data API, so that isn't used.)
- Values are copied as published. Decimal commas ("43,5") become points.
  Where a cell holds more than a number ("18 @ 2.9", "Up to 4", "+/-0.5",
  "> 14"), the table gets the number and Notes keeps the full text.
- UMS's status label next to a part number ("New", "Advanced information",
  "Not recommended for new design") goes to Notes.
- A column UMS left without a heading holds the upper end of the table's
  frequency range; it's read that way, and those rows are listed for review.

Usage:
  python3 tools/ums/ums_catalog.py --fetch --out build/ums
  python3 tools/ums/ums_catalog.py --page products.html --out build/ums
"""

from __future__ import annotations

import argparse
import csv
import html as htmllib
import json
import re
import sys
import urllib.request
from pathlib import Path
from typing import Any

MANUFACTURER = "UMS"
PAGE = "https://www.ums-rf.com/products/"
UA = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 "
    "(KHTML, like Gecko) Version/18.0 Safari/605.1.15"
)
NUM = r"[-+]?(?:\d+(?:\.\d+)?|\.\d+)"

# UMS table -> (product type, family).
TABLES: dict[str, tuple[str, str]] = {
    "Amplifier - Analog VGA": ("amplifier", "Analog VGA"),
    "Amplifier - Digital VGA": ("amplifier", "Digital VGA"),
    "Amplifier - HPA": ("amplifier", "HPA"),
    "Amplifier - LNA": ("amplifier", "LNA"),
    "Amplifier - MPA": ("amplifier", "MPA"),
    "Attenuator Analog": ("attenuator", "Analog"),
    "Attenuator Digital": ("attenuator", "Digital"),
    "Core Chip RX-TX": ("front_end_module", "Core chip"),
    "RF Front-End": ("front_end_module", "RF front-end"),
    "Detector": ("detector", "Detector"),
    "Down Converter": ("mixer", "Down-converter"),
    "Mixer": ("mixer", "Mixer"),
    "Multiplier": ("multiplier", "Multiplier"),
    "Oscillator - VCO": ("oscillator", "VCO"),
    "Phase Shifter": ("phase_shifter", ""),
    "Switch": ("switch", "Switch"),
    "Wilkinson Power Divider": ("power_divider", "Wilkinson"),
    "GaAs Transistor": ("rf_transistor", "GaAs pHEMT"),
    "GaN Power Transistor": ("rf_transistor", "GaN"),
    "Internally Matched GaN Power Transistor": ("rf_transistor", "GaN internally matched"),
}


# ---- Reading the page ----

def text_of(fragment: str) -> str:
    return re.sub(r"\s+", " ", htmllib.unescape(re.sub(r"<[^>]+>", " ", fragment))).strip()


def tables(page: str) -> dict[str, dict[str, Any]]:
    """{table name: {"heads": [...], "rows": [{"cells": [...], "links": [...]}]}}."""
    out: dict[str, dict[str, Any]] = {}
    for table in re.findall(r'<table class="product-table".*?</table>', page, re.S):
        caption_id = re.search(r'aria-labelledby="([^"]+)"', table)
        caption = re.search(rf'id="{re.escape(caption_id.group(1))}"[^>]*>(.*?)</', page, re.S) if caption_id else None
        name = text_of(caption.group(1)) if caption else "?"
        name = re.sub(r"^Products table for ", "", name)
        name = re.sub(r"\.\s*\d+ products? available\.$", "", name).strip()
        heads = [text_of(h) for h in re.findall(r"<th[^>]*>(.*?)</th>", table, re.S)]
        rows = []
        for row in re.findall(r"<tr[^>]*>(.*?)</tr>", table, re.S)[1:]:
            cells = [text_of(c) for c in re.findall(r"<td[^>]*>(.*?)</td>", row, re.S)]
            rows.append({"cells": cells, "links": re.findall(r'href="([^"]+)"', row)})
        out[name] = {"heads": heads, "rows": rows}
    return out


# ---- Values ----

def clean(value: str) -> str:
    """'43,5' -> '43.5'; '-' (UMS's "no value") -> ''."""
    value = value.strip()
    if value in ("-", "", "–"):
        return ""
    return re.sub(r"(\d),(\d)", r"\1.\2", value)


def number(value: str) -> str:
    """The number in a cell, as written: '18 @ 2.9' -> '18', 'Up to 4' -> '4', '> 14' -> '14', 'DC' -> '0'."""
    value = clean(value)
    if value.upper() == "DC":
        return "0"
    m = re.search(NUM, value)
    return fmt(float(m.group(0))) if m else ""


def is_plain(value: str) -> bool:
    return bool(re.fullmatch(NUM, clean(value))) or clean(value).upper() in ("", "DC")


def fmt(value: float | None) -> str:
    if value is None:
        return ""
    text = f"{round(value, 9):.9f}".rstrip("0").rstrip(".")
    return "0" if text in ("", "-0") else text


def span(value: str) -> tuple[str, str]:
    """'DC-12' -> ('0', '12'); '34.5-44' -> ('34.5', '44'); '38' -> ('38', '38')."""
    value = clean(value)
    m = re.fullmatch(rf"(DC|{NUM})\s*-\s*({NUM})", value, re.I)
    if m:
        lo = "0" if m.group(1).upper() == "DC" else fmt(float(m.group(1)))
        return lo, fmt(float(m.group(2)))
    n = number(value)
    return n, n


def configuration(description: str) -> str:
    m = re.search(r"\b(SP\d+T|SPDT|SPST|DPDT|\d+P\d+T)\b", description, re.I)
    return m.group(1).upper() if m else ""


def ways(description: str) -> str:
    m = re.search(r"(\d+)\s*-\s*Way", description, re.I)
    return m.group(1) if m else ""


# ---- One table row -> one sheet row ----

def convert(page_tables: dict[str, dict[str, Any]]) -> tuple[dict[str, list[dict[str, str]]], list[list[str]]]:
    rows: dict[str, list[dict[str, str]]] = {}
    review: list[list[str]] = []
    seen: set[str] = set()
    for name, table in page_tables.items():
        if name not in TABLES:
            review.append([MANUFACTURER, name, f"table '{name}' isn't mapped to a product type; left out"])
            continue
        type_id, family = TABLES[name]
        heads = table["heads"]
        for row in table["rows"]:
            cells = dict(zip(heads, row["cells"]))
            # "CHA6220-QGB New", "CHA8682-QWA Advanced information": the part
            # number, then UMS's status label (kept in Notes).
            reference = clean(cells.get("Reference", ""))
            mpn, _, status = reference.partition(" ")
            if not mpn:
                continue
            if mpn.upper() in seen:
                review.append([MANUFACTURER, mpn, f"listed twice (also under {name}); kept once"])
                continue
            seen.add(mpn.upper())
            pdfs = [u for u in row["links"] if u.lower().endswith(".pdf")]
            pages = [u for u in row["links"] if "/products/" in u and not u.lower().endswith(".pdf")]
            get = lambda h: clean(cells.get(h, ""))  # noqa: E731
            notes: list[str] = [f"Status: {status.strip()}"] if status.strip() else []
            problems: list[str] = []

            def keep(label: str, head: str) -> None:
                """Add a cell to Notes when it holds more than a plain number."""
                if get(head) and not is_plain(cells.get(head, "")):
                    notes.append(f"{label} {get(head)}")

            # Two tables have a column without a heading. Its values match the
            # upper end of the table's frequency range (CHX1191: output
            # "33.75-43.5", unlabelled 43.5; CHZ015AaQEG: "1.2" and 1.4 for an
            # L-band part), so it's read that way below, and listed for review.
            upper = number(get("")) if get("") else ""
            if upper:
                problems.append(f"UMS's '{name}' table has a column without a heading ({get('')}); "
                                "read as the upper end of the frequency range, please check")

            r: dict[str, str] = {
                "manufacturer": MANUFACTURER,
                "mpn": mpn,
                "description": get("Description"),
                "datasheet_url": pdfs[0] if pdfs else "",
                "product_url": pages[0] if pages else PAGE,
                "package": get("Case"),
                "freq_min_ghz": number(cells.get("RF Bandwidth (GHz) (Min)", "")),
                "freq_max_ghz": number(cells.get("RF Bandwidth (GHz) (Max)", "")),
            }
            if family:
                r["family"] = family

            if type_id == "amplifier":
                r.update(gain_db=number(get("Gain (dB)")), nf_db=number(get("Noise Figure (dB)")),
                         op1db_dbm=number(get("P-1dB OUT (dBm)")), psat_dbm=number(get("Sat. Output Power (dBm)")),
                         voltage=get("Bias (V)"), current=get("Bias (mA)"))
                ip3 = get("IP3 (dBm)")
                if ip3 and is_plain(ip3):
                    r["oip3_dbm"] = number(ip3)
                elif ip3:
                    notes.append(ip3)  # e.g. "ACPR:29dBc@29dBm Pout 120MHz/256QAM"
                for label, head in (("Gain control range (dB)", "Gain Control Range (dB)"),
                                    ("Dynamic range (dB)", "Dynamic Range (dB)"),
                                    ("Gain flatness (±dB)", "Gain Flatness (+/-dB)")):
                    if get(head):
                        notes.append(f"{label} {get(head)}")
            elif type_id == "attenuator":
                control = get("Amplitude Control (dB)")
                r.update(attenuation_range=f"0–{number(control)}" if control else "",
                         bits=number(get("Number of Bits")), insertion_loss_db=number(get("Insertion Loss (dB)")),
                         supply_v=get("Control voltage (V)"))
                error = get("Attenuation error (dB)")
                if error:
                    m = re.fullmatch(rf"\+/-\s*({NUM})", error)
                    if m:
                        r["accuracy_db"] = fmt(float(m.group(1)))
                    else:
                        notes.append(f"Attenuation error {error} dB")
                if get("P-1dB IN (dBm)"):
                    notes.append(f"P1dB in {get('P-1dB IN (dBm)')} dBm")
                r["note"] = "; ".join(notes)
            elif type_id == "front_end_module":
                r.update(kind=family, tx_gain_db=number(get("Gain TX (dB)")), rx_nf_db=number(get("NF RX (dB)")),
                         rx_gain_db=number(get("Gain RX (dB)")),
                         tx_pout_dbm=number(get("Pout TX (dB)") or get("Psat TX (dBm)")))
                del r["family"]
                for label, head in (("RX Pout (dBm)", "Pout RX (dB)"), ("Attenuator bits", "Number of Bit Atten."),
                                    ("ACPR (dBc @ dBm)", "ACPR (dBc) @ (dBm)"), ("Bias (V)", "Bias (V)"),
                                    ("Bias (mA)", "Bias (mA)")):
                    if get(head):
                        notes.append(f"{label} {get(head)}")
            elif type_id == "detector":
                r["operating_range"] = f"{get('Dynamic Range (dB)')} dB dynamic range" if get("Dynamic Range (dB)") else ""
                if get("Type"):
                    r["family"] = get("Type").replace("Bidirectionnal", "Bidirectional")
                if get("Loss (dB)"):
                    notes.append(f"Loss {get('Loss (dB)')} dB")
            elif type_id == "mixer":
                rf_lo, rf_hi = r.pop("freq_min_ghz"), r.pop("freq_max_ghz")
                if not rf_lo and get("RF Bandwidth (GHz)"):
                    rf_lo, rf_hi = span(get("RF Bandwidth (GHz)"))
                if_lo, if_hi = span(get("IF Bandwidth (GHz)")) if get("IF Bandwidth (GHz)") else ("", "")
                r.update(rf_lo_min_ghz=rf_lo, rf_lo_max_ghz=rf_hi, if_min_ghz=if_lo, if_max_ghz=if_hi,
                         conv_gain_db=number(get("Conv. Gain (dB)")), nf_db=number(get("Noise Figure (dB)")),
                         lo_drive_dbm=number(get("LO Input Power (dBm)")))
                if get("LO Bandwidth (GHz)"):
                    notes.append(f"LO {get('LO Bandwidth (GHz)')} GHz")
                if get("P-1dB IN (dBm)"):
                    notes.append(f"P1dB in {get('P-1dB IN (dBm)')} dBm")
                if get("Bias (V)"):
                    notes.append(f"Bias {get('Bias (V)')} V, {get('Bias (mA)')} mA")
            elif type_id == "multiplier":
                del r["freq_min_ghz"], r["freq_max_ghz"]
                in_lo, in_hi = span(get("Input Bandwidth (GHz)")) if get("Input Bandwidth (GHz)") else ("", "")
                if "-" not in get("Input Bandwidth (GHz)"):
                    in_hi = ""  # one frequency, not a range: Freq Min only (Notes has it as listed)
                out_lo, out_hi = span(get("Output Bandwidth (GHz)")) if get("Output Bandwidth (GHz)") else ("", "")
                if "-" not in get("Output Bandwidth (GHz)"):
                    out_hi = upper if upper and out_lo and float(upper) > float(out_lo) else ""
                r.update(kind=get("Xn").replace("X", "×"), input_min_ghz=in_lo, input_max_ghz=in_hi,
                         output_min_ghz=out_lo, output_max_ghz=out_hi, output_dbm=number(get("Output Power (dBm)")),
                         bias=f"{get('Bias (V)')} V, {get('Bias (mA)')} mA" if get("Bias (V)") else "")
                for label, head in (("Input", "Input Bandwidth (GHz)"), ("Output", "Output Bandwidth (GHz)")):
                    if get(head) and "-" not in get(head):
                        notes.append(f"{label} listed as {get(head)} GHz")
                if get("Input Power (dBm)"):
                    notes.append(f"Input power {get('Input Power (dBm)')} dBm")
            elif type_id == "oscillator":
                del r["freq_min_ghz"], r["freq_max_ghz"]
                r.update(freq_ghz=number(get("Central Output Freq")), output_power_dbm=number(get("Output Power (dBm)")),
                         pn_100k_dbc_hz=number(get("Noise @100KHz (dBc/Hz)")),
                         tuning_bw_ghz=number(get("Tuning Bandwidth (GHz)")))
                if get("Bias (V)"):
                    notes.append(f"Bias {get('Bias (V)')} V, {get('Bias (mA)')} mA")
            elif type_id == "phase_shifter":
                bits = number(get("Number of Bits"))
                r.update(kind=f"Digital, {bits}-bit" if bits else "Analog", bits=bits,
                         phase_range_deg=number(get("Phase range (°)")),
                         insertion_loss_db=number(get("Insertion Loss (dB)")), supply_v=get("Control Voltage"))
                r.pop("family", None)
                if get("Phase Error (°p-p)"):
                    notes.append(f"Phase error {get('Phase Error (°p-p)')}° p-p")
                if get("P-1dB IN (dBm)"):
                    notes.append(f"P1dB in {get('P-1dB IN (dBm)')} dBm")
            elif type_id == "switch":
                r.update(configuration=configuration(r["description"]), isolation_db=number(get("Isolation (dB)")),
                         insertion_loss_db=number(get("Loss (dB)")))
                if get("Type"):
                    notes.append(get("Type").capitalize())
                if get("P-1dB IN (dBm)"):
                    notes.append(f"P1dB in {get('P-1dB IN (dBm)')} dBm")
            elif type_id == "power_divider":
                r.update(ways=ways(r["description"]), insertion_loss_db=number(get("Insertion Loss (dB)")),
                         isolation_db=number(get("Isolation Range (dB)")))
                amp = get("Amplitude Unbalance (dB)")
                if amp and is_plain(amp):
                    r["amp_bal_db"] = number(amp)
                elif amp:
                    notes.append(f"Amplitude unbalance {amp} dB")
                phase = get("Phase Unbalance ( ° )").replace("°", "")
                if phase and is_plain(phase):
                    r["phase_bal_deg"] = number(phase)
                elif phase:
                    notes.append(f"Phase unbalance {phase}°")
                if get("Return Loss (dB)"):
                    notes.append(f"Return loss {get('Return Loss (dB)')} dB")
            elif type_id == "rf_transistor":
                # Frequency: "RF Bandwidth" (GaAs), "Operating Frequency: Up to 4" (GaN),
                # or "Frequency range" (internally matched).
                if get("Operating Frequency (GHz)"):
                    r["freq_min_ghz"], r["freq_max_ghz"] = "", number(get("Operating Frequency (GHz)"))
                    keep("Operating frequency (GHz)", "Operating Frequency (GHz)")
                if get("Frequency range (GHz)"):
                    r["freq_min_ghz"], r["freq_max_ghz"] = span(get("Frequency range (GHz)"))
                    if upper and float(upper) > float(r["freq_min_ghz"] or 0):
                        r["freq_max_ghz"] = upper
                gain_head = next((h for h in ("Glin (dB) @Freq (GHz)", "Small signal Gain (dB)", "Gain (dB)") if get(h)), "")
                pae_head = next((h for h in ("PAE (%) @Freq (GHz)", "PAE (%)") if get(h)), "")
                r.update(power_w=number(get("Saturated Power (W)") or get("Power (W)")),
                         gain_db=number(get(gain_head)) if gain_head else "",
                         pae_pct=number(get(pae_head)) if pae_head else "",
                         nf_db=number(get("Noise Figure (dB)")),
                         bias_v=get("Bias (V)") or get("DC Bias"))
                if get("Bias (mA)"):
                    r["bias_v"] = f"{get('Bias (V)')} V, {get('Bias (mA)')} mA"
                for label, head in (("Gain (dB @ GHz)", gain_head), ("PAE (% @ GHz)", pae_head),
                                    ("NF (dB)", "Noise Figure (dB)")):
                    if head:
                        keep(label, head)
                if get("Associated Gain (dB)"):
                    notes.append(f"Associated gain {get('Associated Gain (dB)')} dB")

            if not r["datasheet_url"]:
                problems.append("no datasheet link in UMS's table")
            note_key = "note" if type_id == "attenuator" else "notes"
            if type_id != "attenuator":
                r[note_key] = "; ".join(dict.fromkeys(n for n in notes if n))
            rows.setdefault(type_id, []).append(r)
            for problem in problems:
                review.append([MANUFACTURER, mpn, problem])
    return rows, review


# ---- Fetching and writing ----

def fetch() -> str:
    request = urllib.request.Request(PAGE, headers={"User-Agent": UA})
    with urllib.request.urlopen(request, timeout=90) as resp:
        return resp.read().decode("utf-8", errors="replace")


def write(rows: dict[str, list[dict[str, str]]], out: Path, categories: Path) -> None:
    import yaml

    cats = {c["id"]: c for c in yaml.safe_load(categories.read_text(encoding="utf-8"))["categories"]}
    out.mkdir(parents=True, exist_ok=True)
    for cid, items in rows.items():
        keys = ["manufacturer", "mpn", "description", "datasheet_url", "product_url"] + [s["key"] for s in cats[cid]["specs"]]
        missing = {k for item in items for k, v in item.items() if v} - set(keys)
        if missing:
            raise SystemExit(f"{cid}: categories.yaml has no column for {sorted(missing)}")
        with (out / f"ums-{cid}.csv").open("w", encoding="utf-8", newline="") as f:
            w = csv.DictWriter(f, fieldnames=keys, extrasaction="ignore", lineterminator="\n")
            w.writeheader()
            w.writerows(items)


def main(argv: list[str] | None = None) -> int:
    repo = Path(__file__).resolve().parents[2]
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    source = ap.add_mutually_exclusive_group(required=True)
    source.add_argument("--fetch", action="store_true", help="download the products page (one request)")
    source.add_argument("--page", type=Path, help="a saved copy of it instead")
    ap.add_argument("--out", type=Path, required=True)
    ap.add_argument("--categories", type=Path, default=repo / "data" / "categories.yaml")
    a = ap.parse_args(argv)
    page = fetch() if a.fetch else a.page.read_text(encoding="utf-8", errors="replace")
    rows, review = convert(tables(page))
    write(rows, a.out, a.categories)
    # Each row gets its category (tools/review_category.py) for the Sheet's _Review tab.
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
    from review_category import with_category

    (a.out / "ums-review.json").write_text(json.dumps(with_category(review), indent=1), encoding="utf-8")
    for cid, items in sorted(rows.items()):
        print(f"{cid}: {len(items)} parts")
    print(f"{len(review)} rows to review")
    return 0


if __name__ == "__main__":
    sys.exit(main())
