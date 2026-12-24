#!/usr/bin/env python3
# SPDX-FileCopyrightText: 2026 Orchard contributors
# SPDX-FileCopyrightText: 2026 Lester Cordero Murillo and contributors
# SPDX-License-Identifier: GPL-3.0-only
"""The glass recipes, as the text Blur my Shell keeps in its `pipelines` setting.

Same recipes as frost.js, without touching any setting: the
installer adds these entries to whatever the person already has. frost.js in the
shell extension keeps blur and tint in step with the slider and Dark Style later on.

Usage: presets.py [dark|light]    prints {"pipeline_...": "<GVariant text>", ...} as JSON
"""
import json
import sys
from pathlib import Path

T = json.loads((Path(__file__).resolve().parent.parent / 'tokens.json').read_text())


# Golden Gate preset (presets.json): menus, popovers, launcher, Search Light, banners
GG = dict(magnify=0.032, refraction_width=64.0, rgb_drift=8.0, highlight_width=16.0, highlight_strength=0.1,
          brightness=1.1, contrast=1.0, saturation=1.13, dock=0.0, gradient=1.0,
          g_top=1.0, g_center=0.69, g_center_pos=0.56, g_bottom=0.0,      # black upper gradient
          contour_outer=0.18, contour_inner=0.22, contour_width=1.0)      # dialogs/background.svgz (0.75 logical px = one full pixel at this scale)
DARK = dict(g_r=0.0, g_g=0.0, g_b=0.0)
LIGHT = dict(g_r=0xce / 255, g_g=0xce / 255, g_b=0xce / 255)
# Dock (surfaceoptics.h + widgets/panel-background.svgz): no gradient, 98% centre, 24% / 30% contour
DOCK = dict(GG, magnify=0.1, refraction_width=18.0, rgb_drift=12.0 * 0.24, highlight_width=3.5,
            brightness=1.0, saturation=1.33, dock=1.0, gradient=0.0, center_opacity=0.98,
            contour_outer=0.24, contour_inner=0.30)
# Control Center tiles (not in the repo; from photos of a real Mac): frosted glass
# that bends the backdrop inward along its rim (the 3D depth), a soft bright rim,
# no colour fringe, and a thin streak along the top and bottom edge.
CONTROL = dict(GG, magnify=0.09, refraction_width=11.0, rgb_drift=0.0,
               highlight_width=4.0, highlight_strength=0.12,
               brightness=1.0, saturation=1.15, dock=1.0, center_opacity=1.0, gradient=0.0,
               contour_outer=0.0, contour_inner=0.55, contour_width=1.0, streak=1.0, adaptive=0.0,   # streak always light
               # (0.55, was 0.75: with the side shade the light line is drawn over the tint, not under it,
               #  so it needs less to look as bright as before)
               # Apple's side shade: on iOS / macOS 26 it is a 0.67pt line that takes 0.31 off
               # the backdrop (0.19 over 0.5pt on the Mac Dock). One whole pixel is the thinnest line this
               # 100 % screen can draw, so it is drawn 1px wide and lighter, for about the same total darkening.
               side_shade=0.16, side_width=1.0)
# The start of the Dock's recipe (DOCK25 below, measured on a real Mac)
CONTROL_R23 = dict(CONTROL)
# A real Mac's Control Center tile (screenshots), per point from the edge
# inwards: top and bottom +82 levels, then a glow of +18, +10, +6, +3, +2 that is as
# strong at the bottom as at the top; the sides carry only a dark line (a 0.5pt line
# 0.19 darker, half of that point being the desktop next to the tile). Here: a light
# line that ADDS 0.20 on the edge pixel over a glow (0.21, 3.56px) that reaches it
# too, and a side shade of 0.10. Tuned until the profiles agree.
# Saturation, brightness and the veil come from the frost scale.
# The Dock on a real Mac: the Control Center tile's edge, lighter: top and bottom +60 levels on the
# edge point, then a glow of +12, +6, +3; a dark line on the ends, no light there. Its lens is not measured
# (the reference wallpaper is too smooth), so it keeps the lens it had.
DOCK25 = dict(CONTROL_R23, contour_inner=0.15, contour_add=1.0, highlight_even=1.0,
              highlight_strength=0.11, highlight_width=3.56, side_shade=0.10)
