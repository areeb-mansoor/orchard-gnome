// SPDX-FileCopyrightText: 2026 Orchard contributors
// SPDX-License-Identifier: GPL-3.0-or-later

// Reading small files without holding up the desktop
import Gio from 'gi://Gio';

/// The file's text, or null if it cannot be read
export function readText(path) {
    return new Promise(resolve => {
        Gio.File.new_for_path(path).load_contents_async(null, (file, result) => {
            try {
                resolve(new TextDecoder().decode(file.load_contents_finish(result)[1]));
            } catch {
                resolve(null);
            }
        });
    });
}

/// Names in a folder, or [] if there is none
export function listFolder(path) {
    return new Promise(resolve => {
        Gio.File.new_for_path(path).enumerate_children_async('standard::name', Gio.FileQueryInfoFlags.NONE, 0, null, (dir, result) => {
            try {
                const entries = dir.enumerate_children_finish(result);
                entries.next_files_async(500, 0, null, (e, res) => {
                    let names = [];
                    try {
                        names = e.next_files_finish(res).map(info => info.get_name());
                    } catch {
                        // gone while we looked
                    }
                    e.close_async(0, null, null);
                    resolve(names);
                });
            } catch {
                resolve([]);
            }
        });
    });
}

/// {used, size} in bytes of the file system a path is on, or null
export function diskSpace(path) {
    return new Promise(resolve => {
        Gio.File.new_for_path(path).query_filesystem_info_async('filesystem::size,filesystem::free,filesystem::used', 0, null, (f, result) => {
            try {
                const info = f.query_filesystem_info_finish(result);
                const size = info.get_attribute_uint64('filesystem::size');
                resolve({size, used: info.get_attribute_uint64('filesystem::used') || size - info.get_attribute_uint64('filesystem::free')});
            } catch {
                resolve(null);
            }
        });
    });
}
