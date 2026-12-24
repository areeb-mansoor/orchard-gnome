#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
"""Build the shell stylesheet (dark + light) and the frost scale.

Input : theme/shell/upstream/mactahoe/{dark,light}  pinned MacTahoe shell CSS (never edited)
        theme/tokens.json                           design tokens
        theme/shell/layer.css                       our own rules, appended to both modes
        theme/shell/layer-light.css                 rules for the light appearance only
        theme/shell/overrides.css                   rules that must outrank other extensions
Output: <ext>/theme/{dark,light}/   gnome-shell.css + assets
        <ext>/stylesheet.css        copy of overrides.css
        <ext>/frost.json            the frost scale
        <ext>/frost.js              built-in copy of the scale refreshed in place

MacTahoe rules are rewritten in place (no !important override wars). The build fails
loudly if an expected rule is missing, for example after a MacTahoe update.

Usage: build.py <extension-dir>
Menu-bar previews without touching tokens.json: BAR_HEIGHT=28 BAR_TEXT=12 BAR_ICON=14
"""
import json
import os
import re
import shutil
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
UPSTREAM = HERE / 'upstream' / 'mactahoe'
TOKENS = HERE.parent / 'tokens.json'


def load_tokens():
    tokens = json.loads(TOKENS.read_text())
    for env, key in (('BAR_HEIGHT', 'bar_height'), ('BAR_TEXT', 'bar_text_px'), ('BAR_ICON', 'bar_icon_px')):
        if os.environ.get(env):
            tokens[key] = int(os.environ[env])
    return tokens


def patch(css, selector, props, drop=()):
    """Set/replace declarations in the first rule whose selector line is exactly `selector {`."""
    m = re.search(r'(?m)^' + re.escape(selector) + r' \{\n(.*?)^\}', css, re.S)
    if not m:
        raise SystemExit(f'theme build: rule not found: {selector}')
    body = m.group(1)
    for d in drop:
        body = re.sub(r'(?m)^\s*' + re.escape(d) + r'\s*:[^;]*;\n', '', body)
    for k, v in props.items():
        pat = re.compile(r'(?m)^(\s*)' + re.escape(k) + r'\s*:[^;]*;')
        body = pat.sub(lambda mm: f'{mm.group(1)}{k}: {v};', body, count=1) if pat.search(body) else body + f'  {k}: {v};\n'
    return css[:m.start(1)] + body + css[m.end(1):]


def build_mode(T, mode, out):
    css = (UPSTREAM / mode / 'gnome-shell.css').read_text()
    accent = T[f'accent_{mode}']
    fill = T[f'fill_{mode}']
    css = css.replace('-st-accent-color', accent)          # one blue everywhere
    inset = T['bar_item_inset']
    # --- menu bar: transparent, capsule highlights ---
    css = patch(css, '#panel', {'height': f"{T['bar_height']}px !important", 'font-weight': '500',
                               'background-color': 'transparent !important'})   # Ubuntu's Yaru forces #131313
    css = patch(css, '#panel .panel-button', {'border': f'{inset}px solid transparent !important',
                                              '-natural-hpadding': '9px', '-minimum-hpadding': '7px',
                                              'transition-duration': '0ms'})
    css = patch(css, '#panel .panel-button.clock-display .clock', {'border': f'{inset}px solid transparent !important',
                                                                    'padding': '0 9px !important'})
    # --- menus: our fill, 12 / 6 radii ---
    glass = {'background-color': fill, 'border': 'none', 'box-shadow': 'none'}   # outline = glass shader
    css = patch(css, '.popup-menu-content', {**glass, 'padding': f"{T['menu_padding']}px", 'border-radius': f"{T['menu_radius']}px",
                                             'margin': '4px 8px 17px 8px'}, drop=('border-width',))
    css = patch(css, '.popup-menu-item', {'border-radius': f"{T['menu_item_radius']}px !important", 'padding': '0 10px',
                                          'min-height': f"{T['menu_item_height']}px", 'spacing': '6px'})
    css = patch(css, '.popup-menu-boxpointer', {'-arrow-border-radius': f"{T['menu_radius']}px", '-arrow-base': '0'})
    css = patch(css, '.datemenu-popover', {'border-radius': f"{T['popover_radius']}px !important"})
    css = patch(css, '.quick-toggle-menu', {'border-radius': f"{T['card_radius']}px", 'background-color': f'{fill} !important',
                                            'border': 'none !important', 'box-shadow': 'none'})
    css = patch(css, '.notification-banner', {**glass, 'border-radius': f"{T['banner_radius']}px"})
    css = patch(css, '.switcher-list', {'border-radius': f"{T['switcher_radius']}px"})
    layer = (HERE / 'layer.css').read_text()
    extra = HERE / f'layer-{mode}.css'                  # rules for one appearance only
    if extra.exists():
        layer += '\n' + extra.read_text()
    # the volume / brightness pill hangs 16px under the bar
    layer = layer.replace('@hud_top', f"{T['bar_height'] + 16}px")
    # optional smaller bar items (tokens bar_text_px / bar_icon_px; unset = the interface font, 16px icons)
    if T.get('bar_text_px'):
        layer += f"\n#panel .panel-button, #panel .panel-button .clock {{ font-size: {T['bar_text_px']}px !important; }}\n"
    if T.get('bar_icon_px'):
        layer += f"\n#panel .panel-button .system-status-icon {{ icon-size: {T['bar_icon_px']}px !important; }}\n"
    css += '\n\n/* ===== Golden Gate layer ===== */\n' + layer.replace('@accent', accent).replace('@fill', fill)
    # The lock / login background is not shipped (the pinned theme's image and the
    # one used on the original machine are not ours to distribute). The rule still
    # names assets/background.jpg; the lock screen draws the wallpaper itself.
    css = css.replace('url("assets/background.png")', 'url("assets/background.jpg")')
    dest = out / 'theme' / mode
    if dest.exists():
        shutil.rmtree(dest)
    shutil.copytree(UPSTREAM / mode, dest)
    (dest / 'gnome-shell.css').write_text(css)
    return len(css.splitlines())


def build(ext_dir):
    ext_dir = Path(ext_dir)
    T = load_tokens()
    for mode in ('dark', 'light'):
        lines = build_mode(T, mode, ext_dir)
        print(f'built theme/{mode}/gnome-shell.css ({lines} lines)')
    # rules that must outrank other extensions' stylesheets (see overrides.css)
    shutil.copy(HERE / 'overrides.css', ext_dir / 'stylesheet.css')
    # the frost scale (frost.js applies it), from the same token table
    frost = {k: v for k, v in T['frost'].items() if not k.startswith('_')}
    (ext_dir / 'frost.json').write_text(json.dumps(frost, indent=2) + '\n')
    # ... and the same scale as frost.js's built-in copy (used when frost.json cannot be read)
    js = ext_dir / 'frost.js'
    src = js.read_text()
    built_in = re.sub(r'/\*FALLBACK\*/.*?/\*END\*/',
                      lambda m: '/*FALLBACK*/' + json.dumps(frost, separators=(',', ':')) + ';/*END*/',
                      src, count=1, flags=re.S)
    if '/*FALLBACK*/{"' not in built_in:
        raise SystemExit('theme build: FALLBACK marker not found in frost.js')
    if built_in != src:
        js.write_text(built_in)
    print('built stylesheet.css, frost.json, frost.js built-in scale')


if __name__ == '__main__':
    if len(sys.argv) != 2:
        raise SystemExit(__doc__)
    build(sys.argv[1])
