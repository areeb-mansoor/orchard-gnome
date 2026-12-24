// SPDX-FileCopyrightText: 2026 Orchard contributors
// SPDX-License-Identifier: GPL-3.0-or-later

// Which widgets are on the desktop, where, and how they are set:
// ~/.config/orchard/widgets.json. Written a moment after the last change, by replacing
// the file as a whole. A file that cannot be read is kept as widgets.json.broken.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {SIZES} from './grid.js';

const VERSION = 1;
const SAVE_DELAY_MS = 300;

const whole = v => (Number.isInteger(v) && v >= 0 && v < 1000 ? v : 0);

/// Widgets from the file's contents; whatever makes no sense is left out.
/// Throws if it is not our format at all.
export function parse(text) {
    const data = JSON.parse(text);
    if (!Array.isArray(data?.widgets))
        throw new Error('no list of widgets');
    const seen = new Set();
    return data.widgets.filter(w => w && typeof w.kind === 'string' && SIZES[w.size]).map(w => {
        let id = typeof w.id === 'string' && w.id ? w.id : w.kind;
        for (let n = 2; seen.has(id); n++)
            id = `${w.kind}-${n}`;
        seen.add(id);
        const options = w.options && typeof w.options === 'object' && !Array.isArray(w.options) ? {...w.options} : {};
        return {id, kind: w.kind, size: w.size, col: whole(w.col), row: whole(w.row), options};
    });
}

export function serialize(widgets) {
    return `${JSON.stringify({version: VERSION, widgets}, null, 2)}\n`;
}

/// A name no other widget has
export function freeId(kind, widgets) {
    const used = new Set(widgets.map(w => w.id));
    let id = kind;
    for (let n = 2; used.has(id); n++)
        id = `${kind}-${n}`;
    return id;
}

export class Store {
    constructor(path = `${GLib.get_user_config_dir()}/orchard/widgets.json`) {
        this._file = Gio.File.new_for_path(path);
        this.widgets = [];
    }

    async load() {
        let text;
        try {
            text = await new Promise((resolve, reject) => {
                this._file.load_contents_async(null, (f, res) => {
                    try {
                        resolve(new TextDecoder().decode(f.load_contents_finish(res)[1]));
                    } catch (e) {
                        reject(e);
                    }
                });
            });
        } catch (e) {
            if (!e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_FOUND)) {
                // there is a file, so saving over it would lose it
                this._readOnly = true;
                throw e;
            }
            return;
        }
        try {
            this.widgets = parse(text);
        } catch (e) {
            console.warn(`orchard: the widget layout could not be read, starting empty: ${e.message}`);
            const kept = Gio.File.new_for_path(`${this._file.get_path()}.broken`);
            this._file.move(kept, Gio.FileCopyFlags.OVERWRITE, null, null);
        }
    }

    save() {
        this._saveId ||= GLib.timeout_add(GLib.PRIORITY_DEFAULT, SAVE_DELAY_MS, () => {
            this._saveId = 0;
            this._write();
            return GLib.SOURCE_REMOVE;
        });
    }

    /// Writes what is still waiting, at once (when the extension is switched off)
    flush() {
        if (!this._saveId)
            return;
        GLib.source_remove(this._saveId);
        this._saveId = 0;
        this._write();
    }

    _write() {
        if (this._readOnly)
            return;
        try {
            GLib.mkdir_with_parents(this._file.get_parent().get_path(), 0o700);
            // small and rare; written whole, so a crash leaves the old or the new file
            this._file.replace_contents(new TextEncoder().encode(serialize(this.widgets)), null, false,
                Gio.FileCreateFlags.PRIVATE | Gio.FileCreateFlags.REPLACE_DESTINATION, null);
        } catch (e) {
            console.warn(`orchard: could not save the widget layout: ${e.message}`);
        }
    }
}