# The lens: on the Mac the rim bends the backdrop inward by the same amount on a small
# tile as on a large one. Fitted on the tiles' edge bands at minimum and middle frost
# (30 width / depth pairs): a 15px band (12 x 1.25) that pulls the
# backdrop 40px inward at the very edge halves the difference from the Mac (24 -> 12).
# At maximum frost the Mac's tiles show no lens at all (any lens there fits worse than
# none), so the depth is on the frost scale: 40, 40, 0 (tokens.json "lens").
CONTROL = dict(CONTROL, contour_inner=0.20, contour_add=1.0, highlight_even=1.0,
               highlight_strength=0.21, highlight_width=3.56, side_shade=0.10,
               refraction_width=12.0, lens_flat=40.0)


def pipeline(name, pid, params, blur):
    def effect(kind, suffix, values):
        inner = ', '.join(f"'{k}': <{float(x)!r}>" for k, x in values.items())
        return f"<{{'type': <'{kind}'>, 'id': <'effect_{pid}_{suffix}'>, 'params': <{{{inner}}}>}}>"
    blur_fx = effect('dual_kawase_blur', 'blur', {'unscaled_radius': round(float(blur), 2), 'brightness': 1.0})
    return f"{{'name': <'{name}'>, 'effects': <[{blur_fx}, {effect('gg_glass', 'gg', params)}]>}}"


# Real macOS 27 popovers and the Apps launcher (photos of a real Mac): plain
# frosted glass, no lens, no gradient; the light / dark tint is the CSS fill.
FROST = dict(GG, magnify=0.0, refraction_width=1.0, rgb_drift=0.0, highlight_strength=0.0,
             brightness=1.0, saturation=1.35, gradient=0.0, contour_outer=0.14, contour_inner=0.16)
# The lock / login pill and avatar and the blurred screen behind a dialog keep exactly this recipe
LOCK = dict(FROST)
# Style 2 on a real Mac: the lines sit over the veil; the light line adds
# light; the outer line is the darkened backdrop (the tight edge of the shadow). Their
# strengths differ between light and dark: tokens.json frost.rim.
FROST2 = dict(FROST, lines_over_tint=1.0, contour_add=1.0, outer_backdrop=1.0)
# Menus: the launcher's fill, but a softer edge: a dark line on the sides only and a light
# line on the top and bottom edge (streak), strengths in tokens.json frost.rim.menu.
MENU2 = dict(FROST2, streak=1.0)
# Behind the whole Control Center a Mac softens the desktop: a blur of sigma 2.8pt at every
# frost level, fading out within about 20pt of the panel (fitted in the gaps between
# the tiles, rms 1 level). No lines, no tint (the 10 % dimming is golden-gate/shadow.js), and
# the tiles' own glass (style 1) sits on top of it and blurs what this has already blurred.
BACK = dict(LOCK, saturation=1.0, contour_outer=0.0, contour_inner=0.0, feather=24.0)
# Dock: real macOS has no dark line and no bright ring, only a faint light edge
# and the same top-and-bottom streak as the Control Center (none on the sides)
# as on the real Dock: light only along the top and bottom (a crisp line and a
# soft band inside it); the ends carry a thin dark streak instead
# (outer_width: the dark side streak at its widest; the shader tapers it)
DOCK = dict(DOCK, contour_outer=0.42, outer_width=1.4, contour_inner=0.50, magnify=0.07,
            refraction_width=14.0, streak=1.0, adaptive=1.0,
            highlight_strength=0.16, highlight_width=9.0)

# Spotlight: the frosted menu glass with depth: the rim bends the backdrop inward
# and carries a soft highlight and the top/bottom streak (as on a Mac)
SPOT = dict(FROST, dock=1.0, center_opacity=1.0, magnify=0.07, refraction_width=18.0,
            highlight_width=5.0, highlight_strength=0.14,
            contour_outer=0.0, contour_inner=0.6, streak=1.0, adaptive=1.0)



