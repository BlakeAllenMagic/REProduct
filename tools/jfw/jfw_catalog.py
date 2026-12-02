#!/usr/bin/env python3
"""JFW Industries' catalog -> rows for the line card tabs.

JFW's website is a WooCommerce shop. Its public Store API lists every product
(about 1,000) with its categories and a short description made of labelled
lines ("Impedance: 50 Ohm", "Frequency Range: 200-7125 MHz", "dB Total:
127 dB", "RF Input Power: +27 dBm", "Documentation: Data Sheet | Drawing").

- Fetched politely: 100 products per request, 3 s between requests. JFW's
  robots.txt allows general visitors (it blocks only AI-training crawlers).
- One row per JFW model, as JFW lists it. Models with a placeholder suffix
  ("50FPE-XXX", any value from 1 to 60 dB) stay one row with their range.
- Values are copied as published. MHz/kHz become GHz for the frequency
  columns, uS/mS become ns for switching time. Where JFW gives several values
  ("1-40 dB (DC-6 GHz), 41-60 dB (DC-4 GHz)"), the table gets the main value
  and Notes keeps the full text.
- Anything that doesn't read cleanly is listed for review, never guessed.

Usage:
  python3 tools/jfw/jfw_catalog.py --fetch --out build/jfw
  python3 tools/jfw/jfw_catalog.py --saved products.json --out build/jfw
"""

from __future__ import annotations

import argparse
import csv
import html
import json
import re
import sys
import time
import urllib.request
from pathlib import Path
from typing import Any

MANUFACTURER = "JFW Industries"
STORE_API = "https://www.jfwindustries.com/wp-json/wc/store/v1/products?per_page=100&page={page}"
UA = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 "
    "(KHTML, like Gecko) Version/18.0 Safari/605.1.15"
)
DELAY_S = 3
NUM = r"[-+]?(?:\d+(?:\.\d+)?|\.\d+)"

