// SPDX-FileCopyrightText: 2026 Orchard contributors
// SPDX-License-Identifier: GPL-3.0-or-later

// Music: what is playing, with its buttons.
import {PAD} from '../draw.js';

export class NowPlaying {
    static id = 'music';
    static title = 'Music';
    static about = 'What is playing, from any player.';
    static icon = 'music';
    static sizes = ['small', 'medium'];
    static opens = ['spotify.desktop', 'com.spotify.Client.desktop', 'org.gnome.Rhythmbox3.desktop', 'org.gnome.Decibels.desktop'];
    static options = [];

    interval = 0;

    constructor(host) {
        this._host = host;
        if (!host.demo)
            this._stop = host.music.listen(() => host.redraw());
    }

    open() {
        const app = this._host.music.track?.desktop;
        return !!app && this._host.openApp(app);
    }

    draw(p, w, h) {
        const {demo, size} = this._host, small = size === 'small';
        const track = demo ? {title: 'Morning Light', artist: 'The Orchard Trio', playing: true, next: true, previous: true} : this._host.music.track;
        const side = small ? 62 : h - 2 * PAD;
        this._cover(p, track, side, demo);
        const x = small ? PAD : PAD + side + 16, room = w - PAD - x;
        if (!track) {
            p.set(p.C.text2);
            p.font('semibold', 13).text(p.fit('Not Playing', room), x, small ? 104 : h / 2 + 5);
            return;
        }
        p.set(p.C.text);
        p.font('semibold', small ? 13 : 15).text(p.fit(track.title, room), x, small ? 98 : 48);
        p.set(p.C.text2);
        p.font('regular', small ? 11.5 : 13).text(p.fit(track.artist, room), x, small ? 114 : 68);
        const y = small ? 137 : 114, step = small ? 0 : 52, cx = small ? PAD + 9 : x + room / 2;
        const button = (icon, size_, bx, command, on = true) => {
            p.set(p.C.accent, on ? 0.92 : 0.3);
            p.iconMiddle(icon, size_, bx, y);
            if (on && !demo)
                this._host.spot(bx - 20, y - 18, 40, 36, () => this._host.music.send(command));
        };
        button(track.playing ? 'pause' : 'play', small ? 26 : 34, cx, 'PlayPause');
        if (!small) {
            button('previous', 28, cx - step, 'Previous', track.previous);
            button('next', 28, cx + step, 'Next', track.next);
        }
    }

    _cover(p, track, side, demo) {
        const picture = track?.art && !demo ? this._host.picture(track.art, side * 2) : null;
        if (picture) {
            p.picture(picture, PAD, PAD, side, side, 9);
            return;
        }
        p.roundRect(PAD, PAD, side, side, 9);
        if (demo)
            p.gradient(PAD, PAD + side, [0.98, 0.62, 0.42, 1], [0.72, 0.28, 0.52, 1]);
        else
            p.set(p.ink(0.12));
        p.cr.fill();
        p.set(p.ink(demo ? 0.9 : 0.45));
        p.iconMiddle('music', side * 0.5, PAD + side / 2, PAD + side / 2);
    }

    destroy() {
        this._stop?.();
    }
}
