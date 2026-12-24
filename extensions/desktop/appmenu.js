// SPDX-FileCopyrightText: 2026 Orchard contributors
// SPDX-License-Identifier: GPL-3.0-or-later

// The macOS app menu for orchard-desktop@orchard-gnome: bold name of the focused app,
// then File / Edit / View / Window, next to the Apple logo.
//
// GNOME apps do not export their menus, so (like the Golden Gate KDE repo's
// fallback menu) these are generic actions. Window actions call Mutter
// directly; Edit actions send the app's standard shortcut through a virtual
// keyboard, but only once the menu has closed and the same window has focus
// again. Otherwise the action is dropped.
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

const FINDER = 'org.gnome.Nautilus.desktop';
// Terminals use Ctrl+Shift for the clipboard (Ctrl+C would interrupt the program)
const TERMINALS = /terminal|ptyxis|kitty|alacritty|konsole|xterm|ghostty|wezterm|tilix|console/i;
const NAMES = {'org.gnome.Nautilus.desktop': 'Finder'};

const C = Clutter;
const CTRL = [C.KEY_Control_L];
const CTRL_SHIFT = [C.KEY_Control_L, C.KEY_Shift_L];

const MenuTitle = GObject.registerClass(
class GoldenGateMenuTitle extends PanelMenu.Button {
    _init(text, bold) {
        super._init(0, text, false);
        // No nudge in the 30px bar: capitals on rows 9-18, baseline at 19px,
        // exactly as in a macOS 26 screenshot of a 30pt bar. They
        // sit 1px above the bar's middle there too.
        this._label = new St.Label({text, y_align: Clutter.ActorAlign.CENTER, translation_y: 0,
            style_class: bold ? 'mac-gg-apptitle mac-gg-appname' : 'mac-gg-apptitle'});
        this.add_child(this._label);
        this.add_style_class_name('mac-gg-title-button');
        this.menu.box.add_style_class_name('mac-gg-menu');
        this.menu.actor.add_style_class_name('mac-gg-boxpointer');
        this.menu._arrowAlignment = 0;
        this.menu._boxPointer.setSourceAlignment(0);
    }

    setText(text) {
        this._label.text = text;
    }
});

export class AppMenu {
    enable() {
        this._tracker = Shell.WindowTracker.get_default();
        this._buttons = {};
        this._pending = 0;
        const names = ['App', 'File', 'Edit', 'View', 'Window'];
        names.forEach((name, i) => {
            const b = new MenuTitle(name, i === 0);
            this._buttons[name] = b;
            // Rebuilt each time it opens, for the app focused at that moment
            b.menu.connect('open-state-changed', (_m, open) => {
                if (open)
                    this._fill(name);
            });
            // The shell can destroy the bar's buttons before it disables us
            // (logging out): a destroyed button is no longer ours to touch
            b.connect('destroy', () => {
                if (this._buttons[name] === b)
                    delete this._buttons[name];
            });
            Main.panel.addToStatusArea(`golden-gate-${name.toLowerCase()}`, b, i + 1, 'left');
        });
        this._tracker.connectObject('notify::focus-app', () => this._sync(), this);
        global.display.connectObject('notify::focus-window', () => this._sync(), this);
        Main.overview.connectObject('showing', () => this._sync(), 'hidden', () => this._sync(), this);
        this._sync();
    }

    disable() {
        if (this._pending)
            GLib.source_remove(this._pending);
        this._pending = 0;
        this._tracker.disconnectObject(this);
        global.display.disconnectObject(this);
        Main.overview.disconnectObject(this);
        for (const b of Object.values(this._buttons))
            b.destroy();
        this._buttons = {};
        this._keyboard = null;
    }

    // The app the menus act on. Menus opening does not change it: the shell
    // keeps focus-app while a panel menu holds the grab.
    _target() {
        const win = global.display.focus_window;
        const ok = win && !win.skip_taskbar && win.get_window_type() !== Meta.WindowType.DESKTOP;
        const app = ok ? this._tracker.get_window_app(win) : null;
        return {win: ok ? win : null, app};
    }

    _appName(app) {
        return app ? NAMES[app.get_id()] ?? app.get_name() : 'Finder';
    }

    _sync() {
        // While one of our own menus is open the focus moves to the shell; keep the name
        if (Object.values(this._buttons).some(b => b.menu.isOpen))
            return;
        const {app} = this._target();
        this._buttons.App?.setText(this._appName(app));
        // A panel menu refuses to open while empty, so each gets its items
        // once; after that it is rebuilt when it opens, for the app focused
        // at that moment (not on every focus change)
        for (const [name, b] of Object.entries(this._buttons)) {
            if (b.menu.isEmpty())
                this._fill(name);
        }
    }

    _item(menu, label, action, sensitive = true) {
        const item = new PopupMenu.PopupMenuItem(label);
        item.setSensitive(sensitive);
        item.connect('activate', () => action());
        menu.addMenuItem(item);
    }

    _sep(menu) {
        menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
    }