# JFW category path (after /product-category/) -> (product type, family).
# The most specific path a product is filed under decides; JFW's
# "industry-specific-products" pages only repeat products filed elsewhere.
SECTIONS: dict[str, tuple[str, str]] = {
    "fixed-attenuators/50-ohm-fixed-attenuators-0-5-to-2-watts": ("attenuator", "Fixed, 0.5–2 W"),
    "fixed-attenuators/50-ohm-fixed-attenuators-5-to-50-watts": ("attenuator", "Fixed, 5–50 W"),
    "fixed-attenuators/50-ohm-fixed-attenuators-75-to-1000-watts": ("attenuator", "Fixed, 75–1000 W"),
    "fixed-attenuators/75-ohm-fixed-attenuators-0-5-to-10-watts": ("attenuator", "Fixed, 0.5–10 W"),
    "fixed-attenuators/fixed-attenuator-kits": ("attenuator", "Fixed attenuator kit"),
    "fixed-attenuators": ("attenuator", "Fixed"),
    "manually-variable-attenuators/50-ohm-dual-rotor-attenuators": ("attenuator", "Rotary, dual rotor"),
    "manually-variable-attenuators/75-ohm-dual-rotor-attenuators": ("attenuator", "Rotary, dual rotor"),
    "manually-variable-attenuators/50-ohm-single-rotor-attenuators": ("attenuator", "Rotary, single rotor"),
    "manually-variable-attenuators/75-ohm-single-rotor-attenuators": ("attenuator", "Rotary, single rotor"),
    "manually-variable-attenuators/50-ohm-panel-mounted-rotary-attenuators": ("attenuator", "Rotary, panel mount"),
    "manually-variable-attenuators/75-ohm-panel-mounted-rotary-attenuators": ("attenuator", "Rotary, panel mount"),
    "manually-variable-attenuators/benchtop-rotary-attenuators-enclosure": ("attenuator", "Rotary, benchtop enclosure"),
    "manually-variable-attenuators/benchtop-rotary-attenuators-l-bracket": ("attenuator", "Rotary, benchtop L-bracket"),
    "manually-variable-attenuators/pushbutton-attenuators": ("attenuator", "Pushbutton"),
    "manually-variable-attenuators/rocker-attenuators": ("attenuator", "Rocker"),
    "manually-variable-attenuators/toggle-attenuators": ("attenuator", "Toggle"),
    "manually-variable-attenuators": ("attenuator", "Manually variable"),
    "programmable-attenuators/50-ohm-relay-programmable-attenuators": ("attenuator", "Programmable, relay"),
    "programmable-attenuators/75-ohm-relay-programmable-attenuators": ("attenuator", "Programmable, relay"),
    "programmable-attenuators/50-ohm-solid-state-programmable-attenuators": ("attenuator", "Programmable, solid state"),
    "programmable-attenuators/75-ohm-solid-state-programmable-attenuators": ("attenuator", "Programmable, solid state"),
    "programmable-attenuators/usb-attenuator-50-ohm-solid-state": ("attenuator", "Programmable, USB"),
    "programmable-attenuators": ("attenuator", "Programmable, USB"),
    "rf-switches/50-ohm-electro-mechanical-switches-absorptive": ("switch", "Electro-mechanical, absorptive"),
    "rf-switches/50-ohm-electro-mechanical-switches-reflective": ("switch", "Electro-mechanical, reflective"),
    "rf-switches/75-ohm-electro-mechanical-switches": ("switch", "Electro-mechanical"),
    "rf-switches/50-ohm-solid-state-switches-absorptive": ("switch", "Solid state, absorptive"),
    "rf-switches/50-ohm-solid-state-switches-reflective": ("switch", "Solid state, reflective"),
    "rf-switches/75-ohm-solid-state-switches": ("switch", "Solid state"),
    "rf-switches/high-power-solid-state-switches": ("switch", "Solid state, high power"),
    "rf-switches": ("switch", "RF switch"),
    "reactive-resistive-power-divider-combiner/50-ohm-reactive-dividers-combiners-low-power": ("power_divider", "Reactive, low power"),
    "reactive-resistive-power-divider-combiner/50-ohm-reactive-dividers-combiners-high-power": ("power_divider", "Reactive, high power"),
    "reactive-resistive-power-divider-combiner/75-ohm-reactive-dividers-combiners": ("power_divider", "Reactive"),
    "reactive-resistive-power-divider-combiner/50-ohm-resistive-dividers-combiners-low-power": ("power_divider", "Resistive, low power"),
    "reactive-resistive-power-divider-combiner/50-ohm-resistive-dividers-combiners-high-power": ("power_divider", "Resistive, high power"),
    "reactive-resistive-power-divider-combiner/75-ohm-resistive-dividers-combiners": ("power_divider", "Resistive"),
    "reactive-resistive-power-divider-combiner/assemblies": ("power_divider", "Divider assembly"),
    "reactive-resistive-power-divider-combiner": ("power_divider", "Divider/combiner"),
    "terminations-and-mismatch-loads/50-ohm-low-power-termination-mismatch-load-0-5-to-2-watts": ("termination", "Low power, 0.5–2 W"),
    "terminations-and-mismatch-loads/50-ohm-medium-power-termination-mismatch-load-5-to-50-watts": ("termination", "Medium power, 5–50 W"),
    "terminations-and-mismatch-loads/50-ohm-high-power-termination-mismatch-load-75-to-1000-watts": ("termination", "High power, 75–1000 W"),
    "terminations-and-mismatch-loads/75-ohm-terminations-1-to-2-watts": ("termination", "Low power, 1–2 W"),
    "terminations-and-mismatch-loads": ("termination", "Termination"),
    "test-accessories/feedthru-terminations": ("termination", "Feed-through"),
    "test-accessories/couplers": ("coupler", "Coupler"),
    "test-accessories/bias-taps": ("bias_tee", "Bias tap"),
    "test-accessories/dc-blocks": ("bias_tee", "DC block"),
    "test-accessories/rf-detectors": ("detector", "RF detector"),
    "test-accessories/adapters": ("adapter", "RF adapter"),
    "test-accessories/rf-cables": ("adapter", "RF cable"),
    "test-accessories/dc-cables": ("adapter", "DC cable"),
    "test-accessories/rf-fuse-holders": ("adapter", "RF fuse holder"),
    "test-accessories/impedance-matching-pads": ("adapter", "Impedance matching pad"),
    "test-accessories/impedance-matching-transformers": ("adapter", "Impedance matching transformer"),
    "test-accessories": ("adapter", "Test accessory"),
    "test-systems/attenuator-assemblies/19-inch-rack-50-ohm": ("test_system", "Attenuator assembly"),
    "test-systems/attenuator-assemblies/19-inch-rack-75-ohm": ("test_system", "Attenuator assembly"),
    "test-systems/attenuator-assemblies/benchtop-50-ohm": ("test_system", "Attenuator assembly"),
    "test-systems/attenuator-assemblies/benchtop-75-ohm": ("test_system", "Attenuator assembly"),
    "test-systems/attenuator-assemblies": ("test_system", "Attenuator assembly"),
    "test-systems/rf-switch-assemblies/19-inch-rack-50-ohm-rf-switch-assemblies": ("test_system", "Switch assembly"),
    "test-systems/rf-switch-assemblies/19-inch-rack-75-ohm-rf-switch-assemblies": ("test_system", "Switch assembly"),
    "test-systems/rf-switch-assemblies/benchtop-50-ohm-rf-switch-assemblies": ("test_system", "Switch assembly"),
    "test-systems/rf-switch-assemblies/benchtop-75-ohm-rf-switch-assemblies": ("test_system", "Switch assembly"),
    "test-systems/rf-switch-assemblies": ("test_system", "Switch assembly"),
    "test-systems/matrix-switches/blocking": ("test_system", "Switch matrix, blocking"),
    "test-systems/matrix-switches/non-blocking": ("test_system", "Switch matrix, non-blocking"),
    "test-systems/matrix-switches": ("test_system", "Switch matrix"),
    "test-systems/handover-test-systems/full-fan-out-handover-test-systems": ("test_system", "Handover test system, full fan-out"),
    "test-systems/handover-test-systems/limited-fan-out-handover-test-systems": ("test_system", "Handover test system, limited fan-out"),
    "test-systems/handover-test-systems/manual-handover-systems": ("test_system", "Handover test system, manual"),
    "test-systems/handover-test-systems": ("test_system", "Handover test system"),
    "test-systems/transceiver-testing/full-fan-out": ("test_system", "Transceiver test system, full fan-out"),
    "test-systems/transceiver-testing/hub-fan-out": ("test_system", "Transceiver test system, hub fan-out"),
    "test-systems/transceiver-testing/limited-fan-out": ("test_system", "Transceiver test system, limited fan-out"),
    "test-systems/transceiver-testing": ("test_system", "Transceiver test system"),
    "test-systems": ("test_system", "Test system"),
}

