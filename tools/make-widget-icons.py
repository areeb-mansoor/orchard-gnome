#!/usr/bin/env python3
# SPDX-FileCopyrightText: 2026 Orchard contributors
# SPDX-License-Identifier: GPL-3.0-or-later
"""Write extensions/desktop/widgets/icons.js from the Material Design Icons font.

    make-widget-icons.py MaterialDesignIcons.ttf

The widgets draw their symbols as outlines, so no font has to be installed. One em
is 1; the baseline is y = 0. Needs pycairo.
"""
import os
import sys
import tempfile
from pathlib import Path

NAMES = dict(
    gauge=0xF029A, ethernet=0xF0317, wifi=0xF05A9, down=0xF0045, up=0xF005D, timer=0xF13AB, nav=0xF18F0,
    water=0xF058C, wind=0xF059D, sunny=0xF0599, night=0xF0594, partly=0xF0595, partly_night=0xF0F31,
    cloudy=0xF0590, fog=0xF0591, rain=0xF0597, pouring=0xF0596, snow=0xF0598, sleet=0xF067F, thunder=0xF067E,
    laptop=0xF0322, flash=0xF0241, battery=0xF0079, headset=0xF02CE, mouse=0xF037D, keyboard=0xF030C,
    phone=0xF011C, gamepad=0xF0296, calendar=0xF00ED, music=0xF075A, note=0xF039E, play=0xF040A, pause=0xF03E4,
    clock=0xF0150, globe=0xF01E7, pin=0xF0403, hourglass=0xF051F, image=0xF02E9,
    schedule=0xF00F0, list=0xF0279, apps=0xF003B, next=0xF04AD, previous=0xF04AE, tablet=0xF04F6, pen=0xF03EA)
OUT = Path(__file__).resolve().parent.parent / 'extensions/desktop/widgets/icons.js'
HEAD = """// Symbols for the desktop widgets, as outlines (tools/make-widget-icons.py writes this file).
//
// From Material Design Icons by Pictogrammers and contributors, https://pictogrammers.com/library/mdi/
// SPDX-License-Identifier: Apache-2.0
//
// Each symbol: M x y, L x y, C x1 y1 x2 y2 x y, Z. One em is 1, the baseline is y = 0.
"""


def main():
    font = Path(sys.argv[1]).resolve()
    with tempfile.TemporaryDirectory() as tmp:
        conf = Path(tmp, 'fonts.conf')
        conf.write_text(f'<?xml version="1.0"?><fontconfig><dir>{font.parent}</dir><cachedir>{tmp}</cachedir></fontconfig>')
        os.environ['FONTCONFIG_FILE'] = str(conf)
        import cairo
        cr = cairo.Context(cairo.ImageSurface(cairo.FORMAT_A8, 8, 8))
        options = cairo.FontOptions()
        options.set_hint_style(cairo.HINT_STYLE_NONE)
        options.set_hint_metrics(cairo.HINT_METRICS_OFF)
        cr.set_font_options(options)
        cr.select_font_face('Material Design Icons')
        cr.set_font_size(1000)
        lines = []
        for name, code in NAMES.items():
            cr.new_path()
            cr.move_to(0, 0)
            cr.text_path(chr(code))
            parts = []
            for kind, points in cr.copy_path():
                parts.append('MLCZ'[kind] + ' '.join(f'{p / 1000:.4f}'.rstrip('0').rstrip('.') or '0' for p in points))
            while parts and parts[-1][0] == 'M':     # where the next letter would start
                parts.pop()
            if parts and parts[0].startswith('M0 0') and parts[1][0] == 'M':
                parts.pop(0)
            assert len(parts) > 3, name
            lines.append(f"    {name}: '{''.join(parts)}',")
    OUT.write_text(HEAD + 'export const ICONS = {\n' + '\n'.join(lines) + '\n};\n')
    print(f'{len(lines)} symbols, {OUT.stat().st_size} bytes')


if __name__ == '__main__':
    main()
