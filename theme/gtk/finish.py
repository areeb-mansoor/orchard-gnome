#!/usr/bin/env python3
# SPDX-FileCopyrightText: 2026 Orchard contributors
# SPDX-FileCopyrightText: 2026 Lester Cordero Murillo and contributors
# SPDX-License-Identifier: GPL-3.0-only
"""Finishes the MacTahoeLiquidKde window theme for GNOME: glassy window buttons, the
window shadow, and Apple's system blue for selections.

Follows window_controls.py, window_shadows.py and theme_accent.py of
macos-tahoe-liquid-kde (GPL-3.0, Lester Cordero Murillo and contributors) at 48aef62.
"""
import colorsys
import re
from pathlib import Path

ACCENT = "#007aff"
SHADOW = "0 8px 20px rgba(0, 0, 0, 0.24)"
COLORS = {
    "close": ("#f16a72", "#ee5964", "#f68a92", "#921b1b"),
    "minimize": ("#f8cf30", "#f9c51a", "#fbe254", "#8b5006"),
    "maximize": ("#6cd52a", "#55ca16", "#8ae34d", "#287f10"),
}
COLORS["restore"] = COLORS["maximize"]
DARK = {
    "close": ("#ef5b64", "#e94958", "#f87883"),
    "minimize": ("#f5c51c", "#f8bd08", "#f9df43"),
    "maximize": ("#62ce1a", "#4fc70b", "#80df41"),
}
DARK["restore"] = DARK["maximize"]
GLYPHS = {
    "close": "M5.2 5.2l5.6 5.6m0-5.6l-5.6 5.6",
    "minimize": "M4.8 8h6.4",
}
TRIANGLES = {
    "maximize": "M4.8 4.8h4.6l-4.6 4.6z M11.2 11.2H6.6l4.6-4.6z",
    "restore": "M7.5 7.5H4.3l3.2-3.2z M8.5 8.5h3.2l-3.2 3.2z",
}


def button_svg(button, dark, state):
    top, middle, bottom, ink = COLORS[button]
    if dark:
        top, middle, bottom = DARK[button]
    neutral = state == "inactive"
    if neutral:
        top, middle, bottom = (("#515151", "#484848", "#505050") if dark
                               else ("#eeeeef", "#e0e0e3", "#ededee"))
    shine = ".62" if dark else ".44"
    glyph = ""
    if state in ("hover", "pressed", "hover-inactive"):
        if button in TRIANGLES:
            glyph = f'<path d="{TRIANGLES[button]}" fill="{ink}"/>'
        else:
            glyph = (f'<path d="{GLYPHS[button]}" fill="none" stroke="{ink}" stroke-width="1.9" '
                     'stroke-linecap="round" stroke-linejoin="round"/>')
    pressed = '<circle cx="8" cy="8" r="6.65" fill="#000" opacity=".13"/>' if state == "pressed" else ""
    return f'''<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 16 16">
<defs>
  <linearGradient id="body" x2="0" y2="1"><stop stop-color="{top}"/><stop offset=".5" stop-color="{middle}"/><stop offset="1" stop-color="{bottom}"/></linearGradient>
  <linearGradient id="rim" x2="0" y2="1"><stop stop-color="#fff" stop-opacity="{shine}"/><stop offset=".32" stop-color="#fff" stop-opacity=".03"/><stop offset=".68" stop-color="#fff" stop-opacity=".03"/><stop offset="1" stop-color="#fff" stop-opacity="{shine}"/></linearGradient>
  <radialGradient id="glow" cx=".5" cy="1" r=".7"><stop stop-color="#fff" stop-opacity="{'.04' if neutral else '.12'}"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>
</defs>
<circle cx="8" cy="8.5" r="7" fill="#000" opacity="{'.20' if dark else '.08'}"/>
<circle cx="8" cy="8" r="6.8" fill="url(#body)"/>
<circle cx="8" cy="8" r="6.8" fill="url(#glow)"/>
<circle cx="8" cy="8" r="6.8" fill="none" stroke="#000" stroke-opacity=".18" stroke-width=".4"/>
<circle cx="8" cy="8" r="6.55" fill="none" stroke="url(#rim)" stroke-width=".6"/>
{pressed}{glyph}
</svg>
'''


