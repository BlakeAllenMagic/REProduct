#!/usr/bin/env python3
"""DEMO ONLY: convert a font to Three.js "typeface" JSON for the title text.

Three.js's TextGeometry can't read .ttf/.otf files directly; it reads glyph
outlines from a JSON format (originally from typeface.js). Each glyph is its
advance width plus an outline string of drawing commands in font units:
  m x y            move to
  l x y            line to
  q x y cx cy      quadratic curve to (x, y), control point (cx, cy)
  b x y c1x c1y c2x c2y   cubic curve to (x, y)
Only the characters the title needs are kept, so the file stays small.

The font is Inter Display Black (SIL Open Font License 1.1; see
src/demo/nuke/fonts/OFL.txt). Usage:
  pip install fonttools
  python3 demo/make-font.py /usr/share/fonts/opentype/inter/InterDisplay-Black.otf \
      src/demo/nuke/fonts/inter-display-black.typeface.json
"""

from __future__ import annotations

import argparse
import json
import string

from fontTools.pens.basePen import BasePen
from fontTools.pens.boundsPen import BoundsPen
from fontTools.ttLib import TTFont

CHARS = string.ascii_letters + string.digits + " .,!?-'"


class TypefacePen(BasePen):
    """Collects a glyph outline as a typeface.js command string."""

    def __init__(self, glyph_set) -> None:
        super().__init__(glyph_set)
        self.parts: list[str] = []

    def _add(self, cmd: str, *pts: tuple[float, float]) -> None:
        self.parts.append(cmd + " " + " ".join(f"{round(x)} {round(y)}" for x, y in pts))

    def _moveTo(self, pt) -> None:
        self._add("m", pt)

    def _lineTo(self, pt) -> None:
        self._add("l", pt)

    def _curveToOne(self, c1, c2, pt) -> None:
        self._add("b", pt, c1, c2)  # end point first, then the controls

    def _qCurveToOne(self, c, pt) -> None:
        self._add("q", pt, c)

    def _closePath(self) -> None:
        pass  # Three.js closes each shape itself


def convert(src: str) -> dict:
    font = TTFont(src)
    gs = font.getGlyphSet()
    cmap = font.getBestCmap()
    glyphs = {}
    for ch in CHARS:
        name = cmap.get(ord(ch))
        if not name:
            continue
        pen = TypefacePen(gs)
        gs[name].draw(pen)
        bounds = BoundsPen(gs)
        gs[name].draw(bounds)
        x_min, _, x_max, _ = bounds.bounds or (0, 0, 0, 0)
        glyphs[ch] = {
            "ha": gs[name].width,
            "x_min": round(x_min),
            "x_max": round(x_max),
            "o": " ".join(pen.parts),
        }
    head, hhea, post = font["head"], font["hhea"], font["post"]
    name = font["name"]
    return {
        "glyphs": glyphs,
        "familyName": name.getDebugName(1),
        "ascender": hhea.ascent,
        "descender": hhea.descent,
        "underlinePosition": post.underlinePosition,
        "underlineThickness": post.underlineThickness,
        "boundingBox": {"xMin": head.xMin, "yMin": head.yMin, "xMax": head.xMax, "yMax": head.yMax},
        "resolution": head.unitsPerEm,
        "original_font_information": {
            "copyright": name.getDebugName(0),
            "license": "SIL Open Font License 1.1",
        },
        "cssFontWeight": "bold",
        "cssFontStyle": "normal",
    }


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("font", help=".otf or .ttf file")
    ap.add_argument("out", help="typeface JSON to write")
    args = ap.parse_args()
    data = convert(args.font)
    with open(args.out, "w", encoding="utf-8") as f:
        json.dump(data, f, separators=(",", ":"))
    print(f"wrote {args.out}: {len(data['glyphs'])} glyphs")


if __name__ == "__main__":
    main()
