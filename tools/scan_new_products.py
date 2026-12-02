#!/usr/bin/env python3
"""Find what manufacturers sell that isn't on the line card yet.

The monthly "Scan manufacturers" workflow runs each catalog tool with --fetch
(the same tools that loaded each manufacturer's line, each at its site's own
pace), one manufacturer per job, into scan/<name>/. This reads those folders
and compares them with public/linecard.json:

  - New parts: rows a tool produced whose part number isn't on the line card
    under that manufacturer (letter case and spaces ignored).
  - New product types: products a tool left out because it has no category
    for them (its review note says "not mapped", "unknown product type"...).
    These need a new category in categories.yaml, or a mapping in the tool.

It writes public/new-products.json, which the app shows under Settings >
"New on manufacturers' sites", and keeps data/scan-seen.json: when each item
was first reported. An item is "new" in the scan that first reports it. The
first scan of a manufacturer only sets the baseline (everything it reports is
listed, but none of it counts as new), so parts left out on purpose don't
flag the app.

A tool that failed, or found no products at all (a site redesign, a block),
is reported as not checked; its items from the last scan are kept as they
were, never dropped.

  python3 tools/scan_new_products.py --scan scan --names psemi,jfw,...
"""

from __future__ import annotations

import argparse
import csv
import json
import re
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]

# The catalog tools scanned: folder name -> (manufacturer, file prefix).
# Teledyne e2v (bot check: pages saved by hand) and Marki (PDF catalogs) have
# no scan.
TOOLS: dict[str, tuple[str, str]] = {
    "psemi": ("pSemi", "psemi"),
    "micropac": ("Teledyne Micropac", "micropac"),
    "hirel": ("Teledyne HiRel", "hirel"),
    "jfw": ("JFW Industries", "jfw"),
    "ums": ("UMS", "ums"),
    "eliterf": ("eliteRF", "eliterf"),
    "nuvotronics": ("Nuvotronics", "nuvotronics"),
    "mpd": ("MicroPower Direct", "mpd"),
}

# Review notes for products a tool left out because it has no category for them.
UNMAPPED = re.compile(
    r"not mapped|unknown product (type|category)|not in a known|isn't mapped to a product type"
    r"|published in a known section",
    re.I,
)


def norm(mpn: str) -> str:
    return re.sub(r"\s+", "", mpn).casefold()


def type_label(note: str) -> str:
    """The manufacturer's own name for an unmapped type, from a review note."""
    quoted = re.search(r"'([^']+)'|\"([^\"]+)\"", note)
    if quoted:
        return quoted.group(1) or quoted.group(2)
    listed = re.search(r"\(([^)]+)\)|\[([^\]]+)\]", note)
    if listed:
        text = (listed.group(1) or listed.group(2)).strip("'\" ")
        # pSemi names the product page: its section is the type (.../switch-lna/).
        page = re.search(r"/products/[^/]+/([^/]+)/?$", text)
        return page.group(1) if page else text
    return note


def read_tool(folder: Path, prefix: str) -> tuple[list[dict[str, str]], list[list[str]]]:
    """(rows with their category id, review rows) from one tool's output folder."""
    rows: list[dict[str, str]] = []
    for path in sorted(folder.glob(f"{prefix}-*.csv")):
        cid = path.stem[len(prefix) + 1:]
        with path.open(encoding="utf-8", newline="") as f:
            for row in csv.DictReader(f):
                if row.get("mpn", "").strip():
                    rows.append({**row, "category": cid})
    review_path = folder / f"{prefix}-review.json"
    review = json.loads(review_path.read_text(encoding="utf-8")) if review_path.exists() else []
    return rows, review


