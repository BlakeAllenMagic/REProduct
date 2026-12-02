#!/usr/bin/env python3
"""Proposed column order (and added sort directions) for every product type.

PROPOSED maps a category id to its spec keys in the new order, left to right.
The rule for every type: what it is (family / type), its frequency range,
the specs a buyer chooses by, secondary performance, physical details kept
together (package, case, connectors, flange, waveguide band), supply and
control, quality and screening, notes, ECCN last.

  python3 tools/column_order_proposal.py --check        (every list is a reordering)
  python3 tools/column_order_proposal.py --html out.html (side-by-side review page)
  python3 tools/column_order_proposal.py --apply        (rewrite data/categories.yaml)
"""

from __future__ import annotations

import argparse
import html
import re
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[1]
CATEGORIES = ROOT / "data" / "categories.yaml"

QUALITY = ["grade", "screening", "space", "radiation", "qml", "cross_ref"]

PROPOSED: dict[str, list[str]] = {
    "amplifier": ["family", "freq_min_ghz", "freq_max_ghz", "gain_db", "psat_dbm", "psat_w", "nf_db", "op1db_dbm", "oip3_dbm",
                  "voltage", "current", "package", "case", "notes", "eccn"],
    "attenuator": ["family", "freq_min_ghz", "freq_max_ghz", "attenuation_db", "attenuation_range", "step_db", "bits", "insertion_loss_db",
                   "accuracy_db", "return_loss_db", "power_w", "max_power_dbm", "iip3_dbm", "impedance", "package", "case", "waveguide_band",
                   "flange", "control", "supply_v", "note", "eccn"],
    "balun": ["family", "freq_min_ghz", "freq_max_ghz", "ratio", "loss_db", "gain_db", "amp_bal_db", "phase_bal_deg", "cmrr_db", "isolation_db",
              "hd2_dbc", "hd3_dbc", "rise_fall_ps", "package", "case", "voltage", "current", "eccn"],
    "bias_tee": ["family", "freq_min_ghz", "freq_max_ghz", "insertion_loss_db", "dc_voltage_v", "dc_current_a", "dc_isolation_db", "rise_time_ps",
                 "group_delay_ps", "impedance", "package", "case", "notes", "eccn"],
    "coupler": ["family", "freq_min_ghz", "freq_max_ghz", "coupling_db", "directivity_db", "insertion_loss_db", "flatness_db", "power_w", "vswr",
                "return_loss_db", "isolation_db", "pickoff_loss_db", "amp_bal_db", "phase_bal_deg", "package", "case", "waveguide_band", "flange",
                "notes", "eccn"],
    "diplexer": ["family", "kind", "low_min_ghz", "low_max_ghz", "high_min_ghz", "high_max_ghz", "isolation_db", "package", "case", "notes", "eccn"],
    "equalizer": ["family", "freq_min_ghz", "freq_max_ghz", "low_freq_atten_db", "return_loss_db", "package", "case", "notes", "eccn"],
    "filter": ["family", "pass_min_ghz", "pass_max_ghz", "fc_ghz", "insertion_loss_db", "rejection_db", "return_loss_db", "f3_low_ghz", "f3_high_ghz",
               "f1_low_ghz", "f1_high_ghz", "f30_low_ghz", "f30_high_ghz", "tune_min_ghz", "tune_max_ghz", "bands", "channel_bw_ghz",
               "isolation_db", "oip3_dbm", "package", "case", "eccn"],
    "limiter": ["family", "freq_min_ghz", "freq_max_ghz", "cw_power_w", "peak_power_w", "flat_leakage", "insertion_loss_db", "p1db_dbm",
                "package", "case", "notes", "eccn"],
    "mixer": ["family", "rf_lo_min_ghz", "rf_lo_max_ghz", "if_min_ghz", "if_max_ghz", "conv_loss_db", "conv_gain_db", "nf_db", "iip3_dbm",
              "lo_drive_dbm", "lr_isolation_db", "image_rej_dbc", "package", "case", "notes", "eccn"],
    "multiplier": ["family", "kind", "input_min_ghz", "input_max_ghz", "output_min_ghz", "output_max_ghz", "output_dbm", "conv_loss_db",
                   "f1_supp_dbc", "f3_supp_dbc", "bias", "package", "case", "notes", "eccn"],
    "oscillator": ["family", "freq_ghz", "tuning_bw_ghz", "output_power_dbm", "pn_10k_dbc_hz", "pn_100k_dbc_hz", "pn_1k_dbc_hz", "pn_1m_dbc_hz",
                   "package", "notes", "eccn"],
    "power_divider": ["family", "kind", "ways", "freq_min_ghz", "freq_max_ghz", "insertion_loss_db", "isolation_db", "amp_bal_db",
                      "phase_bal_deg", "power_w", "impedance", "package", "case", "notes", "eccn"],
    "switch": ["family", "configuration", "freq_min_ghz", "freq_max_ghz", "insertion_loss_db", "isolation_db", "switching_ns", "rise_fall_ns",
               "power_w", "max_power_dbm", "iip3_dbm", "impedance", "package", "case", "control", "supply_v", "notes", "eccn"],
    "detector": ["family", "freq_min_ghz", "freq_max_ghz", "sensitivity_v_mw", "operating_range", "package", "flange", "notes", "eccn"],
    "isolator": ["family", "freq_min_ghz", "freq_max_ghz", "isolation_db", "insertion_loss_db", "return_loss_db", "package", "waveguide_band",
                 "flange", "eccn"],
    "termination": ["family", "freq_min_ghz", "freq_max_ghz", "power_w", "return_loss_db", "impedance_ohm", "package", "waveguide_band", "flange",
                    "notes", "eccn"],
    "adapter": ["family", "freq_min_ghz", "freq_max_ghz", "vswr", "impedance", "package", "details", "eccn"],
    "test_system": ["family", "configuration", "freq_min_ghz", "freq_max_ghz", "attenuation_db", "step_db", "switching_ns", "impedance",
                    "package", "enclosure", "control", "notes"],
    "waveguide": ["family", "freq_min_ghz", "freq_max_ghz", "angle", "length_in", "package", "flange", "eccn"],
    "power_transistor": ["family", "technology", "vds_max_v", "id_max_a", "rds_on_mohm", "qg_nc", "package", "case", "grade", "status", "notes", "eccn"],
    "dc_dc": ["family", "topology", "vin_min_v", "vin_max_v", "vout_min_v", "vout_max_v", "power_w", "iout_max_a", "isolation", "efficiency_pct",
              "fsw_khz", "package", "case", "grade", "status", "notes", "eccn"],
    "ac_dc": ["family", "input_type", "vin_min_v", "vin_max_v", "vout_min_v", "vout_max_v", "power_w", "iout_max_a", "isolation", "temp_range",
              "package", "case", "notes"],
    "ldo": ["family", "kind", "vin_min_v", "vin_max_v", "vout_min_v", "vout_max_v", "iout_max_a", "dropout_mv", "noise_uvrms", "rds_on_mohm",
            "package", "case", "grade", "status", "notes", "eccn"],
    "gate_driver": ["family", "channels", "peak_source_a", "peak_sink_a", "prop_delay_ns", "supply_min_v", "supply_max_v", "package", "case",
                    "grade", "status", "notes", "eccn"],
    "solid_state_relay": ["family", "relay_config", "channels", "package", "case", "lead_finish", *QUALITY, "notes", "eccn"],
    "optocoupler": ["family", "channels", "output_type", "isolation_kv", "ic_on", "forward_voltage", "collector", "op_temp", "package", "case",
                    *QUALITY, "notes", "eccn"],
    "led": ["family", "color", "character_type", "character_height", "lens", "power_mw", "package", "case", *QUALITY, "notes", "eccn"],
    "optical_sensor": ["family", "kind", "power_mw", "op_temp", "package", "case", *QUALITY, "notes", "eccn"],
    "fiber_optic": ["family", "kind", "data_rate", "wavelength_nm", "optical_power", "rise_time_ns", "fiber", "reverse_v", "package", "case",
                    *QUALITY, "notes", "eccn"],
    "hall_sensor": ["family", "output_type", "magnetic", "supply_voltage", "supply_current_ma", "op_temp", "package", "case", *QUALITY, "notes", "eccn"],
    "temperature_controller": ["family", "power_w", "operating_v", "operating_current", "package", "case", *QUALITY, "status", "notes", "eccn"],
    "pll": ["family", "kind", "freq_min_ghz", "freq_max_ghz", "fom_dbc_hz", "ref_max_mhz", "prescaler", "package", "case", "grade", "notes", "eccn"],
    "prescaler": ["family", "divide_by", "freq_min_ghz", "freq_max_ghz", "package", "case", "grade", "notes", "eccn"],
    "dac": ["resolution_bits", "rate_gsps", "bandwidth_ghz", "channels", "mux", "power_w", "package", "temp_range", "grade", "notes", "eccn"],
    "adc": ["resolution_bits", "rate_gsps", "bandwidth_ghz", "channels", "power_w", "package", "temp_range", "grade", "status", "notes", "eccn"],
    "dmux": ["resolution_bits", "rate_gsps", "channels", "power_w", "package", "temp_range", "grade", "status", "notes", "eccn"],
    "phase_shifter": ["kind", "freq_min_ghz", "freq_max_ghz", "phase_range_deg", "phase_step_deg", "bits", "rms_phase_error_deg", "insertion_loss_db",
                      "attenuation", "iip3_dbm", "package", "case", "supply_v", "notes", "eccn"],
    "tunable_capacitor": ["freq_min_ghz", "freq_max_ghz", "c_min_pf", "c_max_pf", "tuning_ratio", "bits", "q_cmin", "peak_rf_vpk", "package", "case",
                          "control", "supply_v", "notes", "eccn"],
    "front_end_module": ["kind", "freq_min_ghz", "freq_max_ghz", "tx_pout_dbm", "tx_gain_db", "rx_nf_db", "rx_gain_db", "bypass_loss_db", "package",
                         "case", "notes", "eccn"],
    "rf_transistor": ["family", "freq_min_ghz", "freq_max_ghz", "power_w", "gain_db", "pae_pct", "nf_db", "bias_v", "package", "notes"],
    "microwave_generator": ["family", "freq_min_ghz", "freq_max_ghz", "power_w", "efficiency_pct", "mode", "supply", "notes"],
    "antenna": ["family", "freq_min_ghz", "freq_max_ghz", "gain_dbi", "polarization", "package", "case", "notes"],
    "microprocessor": ["family", "core", "cores", "freq_max_mhz", "data_bits", "memory_interface", "interfaces", "cache", "ram", "flash", "power_w",
                       "supply_v", "tid_krad", "see", "temp_range", "grade", "package", "status", "notes", "eccn"],
    "memory": ["family", "density", "organization", "interface", "speed_mtps", "clock_mhz", "access_ns", "supply_v", "tid_krad", "see", "endurance",
               "retention", "temp_range", "grade", "package", "status", "notes", "eccn"],
    "image_sensor": ["family", "resolution_mp", "pixels", "frame_rate_fps", "pixel_um", "optical_format", "bit_depth", "output", "power_w",
                     "tid_krad", "see", "temp_range", "grade", "package", "notes", "eccn"],
}

