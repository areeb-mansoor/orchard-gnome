// SPDX-FileCopyrightText: 2026 Orchard contributors
// SPDX-License-Identifier: GPL-3.0-or-later

// The login screen shows the same wallpaper as the desktop and lock screen.
//
// The login screen (GDM) runs as its own user and cannot read the home
// folder, so the current wallpaper is copied to /var/lib/orchard-wallpaper/background
// whenever it changes. That folder is created by "orchard login" and
// belongs to the desktop user; orchard-lock-screen@orchard-gnome reads the file at the
// login screen. If the folder does not exist nothing happens and the login
// screen keeps its built-in picture.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

// (MAC_LOGIN_WALL_DIR: another folder, for the headless test harness)
export const LOGIN_WALL_DIR = GLib.getenv('MAC_LOGIN_WALL_DIR') || '/var/lib/orchard-wallpaper';
export const LOGIN_WALL_FILE = `${LOGIN_WALL_DIR}/background`;

const INFO = 'standard::size,time::modified';

export class LoginWallpaper {
    enable() {
        this._background = new Gio.Settings({schema_id: 'org.gnome.desktop.background'});
        this._interface = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
        this._background.connectObject(
            'changed::picture-uri', () => this._queue(),
            'changed::picture-uri-dark', () => this._queue(), this);
        this._interface.connectObject('changed::color-scheme', () => this._queue(), this);
        this._queue();
    }

    // Settings arrive in bursts (both URIs change together): copy once, a little later
    _queue() {
        if (this._pending)
            return;
        this._pending = GLib.timeout_add(GLib.PRIORITY_LOW, 1500, () => {
            this._pending = 0;
            this._sync();
            return GLib.SOURCE_REMOVE;
        });
    }

    _source() {
        const dark = this._interface.get_string('color-scheme') === 'prefer-dark';
        const uri = this._background.get_string(dark ? 'picture-uri-dark' : 'picture-uri') ||
            this._background.get_string('picture-uri');
        if (!uri)
            return null;
        const file = uri.includes('://') ? Gio.File.new_for_uri(uri) : Gio.File.new_for_path(uri);
        return file.get_path() ? file : null;
    }

    _sync() {
        try {
            if (!GLib.file_test(LOGIN_WALL_DIR, GLib.FileTest.IS_DIR))
                return;
            const source = this._source();
            if (!source || !source.query_exists(null))
                return;
            const dest = Gio.File.new_for_path(LOGIN_WALL_FILE);
            const from = source.query_info(INFO, Gio.FileQueryInfoFlags.NONE, null);
            if (dest.query_exists(null)) {
                const to = dest.query_info(INFO, Gio.FileQueryInfoFlags.NONE, null);
                if (to.get_size() === from.get_size() &&
                    to.get_attribute_uint64('time::modified') >= from.get_attribute_uint64('time::modified'))
                    return;                         // already the same picture
            }
            // Written next to the target and renamed, so the login screen
            // never sees half a file
            const temp = Gio.File.new_for_path(`${LOGIN_WALL_FILE}.new`);
            source.copy_async(temp, Gio.FileCopyFlags.OVERWRITE, GLib.PRIORITY_LOW, null, null, (file, result) => {
                try {
                    file.copy_finish(result);
                    temp.set_attribute_uint32('unix::mode', 0o644, Gio.FileQueryInfoFlags.NONE, null);
                    temp.move(dest, Gio.FileCopyFlags.OVERWRITE, null, null);
                } catch (e) {
                    console.warn(`golden-gate: login wallpaper not updated: ${e.message}`);
                }
            });
        } catch (e) {
            console.warn(`golden-gate: login wallpaper not updated: ${e.message}`);
        }
    }

    disable() {
        if (this._pending)
            GLib.source_remove(this._pending);
        this._pending = 0;
        this._background?.disconnectObject(this);
        this._interface?.disconnectObject(this);
        this._background = null;
        this._interface = null;
    }
}