# Lines that are instructions to buyers, not specs.
SKIP_LINES = re.compile(r"please (insert|specify)|request a quote|remarks field", re.I)
# Labels JFW sometimes writes without a colon ("Control Voltage +Vdc or TTL").
BARE_LABELS = re.compile(r"(Control Voltage|Control Logic)\s+(.+)$", re.I)
# Labels whose value is a list of documents, not a spec.
DOC_LABELS = {"documentation", "specifications", "outline drawing", "drawing", "drawings", "manual",
              "sma drawings", "n drawings", "drawings for n female", "block diagram"}


# ---- Reading a product ----

def spec_lines(description_html: str) -> tuple[dict[str, str], list[tuple[str, str]]]:
    """The labelled lines ({label (lowercase): value}) and the PDF links [(text, url)].

    A line without a label continues the previous label's value ("Attenuation
    Values:" followed by "1-40 dB (DC-6 GHz)" on the next line), except for
    document links and buyer instructions."""
    links = [(html.unescape(re.sub(r"<[^>]+>", "", text)).strip(), url)
             for url, text in re.findall(r'<a[^>]+href="([^"]+?\.pdf)"[^>]*>(.*?)</a>', description_html, re.I | re.S)]
    text = re.sub(r"<br\s*/?>|</p>|<p[^>]*>|</li>|<li[^>]*>|</div>|<div[^>]*>", "\n", description_html, flags=re.I)
    text = html.unescape(re.sub(r"<[^>]+>", "", text)).replace("\xa0", " ")
    specs: dict[str, str] = {}
    last: str | None = None
    for raw in text.split("\n"):
        line = re.sub(r"\s+", " ", raw).strip()
        if not line or SKIP_LINES.search(line):
            continue
        m = re.match(r"([A-Za-z][A-Za-z0-9 #/()&\-]{0,40}?)\s*:\s*(.*)$", line)
        bare = None if m else BARE_LABELS.match(line)
        if bare:
            m = bare
        if m and not re.match(r"^\d", m.group(1)):
            label = m.group(1).strip().lower()
            specs[label] = m.group(2).strip()
            last = label
        elif last and last not in DOC_LABELS and not any(line.startswith(t) for t, _ in links if t):
            specs[last] = f"{specs[last]}; {line}" if specs[last] else line
    return specs, links


