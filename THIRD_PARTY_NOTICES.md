# Third-party notices

What in Orchard comes from someone else, who made it, where it came from, under
which terms, and what we changed. If something here is wrong or missing, please
open an issue: a missing notice is a gap to fix, not a claim of authorship.

The first part is about the files in this repository, the second about what is
added when the installable package is built.

## In this repository

### MacTahoe GTK theme (shell stylesheet and assets)

- **Where:** `theme/shell/upstream/mactahoe/`, and through the build about 92 %
  of the generated `theme/{dark,light}/gnome-shell.css`.
- **Source:** <https://github.com/vinceliuice/MacTahoe-gtk-theme>, the theme's
  installed GNOME Shell output (checkout at commit `1e45e19f510e`).
- **Licence:** MIT, Copyright (c) 2021 WhiteSur Developers; text in
  `LICENSES/MIT-MacTahoe.txt`. The stylesheet itself derives from GNOME Shell's
  theme and carries its header: LGPL-2.1, Copyright 2009, 2015 Red Hat, Inc.,
  portions Copyright 2009 Intel Corporation; text in `LICENSES/LGPL-2.1.txt`.
- **Author:** Vince Liuice and contributors.
- **Changes:** `theme/shell/build.py` rewrites about ten rules in place and
  appends Orchard's own layer. Removed from the copy: `assets/activities.svg`,
  `assets/activities-white.svg` (a vendor logo) and `assets/background.png`.

### macos-tahoe-liquid-kde (glass shader and launcher glyph)

- **Where:** `glass.js` in `extensions/desktop/`, `theme/gtk/finish.py` and `theme/glass/presets.py`.
- **Source:** <https://github.com/lestercorderomurillo/macos-tahoe-liquid-kde>
  at commit `48aef6207aa9` (version 0.67.0), reached through
  <https://github.com/lestercorderomurillo/macos-golden-gate-liquid-kde>.
  Copyright (C) 2026 Lester Cordero Murillo and contributors.
- **Licence:** GNU GPL version 3 (`LICENSE`).
- **Changes:** independent adaptation, not an official release of that project.
  - `glass.js`: the KWin effect's `glass.glsl`, `sdf.glsl`, `distort.glsl` and
    `highlight.glsl` ported to a GNOME Shell effect on 2026-11-09, with default
    values from the project's "golden-gate" preset. Added until 2026-11-19:
    contour lines, bevel and side shade, streak, adaptive edge, tint, feather,
    and the Blur my Shell integration. Because the original shader files state
    no "or later" option, this file is marked GPL-3.0-only.
  - `theme/gtk/finish.py`: follows that project's `window_controls.py`, `window_shadows.py` and
    `theme_accent.py`. `theme/glass/presets.py`: starts from the values in its `presets.json`. Both GPL-3.0-only.
- The menu-bar item lists in `menubar.js` and `appmenu.js` follow that project's
  lists. They are labels, not copied code.

### GNOME Shell (re-implemented method bodies)

- **Where:** `motion.js` in `extensions/desktop/`, and `MacUnlockLayout` in
  `extensions/lock-screen/extension.js`.
- **Source:** <https://gitlab.gnome.org/GNOME/gnome-shell>, `js/ui/messageTray.js`,
  `js/ui/osdWindow.js`, `js/ui/boxpointer.js`, `js/ui/unlockDialog.js` (GNOME Shell 50).
- **Licence:** GPL-2.0-or-later, used here under GPL version 3.
- **Changes:** the notification banner, volume/brightness pill and menu open
  and close methods are replaced with versions that animate differently; the lock
  screen's layout puts the clock at the top and the password field at the bottom.

### DeskWidgets (desktop widget designs)

- **Where:** `extensions/desktop/widgets/` (the drawing of Clock, World Clock,
  Weather, System, Network and Notes started from their Lua widgets, the drawing
  helpers in `draw.js` from their `engine/lib.lua`, the grid from their `grid.py`).
- **Source:** <https://github.com/T0ks1k24/DeskWidgets>, version 2.0.0.
- **Licence:** MIT, Copyright (c) 2026 DeskWidgets contributors; text in
  `LICENSES/MIT-DeskWidgets.txt`.
- **Changes:** rewritten in JavaScript to draw inside GNOME Shell, on Orchard's glass.

### Material Design Icons (symbols on the desktop widgets)

- **Where:** `extensions/desktop/widgets/icons.js`, 45 symbols as outlines, written
  by `tools/make-widget-icons.py`.
- **Source:** <https://pictogrammers.com/library/mdi/>, by Pictogrammers and contributors.
- **Licence:** Apache-2.0; text in `LICENSES/Apache-2.0.txt`.
- **Changes:** converted from the icon font to drawing commands.

## In the installable package

`tools/bundle.py` downloads the exact versions in `vendor/lock.json`, checks their checksums,
applies the changes in `vendor/patches/` and puts them in the package. Each add-on's folder in the
package carries its licence text.

### Add-ons (GNOME Shell extensions)

