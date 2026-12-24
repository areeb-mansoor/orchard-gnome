// SPDX-FileCopyrightText: 2026 Orchard contributors
// SPDX-License-Identifier: GPL-3.0-or-later

// Photos, covers and app icons as Cairo surfaces. They are read and scaled in the
// background; get() gives null until a picture is there.
import Cairo from 'cairo';
import GdkPixbuf from 'gi://GdkPixbuf';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const {Pixbuf} = GdkPixbuf;
const KEEP = 40;

const later = (start, finish) => new Promise((resolve, reject) => {
    start((source, result) => {
        try {
            resolve(finish(source, result));
        } catch (e) {
            reject(e);
        }
    });
});

/// Cairo in GJS can only take a picture from a PNG file
export function toSurface(pixbuf) {
    const path = GLib.build_filenamev([GLib.get_user_runtime_dir(), `orchard-${GLib.uuid_string_random()}.png`]);
    try {
        pixbuf.savev(path, 'png', ['compression'], ['1']);
        return Cairo.ImageSurface.createFromPNG(path);
    } finally {
        GLib.unlink(path);
    }
}

let soup = null;
async function openStream(uri) {
    if (/^https?:/.test(uri)) {
        const {default: Soup} = await import('gi://Soup?version=3.0');
        soup ??= new Soup.Session({timeout: 10});
        const message = Soup.Message.new('GET', uri);
        const bytes = await later(done => soup.send_and_read_async(message, GLib.PRIORITY_DEFAULT, null, done), (s, r) => s.send_and_read_finish(r));
        if (message.get_status() !== Soup.Status.OK)
            throw new Error(`status ${message.get_status()}`);
        return Gio.MemoryInputStream.new_from_bytes(bytes);
    }
    const file = uri.startsWith('/') ? Gio.File.new_for_path(uri) : Gio.File.new_for_uri(uri);
    return later(done => file.read_async(GLib.PRIORITY_DEFAULT, null, done), (f, r) => f.read_finish(r));
}

/// The picture, no larger than needed: its long side is `side` pixels
async function load(uri, side) {
    const stream = await openStream(uri);
    const pixbuf = await later(done => Pixbuf.new_from_stream_at_scale_async(stream, side, side, true, null, done), (_s, r) => Pixbuf.new_from_stream_finish(r));
    stream.close_async(GLib.PRIORITY_LOW, null, null);
    return toSurface(pixbuf.apply_embedded_orientation() ?? pixbuf);
}

export class Pictures {
    constructor() {
        this._all = new Map();
    }

    /// changed() is called once, when the picture has arrived
    get(uri, side, changed) {
        const key = `${side}|${uri}`;
        const known = this._all.get(key);
        if (known) {
            if (!known.done)
                known.waiting.push(changed);
            return known.surface;
        }
        const entry = {surface: null, done: false, waiting: [changed]};
        this._all.set(key, entry);
        if (this._all.size > KEEP)
            this._all.delete(this._all.keys().next().value);
        load(uri, side).then(surface => (entry.surface = surface), e => console.debug(`orchard: ${uri}: ${e.message}`))
            .then(() => {
                entry.done = true;
                entry.waiting.forEach(f => f());
                entry.waiting = [];
            });
        return null;
    }
}
