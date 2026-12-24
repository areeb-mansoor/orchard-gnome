// SPDX-FileCopyrightText: 2026 Orchard contributors
// SPDX-License-Identifier: GPL-3.0-or-later

// Menu bar for orchard-desktop@orchard-gnome.
// Apple menu = the Golden Gate repo's list (icons on the first three rows);
// the clock sits at the far right in the macOS form "Tue 10 Nov 22:11".
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

const firstName = () => (GLib.get_real_name() || GLib.get_user_name()).split(' ')[0];

// [label, logomenu action, icon]; null = separator.
const appleItems = () => [
    ['About This Mac', b => b._aboutThisDistro(), 'computer-symbolic'],
    null,
    ['System Settings…', b => b._systemPreferences(), 'emblem-system-symbolic'],
    ['App Store…', b => b._openSoftwareCenter(), 'system-software-install-symbolic'],
    null,
    ['Force Quit…', b => b._forceQuit()],
    null,
    ['Sleep', b => b._sleep()],
    ['Restart…', b => b._restart()],
    ['Shut Down…', b => b._shutdown()],
    null,
    ['Lock Screen', b => b._lockScreen()],
    [`Log Out ${firstName()}…`, b => b._logOut()],
];

export class MenuBar {
    enable() {
        this._logo = null;
        this._tries = 0;
        this._hookLogo();
        this._moveClock();
        this._formatClock();
    }

    _hookLogo() {
        const logo = Main.panel.statusArea['LogoMenu'];
        if (!logo) {
            // logomenu may enable after us (session mode switches re-enable in list order)
            if (this._tries++ < 40)
                this._retry = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 250, () => { this._retry = 0; this._hookLogo(); return GLib.SOURCE_REMOVE; });
            return;
        }
        this._logo = logo;
        logo._displayMenuItems = () => this._build(logo);
        logo.add_style_class_name('mac-gg-logo');
        // no nudge: St already centres the logo on the bar's middle
        logo.menu.box.add_style_class_name('mac-gg-menu');
        // The menu hangs from the Apple capsule's left edge (BoxPointer would
        // centre it on the icon and then nudge it right to fit its arrow).
        this._oldAlign = logo.menu._arrowAlignment;
        logo.menu._arrowAlignment = 0;
        logo.menu._boxPointer.setSourceAlignment(0);
        logo.menu.actor.add_style_class_name('mac-gg-boxpointer');
        this._build(logo);
        this._logoDestroy = logo.connect('destroy', () => { this._logo = null; });
    }

    _build(logo) {
        logo.menu.removeAll();
        for (const entry of appleItems()) {
            if (!entry) {
                logo.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
                continue;
            }
            const [label, action, icon] = entry;
            const item = icon ? new PopupMenu.PopupImageMenuItem(label, icon) : new PopupMenu.PopupMenuItem(label);
            item.connect('activate', () => action(logo));
            logo.menu.addMenuItem(item);
        }
    }

    _moveClock() {
        const clock = Main.panel.statusArea.dateMenu?.container;
        if (!clock || clock.get_parent() !== Main.panel._centerBox) return;
        Main.panel._centerBox.remove_child(clock);
        Main.panel._rightBox.add_child(clock);
        this._clockMoved = clock;
    }

    // macOS clock text: "Tue 10 Nov 22:11" (GNOME's own is "Tue Nov 10 22:11")
    _formatClock() {
        const dm = Main.panel.statusArea.dateMenu;
        if (!dm?._clockDisplay || !dm._clock)
            return;
        const set = () => {
            const twelve = this._desktop.get_string('clock-format') === '12h';
            dm._clockDisplay.text = GLib.DateTime.new_now_local().format(twelve ? '%a %-d %b %-l:%M %p' : '%a %-d %b %H:%M');
        };
        this._desktop = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
        dm._clock.connectObject('notify::clock', set, this);
        this._desktop.connectObject('changed::clock-format', set, this);
        set();
    }

    disable() {
        if (this._retry) GLib.source_remove(this._retry);
        this._retry = 0;
        const logo = this._logo;
        if (logo) {
            logo.disconnect(this._logoDestroy);
            delete logo._displayMenuItems;   // back to the prototype's items
            logo.remove_style_class_name('mac-gg-logo');
            logo.get_first_child()?.set_translation(0, 0, 0);
            logo.menu.box.remove_style_class_name('mac-gg-menu');
            logo.menu._arrowAlignment = this._oldAlign;
            logo.menu._boxPointer.setSourceAlignment(0.5);
            logo.menu.actor.remove_style_class_name('mac-gg-boxpointer');
            logo._displayMenuItems();
        }
        this._logo = null;
        const dm = Main.panel.statusArea.dateMenu;
        dm?._clock?.disconnectObject(this);
        this._desktop?.disconnectObject(this);
        this._desktop = null;
        if (dm?._clock && dm._clockDisplay)
            dm._clockDisplay.text = dm._clock.clock;
        const clock = this._clockMoved;
        if (clock?.get_parent() === Main.panel._rightBox) {
            Main.panel._rightBox.remove_child(clock);
            Main.panel._centerBox.add_child(clock);
        }
        this._clockMoved = null;
    }
}
