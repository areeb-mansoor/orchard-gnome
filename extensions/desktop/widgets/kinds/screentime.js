// SPDX-FileCopyrightText: 2026 Orchard contributors
// SPDX-License-Identifier: GPL-3.0-or-later

// Screen Time: how long the computer was in use today and in the last week, from GNOME's
// own record (Settings, Wellbeing). GNOME does not record it per app.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {PAD} from '../draw.js';
import {readText} from '../read.js';
import {weekdayShort} from '../when.js';
import {midnight} from './month.js';

const SCHEMA = 'org.gnome.desktop.screen-time-limits';
const ACTIVE = 1;

/// Seconds in use per day. record: GNOME's list of changes; days: the midnights that start
/// each day, and one more at the end.
export function perDay(record, days, now) {
    const out = new Array(days.length - 1).fill(0);
    record.forEach((change, i) => {
        if (change.newState !== ACTIVE)
            return;
        const from = change.wallTimeSecs, to = Math.min(record[i + 1]?.wallTimeSecs ?? now, now);
        for (let d = 0; d < out.length; d++)
            out[d] += Math.max(0, Math.min(to, days[d + 1]) - Math.max(from, days[d]));
    });
    return out;
}

const short = seconds => {
    const m = Math.floor(seconds / 60);
    return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`;
};

export class ScreenTime {
    static id = 'screentime';
    static title = 'Screen Time';
    static about = 'How long you used the computer today and this week.';
    static icon = 'hourglass';
    static sizes = ['small', 'medium'];
    static opens = ['org.gnome.Settings.desktop'];
    static options = [];

    interval = 60;

    constructor(host) {
        this._host = host;
    }

    async update() {
        const now = this._host.now, today = midnight(now);
        this._days = [6, 5, 4, 3, 2, 1, 0].map(d => today.add_days(-d));
        if (this._host.demo) {
            this._used = [4.2, 6.1, 5.4, 7.3, 3.1, 2.2, 4.6].map(h => h * 3600);
            return;
        }
        const known = Gio.SettingsSchemaSource.get_default().lookup(SCHEMA, true);
        this._on = !!known && new Gio.Settings({settings_schema: known}).get_boolean('history-enabled');
        const text = this._on ? await readText(`${GLib.get_user_data_dir()}/gnome-shell/session-active-history.json`) : null;
        let record = [];
        try {
            record = JSON.parse(text ?? '[]');
        } catch {
            // being written; the next minute will do
            return;
        }
        this._used = this._on ? perDay(record, [...this._days, today.add_days(1)].map(d => d.to_unix()), now.to_unix()) : null;
    }

    draw(p, w, h) {
        const medium = this._host.size === 'medium';
        p.header(w, 'hourglass', 'Screen Time');
        if (!this._used) {
            if (this._on === false) {
                p.set(p.C.text2);
                p.font('regular', 11.5);
                p.wrap('Turn on Screen Time in Settings, under Wellbeing.', w - 2 * PAD, 5).forEach((line, i) => p.text(line, PAD, 58 + i * 16));
            }
            return;
        }
        const today = this._used.at(-1), counted = this._used.filter(s => s > 0);
        p.set(p.C.text);
        p.font('semibold', medium ? 26 : 22).text(short(today), PAD, 66);
        p.set(p.C.text2);
        p.font('regular', 11).text('Today', PAD, 82);
        if (medium && counted.length) {
            p.font('semibold', 13).text(short(counted.reduce((a, b) => a + b, 0) / counted.length), PAD, 128);
            p.font('regular', 11).text('Daily average', PAD, 144);
        }
        const x = medium ? 136 : PAD, y0 = medium ? 48 : 94, y1 = h - 28, cw = (w - PAD - x) / 7, most = Math.max(3600, ...this._used);
        this._used.forEach((seconds, i) => {
            const bw = Math.min(cw * 0.62, 18), high = Math.max(2, (y1 - y0) * seconds / most), bx = x + cw * (i + 0.5);
            p.roundRect(bx - bw / 2, y1 - high, bw, high, Math.min(4, bw / 3));
            p.set(p.C.accent, i === 6 ? 0.95 : 0.4);
            p.cr.fill();
            p.set(i === 6 ? p.C.text : p.C.text3);
            const name = weekdayShort(this._days[i]);
            p.font(i === 6 ? 'semibold' : 'regular', 10).text(medium ? name : [...name][0], bx, h - 14, 'c');
        });
    }
}
