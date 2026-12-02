#!/usr/bin/env python3
"""Fill data/part-history.json from git history: when each part first appeared.

data/part-history.json maps each part id to the time it was first on the
line card (UTC, e.g. 2026-12-01T14:03:00Z: the commit time, so parts added
the same day still have an order). tools/build_linecard.py keeps it up to date from
then on (a part it hasn't seen before gets that build's time) and publishes
it as each part's "added" date, which the app's NPI carousel uses.

This one-off fills it for parts that were already there, by reading every
committed version of public/linecard.json, oldest first. A part renamed in
the Sheet gets a new id, so it counts as new from the day of the rename.

  python3 tools/part_history.py            (writes data/part-history.json)
  python3 tools/part_history.py --check    (prints what it would write)
"""

from __future__ import annotations

import argparse
import json
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
LINECARD = "public/linecard.json"
HISTORY = ROOT / "data" / "part-history.json"


def git(*args: str) -> str:
    return subprocess.run(["git", *args], cwd=ROOT, check=True, capture_output=True, text=True).stdout


def utc(iso: str) -> str:
    """A git ISO time with an offset, as UTC: 2026-12-01T14:03:00Z."""
    from datetime import datetime, timezone

    return datetime.fromisoformat(iso).astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def first_seen() -> dict[str, str]:
    """{part id: time of the first commit whose linecard.json has it}."""
    seen: dict[str, str] = {}
    log = git("log", "--reverse", "--format=%H %cI", "--", LINECARD).split("\n")
    for line in filter(None, log):
        sha, when = line.split()
        date = utc(when)
        try:
            card = json.loads(git("show", f"{sha}:{LINECARD}"))
        except (subprocess.CalledProcessError, json.JSONDecodeError):
            continue  # deleted or broken in that commit
        for part in card.get("parts", []):
            seen.setdefault(part["id"], date)
    return seen


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--check", action="store_true", help="print a summary, write nothing")
    a = ap.parse_args()
    seen = first_seen()
    existing = json.loads(HISTORY.read_text(encoding="utf-8")) if HISTORY.exists() else {}
    # An earlier date already recorded wins (it may predate the oldest commit read).
    merged = {pid: min(d, existing.get(pid, d)) for pid, d in seen.items()} | {
        pid: d for pid, d in existing.items() if pid not in seen
    }
    by_date: dict[str, int] = {}
    for d in merged.values():
        by_date[d[:10]] = by_date.get(d[:10], 0) + 1
    print(f"{len(merged)} parts; first seen by date:")
    for d in sorted(by_date)[-8:]:
        print(f"  {d}: {by_date[d]}")
    if not a.check:
        HISTORY.write_text(json.dumps(dict(sorted(merged.items())), indent=0) + "\n", encoding="utf-8")
        print(f"wrote {HISTORY.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