def section_of(product: dict[str, Any]) -> str | None:
    """The most specific JFW category path we know, ignoring the industry pages."""
    paths = []
    for c in product.get("categories", []):
        path = c.get("link", "").split("/product-category/")[-1].strip("/")
        if path in SECTIONS:
            paths.append(path)
    return max(paths, key=lambda p: (p.count("/"), len(p))) if paths else None


def fmt(value: float | None) -> str:
    """Plain decimal, no exponent: 20000000, 0.000009, 7.125."""
    if value is None:
        return ""
    text = f"{round(value, 9):.9f}".rstrip("0").rstrip(".")
    return "0" if text in ("", "-0") else text


def to_ghz(number: float, unit: str) -> float:
    unit = unit.lower()
    return number / 1e6 if unit.startswith("k") else number / 1000 if unit.startswith("m") else number


def freq_range(text: str) -> tuple[float, float] | None:
    """'DC-18 GHz' -> (0, 18); '30-3000 MHz' -> (0.03, 3); '0.5-6 GHz' -> (0.5, 6)."""
    m = re.search(rf"(DC|{NUM})\s*(k?Hz|MHz|GHz)?\s*(?:-|–|to)\s*({NUM})\s*(kHz|KHz|MHz|GHz)", text, re.I)
    if not m:
        return None
    lo_text, lo_unit, hi, hi_unit = m.groups()
    lo = 0.0 if lo_text.upper() == "DC" else to_ghz(float(lo_text), lo_unit or hi_unit)
    return lo, to_ghz(float(hi), hi_unit)


def one_freq(text: str) -> float | None:
    """'500 MHz' -> 0.5; '0 MHz (DC)' -> 0; '9 KHz (0.009 MHz)' -> 0.000009."""
    if re.match(r"\s*DC\b", text, re.I):
        return 0.0
    m = re.search(rf"({NUM})\s*(kHz|KHz|MHz|GHz)", text, re.I)
    return to_ghz(float(m.group(1)), m.group(2)) if m else None


def first_number(pattern: str, text: str) -> float | None:
    m = re.search(pattern, text, re.I)
    return float(m.group(1)) if m else None


def power(text: str) -> tuple[float | None, float | None]:
    """(watts, dBm) from 'RF Input Power': '5 Watts', '+27 dBm*', '100 mW'."""
    watts = first_number(rf"({NUM})\s*(?:Watts?|W)\b", text)
    if watts is None:
        mw = first_number(rf"({NUM})\s*mW\b", text)
        watts = mw / 1000 if mw is not None else None
    dbm = first_number(rf"({NUM})\s*dBm", text.replace("+ ", "+"))
    return watts, dbm


