"""Writes src/diagram/rf.svg, digital.svg and power.svg on a shared grid.

Usage: python3 tools/make_diagrams.py src/diagram

A block may stand for several product types (categories.yaml lists the block
under each); its label names them, on two lines when needed ("Limiter /" over
"Bias Tee").

Grid: 7 columns (x = 72 + 128*col), rows y = 56 + 128*row, blocks 92 x 72.
"""
from pathlib import Path
import sys

W, H, STEP, X0, Y0, PITCH = 92, 72, 128, 72, 56, 128
out_dir = Path(sys.argv[1])


def bx(col): return X0 + STEP * col
def by(row): return Y0 + PITCH * row
def mid(row): return by(row) + 36


def symbol(kind, cx, cy):
    s = []
    p = lambda d: s.append(f'<path class="block-symbol" d="{d}" />')
    solid = lambda d: s.append(f'<path class="block-symbol block-symbol-solid" d="{d}" />')
    # A square frame, like the catalog icons (limiter, filter, switch, coupler).
    frame = lambda: p(f"M{cx-14} {cy-14} h28 v28 h-28 Z")
    if kind == "filter":
        # band-pass: a flat baseline with the pass band raised in the middle
        frame()
        p(f"M{cx-14} {cy+8} H{cx-8} L{cx-3} {cy-7} H{cx+3} L{cx+8} {cy+8} H{cx+14}")
    elif kind == "amp":
        p(f"M{cx-13} {cy-15} L{cx+16} {cy} L{cx-13} {cy+15} Z")
    elif kind == "amp_left":
        p(f"M{cx+13} {cy-15} L{cx-16} {cy} L{cx+13} {cy+15} Z")
    elif kind == "mixer":
        s.append(f'<circle class="block-symbol" cx="{cx}" cy="{cy}" r="14" />')
        p(f"M{cx-10} {cy-10} L{cx+10} {cy+10} M{cx+10} {cy-10} L{cx-10} {cy+10}")
    elif kind == "osc":
        s.append(f'<circle class="block-symbol" cx="{cx}" cy="{cy}" r="14" />')
        p(f"M{cx-9} {cy} q4.5 -9 9 0 t9 0")
    elif kind == "mult":
        s.append(f'<text x="{cx}" y="{cy+7}" class="block-glyph">×N</text>')
    elif kind == "limiter":
        # output against input: rises, then flattens at the limit
        frame()
        p(f"M{cx-9} {cy+7} H{cx-5} Q{cx-3} {cy+7} {cx-2} {cy+4} L{cx+1} {cy-4} "
          f"Q{cx+2} {cy-7} {cx+4} {cy-7} H{cx+9}")
    elif kind == "switch":
        p(f"M{cx-18} {cy} H{cx-8} L{cx+10} {cy-10} M{cx+12} {cy-10} H{cx+18} M{cx+12} {cy+10} H{cx+18}")
        s.append(f'<circle class="block-symbol" cx="{cx-8}" cy="{cy}" r="2" />')
        s.append(f'<circle class="block-symbol" cx="{cx+12}" cy="{cy+10}" r="2" />')
    elif kind == "biastee":
        p(f"M{cx-18} {cy+8} H{cx+18} M{cx} {cy+8} V{cy+2} q5 -2 0 -4 q-5 -2 0 -4 q5 -2 0 -4 V{cy-14}")
    elif kind == "atten":
        p(f"M{cx-18} {cy} H{cx-12} l3 -7 l6 14 l6 -14 l6 14 l3 -7 H{cx+18}")
    elif kind == "eq":
        p(f"M{cx-16} {cy-14} V{cy+12} H{cx+16} M{cx-12} {cy+7} L{cx+14} {cy-11}")
    elif kind == "balun":
        p(f"M{cx-18} {cy} H{cx-6} M{cx-6} {cy-12} V{cy+12} M{cx+4} {cy-12} V{cy+12} "
          f"M{cx+4} {cy-8} H{cx+18} M{cx+4} {cy+8} H{cx+18}")
    elif kind == "divider":
        p(f"M{cx-18} {cy} H{cx-4} L{cx+16} {cy-12} M{cx-4} {cy} L{cx+16} {cy+12}")
    elif kind == "isolator":
        # circulator-style: a circle with a curved arrow; the arrowhead is a
        # solid triangle pointing along the curve where the arc ends
        s.append(f'<circle class="block-symbol" cx="{cx}" cy="{cy}" r="14" />')
        p(f"M{cx-6.9} {cy+4} A8 8 0 1 1 {cx+7.7} {cy+2.1}")
        solid(f"M{cx+10.6} {cy+2.8} L{cx+6.4} {cy+6.9} L{cx+4.8} {cy+1.3} Z")
    elif kind == "coupler":
        # directional coupler: the through line along the bottom, the coupled
        # line above it, ending in its terminated (coiled) port
        frame()
        p(f"M{cx-14} {cy+8} H{cx+14} M{cx-7} {cy-14} V{cy+1} H{cx+5} V{cy-1} "
          f"q3 -1 0 -2.5 q-3 -1.5 0 -2.5 q3 -1.5 0 -2.5 q-3 -1.5 0 -2.5 V{cy-14}")
    elif kind == "detector":
        p(f"M{cx-18} {cy} H{cx-6} M{cx-6} {cy-9} L{cx+6} {cy} L{cx-6} {cy+9} Z M{cx+6} {cy-9} V{cy+9} M{cx+6} {cy} H{cx+18}")
    elif kind == "ssr":
        # solid-state relay: LED (diode + light arrows) driving a switch
        p(f"M{cx-18} {cy-9} L{cx-8} {cy-9} L{cx-13} {cy} Z M{cx-18} {cy} H{cx-8} "
          f"M{cx-5} {cy-8} l5 3 M{cx-5} {cy-3} l5 3 "
          f"M{cx+4} {cy+6} L{cx+16} {cy-4} M{cx+2} {cy+6} H{cx+4} M{cx+16} {cy+6} H{cx+20}")
    elif kind == "pll":
        s.append(f'<text x="{cx}" y="{cy+8}" class="block-glyph">φ</text>')
    elif kind == "prescaler":
        s.append(f'<text x="{cx}" y="{cy+7}" class="block-glyph">÷N</text>')
    elif kind == "diplexer":
        # SPDT switch: the common port on the left, an arrow-tipped blade
        # set to the upper of the two throws on the right
        frame()
        p(f"M{cx-14} {cy+2} H{cx-6} L{cx+3.1} {cy-3.7} M{cx+14} {cy-6} H{cx+9} M{cx+14} {cy+6} H{cx+9}")
        solid(f"M{cx+7} {cy-6} L{cx+4.4} {cy-1.5} L{cx+1.8} {cy-6} Z")
    elif kind == "termination":
        p(f"M{cx} {cy-16} V{cy-10} l-6 2 l12 4 l-12 4 l12 4 l-6 2 V{cy+10} M{cx-9} {cy+10} H{cx+9} M{cx-5} {cy+14} H{cx+5}")
    elif kind == "opto":
        p(f"M{cx-20} {cy-8} H{cx-8} L{cx-14} {cy+2} Z M{cx-20} {cy+2} H{cx-8} M{cx-14} {cy+2} V{cy+10} "
          f"M{cx-4} {cy-6} l6 4 M{cx-4} {cy} l6 4 M{cx+8} {cy-10} V{cy+10} M{cx+8} {cy-4} L{cx+18} {cy-12} M{cx+8} {cy+4} L{cx+18} {cy+12}")
    elif kind == "thermo":
        # thermometer: tube, bulb and scale ticks
        p(f"M{cx-4} {cy-16} V{cy+2} A8 8 0 1 0 {cx+4} {cy+2} V{cy-16} A4 4 0 0 0 {cx-4} {cy-16} Z "
          f"M{cx+8} {cy-12} h5 M{cx+8} {cy-6} h5 M{cx+8} {cy} h5")
    elif kind == "dcdc":
        # DC symbol (solid over dashed) -> DC symbol: one DC voltage converted to another
        p(f"M{cx-20} {cy-4} h12 M{cx-20} {cy+3} h3 m2 0 h3 m2 0 h2 "
          f"M{cx-4} {cy} h8 M{cx+1} {cy-3} l3 3 l-3 3 "
          f"M{cx+8} {cy-4} h12 M{cx+8} {cy+3} h3 m2 0 h3 m2 0 h2")
    elif kind == "antenna":
        # a dipole-style antenna: a triangle on a mast
        p(f"M{cx-12} {cy-12} H{cx+12} L{cx} {cy+2} Z M{cx} {cy+2} V{cy+14}")
    elif kind == "sensor":
        # an image sensor: a chip with a pixel grid
        p(f"M{cx-14} {cy-12} h28 v24 h-28 Z M{cx-9} {cy-7} h18 v14 h-18 Z "
          f"M{cx-3} {cy-7} v14 M{cx+3} {cy-7} v14 M{cx-9} {cy} h18")
    elif kind == "cpu":
        # a chip: a square with pins on every side
        p(f"M{cx-10} {cy-10} h20 v20 h-20 Z M{cx-4} {cy-4} h8 v8 h-8 Z")
        for d in (-5, 0, 5):
            p(f"M{cx+d} {cy-10} v-5 M{cx+d} {cy+10} v5 M{cx-10} {cy+d} h-5 M{cx+10} {cy+d} h5")
    elif kind == "memory":
        # a memory module: a board with chips and a row of contacts
        p(f"M{cx-18} {cy-9} h36 v16 h-36 Z M{cx-14} {cy-6} h7 v8 h-7 Z M{cx-3} {cy-6} h7 v8 h-7 Z "
          f"M{cx+8} {cy-6} h7 v8 h-7 Z M{cx-15} {cy+7} v4 M{cx-9} {cy+7} v4 M{cx-3} {cy+7} v4 "
          f"M{cx+3} {cy+7} v4 M{cx+9} {cy+7} v4 M{cx+15} {cy+7} v4")
    elif kind == "acdc":
        # AC symbol (a sine) -> DC symbol: mains converted to a DC rail
        p(f"M{cx-20} {cy} q3 -7 6 0 t6 0 "
          f"M{cx-4} {cy} h8 M{cx+1} {cy-3} l3 3 l-3 3 "
          f"M{cx+8} {cy-4} h12 M{cx+8} {cy+3} h3 m2 0 h3 m2 0 h2")
    elif kind == "ldo":
        # regulator: a box with input, output and ground pins
        p(f"M{cx-10} {cy-9} h20 v16 h-20 Z M{cx-20} {cy-1} h10 M{cx+10} {cy-1} h10 M{cx} {cy+7} v7 M{cx-5} {cy+14} h10")
    elif kind == "gatedrv":
        p(f"M{cx-20} {cy+6} h5 v-12 h5 v12 h5 M{cx-3} {cy-13} L{cx+18} {cy} L{cx-3} {cy+13} Z")
    elif kind == "fet":
        p(f"M{cx-18} {cy+8} H{cx-8} V{cy-10} M{cx-4} {cy-12} V{cy+12} "
          f"M{cx-4} {cy-8} H{cx+10} V{cy-16} M{cx-4} {cy+8} H{cx+10} V{cy+16} M{cx-4} {cy} H{cx+10} V{cy+8}")
    elif kind == "dmux":
        # one fast lane in, several slower lanes out
        p(f"M{cx-20} {cy} H{cx-10} M{cx-10} {cy-14} V{cy+14} L{cx+6} {cy+8} V{cy-8} Z "
          f"M{cx+6} {cy-5} H{cx+18} M{cx+6} {cy} H{cx+18} M{cx+6} {cy+5} H{cx+18}")
    elif kind == "fiber":
        # fiber with light pulses
        p(f"M{cx-20} {cy} H{cx+20} M{cx-20} {cy+6} H{cx+20} M{cx-12} {cy-10} l6 6 M{cx-4} {cy-10} l6 6 M{cx+4} {cy-10} l6 6")
    elif kind in ("adc", "dac"):
        # Converter: a box split by a diagonal, input on the upper left,
        # output on the lower right. Digital = steps, analog = a sine.
        p(f"M{cx-20} {cy-15} H{cx+20} V{cy+15} H{cx-20} Z M{cx-20} {cy+15} L{cx+20} {cy-15}")
        steps_ul = f"M{cx-17} {cy-1} h4 v-4 h4 v-4 h4"
        sine_ul = f"M{cx-17} {cy-6} q3 -6 6 0 t6 0"
        steps_lr = f"M{cx+3} {cy+11} h4 v-4 h4 v-4 h4"
        sine_lr = f"M{cx+4} {cy+7} q3 -6 6 0 t6 0"
        p(f"{steps_ul} {sine_lr}" if kind == "dac" else f"{sine_ul} {steps_lr}")
    return "\n    ".join(s)


