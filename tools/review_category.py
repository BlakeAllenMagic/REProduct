#!/usr/bin/env python3
"""The category of a review note (the Google Sheet's _Review tab).

Every row the catalog tools list for review gets one category, so the tab can
be sorted and filtered by what kind of attention a row needs, most serious
first:

  Omitted             the part is not in the app's table at all
  Breaks sort/filter  a value is text (kept in Notes), so that column can't
                      sort or filter this part properly
  Missing specs       spec values left blank
  Missing datasheet   no PDF; the app links the product page instead
  Data to verify      sources disagree, or a value was read with a guess
  Part number         the orderable part number is unclear
  Status              lifecycle to confirm (Last Time Buy, prototype...)
  Note                information only

categorize() reads the note's wording, so it also works for rows written
before this column existed:
  python3 tools/review_category.py review.json   (prints each row's category)
"""

from __future__ import annotations

import argparse
import json
import re
from pathlib import Path

CATEGORIES = [
    "Omitted",
    "Breaks sort/filter",
    "Missing specs",
    "Missing datasheet",
    "Data to verify",
    "Part number",
    "Status",
    "Note",
]

# First match wins, so the order matters: "left out" beats everything, and
# a status question beats the datasheet wording it may also contain.
RULES: list[tuple[str, re.Pattern[str]]] = [
    ("Omitted", re.compile(r"\bleft out\b|\bnot added\b|discontinued parts removed", re.I)),
    ("Status", re.compile(r"last time buy|\bLTB\b|prototype|engineering model|status (not found|unclear)|confirm the status|confirm whether it can be quoted", re.I)),
    ("Part number", re.compile(r"optional part in brackets|lists two versions|covers more than one part", re.I)),
    ("Breaks sort/filter", re.compile(r"aren't plain numbers|band columns hold the first", re.I)),
    ("Missing specs", re.compile(r"specs left blank|no specs beyond|no datasheet facts typed|family left blank|not read", re.I)),
    ("Missing datasheet", re.compile(r"no datasheet|datasheet link left blank|^datasheets?:|datasheet: (upload|as above)|add google drive links", re.I)),
    ("Data to verify", re.compile(
        r"check the datasheet|out of order|without a heading|page says model|listed differently|storage range"
        r"|1 dB edges|same models as|its outputs are|preliminary datasheet|check which is right|check the product page",
        re.I,
    )),
]


def categorize(note: str) -> str:
    """The category for one review note (see the module docstring)."""
    for name, pattern in RULES:
        if pattern.search(note or ""):
            return name
    return "Note"


def with_category(rows: list[list[str]]) -> list[list[str]]:
    """Review rows (the note last) with the category added at the end."""
    return [list(row) + [categorize(row[-1] if row else "")] for row in rows]


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("review", type=Path, help="a review JSON file written by a catalog tool")
    args = ap.parse_args()
    for row in with_category(json.loads(args.review.read_text(encoding="utf-8"))):
        print(f"{row[-1]:<20} {' | '.join(row[:-1])}")


if __name__ == "__main__":
    main()