def switching_ns(text: str) -> float | None:
    m = re.search(rf"({NUM})\s*(nS|uS|µS|uSec|mS)", text, re.I)
    if not m:
        return None
    unit = m.group(2).lower()
    scale = 1 if unit == "ns" else 1000 if unit in ("us", "µs", "usec") else 1_000_000
    return float(m.group(1)) * scale


def impedance(text: str) -> str:
    """'50 Ohm' -> '50Ω' (the Switches tab's style); '50 Ohm to 75 Ohm' -> '50Ω to 75Ω'."""
    values = re.findall(r"(\d+)\s*Ohm", text, re.I)
    if not values:
        return text
    return " to ".join(f"{v}Ω" for v in values) if "to" in text.lower() else " or ".join(f"{v}Ω" for v in dict.fromkeys(values))


def switch_configuration(*texts: str) -> str:
    for text in texts:
        m = re.search(r"\b(\d+)\s*P\s*(\d+)\s*T\b", text, re.I)
        if m:
            return f"{m.group(1)}P{m.group(2)}T"
        if re.search(r"\btransfer\b", text, re.I):
            return "Transfer"
    return ""


def db_range(text: str) -> tuple[str, str]:
    """'0-127 dB x 1dB steps' -> ('0–127', '1')."""
    m = re.search(rf"({NUM})\s*-\s*({NUM})\s*dB\s*x\s*({NUM})\s*dB", text, re.I)
    return (f"{fmt(float(m.group(1)))}–{fmt(float(m.group(2)))}", fmt(float(m.group(3)))) if m else ("", "")


def model_of(product: dict[str, Any], specs: dict[str, str]) -> str:
    return (specs.get("jfw model #") or specs.get("model #") or "").strip()


def name_model(name: str) -> str:
    """The model number in a product's name: '30 Watt Termination | 50T-743' or '016-554-XX DC Cable'."""
    if "|" in name:
        return name.split("|")[-1].strip()
    m = re.match(r"([0-9A-Z]+-[0-9A-Z-]+)\b", name.strip())
    return m.group(1) if m else ""


def description_of(name: str) -> str:
    """The product name without the model number after '|'."""
    return html.unescape(name).split("|")[0].strip()


def datasheet_of(links: list[tuple[str, str]]) -> str:
    for text, url in links:
        if re.search(r"data\s*sheet|specification", text, re.I):
            return url
    return links[0][1] if links else ""


def control_of(specs: dict[str, str]) -> str:
    parts = []
    for label in ("control", "control logic", "control types", "manual control", "remote control"):
        value = specs.get(label, "")
        for item in re.split(r",|\band\b|&", value):
            item = item.strip().rstrip(".")
            if item and item.lower() not in (p.lower() for p in parts):
                parts.append(item)
    return ", ".join(parts)


def enclosure_of(specs: dict[str, str], section: str) -> str:
    value = specs.get("enclosure type") or specs.get("enclosure") or ""
    if value:
        return value[0].upper() + value[1:]
    if "19-inch-rack" in section:
        return "19 inch rack mount"
    if "benchtop" in section:
        return "Benchtop"
    return ""


# ---- One product -> one row ----

