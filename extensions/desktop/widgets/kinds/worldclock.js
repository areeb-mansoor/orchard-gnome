// SPDX-FileCopyrightText: 2026 DeskWidgets contributors
// SPDX-FileCopyrightText: 2026 Orchard contributors
// SPDX-License-Identifier: GPL-3.0-or-later AND MIT

// World Clock. small: up to three cities as a list; medium: up to four dials in a row;
// large: four bigger ones. A dial is light by day and dark by night. Drawing after
// DeskWidgets' worldclock widget (MIT).
import GLib from 'gi://GLib';
import {PAD} from '../draw.js';
import {hhmm} from '../when.js';

/// "America/New_York" -> "New York"; "America/New_York|Boston" -> "Boston"
export const zoneName = zone => zone.split('|')[1] ?? zone.split('/').pop().replaceAll('_', ' ');

function relative(there, here) {
    const day = t => Math.floor((t.to_unix() + t.get_utc_offset() / 1e6) / 86400);
    const days = day(there) - day(here);
    const name = days === 0 ? 'Today' : days > 0 ? 'Tomorrow' : 'Yesterday';
    const hours = (there.get_utc_offset() - here.get_utc_offset()) / 3.6e9;
    if (!hours)
        return name;
    const size = Math.abs(hours);
    return `${name}, ${hours > 0 ? '+' : '−'}${Number.isInteger(size) ? size : size.toFixed(1)}h`;
}

function miniDial(p, cx, cy, r, time) {
    const day = time.get_hour() >= 6 && time.get_hour() < 18;
    const ink = day ? [0.1, 0.1, 0.12, 1] : [0.96, 0.96, 0.97, 1];
    p.circle(cx, cy, r);
    p.set(day ? [1, 1, 1, 0.88] : [0, 0, 0, 0.42]);
    p.cr.fill();
    for (let i = 0; i < 12; i++) {
        const a = i * Math.PI / 6, main = i % 3 === 0;
        p.set(ink, main ? 0.8 : 0.4);
        p.line(cx + Math.sin(a) * r * 0.9, cy - Math.cos(a) * r * 0.9,
            cx + Math.sin(a) * r * 0.8, cy - Math.cos(a) * r * 0.8, main ? 1.6 : 1);
    }
    const minute = time.get_minute(), hour = time.get_hour() % 12 + minute / 60;
    p.set(ink);
    for (const [a, length, width] of [[hour * Math.PI / 6, r * 0.5, r * 0.09], [minute * Math.PI / 30, r * 0.76, r * 0.06]])
        p.line(cx, cy, cx + Math.sin(a) * length, cy - Math.cos(a) * length, width);
    p.circle(cx, cy, r * 0.08);
    p.cr.fill();
}

export class WorldClock {
    static id = 'worldclock';
    static title = 'World Clock';
    static about = 'The time in other cities.';
    static icon = 'globe';
    static sizes = ['small', 'medium', 'large'];
    static opens = ['org.gnome.clocks.desktop'];
    static options = [
        {key: 'zones', type: 'zones', label: 'Cities', most: 4,
            default: ['Europe/London', 'America/New_York', 'Asia/Tokyo', 'Australia/Sydney']},
    ];

    interval = 60;

    constructor(host) {
        this._host = host;
        this._zones = host.options.zones.slice(0, 4)
            .map(id => ({name: zoneName(id), zone: GLib.TimeZone.new_identifier(id.split('|')[0])})).filter(z => z.zone);
    }

    draw(p, w, h) {
        const {now, size} = this._host;
        const zones = this._zones.map(z => {
            const time = now.to_timezone(z.zone);
            return {name: z.name, time, relative: relative(time, now)};
        });
        if (!zones.length) {
            p.header(w, 'globe', 'World Clock');
            p.set(p.C.text2);
            p.font('regular', 11.5).text('No cities chosen', PAD, 62);
            return;
        }
        if (size === 'small') {
            p.header(w, 'globe', 'World Clock');
            zones.slice(0, 3).forEach((z, i) => {
                const y = 60 + i * 36;
                p.set(p.C.text);
                const room = w - 2 * PAD - p.font('light', 22).width(hhmm(z.time)) - 6;
                p.text(hhmm(z.time), w - PAD, y + 8, 'r');
                p.font('semibold', 12.5).text(p.fit(z.name, room), PAD, y);
                p.set(p.C.text3);
                p.font('regular', 10).text(p.fit(z.relative, room), PAD, y + 15);
            });
            return;
        }
        const large = size === 'large';
        const columns = large ? 2 : zones.length;
        const cw = (w - 2 * PAD) / columns, ch = (h - 2 * PAD) / 2;
        zones.forEach((z, i) => {
            const cx = PAD + cw * (i % columns + 0.5);
            const top = large ? PAD + ch * Math.floor(i / 2) : 0;
            miniDial(p, cx, top + (large ? 56 : 66), large ? 46 : 32, z.time);
            const y = top + (large ? 124 : 123);
            p.set(p.C.text);
            p.font('semibold', large ? 14 : 12.5).text(p.fit(z.name, cw - 4), cx, y, 'c');
            p.set(p.C.text3);
            p.font('regular', large ? 11 : 10).text(p.fit(z.relative, cw - 2), cx, y + (large ? 17 : 16), 'c');
            p.set(p.C.text2);
            p.font('medium', large ? 12.5 : 11).text(hhmm(z.time), cx, y + (large ? 35 : 32), 'c');
        });
    }
}