# Sort directions added where better is unambiguous (the key-spec filters
# use them: "at or better").
ADD_SORT: dict[tuple[str, str], str] = {
    ("tunable_capacitor", "tuning_ratio"): "desc",
    ("antenna", "gain_dbi"): "desc",
    ("led", "power_mw"): "asc",
    ("optical_sensor", "power_mw"): "asc",
}


def load() -> dict:
    return yaml.safe_load(CATEGORIES.read_text(encoding="utf-8"))


def check(data: dict) -> list[str]:
    problems = []
    cats = {c["id"]: c for c in data["categories"]}
    for cid, cat in cats.items():
        if cid not in PROPOSED:
            problems.append(f"{cid}: no proposal")
            continue
        old = [s["key"] for s in cat["specs"]]
        new = PROPOSED[cid]
        if sorted(old) != sorted(new) or len(set(new)) != len(new):
            problems.append(f"{cid}: not a reordering (missing {set(old) - set(new)}, extra {set(new) - set(old)})")
    problems += [f"{cid}: unknown category" for cid in PROPOSED if cid not in cats]
    return problems


def review_html(data: dict) -> str:
    rows = []
    for cat in data["categories"]:
        specs = {s["key"]: s for s in cat["specs"]}
        label = lambda k: html.escape(specs[k]["label"] + (f" ({specs[k]['unit']})" if specs[k].get("unit") else ""))
        old = [s["key"] for s in cat["specs"]]
        new = PROPOSED[cat["id"]]
        moved = sum(1 for a, b in zip(old, new) if a != b)
        cell = lambda keys: "<ol>" + "".join(f"<li>{label(k)}</li>" for k in keys) + "</ol>"
        rows.append(
            f"<section><h2>{html.escape(cat['name'])} <span>{len(old)} columns, {moved} in new places</span></h2>"
            f"<div class='cols'><div><h3>Now</h3>{cell(old)}</div><div><h3>Proposed</h3>{cell(new)}</div></div></section>"
        )
    return (
        "<!doctype html><meta charset='utf-8'><meta name='viewport' content='width=device-width, initial-scale=1'>"
        "<title>Column order proposal</title><style>"
        ":root{--bg:#f6f7f9;--fg:#1a1d23;--muted:#5b6270;--card:#fff;--line:#dde1e7}"
        "@media (prefers-color-scheme: dark){:root{--bg:#121417;--fg:#e8eaed;--muted:#a0a6b1;--card:#1b1e23;--line:#2c3138}}"
        "body{margin:0;padding:16px;background:var(--bg);color:var(--fg);font:15px/1.45 system-ui,sans-serif}"
        "h1{font-size:22px;margin:0 0 4px}p{color:var(--muted);margin:0 0 16px;max-width:70ch}"
        "section{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:12px 16px;margin:0 0 12px}"
        "h2{font-size:17px;margin:0 0 8px}h2 span{font-weight:400;color:var(--muted);font-size:13px;margin-left:8px}"
        "h3{font-size:13px;text-transform:uppercase;letter-spacing:.04em;color:var(--muted);margin:0 0 4px}"
        ".cols{display:grid;grid-template-columns:1fr 1fr;gap:16px}ol{margin:0;padding-left:22px}li{padding:1px 0}"
        "@media (max-width:600px){.cols{grid-template-columns:1fr}}</style>"
        "<h1>Column order proposal</h1><p>Each table, left to right after the part number. Rule: what it is, its frequency range, "
        "the specs a buyer chooses by, secondary performance, physical details together, supply and control, quality and screening, "
        "notes, ECCN last.</p>" + "".join(rows)
    )