def block(block_id, label, kind, col, row):
    """label: one line, or two joined by "|" ("Limiter /|Bias Tee")."""
    x, y = bx(col), by(row)
    cx = x + W // 2
    lines = label.split("|")
    if len(lines) == 1:
        cy = y + 27
        text = f'<text x="{cx}" y="{y + 63}" class="block-label">{label}</text>'
    else:
        cy = y + 22
        text = (f'<text x="{cx}" y="{y + 52}" class="block-label block-label-2">'
                f'<tspan x="{cx}">{lines[0]}</tspan><tspan x="{cx}" dy="13">{lines[1]}</tspan></text>')
    return f'''  <g data-block="{block_id}" class="block">
    <rect x="{x}" y="{y}" width="{W}" height="{H}" rx="10" class="block-bg" />
    {symbol(kind, cx, cy)}
    {text}
  </g>'''


def right(col): return bx(col) + W


def arrow(d): return f'    <path d="{d}" marker-end="url(#arrow)" />'


def both(d): return f'    <path d="{d}" marker-start="url(#arrow)" marker-end="url(#arrow)" />'


def chain(row, cols):
    """Arrows between neighbouring blocks in one row."""
    return [arrow(f"M{right(a)} {mid(row)} H{bx(b) - 2}") for a, b in zip(cols, cols[1:])]


