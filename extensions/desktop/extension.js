// SPDX-FileCopyrightText: 2026 Orchard contributors
// SPDX-License-Identifier: GPL-3.0-or-later

// macOS 27 "Golden Gate" for GNOME: the one layer.
//  - theme/{dark,light}/gnome-shell.css: the single shell stylesheet, built by
//    theme/shell/build.py, loaded in every
//    session mode so the desktop, lock screen and login screen are identical.
//  - glass.js    the Golden Gate glass effect for Blur my Shell
//  - motion.js   macOS motion, HUD, banners, menu-bar states, dock/Search Light glass
//  - menubar.js  Apple menu + clock on the right   (desktop only)
//  - launcher.js Apps launcher on Super+A           (desktop only)
//  - appmenu.js  app name + File / Edit / View / Window (desktop only)
//  - spotlight.js Spotlight closes on a click outside   (desktop only)
//  - menuclick.js menu-bar menus switch on click, not on hover
//  - widgets/    the desktop widgets, drawn by the shell itself (not at login)
//  - loginwall.js the login screen shows the desktop wallpaper (desktop only)
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import {installGoldenGateGlass, setMenuGlass} from './glass.js';
import {Motion} from './motion.js';
import {MenuBar} from './menubar.js';
import {Launcher} from './launcher.js';
import {AppMenu} from './appmenu.js';
import {Dialogs} from './dialogs.js';
import {SpotlightDismiss} from './spotlight.js';
import {MenuClick} from './menuclick.js';
import {LoginWallpaper} from './loginwall.js';
import {FrostControl} from './frost.js';
import {ControlCenterDim} from './shadow.js';
import {MenuGlass} from './menus.js';
import {DesktopWidgets} from './widgets/desk.js';
import {OpenOnDesktop} from './opening.js';
import {LoginReady} from './ready.js';

// Before any extension is enabled, so Blur my Shell's first pipeline has it.
await installGoldenGateGlass();

export default class GoldenGate extends Extension {
    enable() {
        // first: GNOME decides how to open while the rest is still loading
        this._opening = new OpenOnDesktop();
        this._opening.enable();
        this._interface = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
        this._interface.connectObject('changed::color-scheme', () => this._loadTheme(), this);
        this._loadTheme();

        this._motion = new Motion();
        this._motion.enable();
        this._menuclick = new MenuClick();
        this._menuclick.enable();
        // Blur and tint of both glass styles follow the frost slider and Dark Style
        this._frost = new FrostControl(this.path);
        this._frost.enable();
        // Log Out / Restart / Shut Down card: also on the lock and login
        // screens (the power button opens it there), so it looks the same
        this._dialogs = new Dialogs();
        this._dialogs.enable();
        // The dimming behind the open Control Center, wherever its tiles are
        // (the style-1 glass is tuned with it in place)
        this._dim = new ControlCenterDim();
        this._dim.enable();
        // Menus: the menu edge and a light shadow
        this._menus = new MenuGlass();
        this._menus.enable();
        // Not at the login screen: there are no desktop widgets there
        if (!Main.sessionMode.isGreeter) {
            this._desk = new DesktopWidgets();
            this._desk.enable();
        } else {
            this._ready = new LoginReady();
            this._ready.enable();
        }

        Main.sessionMode.connectObject('updated', () => this._syncDesktopParts(), this);
        this._syncDesktopParts();
    }

    _loadTheme() {
        const dark = this._interface.get_string('color-scheme') === 'prefer-dark' || Main.sessionMode.isGreeter;
        const path = `${this.path}/theme/${dark ? 'dark' : 'light'}/gnome-shell.css`;
        if (this._loaded === path)
            return;
        this._loaded = path;
        setMenuGlass(dark);
        if (!Main.sessionMode.isGreeter)
            this._syncApps(dark);
        Main.setThemeStylesheet(path);
        Main.loadTheme();
    }