def frost_values(style, f, mode, rim=None):
    """(blur, gg_glass params) of one style at frost position f; same maths as the add-on's frost.js."""
    stops = T['frost'][style]
    f = min(1.0, max(0.0, f))
    a, b = stops[0], stops[-1]
    for s0, s1 in zip(stops, stops[1:]):
        if f <= s1['f']:
            a, b = s0, s1
            break
    t = min(1.0, max(0.0, (f - a['f']) / (b['f'] - a['f']))) if b['f'] > a['f'] else 0.0

    def read(stop):          # {f, dark: {blur, tint, sat, bright}} or the older {f, blur, dark: [r, g, b, a]}
        v = stop[mode]
        return {'blur': stop['blur'], 'tint': v} if isinstance(v, list) else {'blur': v.get('blur', stop.get('blur')), **v}
    va, vb = read(a), read(b)
    mix = [va['tint'][i] + (vb['tint'][i] - va['tint'][i]) * t for i in range(4)]
    params = dict(tint_r=round(mix[0] / 255, 3), tint_g=round(mix[1] / 255, 3), tint_b=round(mix[2] / 255, 3), tint_a=round(mix[3], 3))
    for key, name in (('sat', 'saturation'), ('bright', 'brightness'), ('lens', 'lens_flat')):
        if key in va and key in vb:
            params[name] = round(va[key] + (vb[key] - va[key]) * t, 3)
    if 'lens_flat' in params:          # 0 would mean "in proportion to the size", the older lens
        params['lens_flat'] = max(params['lens_flat'], 0.01)
    params.update({k: v for k, v in T['frost'].get('rim', {}).get(rim or style, {}).get(mode, {}).items() if not k.startswith('_')})
    return round(va['blur'] * (vb['blur'] / va['blur']) ** t, 1), params


def tint_under(tint, under, u):
    """Tint under the desktop menu's own fill (colour `under` at alpha u) that sums to `tint`; see the add-on's frost.js."""
    A = tint['tint_a']
    a = max(0.0, 1 - (1 - A) / (1 - u))
    out = {'tint_a': round(a, 3)}
    for k, c in zip(('tint_r', 'tint_g', 'tint_b'), under):
        out[k] = round(min(1.0, max(0.0, (tint[k] * A - c / 255 * u) / (a * (1 - u)))), 3) if a > 0.001 else tint[k]
    return out


def presets(mode, frost=None):
    F = T['frost']['default'] if frost is None else frost
    MODE = mode
    B1, T1 = frost_values('style1', F, MODE)
    B2, T2 = frost_values('style2', F, MODE)
    B2D, T2D = frost_values('style2', F, 'dark')
    BD, TD = frost_values('dock', F, MODE)
    _, TM = frost_values('style2', F, MODE, rim='menu')
    UNDER = tint_under(TM, T['frost']['menu_under'][MODE], T['frost']['menu_under']['alpha'])
    return {
        'pipeline_gg_control': pipeline('Style 1: Control Center', 'gg_control', {**CONTROL, **T1}, B1),
        'pipeline_gg_frost': pipeline('Style 2: everything else', 'gg_frost', {**FROST2, **T2}, B2),
        'pipeline_gg_frost_dark': pipeline('Style 2, dark tint always (screenshot bar)', 'gg_frost_dark', {**FROST2, **T2D}, B2D),
        'pipeline_gg_frost_menu': pipeline('Style 2 under the desktop menu (its own fill taken off)', 'gg_frost_menu', {**MENU2, **TM, **UNDER}, B2),
        'pipeline_gg_menu': pipeline('Style 2 with the menu edge: menu-bar and context menus', 'gg_menu', {**MENU2, **TM}, B2),
        'pipeline_gg_dock_live': pipeline('Dock (measured on a Mac)', 'gg_dock_live', {**DOCK25, **TD}, BD),
        'pipeline_gg_cc_back': pipeline('Soft backing behind the Control Center (fixed)', 'gg_cc_back', BACK, 12),
        # the blurred screen behind a dialog (golden-gate dialogs.js): never tinted
        'pipeline_gg_backdrop': pipeline('Screen behind dialogs (fixed, no tint)', 'gg_backdrop', LOCK, 30),
        # no tint in the glass: the lock screen's milky wash is its own CSS (the lock-screen add-on)
        'pipeline_gg_lock': pipeline('Lock screen avatar and password (fixed)', 'gg_lock', LOCK, T['frost']['lock']),
    }


if __name__ == '__main__':
    print(json.dumps(presets(sys.argv[1] if len(sys.argv) > 1 else 'light'), indent=1))