    _fill(name) {
        const menu = this._buttons[name]?.menu;
        if (!menu)
            return;
        menu.removeAll();
        const {win, app} = this._target();
        const has = !!win;
        const appName = this._appName(app);
        const terminal = !!app && TERMINALS.test(`${app.get_id()} ${win?.get_wm_class() ?? ''}`);
        const key = (mods, keyval) => () => this._sendKey(win, mods, keyval);

        if (name === 'App') {
            this._item(menu, `Hide ${appName}`, () => app.get_windows().forEach(w => w.minimize()), !!app);
            this._item(menu, 'Hide Others', () => this._hideOthers(app), !!app);
            this._item(menu, 'Show All', () => this._showAll());
            this._sep(menu);
            this._item(menu, `Quit ${appName}`, () => app.request_quit(), !!app);
        } else if (name === 'File') {
            const finder = !app || app.get_id() === FINDER;
            this._item(menu, finder ? 'New Finder Window' : 'New Window', () => this._newWindow(app),
                !app || app.can_open_new_window());
            this._sep(menu);
            this._item(menu, 'Close Window', () => win.delete(global.get_current_time()), has && win.can_close());
        } else if (name === 'Edit') {
            this._item(menu, 'Undo', key(CTRL, C.KEY_z), has && !terminal);
            this._item(menu, 'Redo', key(CTRL_SHIFT, C.KEY_z), has && !terminal);
            this._sep(menu);
            this._item(menu, 'Cut', key(CTRL, C.KEY_x), has && !terminal);
            this._item(menu, 'Copy', key(terminal ? CTRL_SHIFT : CTRL, C.KEY_c), has);
            this._item(menu, 'Paste', key(terminal ? CTRL_SHIFT : CTRL, C.KEY_v), has);
            this._item(menu, 'Select All', key(terminal ? CTRL_SHIFT : CTRL, C.KEY_a), has);
        } else if (name === 'View') {
            this._item(menu, 'Zoom In', key(CTRL, C.KEY_plus), has);
            this._item(menu, 'Zoom Out', key(CTRL, C.KEY_minus), has);
            this._item(menu, 'Actual Size', key(CTRL, C.KEY_0), has);
            this._sep(menu);
            this._item(menu, has && win.is_fullscreen() ? 'Exit Full Screen' : 'Enter Full Screen',
                () => win.is_fullscreen() ? win.unmake_fullscreen() : win.make_fullscreen(), has);
        } else if (name === 'Window') {
            const maximized = has && win.is_maximized();
            this._item(menu, 'Minimise', () => win.minimize(), has && win.can_minimize());
            this._item(menu, 'Zoom', () => maximized ? win.unmaximize() : win.maximize(), has && win.can_maximize());
            this._sep(menu);
            this._item(menu, 'Move Window to Left Side of Screen', () => this._tile(win, false), has && (win.allows_resize() || win.is_maximized()));
            this._item(menu, 'Move Window to Right Side of Screen', () => this._tile(win, true), has && (win.allows_resize() || win.is_maximized()));
            this._sep(menu);
            this._item(menu, 'Bring All to Front', () => app.activate(), !!app);
            const others = app ? app.get_windows() : [];
            if (others.length) {
                this._sep(menu);
                for (const w of others) {
                    const item = new PopupMenu.PopupMenuItem(w.get_title() ?? appName);
                    item.connect('activate', () => Main.activateWindow(w));
                    menu.addMenuItem(item);
                }
            }
        }
    }

    _newWindow(app) {
        const target = app ?? Shell.AppSystem.get_default().lookup_app(FINDER);
        target?.open_new_window(-1);
    }

    _hideOthers(app) {
        const ws = global.workspace_manager.get_active_workspace();
        for (const w of ws.list_windows()) {
            if (!w.skip_taskbar && this._tracker.get_window_app(w) !== app)
                w.minimize();
        }
    }

    _showAll() {
        const ws = global.workspace_manager.get_active_workspace();
        for (const w of ws.list_windows()) {
            if (w.minimized && !w.skip_taskbar)
                w.unminimize();
        }
    }

    _tile(win, right) {
        const area = win.get_work_area_current_monitor();
        const half = Math.floor(area.width / 2);
        const place = () => win.move_resize_frame(true, area.x + (right ? half : 0), area.y, half, area.height);
        if (!win.is_maximized()) {
            place();
            return;
        }
        // Mutter ignores a move in the same tick as an unmaximize
        win.unmaximize();
        GLib.timeout_add(GLib.PRIORITY_DEFAULT, 200, () => {
            place();
            return GLib.SOURCE_REMOVE;
        });
    }

    // Wait for the menu's grab to end and the window to be focused again
    _sendKey(win, mods, keyval) {
        if (!win)
            return;
        if (this._pending)
            GLib.source_remove(this._pending);
        let tries = 0;
        this._pending = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 60, () => {
            const menuOpen = Object.values(this._buttons).some(b => b.menu.isOpen);
            if (!menuOpen && global.display.focus_window === win) {
                this._pending = 0;
                this._press(mods, keyval);
                return GLib.SOURCE_REMOVE;
            }
            if (++tries < 10)
                return GLib.SOURCE_CONTINUE;
            this._pending = 0;      // focus went elsewhere: drop it
            return GLib.SOURCE_REMOVE;
        });
    }

    _press(mods, keyval) {
        this._keyboard ??= Clutter.get_default_backend().get_default_seat()
            .create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
        const k = this._keyboard;
        const t = () => GLib.get_monotonic_time();
        for (const m of mods)
            k.notify_keyval(t(), m, Clutter.KeyState.PRESSED);
        k.notify_keyval(t(), keyval, Clutter.KeyState.PRESSED);
        k.notify_keyval(t(), keyval, Clutter.KeyState.RELEASED);
        for (const m of [...mods].reverse())
            k.notify_keyval(t(), m, Clutter.KeyState.RELEASED);
    }
}