def convert(products: list[dict[str, Any]]) -> tuple[dict[str, list[dict[str, str]]], list[list[str]]]:
    rows: dict[str, list[dict[str, str]]] = {}
    review: list[list[str]] = []
    seen: dict[str, str] = {}
    counts: dict[str, int] = {}
    for p in products:
        specs, _ = spec_lines(p.get("short_description", ""))
        model = model_of(p, specs)
        counts[model] = counts.get(model, 0) + 1
    for p in products:
        name = html.unescape(p.get("name", ""))
        specs, links = spec_lines(p.get("short_description", ""))
        model = model_of(p, specs)
        problems: list[str] = []
        if counts.get(model, 0) > 1:
            other = name_model(name)
            if other and other != model and counts.get(other, 0) == 0:
                problems.append(f"JFW's page says model {model}, but its name says {other}; used {other}")
                model = other
        if not model:
            review.append([MANUFACTURER, name, "no model number; left out"])
            continue
        if model in seen:
            review.append([MANUFACTURER, model, f"listed twice ({seen[model]} and {name}); kept once"])
            continue
        seen[model] = name
        section = section_of(p)
        if not section:
            review.append([MANUFACTURER, model, f"not in a known JFW section ({', '.join(c.get('slug', '') for c in p.get('categories', []))}); left out"])
            continue
        type_id, family = SECTIONS[section]

        notes: list[str] = []
        imp = impedance(specs.get("impedance", ""))
        package = specs.get("rf connectors") or specs.get("rf connector") or specs.get("connector type") or ""
        if not package and specs.get("rf connector 1"):
            package = " to ".join(x for x in (specs.get("rf connector 1"), specs.get("rf connector 2")) if x)
        if not package and specs.get("50 ohm end connector"):
            package = f"{specs['50 ohm end connector']} (50Ω) to {specs.get('75 ohm end connector', '')} (75Ω)"

        # Frequency: "Frequency Range", or "Frequency Start" and "Frequency Stop".
        lo = hi = None
        f_text = specs.get("frequency range", "") or specs.get("frequency ranges", "")
        if not f_text and not specs.get("frequency start") and freq_range(specs.get("attenuation values", "")):
            # Fixed attenuators: "1-40 dB (DC-6 GHz); 41-60 dB (DC-4 GHz)". The
            # table gets the first (main) range; Notes keeps the full text.
            f_text = specs["attenuation values"]
        if f_text:
            r = freq_range(f_text)
            if r:
                lo, hi = r
                if (";" in f_text or len(re.findall(r"Hz", f_text)) > 2) and f_text != specs.get("attenuation values"):
                    notes.append(f"Frequency {f_text}")
            else:
                problems.append(f"frequency not read: {f_text!r}")
        elif specs.get("frequency start") or specs.get("frequency stop"):
            start, stop = specs.get("frequency start", ""), specs.get("frequency stop", "")
            r = freq_range(start) if "-" in start and not stop else None
            lo, hi = r if r else (one_freq(start), one_freq(stop))
            if lo is None or hi is None:
                problems.append(f"frequency not read: {start!r} to {stop!r}")

        watts, dbm = power(specs.get("rf input power", ""))
        p_text = specs.get("rf input power", "")
        if p_text and (";" in p_text or "," in p_text or "(" in p_text or "@" in p_text or "uni" in p_text.lower()):
            notes.append(f"RF input power {p_text}")

        r: dict[str, str] = {
            "manufacturer": MANUFACTURER,
            "mpn": model,
            "description": description_of(name),
            "datasheet_url": datasheet_of(links),
            "product_url": p.get("permalink", ""),
            "family": family,
            "package": package,
            "freq_min_ghz": fmt(lo),
            "freq_max_ghz": fmt(hi),
        }

        if type_id == "attenuator":
            values = specs.get("attenuation values") or specs.get("attenuation loss") or ""
            rng, step = db_range(specs.get("attenuation range", ""))
            total = first_number(rf"({NUM})\s*dB", specs.get("db total", ""))
            step = step or fmt(first_number(rf"({NUM})\s*dB", specs.get("db step", "")))
            if total is not None and not rng:
                rng = f"0–{fmt(total)}"
            single = re.fullmatch(rf"\s*({NUM})\s*dB\s*", values) if values else None
            if single:
                r["attenuation_db"] = fmt(float(single.group(1)))
            elif values:
                first = re.match(rf"\s*({NUM})\s*-\s*({NUM})\s*dB\s*$", values)
                rng = rng or (f"{fmt(float(first.group(1)))}–{fmt(float(first.group(2)))}" if first else "")
                if not first:
                    notes.append(f"Attenuation {values}")
            r.update(attenuation_range=rng, step_db=step, control=control_of(specs), impedance=imp,
                     power_w=fmt(watts), max_power_dbm=fmt(dbm))
            if specs.get("heatsink style"):
                notes.append(f"Heatsink {specs['heatsink style']}")
            if specs.get("switching speed"):
                notes.append(f"Switching speed {specs['switching speed']}")
            if specs.get("configuration"):
                notes.append(specs["configuration"])
        elif type_id == "switch":
            config = switch_configuration(specs.get("switch configuration", ""), specs.get("configuration", ""),
                                          specs.get("switch", ""), specs.get("rf switch type", ""),
                                          specs.get("switch type", ""), name)
            if not config:
                problems.append("switch configuration not found")
            kinds = [specs.get(k, "") for k in ("type", "switch type", "rf switch type") if specs.get(k)]
            r.update(configuration=config, impedance=imp, switching_ns=fmt(switching_ns(specs.get("switching speed", ""))),
                     isolation_db=fmt(first_number(rf"({NUM})\s*dB", specs.get("isolation", ""))),
                     power_w=fmt(watts), max_power_dbm=fmt(dbm), control=control_of(specs),
                     supply_v=specs.get("control voltage", "") or specs.get("dc supply", ""))
            notes += [k for k in kinds if not re.fullmatch(r"(solid-state|electro-mechanical)", k, re.I)]
            if specs.get("unused ports"):
                notes.append(f"Unused ports {specs['unused ports']}")
        elif type_id == "power_divider":
            ways = first_number(r"(\d+)\s*-?\s*Way", specs.get("configuration", "") + " " + name)
            kind = "Resistive" if "resistive" in (family + specs.get("configuration", "")).lower() else (
                "Reactive" if "reactive" in family.lower() or "power divider" in specs.get("configuration", "").lower() else "")
            r.update(kind=kind, ways=fmt(ways), impedance=imp, power_w=fmt(watts),
                     isolation_db=fmt(first_number(rf"({NUM})\s*dB", specs.get("isolation", ""))))
            if not ways and "assembly" not in family.lower():
                problems.append("number of ways not found")
        elif type_id == "termination":
            ohms = re.findall(r"(\d+)\s*Ohm", specs.get("impedance", ""), re.I)
            r.update(impedance_ohm=ohms[0] if len(set(ohms)) == 1 else "", power_w=fmt(watts))
            for label in ("description", "heatsink style"):
                if specs.get(label) and specs[label].lower() != "termination":
                    notes.append(f"Heatsink {specs[label]}" if label == "heatsink style" else specs[label])
        elif type_id == "coupler":
            values = specs.get("coupling values") or specs.get("coupling value") or ""
            single = re.fullmatch(rf"\s*({NUM})\s*dB\s*", values)
            r.update(coupling_db=fmt(float(single.group(1))) if single else "", power_w=fmt(watts))
            if values and not single:
                notes.append(f"Coupling {values}")
            if specs.get("description"):
                r["family"] = specs["description"]
        elif type_id == "bias_tee":
            r.update(impedance=imp, dc_voltage_v=fmt(first_number(rf"({NUM})\s*V", specs.get("dc voltage", "") or specs.get("breakdown voltage", ""))),
                     dc_current_a=fmt(first_number(rf"({NUM})\s*A", specs.get("dc current", ""))))
            for label in ("type", "description"):
                if specs.get(label) and specs[label].lower() not in ("bias tap", "dc block"):
                    notes.append(specs[label])
        elif type_id == "detector":
            if specs.get("detector polarity"):
                notes.append(f"Polarity {specs['detector polarity']}")
            if p_text:
                notes.append(f"RF input power {p_text}")
        elif type_id == "adapter":
            details = [specs.get("description", ""), specs.get("rg cable type", "")]
            r.update(impedance=imp, details="; ".join(d for d in details if d))
        elif type_id == "test_system":
            rng, step = db_range(specs.get("attenuation range", ""))
            total = first_number(rf"({NUM})\s*dB", specs.get("db total", ""))
            step = step or fmt(first_number(rf"({NUM})\s*dB", specs.get("db step", "")))
            r.update(configuration=specs.get("configuration", "") or specs.get("switch configuration", "") or specs.get("quantity", ""),
                     impedance=imp, attenuation_db=fmt(total) if total is not None else (rng.split("–")[-1] if rng else ""),
                     step_db=step, control=control_of(specs), enclosure=enclosure_of(specs, section),
                     switching_ns=fmt(switching_ns(specs.get("switching speed", ""))))
            for label in ("type", "switch type", "rf switch type", "number of attenuators", "unused ports"):
                if specs.get(label):
                    notes.append(f"{label.capitalize()}: {specs[label]}" if label != "type" else specs[label])

        if not r["datasheet_url"]:
            problems.append("no datasheet link")
        if lo is None and type_id not in ("adapter",) and not problems:
            problems.append("no frequency range")
        note_key = "note" if type_id == "attenuator" else "details" if type_id == "adapter" else "notes"
        if type_id != "adapter":
            r[note_key] = "; ".join(dict.fromkeys(n for n in notes if n))
        rows.setdefault(type_id, []).append(r)
        for problem in problems:
            review.append([MANUFACTURER, model, problem])
    return rows, review


