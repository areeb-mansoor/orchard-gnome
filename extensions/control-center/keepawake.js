// SPDX-FileCopyrightText: 2026 Orchard contributors
// SPDX-License-Identifier: GPL-3.0-or-later

// Keep Awake: a round toggle that stops the screen from dimming, locking and
// the computer from sleeping while it is on (like the Caffeine extension or
// macOS's `caffeinate`). It asks GNOME's session manager for an inhibitor; the
// inhibitor ends when the toggle is turned off, the extension is disabled or
// the session ends, so it never outlives the login.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';

import {QuickToggle} from 'resource:///org/gnome/shell/ui/quickSettings.js';

// org.gnome.SessionManager.Inhibit flags: 4 = suspend, 8 = idle (blank + lock)
const INHIBIT_SUSPEND_AND_IDLE = 4 | 8;
const ICONS = ['caffeine-cup-full-symbolic', 'cafe-symbolic', 'display-brightness-symbolic'];

export const KeepAwakeToggle = GObject.registerClass(
class KeepAwakeToggle extends QuickToggle {
    _init() {
        super._init({
            title: 'Keep Awake',
            gicon: Gio.ThemedIcon.new_from_names(ICONS),
            toggleMode: true,
        });
        this.add_style_class_name('mac-cc-keep-awake');
        this.accessible_name = 'Keep Awake';
        this._cookie = 0;
        this._pending = false;
        this.connect('notify::checked', () => this._sync());
        this.connect('destroy', () => this._release());
    }

    _call(method, params, callback) {
        Gio.DBus.session.call(
            'org.gnome.SessionManager', '/org/gnome/SessionManager', 'org.gnome.SessionManager',
            method, params, null, Gio.DBusCallFlags.NONE, -1, null,
            (conn, res) => {
                try {
                    callback(conn.call_finish(res));
                } catch (e) {
                    console.log(`mac-control-center: Keep Awake ${method} failed: ${e.message}`);
                    callback(null);
                }
            });
    }

    _sync() {
        if (this._pending)
            return;
        if (this.checked && !this._cookie) {
            this._pending = true;
            this._call('Inhibit',
                new GLib.Variant('(susu)', ['org.gnome.Shell', 0, 'Keep Awake (Control Center)', INHIBIT_SUSPEND_AND_IDLE]),
                result => {
                    this._pending = false;
                    if (result)
                        [this._cookie] = result.deep_unpack();
                    else
                        this.checked = false;
                    this._sync();   // turned off again while asking
                });
        } else if (!this.checked && this._cookie) {
            this._release();
        }
    }

    _release() {
        if (!this._cookie)
            return;
        const cookie = this._cookie;
        this._cookie = 0;
        this._call('Uninhibit', new GLib.Variant('(u)', [cookie]), () => {});
    }
});