STATES = {"": "active", "-hover": "hover", "-active": "pressed",
          "-backdrop": "inactive", "-backdrop-hover": "hover-inactive"}
BUTTON_URL = re.compile(
    r'-gtk-scaled\(url\("windows-assets/titlebutton-'
    r'(close|minimize|maximize|restore)(-backdrop-hover|-backdrop|-hover|-active)?'
    r'(-dark)?\.png"\), url\("windows-assets/titlebutton-[^"\n]+@2\.png"\)\)')


def glassy_controls(theme):
    for version in (3, 4):
        folder = theme / f"gtk-{version}.0"
        if not folder.is_dir():
            continue
        assets = folder / "windows-assets"
        assets.mkdir(exist_ok=True)
        for mode in ("light", "dark"):
            for button in COLORS:
                for suffix, state in STATES.items():
                    (assets / f"golden-gate-{button}{suffix}-{mode}.svg").write_text(
                        button_svg(button, mode == "dark", state))

        def url(m):
            mode = "dark" if m[3] else "light"
            return f'url("windows-assets/golden-gate-{m[1]}{m[2] or ""}-{mode}.svg")'

        for css in folder.glob("*.css"):
            if not css.is_symlink():
                css.write_text(BUTTON_URL.sub(url, css.read_text()))


def shadows(theme):
    for version in (3, 4):
        selector = r"decoration" if version == 3 else r"window\.csd|window\.background\.chromium"

        def rule(block):
            def decl(d):
                outline = re.search(r",\s*(0 0 0 .*)$", d[1])
                return "box-shadow: " + SHADOW + (", " + outline[1] if outline else "") + ";"
            return re.sub(r"box-shadow:\s*([^;]+);", decl, block[0])

        for css in (theme / f"gtk-{version}.0").glob("*.css"):
            if not css.is_symlink():
                css.write_text(re.sub(r"^(?:" + selector + r")(?::backdrop)?\s*\{[^}]*\}",
                                      rule, css.read_text(), flags=re.MULTILINE))


def accent(theme):
    target = tuple(int(ACCENT[i:i + 2], 16) / 255 for i in (1, 3, 5))
    hue, sat, _ = colorsys.rgb_to_hsv(*target)

    def convert(rgb):
        h, s, v = colorsys.rgb_to_hsv(*(c / 255 for c in rgb))
        if not .52 <= h <= .68 or s < .25:   # only the blue selection family
            return rgb
        return tuple(round(c * 255) for c in colorsys.hsv_to_rgb(hue, sat * min(1, s / .7), v))

    def hexc(m):
        rgb = tuple(int(m[1][i:i + 2], 16) for i in (0, 2, 4))
        return "#" + "".join(f"{c:02x}" for c in convert(rgb))

    def rgbc(m):
        rgb = tuple(int(m[k]) for k in "rgb")
        if any(c > 255 for c in rgb) or convert(rgb) == rgb:
            return m[0]
        return m["p"] + ",".join(map(str, convert(rgb)))

    for f in theme.rglob("*"):
        if f.is_symlink() or not f.is_file() or f.suffix not in (".css", ".svg"):
            continue
        text = f.read_text()
        new = re.sub(r"#([0-9a-fA-F]{6})(?![0-9a-fA-F])", hexc, text)
        new = re.sub(r"(?P<p>\brgba?\([ \t]*)(?P<r>\d{1,3})[ \t]*,[ \t]*(?P<g>\d{1,3})[ \t]*,[ \t]*(?P<b>\d{1,3})(?=[ \t]*[,)])",
                     rgbc, new)
        if new != text:
            f.write_text(new)


def firefox_controls(chrome):
    """The same buttons for the Firefox theme."""
    for folder in (chrome / "MacTahoe").glob("titlebuttons*"):
        for asset in folder.glob("titlebutton-*.svg"):
            parts = asset.stem.removeprefix("titlebutton-").split("-")
            button = parts[0]
            if button == "backdrop":
                button, state = "close", "inactive"
            else:
                button = "restore" if button == "unmaximize" else button
                state = ("pressed" if "active" in parts else "hover" if "hover" in parts
                         else "hover-inactive" if "backdrop" in parts else "active")
            if button in COLORS:
                asset.write_text(button_svg(button, "dark" in parts, state))


def finish(theme):
    glassy_controls(theme)
    accent(theme)
    shadows(theme)