# ---- Fetching and writing ----

def fetch_all(delay: float = DELAY_S) -> list[dict[str, Any]]:
    products: list[dict[str, Any]] = []
    page = 1
    while True:
        request = urllib.request.Request(STORE_API.format(page=page), headers={"User-Agent": UA})
        with urllib.request.urlopen(request, timeout=60) as resp:
            batch = json.loads(resp.read().decode("utf-8"))
            total_pages = int(resp.headers.get("X-WP-TotalPages") or 1)
        products += batch
        if page >= total_pages or not batch:
            return products
        page += 1
        time.sleep(delay)


def write(rows: dict[str, list[dict[str, str]]], out: Path, categories: Path) -> None:
    import yaml

    cats = {c["id"]: c for c in yaml.safe_load(categories.read_text(encoding="utf-8"))["categories"]}
    out.mkdir(parents=True, exist_ok=True)
    for cid, items in rows.items():
        keys = ["manufacturer", "mpn", "description", "datasheet_url", "product_url"] + [s["key"] for s in cats[cid]["specs"]]
        missing = {k for item in items for k, v in item.items() if v} - set(keys)
        if missing:
            raise SystemExit(f"{cid}: categories.yaml has no column for {sorted(missing)}")
        with (out / f"jfw-{cid}.csv").open("w", encoding="utf-8", newline="") as f:
            w = csv.DictWriter(f, fieldnames=keys, extrasaction="ignore", lineterminator="\n")
            w.writeheader()
            w.writerows(items)