def wrap(row_from, col_from, row_to):
    gap = by(row_from) + H + (PITCH - H) // 2
    return arrow(f"M{right(col_from)} {mid(row_from)} H968 V{gap} H36 V{mid(row_to)} H{X0 - 2}")


def svg(name, height, body, wires, notes, extra="", width=1000, left=0):
    # A drawing narrower than 1000 units says so in --diagram-w, so CSS can
    # show it at the same scale as the others (same block size on every tab).
    # left: units cut off the empty left edge (the drawing moves left by that
    # much), leaving room on the right for the full-screen button.
    # The drawing's name (RF, Digital, Power) isn't drawn here: the app pins
    # it to the card's top-left corner (src/views/diagram.js), so it stays put
    # however the drawing is placed or zoomed. The empty band above the top
    # row (y 0 to 56) is where it sits.
    # data-first-row: where the top row's middle is, as a share of the height;
    # the full-screen button lines up with it (src/views/diagram.js).
    style = f' style="--diagram-w: {width / 1000:g}"' if width != 1000 else ""
    return f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="{left} 0 {width} {height}" class="diagram-svg"{style} data-first-row="{mid(0) / height:.4f}" role="group" aria-label="{name} block diagram">
  <!--
    {name} block diagram. Each tappable block is a g element with a
    data-block attribute (its block id).
    Which category a block opens is decided by categories.yaml (blocks list),
    never here. Part-count badges, disabled states and accessibility
    attributes are added by src/views/diagram.js.
    Layout: 7 columns at x = 72 + 128*col, rows at y = 56 + 128*row, blocks 92 x 72.
  -->
  <defs>
    <marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
      <path d="M0 0 L10 5 L0 10 Z" class="diagram-arrowhead" />
    </marker>
  </defs>

