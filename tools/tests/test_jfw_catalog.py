"""Tests for tools/jfw/jfw_catalog.py (JFW's shop data -> sheet rows)."""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "jfw"))

import jfw_catalog as jfw  # noqa: E402

CAT = "https://www.jfwindustries.com/product-category/"


def product(name: str, lines: list[str], *paths: str, pdf: str = "https://www.jfwindustries.com/pdf/X.pdf",
            pid: int = 1) -> dict:
    body = "<br />\n".join(f"<strong>{k}:</strong> {v}" if k else v for k, v in lines)
    body += f'<br />\n<strong>Documentation:</strong> <a href="{pdf}">Data Sheet</a> | <a href="https://www.jfwindustries.com/pdf/D.pdf">Drawing</a>'
    return {
        "id": pid,
        "name": name,
        "permalink": f"https://www.jfwindustries.com/product/{pid}/",
        "short_description": f"<p>{body}</p>",
        "categories": [{"slug": p.split("/")[-1], "link": f"{CAT}{p}/"} for p in paths],
    }


PROG = product(
    "Programmable Attenuator 200-7125 MHz 0-127dB x 1dB | 50P-2167",
    [("JFW Model #", "50P-2167"), ("Type", "Solid-State Programmable Attenuator"), ("Impedance", "50 Ohm"),
     ("dB Total", "127 dB"), ("dB Step", "1 dB"), ("Frequency Range", "200-7125 MHz"), ("Switching Speed", "4 uS"),
     ("RF Input Power", "+27 dBm"), ("Control", "TTL"), ("RF Connectors", "SMA")],
    "programmable-attenuators", "programmable-attenuators/50-ohm-solid-state-programmable-attenuators",
    "industry-specific-products/5g-models",
    pdf="https://www.jfwindustries.com/pdf/50P-2167.pdf",
)


class Reading(unittest.TestCase):
    def test_labelled_lines_continuations_and_links(self) -> None:
        p = product("Fixed | 50FPE-XXX", [("JFW Model #", "50FPE-XXX"), ("Attenuation Values", ""),
                                          ("", "1-40 dB (DC-6 GHz)"), ("", "41-60 dB (DC-4 GHz)"),
                                          ("", "If Connector Type is Other, please specify in REMARKS field.")])
        specs, links = jfw.spec_lines(p["short_description"])
        self.assertEqual(specs["attenuation values"], "1-40 dB (DC-6 GHz); 41-60 dB (DC-4 GHz)")
        self.assertEqual(links[0], ("Data Sheet", "https://www.jfwindustries.com/pdf/X.pdf"))
        self.assertEqual(jfw.datasheet_of(links), "https://www.jfwindustries.com/pdf/X.pdf")

    def test_a_label_written_without_a_colon(self) -> None:
        p = product("Switch | 50S-4207", [("JFW Model #", "50S-4207"), ("RF Connectors", "SMA female"),
                                          ("", "Control Voltage +Vdc or TTL")])
        specs, _ = jfw.spec_lines(p["short_description"])
        self.assertEqual(specs["rf connectors"], "SMA female")
        self.assertEqual(specs["control voltage"], "+Vdc or TTL")

    def test_units(self) -> None:
        self.assertEqual(jfw.freq_range("DC-18 GHz"), (0.0, 18.0))
        self.assertEqual(jfw.freq_range("30-3000 MHz"), (0.03, 3.0))
        self.assertEqual(jfw.one_freq("9 KHz (0.009 MHz)"), 0.000009)
        self.assertEqual(jfw.one_freq("0 MHz (DC)"), 0.0)
        self.assertEqual(jfw.power("+27 dBm*"), (None, 27.0))
        self.assertEqual(jfw.power("100 Watts (divider port), 25 Watts (combiner ports)"), (100.0, None))
        self.assertEqual(jfw.power("100 mW"), (0.1, None))
        self.assertEqual(jfw.switching_ns("6 mS"), 6_000_000)
        self.assertEqual(jfw.switching_ns("4 uS"), 4000)
        self.assertEqual(jfw.switching_ns("100 nS"), 100)
        self.assertEqual(jfw.fmt(20_000_000.0), "20000000")  # never 2e+07
        self.assertEqual(jfw.fmt(0.000009), "0.000009")
        self.assertEqual(jfw.impedance("50 Ohms"), "50Ω")
        self.assertEqual(jfw.impedance("50 Ohm to 75 Ohm"), "50Ω to 75Ω")
        self.assertEqual(jfw.switch_configuration("", "1P8T solid-state RF switch"), "1P8T")
        self.assertEqual(jfw.db_range("0-63.5 dB x 0.5dB steps"), ("0–63.5", "0.5"))

    def test_most_specific_section_wins_and_industry_pages_are_ignored(self) -> None:
        self.assertEqual(jfw.section_of(PROG), "programmable-attenuators/50-ohm-solid-state-programmable-attenuators")