    // Apps follow Dark Style too: GTK 3 theme, icon set, and the GTK 4 import
    // (~/.config/gtk-4.0/gtk.css; apps pick it up when they next start).
    _syncApps(dark) {
        const variant = dark ? 'Dark' : 'Light';
        try {
            const themes = `${GLib.get_home_dir()}/.themes`;
            if (GLib.file_test(`${themes}/MacTahoeLiquidKde-${variant}`, GLib.FileTest.IS_DIR) &&
                this._interface.get_string('gtk-theme').startsWith('MacTahoeLiquidKde-'))
                this._interface.set_string('gtk-theme', `MacTahoeLiquidKde-${variant}`);
            // The repo's icon theme; dark adds its graphite app plates (GoldenGate-dark)
            const icons = dark ? 'GoldenGate-dark' : 'MacTahoeLiquidKde-Icons';
            const current = this._interface.get_string('icon-theme');
            if ((current.startsWith('MacTahoe') || current.startsWith('GoldenGate')) && current !== icons &&
                GLib.file_test(`${GLib.get_user_data_dir()}/icons/${icons}`, GLib.FileTest.IS_DIR))
                this._interface.set_string('icon-theme', icons);
            // the Dock's open-app dot: light, on the Dock's dark tint
            const dock = Main.extensionManager.lookup('dash2dock-lite@orchard-gnome');
            if (dock?.path) {
                const source = Gio.SettingsSchemaSource.new_from_directory(`${dock.path}/schemas`,
                    Gio.SettingsSchemaSource.get_default(), false);
                const schema = source.lookup('org.gnome.shell.extensions.dash2dock-lite', false);
                if (schema?.has_key('running-indicator-color')) {
                    const settings = new Gio.Settings({settings_schema: schema});
                    // light dot and separator in both modes: the Dock's glass
                    // (style 1) is the same dark tint in light and dark
                    settings.set_value('running-indicator-color', new GLib.Variant('(dddd)',
                        [0.92, 0.92, 0.92, 0.9]));
                    settings.set_value('separator-color', new GLib.Variant('(dddd)',
                        [1.0, 1.0, 1.0, 0.35]));
                }
                // The Dock is glass style 1, exactly like the Control Center
                // tiles, in light and dark. Its tint is part of the glass
                // (frost.js), so the Dock's own fill is fully transparent
                // (set through its setting: its stylesheet wins over ours).
                if (schema?.has_key('background-color')) {
                    const settings = new Gio.Settings({settings_schema: schema});
                    settings.set_value('background-color', new GLib.Variant('(dddd)',
                        [30 / 255, 32 / 255, 38 / 255, 0.0]));
                }
            }
            // Spotlight (Search Light): glass style 2. Its own tint is fully
            // transparent (it paints it twice); the tint is part of the glass.
            // The colour still tells Search Light whether its text is light or dark.
            const sl = Main.extensionManager.lookup('search-light@orchard-gnome');
            if (sl?.path) {
                const source = Gio.SettingsSchemaSource.new_from_directory(`${sl.path}/schemas`,
                    Gio.SettingsSchemaSource.get_default(), false);
                const schema = source.lookup('org.gnome.shell.extensions.search-light', false);
                if (schema?.has_key('background-color')) {
                    new Gio.Settings({settings_schema: schema}).set_value('background-color',
                        new GLib.Variant('(dddd)', dark ? [72 / 255, 72 / 255, 78 / 255, 0.0] : [1.0, 1.0, 1.0, 0.0]));
                }
            }
            // GTK 4 apps (Files, Settings...) read ~/.config/gtk-4.0/gtk.css once
            // and often keep running in the background, so the file selects the
            // light or dark sheet itself with media queries (GTK >= 4.20) and
            // open apps follow Dark Style live.
            const dir = `${GLib.get_user_config_dir()}/gtk-4.0`;
            if (['gtk-Light.css', 'gtk-Dark.css', 'golden-gate-gnome.css'].every(f =>
                GLib.file_test(`${dir}/${f}`, GLib.FileTest.EXISTS))) {
                const want = '/* golden-gate: follows light / dark */\n' +
                    '@media (prefers-color-scheme: light) {\n  @import url("gtk-Light.css");\n  @import url("golden-gate-gnome.css");\n}\n' +
                    '@media (prefers-color-scheme: dark) {\n  @import url("gtk-Dark.css");\n  @import url("golden-gate-gnome.css");\n}\n';
                const [ok, bytes] = GLib.file_get_contents(`${dir}/gtk.css`);
                if (!ok || new TextDecoder().decode(bytes) !== want)
                    GLib.file_set_contents(`${dir}/gtk.css`, want);
            }
        } catch (e) {
            logError(e, 'golden-gate: could not sync app appearance');
        }
    }

    // The Apple menu and the launcher only exist on the unlocked desktop
    _syncDesktopParts() {
        const desktop = Main.sessionMode.currentMode === 'user' || Main.sessionMode.parentMode === 'user';
        if (desktop && !this._menubar) {
            this._menubar = new MenuBar();
            this._menubar.enable();
            this._launcher = new Launcher(this.path);
            this._launcher.enable();
            this._appmenu = new AppMenu();
            this._appmenu.enable();
            this._spotlight = new SpotlightDismiss();
            this._spotlight.enable();
            this._loginwall = new LoginWallpaper();
            this._loginwall.enable();
        } else if (!desktop && this._menubar) {
            this._dropDesktopParts();
        }
    }

    _dropDesktopParts() {
        this._loginwall?.disable();
        this._loginwall = null;
        this._spotlight?.disable();
        this._spotlight = null;
        this._appmenu?.disable();
        this._appmenu = null;
        this._launcher?.disable();
        this._launcher = null;
        this._menubar?.disable();
        this._menubar = null;
    }

    disable() {
        this._opening?.disable();
        this._opening = null;
        this._ready?.disable();
        this._ready = null;
        Main.sessionMode.disconnectObject(this);
        this._dropDesktopParts();
        this._frost?.disable();
        this._frost = null;
        this._desk?.disable();
        this._desk = null;
        this._menus?.disable();
        this._menus = null;
        this._dim?.disable();
        this._dim = null;
        this._dialogs?.disable();
        this._dialogs = null;
        this._menuclick?.disable();
        this._menuclick = null;
        this._motion?.disable();
        this._motion = null;
        this._interface?.disconnectObject(this);
        this._interface = null;
        this._loaded = null;
        Main.setThemeStylesheet(null);
        Main.loadTheme();
    }
}