def scan(
    scan_dir: Path,
    names: list[str],
    linecard: dict[str, Any],
    seen: dict[str, str],
    previous: dict[str, Any],
    today: str,
) -> tuple[dict[str, Any], dict[str, str]]:
    """(the report, the updated seen dates)."""
    category_names = {c["id"]: c["name"] for c in linecard.get("categories", [])}
    on_card: dict[str, set[str]] = {}
    for part in linecard.get("parts", []):
        on_card.setdefault(part["manufacturer"], set()).add(norm(part["mpn"]))
    old_by_name = {m["name"]: m for m in previous.get("manufacturers", [])}

    new_seen: dict[str, str] = {}
    out: list[dict[str, Any]] = []
    for name in names:
        manufacturer, prefix = TOOLS[name]
        folder = scan_dir / name
        failed = (folder / "FAILED").read_text(encoding="utf-8").strip() if (folder / "FAILED").exists() else ""
        rows, review = read_tool(folder, prefix) if folder.is_dir() and not failed else ([], [])
        if not failed and not folder.is_dir():
            failed = "the scan didn't finish (no results)"
        elif not failed and not rows:
            failed = "the tool found no products (the site may have changed or blocked the request)"
        if failed:
            # Keep last time's findings (and their dates) as they were.
            old = old_by_name.get(manufacturer, {})
            for key in [k for k in seen if k.startswith(f"{manufacturer}|")]:
                new_seen[key] = seen[key]
            out.append({**old, "name": manufacturer, "status": "failed", "error": failed[:300]})
            continue

        # "<maker>|scanned": the first good scan, which only sets the baseline.
        baseline = f"{manufacturer}|scanned" not in seen
        when = lambda key: new_seen.setdefault(key, seen.get(key, today))  # noqa: E731
        when(f"{manufacturer}|scanned")

        parts: list[dict[str, Any]] = []
        known = on_card.get(manufacturer, set())
        listed: set[str] = set()
        for row in rows:
            mpn = row["mpn"].strip()
            if norm(mpn) in known or norm(mpn) in listed:
                continue
            listed.add(norm(mpn))
            first = when(f"{manufacturer}|part|{norm(mpn)}")
            parts.append({
                "mpn": mpn,
                "category": row["category"],
                "categoryName": category_names.get(row["category"], row["category"]),
                "description": row.get("description", "").strip(),
                "url": (row.get("product_url") or row.get("datasheet_url") or "").strip(),
                "firstReported": first,
                "new": not baseline and first == today,
            })

        types: dict[str, dict[str, Any]] = {}
        for item in review:
            if len(item) < 3 or not UNMAPPED.search(item[2]):
                continue
            label = type_label(item[2])
            t = types.setdefault(label, {"name": label, "examples": [], "count": 0})
            t["count"] += 1
            if len(t["examples"]) < 5:
                t["examples"].append(item[1])
        for t in types.values():
            t["firstReported"] = when(f"{manufacturer}|type|{t['name'].casefold()}")
            t["new"] = not baseline and t["firstReported"] == today

        parts.sort(key=lambda p: (not p["new"], p["categoryName"], p["mpn"]))
        out.append({
            "name": manufacturer,
            "status": "ok",
            "checked": len(rows),
            "baseline": baseline,
            "newParts": parts,
            "newTypes": sorted(types.values(), key=lambda t: (not t["new"], t["name"].casefold())),
        })

    # Manufacturers not scanned this time (not in --names) keep their entries.
    for key, value in seen.items():
        if not any(key.startswith(f"{TOOLS[n][0]}|") for n in names):
            new_seen.setdefault(key, value)
    report = {
        "scanned": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "manufacturers": out,
    }
    return report, dict(sorted(new_seen.items()))


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--scan", type=Path, required=True, help="folder with one subfolder per tool (scan/<name>/)")
    ap.add_argument("--names", default=",".join(TOOLS), help=f"tools scanned (default: {','.join(TOOLS)})")
    ap.add_argument("--linecard", type=Path, default=ROOT / "public" / "linecard.json")
    ap.add_argument("--seen", type=Path, default=ROOT / "data" / "scan-seen.json")
    ap.add_argument("--out", type=Path, default=ROOT / "public" / "new-products.json")
    a = ap.parse_args(argv)
    names = [n for n in a.names.split(",") if n]
    unknown = [n for n in names if n not in TOOLS]
    if unknown:
        ap.error(f"unknown tool(s): {', '.join(unknown)}")

    linecard = json.loads(a.linecard.read_text(encoding="utf-8"))
    seen = json.loads(a.seen.read_text(encoding="utf-8")) if a.seen.exists() else {}
    previous = json.loads(a.out.read_text(encoding="utf-8")) if a.out.exists() else {}
    today = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    report, new_seen = scan(a.scan, names, linecard, seen, previous, today)

    a.out.write_text(json.dumps(report, indent=1) + "\n", encoding="utf-8")
    a.seen.write_text(json.dumps(new_seen, indent=0) + "\n", encoding="utf-8")
    for m in report["manufacturers"]:
        if m["status"] != "ok":
            print(f"{m['name']}: NOT CHECKED ({m['error']})")
            continue
        new_parts = sum(p["new"] for p in m["newParts"])
        new_types = sum(t["new"] for t in m["newTypes"])
        note = " (first scan: baseline)" if m["baseline"] else ""
        print(f"{m['name']}: {m['checked']} products; not on the line card: {len(m['newParts'])} parts "
              f"({new_parts} new), {len(m['newTypes'])} product types ({new_types} new){note}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