def main(argv: list[str] | None = None) -> int:
    repo = Path(__file__).resolve().parents[2]
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    source = ap.add_mutually_exclusive_group(required=True)
    source.add_argument("--fetch", action="store_true", help="download the catalog (about 11 requests, 3 s apart)")
    source.add_argument("--saved", type=Path, help="a saved copy (JSON list of products) instead")
    ap.add_argument("--save", type=Path, help="with --fetch: also save the downloaded products here")
    ap.add_argument("--out", type=Path, required=True)
    ap.add_argument("--categories", type=Path, default=repo / "data" / "categories.yaml")
    a = ap.parse_args(argv)
    products = fetch_all() if a.fetch else json.loads(a.saved.read_text(encoding="utf-8"))
    if a.fetch and a.save:
        a.save.write_text(json.dumps(products), encoding="utf-8")
    rows, review = convert(products)
    write(rows, a.out, a.categories)
    # Each row gets its category (tools/review_category.py) for the Sheet's _Review tab.
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
    from review_category import with_category

    (a.out / "jfw-review.json").write_text(json.dumps(with_category(review), indent=1), encoding="utf-8")
    for cid, items in sorted(rows.items()):
        print(f"{cid}: {len(items)} parts")
    print(f"{len(review)} rows to review")
    return 0


if __name__ == "__main__":
    sys.exit(main())
