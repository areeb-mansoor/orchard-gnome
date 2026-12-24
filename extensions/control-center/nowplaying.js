// SPDX-FileCopyrightText: 2026 Orchard contributors
// SPDX-License-Identifier: GPL-3.0-or-later

// Now Playing module for the Control Center (macOS Tahoe style).
//
// Small tile: album art, title/artist, previous / play-pause / next.
// Clicking the tile opens a detail card with big art, a scrubber you can drag,
// and 15-second back/forward buttons.
//
// Each player is GNOME's own MPRIS reader (MprisPlayer from ui/mpris.js) for
// title, artist, art and play/pause/next/previous. It has no seeking, so each
// player also gets a small proxy of ours for Seek, SetPosition, CanSeek, the
// track length and the Seeked signal. Discovery is ours too: GNOME's
// MprisSource can't unsubscribe from D-Bus, which would leak on disable.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Pango from 'gi://Pango';
import Soup from 'gi://Soup?version=3.0';
import St from 'gi://St';

import {QuickSettingsItem} from 'resource:///org/gnome/shell/ui/quickSettings.js';
import {MprisPlayer} from 'resource:///org/gnome/shell/ui/mpris.js';
import {Slider} from 'resource:///org/gnome/shell/ui/slider.js';

const MPRIS_PATH = '/org/mpris/MediaPlayer2';
const MPRIS_PREFIX = 'org.mpris.MediaPlayer2.';
const PLAYER_IFACE_NAME = 'org.mpris.MediaPlayer2.Player';
const PLAYER_IFACE = `<node>
  <interface name="${PLAYER_IFACE_NAME}">
    <method name="Seek"><arg direction="in" type="x" name="Offset"/></method>
    <method name="Pause"/>
    <method name="SetPosition">
      <arg direction="in" type="o" name="TrackId"/>
      <arg direction="in" type="x" name="Position"/>
    </method>
    <property name="CanSeek" type="b" access="read"/>
    <property name="Metadata" type="a{sv}" access="read"/>
    <property name="PlaybackStatus" type="s" access="read"/>
    <signal name="Seeked"><arg type="x" name="Position"/></signal>
  </interface>
</node>`;
const SeekProxy = Gio.DBusProxy.makeProxyWrapper(PLAYER_IFACE);

const SKIP_US = 15 * 1000000;
const POLL_MS = 1000;
const ART_CACHE_MAX = 30;

// ---------- Album art ----------
// Art is copied/downloaded into our cache under a name that changes with the
// image, so St's texture cache never shows a stale cover for a reused path.
const artDir = GLib.build_filenamev([GLib.get_user_cache_dir(), 'mac-control-center', 'art']);
let soup = null;

function pruneArtCache() {
    try {
        const dir = Gio.File.new_for_path(artDir);
        const en = dir.enumerate_children('standard::name,time::modified', Gio.FileQueryInfoFlags.NONE, null);
        const files = [];
        let info;
        while ((info = en.next_file(null)))
            files.push([info.get_modification_date_time()?.to_unix() ?? 0, info.get_name()]);
        en.close(null);
        files.sort((a, b) => b[0] - a[0]);
        for (const [, name] of files.slice(ART_CACHE_MAX))
            dir.get_child(name).delete(null);
    } catch (e) {
        // the cache is best effort
    }
}

function artTarget(key) {
    GLib.mkdir_with_parents(artDir, 0o700);
    const name = GLib.compute_checksum_for_string(GLib.ChecksumType.MD5, key, -1);
    return Gio.File.new_for_path(GLib.build_filenamev([artDir, `${name}.img`]));
}

// Explicit callback wrappers: not every async Gio/Soup call is promisified in
// the shell, and the ones that are can change between releases
function asyncCall(start) {
    return new Promise((resolve, reject) => {
        start((obj, res, finish) => {
            try {
                resolve(finish(res));
            } catch (e) {
                reject(e);
            }
        });
    });
}

const queryInfo = (file, attrs) => asyncCall(done =>
    file.query_info_async(attrs, Gio.FileQueryInfoFlags.NONE, GLib.PRIORITY_DEFAULT, null,
        (f, res) => done(f, res, r => f.query_info_finish(r))));