{extra}
  <g class="diagram-wires">
{chr(10).join(wires)}
  </g>
{chr(10).join(notes)}

{chr(10).join(body)}
</svg>
'''


def note(x, y, text, anchor="middle"):
    return f'  <text x="{x}" y="{y}" class="diagram-note" text-anchor="{anchor}">{text}</text>'


def lo_chain(prefix):
    """Oscillator (reference) -> PLL <- Prescaler, then Multiplier -> LO Amp -> Divider, in row 0.
    The reference goes over the top into the PLL; the PLL's output is tapped
    (dot) and fed back under the row, through the prescaler, into the PLL."""
    body = [
        block(f"{prefix}osc", "Oscillator", "osc", 1, 0),
        block(f"{prefix}prescaler", "Prescaler", "prescaler", 2, 0),
        block(f"{prefix}pll", "PLL", "pll", 3, 0),
        block(f"{prefix}mult", "Multiplier", "mult", 4, 0),
        block(f"{prefix}amp", "LO Amp", "amp", 5, 0),
        block(f"{prefix}split", "Divider", "divider", 6, 0),
    ]
    tap = right(3) + 12
    gap = 26  # the reference line above and the feedback loop below sit this far from the row
    loop_y = by(0) + H + gap
    wires = (
        [arrow(f"M{bx(1) + W // 2} {by(0)} V{by(0) - gap} H{bx(3) + W // 2} V{by(0) - 2}")]  # reference in
        + chain(0, [2, 3, 4, 5, 6])
        + [arrow(f"M{tap} {mid(0)} V{loop_y} H{bx(2) + W // 2} V{by(0) + H + 2}")]           # feedback
        + [f'    <circle cx="{tap}" cy="{mid(0)}" r="4" class="diagram-arrowhead" />']
    )
    return body, wires




# ---------------- RF: one superheterodyne transceiver ----------------
# Receive runs left to right along row 0, transmit right to left along row 2,
# both through the switch / diplexer (row 1, column 1), which sits between
# them: receive goes straight up from it into the limiter, transmit comes
# straight up into it from the coupler, mirror images of each other. The
# antenna is a standard block to its left (row 1, column 0). The shared LO sits in the middle: the synthesizer feeds the LO
# divider, which feeds the RX mixer above it and the TX mixer below it. The
# ADC / DAC (row 1, column 6) joins the two IF stages to the digital side.
rf_body = [
    block("rf_antenna", "Antenna", "antenna", 0, 1),
    block("fe_switch", "Switch /|Diplexer", "diplexer", 1, 1),
    block("rx_limiter", "Limiter /|Bias Tee", "limiter", 1, 0),
    block("rf_filter", "RF Filter", "filter", 2, 0),
    block("lna", "LNA", "amp", 3, 0),
    block("rx_atten", "Attenuator", "atten", 4, 0),
    block("mixer", "Mixer", "mixer", 5, 0),
    block("if_amp", "IF Amp", "amp", 6, 0),
    block("lo_synth", "Synthesizer", "pll", 4, 1),
    block("lo_split", "LO Divider", "divider", 5, 1),
    block("rf_converter", "ADC / DAC", "adc", 6, 1),
    block("tx_if_amp", "IF Amp", "amp_left", 6, 2),
    block("tx_mixer", "Mixer", "mixer", 5, 2),
    block("tx_equalizer", "Equalizer", "eq", 4, 2),
    block("tx_pa", "PA", "amp_left", 3, 2),
    block("tx_isolator", "Isolator /|Load", "isolator", 2, 2),
    block("tx_coupler", "Coupler /|Detector", "coupler", 1, 2),
]
c1 = bx(1) + W // 2
c6 = bx(6) + W // 2
rf_wires = (
    [both(f"M{right(0) + 2} {mid(1)} H{bx(1) - 2}")]                                      # antenna <-> switch
    + [arrow(f"M{c1} {by(1)} V{by(0) + H + 2}")]                                          # switch up into receive
    + chain(0, [1, 2, 3, 4, 5, 6])
    + [arrow(f"M{c6} {by(0) + H} V{by(1) - 2}")]                                          # IF amp down to the ADC
    + [arrow(f"M{c6} {by(1) + H} V{by(2) - 2}")]                                          # DAC down to the TX IF amp
    + [arrow(f"M{bx(a)} {mid(2)} H{right(b) + 2}") for a, b in [(6, 5), (5, 4), (4, 3), (3, 2), (2, 1)]]
    + [arrow(f"M{c1} {by(2)} V{by(1) + H + 2}")]                                          # transmit up into the switch
    + [arrow(f"M{right(4)} {mid(1)} H{bx(5) - 2}")]                                       # synthesizer to the LO divider
    + [arrow(f"M{bx(5) + W // 2} {by(1)} V{by(0) + H + 2}")]                              # LO up into the RX mixer
    + [arrow(f"M{bx(5) + W // 2} {by(1) + H} V{by(2) - 2}")]                              # LO down into the TX mixer
    + [both(f"M{right(6) + 2} {mid(1)} H{right(6) + 52}")]                                # to and from the digital side
)
rf_notes = [
    note(c1 + 10, (by(0) + H + by(1)) // 2 + 4, "Receive", "start"),
    note(c1 + 10, (by(1) + H + by(2)) // 2 + 4, "Transmit", "start"),
    note(bx(4) + W // 2, by(1) + H + 20, "Shared LO"),
    note(right(6) + 34, mid(1) + 26, "Digital"),
]
# The RF drawing has nothing left of the antenna column but its title, so it
# moves 64 units left: the full-screen button then fits beside the IF Amp.
rf = svg("RF", by(2) + H + 20, rf_body, rf_wires, rf_notes, left=64)

# ---------------- Digital: RF <-> ADC / DAC <-> DMUX <-> processor <-> fiber <-> host; memory, image sensor; clock ----------------
dg_body = [
    block("dg_converter", "ADC / DAC", "adc", 0, 0),
    block("dg_dmux", "DMUX", "dmux", 1, 0),
    block("dg_processor", "Processor", "cpu", 2, 0),
    block("dg_fiber", "Fiber Optic", "fiber", 3, 0),
    block("dg_clock", "Clock", "osc", 0, 1),
    block("dg_memory", "Memory", "memory", 2, 1),
    block("dg_image_sensor", "Image|Sensor", "sensor", 3, 1),
]
dg_wires = (
    [both(f"M20 {mid(0)} H{bx(0) - 2}")]
    + [both(f"M{right(a) + 2} {mid(0)} H{bx(a + 1) - 2}") for a in (0, 1, 2)]
    + [both(f"M{right(3) + 2} {mid(0)} H{right(3) + 52}")]
    + [arrow(f"M{bx(0) + W // 2} {by(1)} V{by(0) + H + 2}")]                              # sample clock
    + [both(f"M{bx(2) + W // 2} {by(0) + H + 2} V{by(1) - 2}")]                           # processor <-> memory
    # image sensor -> processor: up from the sensor, left, then up into the
    # processor beside the memory link
    + [arrow(f"M{bx(3) + W // 2} {by(1) - 2} V{by(0) + H + 28} H{bx(2) + W // 2 + 24} V{by(0) + H + 2}")]
)
dg_notes = [
    note(20, mid(0) - 14, "RF", "start"),
    note(right(3) + 58, mid(0) + 5, "Host", "start"),
    note(right(0) + 12, mid(1) + 5, "Sample clock", "start"),
]
dg = svg("Digital", by(1) + H + 20, dg_body, dg_wires, dg_notes, width=680)
# ---------------- Power: supply chain row 0 (AC in through AC-DC), heater branch row 1, power stage row 2 ----------------
pw_body = [
    block("pw_acdc", "AC-DC", "acdc", 0, 0),
    block("pw_ssr", "SSR / SSPC", "ssr", 1, 0),
    block("pw_load_switch", "Load Switch", "switch", 2, 0),
    block("pw_dcdc", "DC-DC", "dcdc", 3, 0),
    block("pw_ldo", "LDO", "ldo", 4, 0),
    block("pw_temp", "Temp Ctrl", "thermo", 2, 1),
    block("pw_opto", "Optocoupler", "opto", 1, 2),
    block("pw_gate_driver", "Gate Driver", "gatedrv", 2, 2),
    block("pw_fet", "Power FET", "fet", 3, 2),
]
pw_tap = right(1) + 14
pw_wires = (
    [arrow(f"M20 {mid(0)} H{bx(0) - 2}")]
    + chain(0, [0, 1, 2, 3, 4])
    + [arrow(f"M{right(4)} {mid(0)} H{right(4) + 48}")]
    # The switched rail also feeds the heater controller
    + [arrow(f"M{pw_tap} {mid(0)} V{mid(1)} H{bx(2) - 2}")]
    + [f'    <circle cx="{pw_tap}" cy="{mid(0)}" r="4" class="diagram-arrowhead" />']
    + [arrow(f"M{right(2)} {mid(1)} H{right(2) + 48}")]
    + [arrow(f"M20 {mid(2)} H{bx(1) - 2}")]
    + chain(2, [1, 2, 3])
    + [arrow(f"M{right(3)} {mid(2)} H{right(3) + 48}")]
)
pw_notes = [
    note(20, mid(0) - 14, "AC in", "start"),
    note(right(4) + 58, mid(0) - 4, "Clean rail", "start"),
    note(right(4) + 58, mid(0) + 16, "to RF / ADC", "start"),
    note(right(2) + 58, mid(1) + 5, "Heater", "start"),
    note(20, mid(2) - 14, "PWM / controller", "start"),
    note(right(3) + 58, mid(2) + 5, "Power out", "start"),
]
pw = svg("Power", by(2) + H + 20, pw_body, pw_wires, pw_notes, width=840)




(out_dir / "rf.svg").write_text(rf)
(out_dir / "digital.svg").write_text(dg)
(out_dir / "power.svg").write_text(pw)
print("ok")
