// SPDX-FileCopyrightText: 2026 Orchard contributors
// SPDX-License-Identifier: GPL-3.0-or-later

// What is playing, from any player that follows MPRIS (the standard way on Linux).
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const PREFIX = 'org.mpris.MediaPlayer2', PATH = '/org/mpris/MediaPlayer2', PLAYER = `${PREFIX}.Player`;
const SETTLE_MS = 150;      // a new track comes as several changes

const call = (name, path, iface, method, args = null) => new Promise((resolve, reject) => {
    Gio.DBus.session.call(name, path, iface, method, args, null, Gio.DBusCallFlags.NO_AUTO_START, 2000, null, (bus, result) => {
        try {
            resolve(bus.call_finish(result).recursiveUnpack());
        } catch (e) {
            reject(e);
        }
    });
});

export class Music {
    constructor() {
        /// {name, playing, title, artist, art, next, previous, desktop} or null
        this.track = null;
        this._listeners = new Set();
        const on = (iface, signal, path, arg, flags) => Gio.DBus.session.signal_subscribe(null, iface, signal, path, arg, flags, () => this._soon());
        this._signals = [
            on('org.freedesktop.DBus', 'NameOwnerChanged', '/org/freedesktop/DBus', PREFIX, Gio.DBusSignalFlags.MATCH_ARG0_NAMESPACE),
            on('org.freedesktop.DBus.Properties', 'PropertiesChanged', PATH, PLAYER, Gio.DBusSignalFlags.NONE),
        ];
        this._soon();
    }

    listen(changed) {
        this._listeners.add(changed);
        return () => this._listeners.delete(changed);
    }

    _soon() {
        this._soonId ||= GLib.timeout_add(GLib.PRIORITY_DEFAULT, SETTLE_MS, () => {
            this._soonId = 0;
            this._read().catch(e => console.debug(`orchard: players: ${e.message}`));
            return GLib.SOURCE_REMOVE;
        });
    }

    async _read() {
        const [names] = await call('org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus', 'ListNames');
        const all = await Promise.all(names.filter(n => n.startsWith(`${PREFIX}.`)).map(name => this._player(name)));
        const players = all.filter(p => p?.title);
        // the one that plays; otherwise the one that was shown last
        const track = players.find(p => p.playing) ?? players.find(p => p.name === this.track?.name) ?? players[0] ?? null;
        if (this._gone || JSON.stringify(track) === JSON.stringify(this.track))
            return;
        this.track = track;
        this._listeners.forEach(changed => changed());
    }

    async _player(name) {
        const all = iface => call(name, PATH, 'org.freedesktop.DBus.Properties', 'GetAll', new GLib.Variant('(s)', [iface]));
        try {
            const [[p], [app]] = await Promise.all([all(PLAYER), all(PREFIX)]);
            const meta = p.Metadata ?? {}, text = v => (typeof v === 'string' ? v : '');
            return {
                name, playing: p.PlaybackStatus === 'Playing', title: text(meta['xesam:title']),
                artist: Array.isArray(meta['xesam:artist']) ? meta['xesam:artist'].filter(a => a).join(', ') : text(meta['xesam:artist']),
                art: text(meta['mpris:artUrl']), next: !!p.CanGoNext, previous: !!p.CanGoPrevious,
                desktop: app.DesktopEntry ? `${app.DesktopEntry}.desktop` : null,
            };
        } catch {
            return null;        // it quit meanwhile
        }
    }

    /// 'PlayPause', 'Next' or 'Previous'
    send(command) {
        if (this.track)
            call(this.track.name, PATH, PLAYER, command).catch(e => console.debug(`orchard: ${command}: ${e.message}`));
    }

    destroy() {
        this._gone = true;
        this._signals.forEach(id => Gio.DBus.session.signal_unsubscribe(id));
        if (this._soonId)
            GLib.source_remove(this._soonId);
        this._soonId = 0;
        this._listeners.clear();
    }
}