def apply(data_text: str) -> str:
    """Reorder each category's spec lines in categories.yaml, keeping every line's text."""
    out, lines, i = [], data_text.split("\n"), 0
    current = None
    while i < len(lines):
        line = lines[i]
        m = re.match(r"\s*- id: (\S+)", line)
        if m:
            current = m.group(1)
        if current and re.match(r"\s+specs:\s*$", line):
            out.append(line)
            i += 1
            block = []
            while i < len(lines) and re.match(r"\s+- \{ ?key: ", lines[i]):
                block.append(lines[i])
                i += 1
            by_key = {re.search(r"key: (\w+)", l).group(1): l for l in block}
            for key in PROPOSED[current]:
                l = by_key[key]
                sort = ADD_SORT.get((current, key))
                if sort and "sort:" not in l:
                    l = l.replace(" }", f", sort: {sort} }}")
                out.append(l)
            continue
        out.append(line)
        i += 1
    return "\n".join(out)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--check", action="store_true")
    ap.add_argument("--html", type=Path)
    ap.add_argument("--apply", action="store_true")
    a = ap.parse_args()
    data = load()
    problems = check(data)
    for p in problems:
        print(p)
    if problems:
        raise SystemExit(1)
    if a.html:
        a.html.write_text(review_html(data), encoding="utf-8")
        print(f"wrote {a.html}")
    if a.apply:
        CATEGORIES.write_text(apply(CATEGORIES.read_text(encoding="utf-8")), encoding="utf-8")
        print("categories.yaml reordered")
    if a.check:
        print("every proposal is an exact reordering")


if __name__ == "__main__":
    main()