const loadBytes = file => asyncCall(done =>
    file.load_contents_async(null,
        (f, res) => done(f, res, r => new GLib.Bytes(f.load_contents_finish(r)[1]))));

const writeBytes = (file, bytes) => asyncCall(done =>
    file.replace_contents_bytes_async(bytes, null, false, Gio.FileCreateFlags.NONE, null,
        (f, res) => done(f, res, r => f.replace_contents_finish(r))));

const httpGet = (session, msg) => asyncCall(done =>
    session.send_and_read_async(msg, GLib.PRIORITY_DEFAULT, null,
        (s, res) => done(s, res, r => s.send_and_read_finish(r))));

// Resolves to a local path for the cover, or null
async function localArt(uri) {
    if (!uri)
        return null;
    try {
        if (uri.startsWith('file://')) {
            const src = Gio.File.new_for_uri(uri);
            const info = await queryInfo(src, 'time::modified,standard::size');
            const key = `${uri}|${info.get_modification_date_time()?.to_unix()}|${info.get_size()}`;
            const dst = artTarget(key);
            if (!dst.query_exists(null)) {
                await writeBytes(dst, await loadBytes(src));
                pruneArtCache();
            }
            return dst.get_path();
        }
        if (uri.startsWith('http://') || uri.startsWith('https://')) {
            const dst = artTarget(uri);
            if (!dst.query_exists(null)) {
                soup ??= new Soup.Session({timeout: 10});
                const msg = Soup.Message.new('GET', uri);
                const bytes = await httpGet(soup, msg);
                if (msg.get_status() !== Soup.Status.OK)
                    return null;
                await writeBytes(dst, bytes);
                pruneArtCache();
            }
            return dst.get_path();
        }
    } catch (e) {
        if (!e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
            console.warn(`mac-control-center: no album art for ${uri}: ${e.message}`);
    }
    return null;
}

// ---------- Seeking side of one player ----------
class SeekState {
    constructor(busName, onChange) {
        this.busName = busName;
        this.onChange = onChange;
        this.position = 0;            // µs, last known
        this.positionTime = 0;        // monotonic µs when position was read
        this.proxy = new SeekProxy(Gio.DBus.session, busName, MPRIS_PATH, (proxy, error) => {
            if (error || !this.proxy)
                return;
            proxy.connectObject('g-properties-changed', () => this.onChange(), this);
            this.seekedId = proxy.connectSignal('Seeked', (_p, _s, [pos]) => {
                this._setPosition(pos);
                this.onChange();
            });
            this.onChange();
        });
    }

    _meta(key) {
        return this.proxy?.Metadata?.[key]?.deepUnpack?.();
    }

    get canSeek() {
        return !!this.proxy?.CanSeek && this.length > 0;
    }

    get length() {
        const l = Number(this._meta('mpris:length') ?? 0);
        return Number.isFinite(l) && l > 0 ? l : 0;
    }

    get trackId() {
        const id = this._meta('mpris:trackid');
        return typeof id === 'string' && id.startsWith('/') ? id : null;
    }

    get playing() {
        return this.proxy?.PlaybackStatus === 'Playing';
    }

    // Position now, moved forward by the time since it was read while playing
    get estimatedPosition() {
        let p = this.position;
        if (this.playing && this.positionTime)
            p += GLib.get_monotonic_time() - this.positionTime;
        return Math.max(0, this.length ? Math.min(p, this.length) : p);
    }

    _setPosition(pos) {
        this.position = Number(pos);
        this.positionTime = GLib.get_monotonic_time();
    }

    // Position isn't signalled by MPRIS, so it has to be asked for
    refreshPosition() {
        Gio.DBus.session.call(this.busName, MPRIS_PATH,
            'org.freedesktop.DBus.Properties', 'Get',
            new GLib.Variant('(ss)', [PLAYER_IFACE_NAME, 'Position']),
            new GLib.VariantType('(v)'), Gio.DBusCallFlags.NONE, 1000, null,
            (conn, res) => {
                try {
                    const [v] = conn.call_finish(res).deepUnpack();
                    this._setPosition(v.deepUnpack());
                    this.onChange();
                } catch (e) {
                    // player gone or doesn't report a position
                }
            });
    }

    seekBy(offset) {
        this.proxy?.SeekAsync(offset).then(() => this.refreshPosition()).catch(logError);
        this._setPosition(Math.max(0, this.estimatedPosition + offset));
    }

    pause() {
        this.proxy?.PauseAsync().catch(logError);
    }

    seekTo(pos) {
        const target = Math.round(Math.max(0, Math.min(pos, this.length - 1)));
        const id = this.trackId;
        const call = id
            ? this.proxy?.SetPositionAsync(id, target)
            : this.proxy?.SeekAsync(target - this.estimatedPosition);
        call?.then(() => this.refreshPosition()).catch(logError);
        this._setPosition(target);
    }

    destroy() {
        if (this.proxy) {
            this.proxy.disconnectObject(this);
            if (this.seekedId)
                this.proxy.disconnectSignal(this.seekedId);
        }
        this.proxy = null;
    }
}

function formatTime(us) {
    const total = Math.max(0, Math.floor(us / 1000000));
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = String(total % 60).padStart(2, '0');
    return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

function mediaButton(iconName, accessibleName, extraClass = '') {
    return new St.Button({
        style_class: `mac-cc-media-btn ${extraClass}`.trim(),
        child: new St.Icon({icon_name: iconName}),
        can_focus: true,
        accessible_name: accessibleName,
        y_align: Clutter.ActorAlign.CENTER,
    });
}

// A label that never asks for more width than it is given: long titles end
// in "…" instead of widening the whole Control Center
function ellipsized(styleClass, params = {}) {
    const label = new St.Label({style_class: styleClass, x_expand: true, ...params});
    label.clutter_text.ellipsize = Pango.EllipsizeMode.END;
    label.natural_width = 0;
    return label;
}

export const NowPlayingItem = GObject.registerClass(
class NowPlayingItem extends QuickSettingsItem {
    _init() {
        super._init({
            style_class: 'mac-cc-media',
            hasMenu: true,
            can_focus: true,
            reactive: true,
            x_expand: true,
            accessible_name: 'Now Playing',
        });

        this._players = new Map();   // bus name -> {player, seek, lastActive}
        this._active = null;
        this._artGen = 0;
        this._artPath = null;
        this._pollId = 0;
        this._dragging = false;
        this._scrubTimeoutId = 0;

        this._buildTile();
        this._buildCard();

        this.connect('clicked', () => {
            if (this._active)
                this.menu.open();
        });
        this.menu.connect('open-state-changed', (_m, open) => {
            if (open) {
                this._active?.seek.refreshPosition();
                this._syncPolling();
                this._syncProgress();
            } else {
                this._stopPolling();
            }
        });

        this._watchPlayers();

        this.connect('destroy', () => this._onDestroy());
        this._sync();
    }

    // ---------- Layout ----------
    _buildTile() {
        // macOS: a square tile, artwork top left, title under it, transport at the bottom
        const box = new St.BoxLayout({style_class: 'mac-cc-media-box', x_expand: true, y_expand: true,
            orientation: Clutter.Orientation.VERTICAL});
        this.set_child(box);

        this._art = new St.Bin({
            style_class: 'mac-cc-media-art',
            x_align: Clutter.ActorAlign.START,
            child: new St.Icon({icon_name: 'audio-x-generic-symbolic', style_class: 'mac-cc-media-art-placeholder'}),
        });
        box.add_child(this._art);

        const text = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            style_class: 'mac-cc-media-text',
            x_expand: true,
            y_expand: true,
            y_align: Clutter.ActorAlign.END,
        });
        this._title = ellipsized('mac-cc-media-title');
        this._artist = ellipsized('mac-cc-media-artist');
        text.add_child(this._title);
        text.add_child(this._artist);
        box.add_child(text);

        const controls = new St.BoxLayout({style_class: 'mac-cc-media-controls', x_align: Clutter.ActorAlign.CENTER});
        this._prev = mediaButton('media-skip-backward-symbolic', 'Previous');
        this._play = mediaButton('media-playback-start-symbolic', 'Play', 'mac-cc-media-play');
        this._next = mediaButton('media-skip-forward-symbolic', 'Next');
        controls.add_child(this._prev);
        controls.add_child(this._play);
        controls.add_child(this._next);
        box.add_child(controls);

        this._wireControls(this._prev, this._play, this._next);
    }

    _buildCard() {
        const card = new St.BoxLayout({
            style_class: 'mac-cc-media-card',
            orientation: Clutter.Orientation.VERTICAL,
            x_expand: true,
        });
        this.menu.box.add_child(card);

        this._cardApp = ellipsized('mac-cc-media-app');
        card.add_child(this._cardApp);

        this._bigArt = new St.Bin({
            style_class: 'mac-cc-media-art-big',
            x_align: Clutter.ActorAlign.CENTER,
            child: new St.Icon({icon_name: 'audio-x-generic-symbolic', style_class: 'mac-cc-media-art-placeholder'}),
        });
        card.add_child(this._bigArt);

        this._cardTitle = ellipsized('mac-cc-media-card-title');
        this._cardArtist = ellipsized('mac-cc-media-card-artist');
        // Title and artist sit close together, apart from the card's spacing
        const cardText = new St.BoxLayout({
            style_class: 'mac-cc-media-card-text',
            orientation: Clutter.Orientation.VERTICAL,
            x_expand: true,
        });
        cardText.add_child(this._cardTitle);
        cardText.add_child(this._cardArtist);
        card.add_child(cardText);

        // Scrubber
        this._scrubRow = new St.BoxLayout({style_class: 'mac-cc-media-scrub', x_expand: true});
        this._elapsed = new St.Label({style_class: 'mac-cc-media-time', y_align: Clutter.ActorAlign.CENTER});
        this._remaining = new St.Label({style_class: 'mac-cc-media-time mac-cc-media-time-end', y_align: Clutter.ActorAlign.CENTER});
        this._scrubber = new Slider(0);
        this._scrubber.add_style_class_name('mac-cc-scrubber');
        this._scrubber.accessible_name = 'Playback position';
        const scrubBin = new St.Bin({
            style_class: 'mac-cc-scrub-bin',
            child: this._scrubber,
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._scrubRow.add_child(this._elapsed);
        this._scrubRow.add_child(scrubBin);
        this._scrubRow.add_child(this._remaining);
        card.add_child(this._scrubRow);

        this._scrubber.connect('drag-begin', () => {
            this._dragging = true;
        });
        this._scrubber.connect('drag-end', () => {
            this._dragging = false;
            this._seekToSlider();
        });
        this._scrubber.connect('notify::value', () => {
            if (this._settingScrubber)
                return;
            this._syncTimeLabels(this._scrubber.value * (this._active?.seek.length ?? 0));
            // Keyboard / scroll changes arrive without a drag: seek after a pause
            if (!this._dragging) {
                if (this._scrubTimeoutId)
                    GLib.source_remove(this._scrubTimeoutId);
                this._scrubTimeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 250, () => {
                    this._scrubTimeoutId = 0;
                    this._seekToSlider();
                    return GLib.SOURCE_REMOVE;
                });
            }
        });

        // Transport
        const transport = new St.BoxLayout({style_class: 'mac-cc-media-transport', x_align: Clutter.ActorAlign.CENTER});
        this._back15 = mediaButton('media-seek-backward-symbolic', 'Back 15 seconds', 'mac-cc-media-seek');
        this._cardPrev = mediaButton('media-skip-backward-symbolic', 'Previous');
        this._cardPlay = mediaButton('media-playback-start-symbolic', 'Play', 'mac-cc-media-play mac-cc-media-play-big');
        this._cardNext = mediaButton('media-skip-forward-symbolic', 'Next');
        this._fwd15 = mediaButton('media-seek-forward-symbolic', 'Forward 15 seconds', 'mac-cc-media-seek');
        for (const b of [this._back15, this._cardPrev, this._cardPlay, this._cardNext, this._fwd15])
            transport.add_child(b);
        card.add_child(transport);

        this._wireControls(this._cardPrev, this._cardPlay, this._cardNext);
        this._back15.connect('clicked', () => this._skip(-SKIP_US));
        this._fwd15.connect('clicked', () => this._skip(SKIP_US));
    }

    _wireControls(prev, play, next) {
        prev.connect('clicked', () => this._active?.player.previous());
        play.connect('clicked', () => this._active?.player.playPause());
        next.connect('clicked', () => this._active?.player.next());
    }

    // Exposed for mac-motion (knob growth on the scrubber)
    get _macScrubber() {
        return this._scrubber;
    }

    // ---------- Players ----------
    _watchPlayers() {
        const bus = Gio.DBus.session;
        this._ownerSub = bus.signal_subscribe('org.freedesktop.DBus',
            'org.freedesktop.DBus', 'NameOwnerChanged', '/org/freedesktop/DBus',
            null, Gio.DBusSignalFlags.NONE, (_c, _s, _p, _i, _sig, params) => {
                const [name, oldOwner, newOwner] = params.deepUnpack();
                if (!name.startsWith(MPRIS_PREFIX))
                    return;
                if (oldOwner)
                    this._removePlayer(name);
                if (newOwner)
                    this._addPlayer(name);
            });
        bus.call('org.freedesktop.DBus', '/org/freedesktop/DBus',
            'org.freedesktop.DBus', 'ListNames', null, new GLib.VariantType('(as)'),
            Gio.DBusCallFlags.NONE, -1, null, (conn, res) => {
                try {
                    const [names] = conn.call_finish(res).deepUnpack();
                    names.filter(n => n.startsWith(MPRIS_PREFIX)).forEach(n => this._addPlayer(n));
                } catch (e) {
                    logError(e, 'mac-control-center: could not list media players');
                }
            });
    }

    _addPlayer(busName) {
        if (!this._players || this._players.has(busName))
            return;
        const player = new MprisPlayer(busName);
        const entry = {
            player,
            seek: new SeekState(busName, () => this._sync()),
            lastActive: GLib.get_monotonic_time(),
        };
        this._players.set(busName, entry);
        player.connectObject(
            'changed', () => this._sync(),
            'notify::can-play', () => this._sync(),
            this);
        this._sync();
    }

    _removePlayer(busName) {
        const entry = this._players?.get(busName);
        if (!entry)
            return;
        entry.player.disconnectObject(this);
        if (entry.player._mprisProxy)
            entry.player._close();
        entry.seek.destroy();
        this._players.delete(busName);
        this._sync();
    }

    _pickActive() {
        const now = GLib.get_monotonic_time();
        let best = null;
        for (const entry of this._players?.values() ?? []) {
            // MprisPlayer drops its proxies when the player quits
            if (!entry.player._playerProxy || !entry.player.canPlay)
                continue;
            const playing = entry.player.status === 'Playing';
            if (playing)
                entry.lastActive = now;
            const score = (playing ? 1e15 : 0) + entry.lastActive;
            if (!best || score > best.score)
                best = {entry, score};
        }
        return best?.entry ?? null;
    }

    // ---------- State -> UI ----------
    _sync() {
        if (this._destroyed)
            return;
        const prevActive = this._active;
        this._active = this._pickActive();
        const a = this._active;

        if (!a) {
            this._title.text = 'Not Playing';
            this._artist.hide();
            for (const b of [this._prev, this._play, this._next])
                b.reactive = false;
            this._setPlayIcon(false);
            this._setArt(null);
            this.menu.close();
            this.add_style_class_name('mac-cc-media-empty');
            this._stopPolling();
            return;
        }
        this.remove_style_class_name('mac-cc-media-empty');

        const {player, seek} = a;
        const title = player.trackTitle || 'Unknown title';
        const artists = (player.trackArtists ?? []).join(', ');
        this._title.text = title;
        this._artist.text = artists;
        this._artist.visible = !!artists;
        this._cardTitle.text = title;
        this._cardArtist.text = artists;
        this._cardArtist.visible = !!artists;
        this._cardApp.text = player.app?.get_name() ?? player.source?.title ?? '';
        this._cardApp.visible = !!this._cardApp.text;

        const playing = player.status === 'Playing';
        this._setPlayIcon(playing);
        this._play.reactive = this._cardPlay.reactive = true;
        this._prev.reactive = this._cardPrev.reactive = !!player.canGoPrevious;
        this._next.reactive = this._cardNext.reactive = !!player.canGoNext;

        const canSeek = seek.canSeek;
        this._back15.reactive = this._fwd15.reactive = canSeek;
        this._scrubRow.visible = canSeek;
        this._back15.visible = this._fwd15.visible = canSeek;

        if (prevActive !== a)
            seek.refreshPosition();
        this._setArt(player.trackCoverUrl);
        this._syncPolling();
        this._syncProgress();
    }

    _setPlayIcon(playing) {
        const icon = playing ? 'media-playback-pause-symbolic' : 'media-playback-start-symbolic';
        const name = playing ? 'Pause' : 'Play';
        for (const b of [this._play, this._cardPlay]) {
            b.child.icon_name = icon;
            b.accessible_name = name;
        }
    }

    _setArt(uri) {
        if (uri === this._artUri)
            return;
        this._artUri = uri;
        const gen = ++this._artGen;
        if (!uri) {
            this._showArt(null);
            return;
        }
        localArt(uri).then(path => {
            if (gen === this._artGen && !this._destroyed)
                this._showArt(path);
        });
    }

    _showArt(path) {
        this._artPath = path;
        for (const bin of [this._art, this._bigArt]) {
            if (path) {
                bin.set_style(`background-image: url("${path}"); background-size: cover;`);
                bin.child.hide();
                bin.add_style_class_name('mac-cc-media-has-art');
            } else {
                bin.set_style(null);
                bin.child.show();
                bin.remove_style_class_name('mac-cc-media-has-art');
            }
        }
    }

    _syncTimeLabels(pos) {
        const len = this._active?.seek.length ?? 0;
        this._elapsed.text = formatTime(pos);
        this._remaining.text = `-${formatTime(len - pos)}`;
    }

    _syncProgress() {
        const seek = this._active?.seek;
        if (!seek || !seek.canSeek || this._dragging)
            return;
        const pos = seek.estimatedPosition;
        this._settingScrubber = true;
        this._scrubber.value = Math.min(1, pos / seek.length);
        this._settingScrubber = false;
        this._syncTimeLabels(pos);
    }

    _seekToSlider() {
        const seek = this._active?.seek;
        if (!seek?.canSeek)
            return;
        seek.seekTo(this._scrubber.value * seek.length);
        this._syncProgress();
    }

    // Keyboard media keys, macOS style: next/previous skip the track when the
    // player has one, otherwise jump 15s
    mediaKey(action) {
        const a = this._pickActive();
        if (!a)
            return;
        const {player, seek} = a;
        if (action === 'next' || action === 'previous') {
            const forward = action === 'next';
            if (forward ? player.canGoNext : player.canGoPrevious)
                forward ? player.next() : player.previous();
            else if (seek.canSeek)
                seek.seekBy(forward ? SKIP_US : -SKIP_US);
            if (a === this._active)
                this._syncProgress();
        }
    }

    _skip(offset) {
        const seek = this._active?.seek;
        if (!seek?.canSeek)
            return;
        seek.seekBy(offset);
        this._syncProgress();
    }

    // Only while the card is open: ask the player where it is once a second
    _syncPolling() {
        const want = this.menu.isOpen && !!this._active?.seek.canSeek;
        if (want && !this._pollId) {
            this._pollId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, POLL_MS, () => {
                const seek = this._active?.seek;
                if (seek?.playing)
                    seek.refreshPosition();
                this._syncProgress();
                return GLib.SOURCE_CONTINUE;
            });
        } else if (!want) {
            this._stopPolling();
        }
    }

    _stopPolling() {
        if (this._pollId)
            GLib.source_remove(this._pollId);
        this._pollId = 0;
    }

    _onDestroy() {
        this._destroyed = true;
        this._stopPolling();
        if (this._scrubTimeoutId)
            GLib.source_remove(this._scrubTimeoutId);
        this._scrubTimeoutId = 0;
        if (this._ownerSub)
            Gio.DBus.session.signal_unsubscribe(this._ownerSub);
        this._ownerSub = 0;
        for (const name of [...this._players.keys()])
            this._removePlayer(name);
        this._players = null;
        this._artGen++;
    }
});
