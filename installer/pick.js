// SPDX-FileCopyrightText: 2026 Orchard contributors
// SPDX-License-Identifier: GPL-3.0-or-later

// "orchard wallpaper" without names: two file windows, for light and for dark mode.
// Prints the chosen paths as JSON; an empty list if the first window was cancelled.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk?version=4.0';

const loop = new GLib.MainLoop(null, false);
const chosen = [];
let failed = 0;

function pick(title, folder) {
    const images = new Gtk.FileFilter({name: 'Pictures'});
    images.add_mime_type('image/*');
    const filters = new Gio.ListStore({item_type: Gtk.FileFilter});
    filters.append(images);
    const dialog = new Gtk.FileDialog({title, filters, modal: false, accept_label: 'Choose'});
    if (folder)
        dialog.set_initial_folder(folder);
    return new Promise((resolve, reject) => {
        dialog.open(null, null, (d, res) => {
            try {
                resolve(d.open_finish(res));
            } catch (e) {
                e.matches?.(Gtk.DialogError, Gtk.DialogError.DISMISSED) ||
                e.matches?.(Gtk.DialogError, Gtk.DialogError.CANCELLED) ? resolve(null) : reject(e);
            }
        });
    });
}

async function run() {
    const downloads = GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_DOWNLOAD) ?? GLib.get_home_dir();
    const light = await pick('Wallpaper for light mode', Gio.File.new_for_path(downloads));
    if (!light)
        return;
    chosen.push(light.get_path());
    const dark = await pick('Wallpaper for dark mode (Cancel: the same one)', light.get_parent());
    if (dark)
        chosen.push(dark.get_path());
}

if (Gtk.init_check()) {
    run().catch(e => {
        printerr(e.message);
        failed = 1;
    }).finally(() => loop.quit());
    loop.run();
} else {
    printerr('no desktop to open a window on');
    failed = 1;
}
if (failed)
    imports.system.exit(failed);
print(JSON.stringify(chosen));