class Converting(unittest.TestCase):
    def test_programmable_attenuator(self) -> None:
        rows, review = jfw.convert([PROG])
        r = rows["attenuator"][0]
        self.assertEqual((r["mpn"], r["family"], r["impedance"]), ("50P-2167", "Programmable, solid state", "50Ω"))
        self.assertEqual((r["freq_min_ghz"], r["freq_max_ghz"]), ("0.2", "7.125"))
        self.assertEqual((r["attenuation_range"], r["step_db"], r["control"]), ("0–127", "1", "TTL"))
        self.assertEqual((r["max_power_dbm"], r["power_w"]), ("27", ""))
        self.assertEqual(r["description"], "Programmable Attenuator 200-7125 MHz 0-127dB x 1dB")
        self.assertEqual(r["datasheet_url"], "https://www.jfwindustries.com/pdf/50P-2167.pdf")
        self.assertEqual(review, [])

    def test_fixed_attenuator_with_a_placeholder_model(self) -> None:
        p = product("5 Watt Fixed Attenuator | 50FPE-XXX",
                    [("JFW Model #", "50FPE-XXX"), ("Impedance", "50 Ohm"), ("Attenuation Values", ""),
                     ("", "1-40 dB (DC-6 GHz)"), ("", "41-60 dB (DC-4 GHz)"), ("RF Input Power", "5 Watts"),
                     ("RF Connectors", "N, SMA, TNC")],
                    "fixed-attenuators", "fixed-attenuators/50-ohm-fixed-attenuators-5-to-50-watts")
        rows, review = jfw.convert([p])
        r = rows["attenuator"][0]
        self.assertEqual(r["mpn"], "50FPE-XXX")  # one row for the whole range
        self.assertEqual((r["freq_min_ghz"], r["freq_max_ghz"], r["power_w"]), ("0", "6", "5"))  # the main range
        self.assertIn("1-40 dB (DC-6 GHz); 41-60 dB (DC-4 GHz)", r["note"])  # the full text kept
        self.assertEqual(review, [])

    def test_switch_divider_and_test_system(self) -> None:
        switch = product("1P8T RF Switch DC-18 GHz | 50S-5550",
                         [("JFW Model #", "50S-5550"), ("Impedance", "50 Ohm"), ("Switch Configuration", "1P8T"),
                          ("Type", "Normally Open, electro-mechanical"), ("Frequency Range", "DC-18 GHz"),
                          ("Switching Speed", "20 mS"), ("RF Connectors", "SMA female")],
                         "rf-switches", "rf-switches/50-ohm-electro-mechanical-switches-absorptive", pid=2)
        divider = product("4-Way Power Divider/Combiner 0.4-8.4 GHz | 50PD-1008 SMA",
                          [("JFW Model #", "50PD-1008 SMA"), ("Impedance", "50 Ohm"),
                           ("Configuration", "4-Way power divider/combiner"), ("Frequency Range", "400-8400 MHz"),
                           ("RF Input Power", "10 Watts"), ("RF Connectors", "SMA female")],
                          "reactive-resistive-power-divider-combiner/50-ohm-reactive-dividers-combiners-low-power", pid=3)
        system = product("Dual 4 x 1 LC Handover Test System 0.5-6 GHz | 50PA-1283",
                         [("JFW Model #", "50PA-1283"), ("Impedance", "50 Ohm"),
                          ("Configuration", "Dual 4 x 1 LC Handover System"), ("dB Total", "95 dB"), ("dB Step", "1 dB"),
                          ("Frequency Start", "500 MHz"), ("Frequency Stop", "6000 MHz"),
                          ("Control", "Manual, Ethernet, RS-232"), ("RF Connectors", "N or SMA")],
                         "test-systems/handover-test-systems/limited-fan-out-handover-test-systems", pid=4)
        rows, review = jfw.convert([switch, divider, system])
        s = rows["switch"][0]
        self.assertEqual((s["configuration"], s["switching_ns"], s["family"]), ("1P8T", "20000000", "Electro-mechanical, absorptive"))
        d = rows["power_divider"][0]
        self.assertEqual((d["kind"], d["ways"], d["power_w"], d["freq_min_ghz"]), ("Reactive", "4", "10", "0.4"))
        t = rows["test_system"][0]
        self.assertEqual((t["family"], t["attenuation_db"], t["step_db"]), ("Handover test system, limited fan-out", "95", "1"))
        self.assertEqual((t["freq_min_ghz"], t["freq_max_ghz"], t["control"]), ("0.5", "6", "Manual, Ethernet, RS-232"))
        self.assertEqual(review, [])

    def test_a_model_number_typo_uses_the_name_and_is_listed_for_review(self) -> None:
        a = product("30 Watt Termination DC-2GHz | 50T-554", [("JFW Model #", "50T-554"), ("Frequency Range", "DC-2 GHz")],
                    "terminations-and-mismatch-loads", pid=5)
        b = product("30 Watt Termination DC-6GHz | 50T-743", [("JFW Model #", "50T-554"), ("Frequency Range", "DC-6 GHz")],
                    "terminations-and-mismatch-loads", pid=6)
        rows, review = jfw.convert([a, b])
        self.assertEqual([r["mpn"] for r in rows["termination"]], ["50T-554", "50T-743"])
        self.assertEqual(len(review), 1)
        self.assertIn("name says 50T-743", review[0][2])

    def test_unknown_section_is_left_out_and_reported(self) -> None:
        p = product("Mystery | X-1", [("JFW Model #", "X-1")], "something-new")
        rows, review = jfw.convert([p])
        self.assertEqual(rows, {})
        self.assertIn("not in a known JFW section", review[0][2])


if __name__ == "__main__":
    unittest.main()