| Add-on | Made by | Licence | Our changes |
|---|---|---|---|
| [Blur my Shell](https://github.com/aunetx/blur-my-shell) 80 | aunetx and contributors | GPL-3.0 | id and name |
| [Dash2Dock Animated](https://github.com/icedman/dash2dock-lite) 92 | icedman and contributors | GPL-3.0 | id and name; `dock.patch`: works without the Files app, empties the bin with the system's own command, centres the line between the icons |
| [Search Light](https://github.com/icedman/search-light) 101 | icedman and contributors | GPL-3.0 | id and name; `spotlight-gnome-51.patch`: GNOME 51 and two crashes, the work of **HackerShohag** ([pull request 181](https://github.com/icedman/search-light/pull/181)) on top of **juanresendiz813** ([pull request 175](https://github.com/icedman/search-light/pull/175)) |
| [Logo Menu](https://github.com/Aryan20/Logomenu) 45 | Aryan Kaushik and contributors | GPL-2.0 text; no version is named, so section 9 of that licence allows any, and here it is used under version 3 | id and name; `logomenu.patch`: an error on every click under GNOME 50 |
| [Rounded Window Corners Reborn](https://github.com/flexagoon/rounded-window-corners) 25 and 26 | flexagoon and contributors, from the [original](https://github.com/yilozt/rounded-window-corners) by yilozt | GPL-3.0 | id and name |
| [Compiz alike magic lamp effect](https://github.com/hermes83/compiz-alike-magic-lamp-effect) 25 | hermes83 and contributors | GPL-3.0-or-later | id and name |

"Id and name": our copies are called `...@orchard-gnome` and "(copy for Orchard)", so they and the
authors' own versions never overwrite each other, and nobody reports our bugs to them. The list of
GNOME versions they say they support is set to 50 and 51. All changes were made in December 2026.
The distribution logos that come with Logo Menu are trademarks of their owners.

### Icons, pointer, window theme, Firefox look

All four are taken from [macos-tahoe-liquid-kde](https://github.com/lestercorderomurillo/macos-tahoe-liquid-kde)
0.67.0 (commit `48aef6207aa9`) by Lester Cordero Murillo and contributors, who built them on
Vince Liuice's MacTahoe themes. That project's licence, notice and list of sources are in the package
as `look/macos-tahoe-liquid-kde-*`.

| Part | Original | Licence | Our changes |
|---|---|---|---|
| App and system icons | [MacTahoe icon theme](https://github.com/vinceliuice/MacTahoe-icon-theme) by Vince Liuice and contributors | GPL-3.0 | icons with one of six pictures that look like Apple's own artwork are left out; a dark set for some apps; the menu bar logo without its margins |
| Pointer | the same icon theme | GPL-3.0 | folder names |
| Window theme (GTK) | [MacTahoe GTK theme](https://github.com/vinceliuice/MacTahoe-gtk-theme) by Vince Liuice and contributors | MIT (`LICENSES/MIT-MacTahoe.txt`), later changes GPL-3.0 | `theme/gtk/`: window buttons, shadow and selection colour, following that project's own scripts; solid windows and softer switches |
| Firefox look | MacTahoe's Firefox theme, from [WhiteSur](https://github.com/vinceliuice/WhiteSur-firefox-theme) by Vince Liuice and contributors | MIT (`firefox/LICENSE.MacTahoe`), later changes GPL-3.0 | the window buttons |

The icon archives do not name an author for every single icon. Many show the logo of an app; those
logos belong to their owners. If a drawing of yours is in there and you want it credited or taken
out, please open an issue.

### Font and photos

| Part | Made by | Licence | Our changes |
|---|---|---|---|
| [Inter](https://github.com/rsms/inter) 4.1 | Rasmus Andersson and contributors | OFL-1.1 (text next to the font) | none |
| Wallpaper [Golden Gate Bridge at Purple sunset](https://commons.wikimedia.org/wiki/File:Golden_Gate_Bridge_at_Purple_sunset.jpg) | Umer Sayyam | CC0-1.0 | made smaller |
| Wallpaper [Golden Gate Bridge](https://commons.wikimedia.org/wiki/File:Golden_Gate_Bridge_(Unsplash).jpg) | Jan Senderek | CC0-1.0 | made smaller |

The wallpapers "Orchard Welcome" and "Orchard Folds" are drawn by the programs in
`theme/wallpaper/`.

## Used when it is there, not included

| What | Used for |
|---|---|
| [Desktop Icons NG](https://gitlab.com/rastersoft/desktop-icons-ng) (comes with Ubuntu) | glass behind the desktop's menu |
| [PipeWire](https://pipewire.org) and WirePlumber | the equalizer |
| [ddcutil](https://www.ddcutil.com) | brightness of a separate monitor |
| [HeadsetControl](https://github.com/Sapd/HeadsetControl) | the headset button |
| [MET Norway](https://api.met.no) | the weather widget's forecast, under CC BY 4.0; the widget names them |
| [METAR reports](https://aviationweather.gov) from airports, through GNOME's own weather library | the weather right now, where there is an airport nearby |

## Not included and not licensed by this project

Apple's fonts (SF Pro, SF Mono), macOS wallpapers, system sounds, app icons and
the Apple logo are the property of Apple Inc. No file made by Apple is in this
repository or in the package, and `tools/guard.py` blocks them from being added.
Some drawings by the projects above resemble Apple's icons, including an
apple-shaped logo in the menu bar; see [NOTICE](NOTICE). Anyone who wants the
originals gets them from Apple, under Apple's own terms.
