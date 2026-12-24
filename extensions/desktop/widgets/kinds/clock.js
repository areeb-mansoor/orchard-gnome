// SPDX-FileCopyrightText: 2026 DeskWidgets contributors
// SPDX-FileCopyrightText: 2026 Orchard contributors
// SPDX-License-Identifier: GPL-3.0-or-later AND MIT

// Clock: a dial; medium adds the time in figures and the date. Drawing after
// DeskWidgets' clock widget (MIT).
import {PAD} from '../draw.js';
import {hhmm, monthDay, weekday} from '../when.js';

const direction = turns => [Math.sin(turns * 2 * Math.PI), -Math.cos(turns * 2 * Math.PI)];

function hand(p, cx, cy, turns, back, length, width) {
    const [dx, dy] = direction(turns);
    p.line(cx - dx * back, cy - dy * back, cx + dx * length, cy + dy * length, width);
}

export function dial(p, cx, cy, r, now, {seconds, numbers}) {
    for (let i = 0; i < 60; i++) {
        const [dx, dy] = direction(i / 60), hour = i % 5 === 0;
        const inner = r - (hour ? 7.5 : 4.5), outer = r - 3.5;
        p.set(p.C.text, hour ? 0.8 : 0.4);
        p.line(cx + dx * inner, cy + dy * inner, cx + dx * outer, cy + dy * outer, hour ? 2 : 1);
    }
    if (numbers) {
        p.font('semibold', r * 0.17);
        p.set(p.C.text);
        for (let h = 1; h <= 12; h++) {
            const [dx, dy] = direction(h / 12);
            p.text(String(h), cx + dx * r * 0.73, cy + dy * r * 0.73 + r * 0.06, 'c');
        }
    }
    const s = now.get_second(), m = now.get_minute() + (seconds ? s / 60 : 0), h = now.get_hour() % 12 + m / 60;
    for (const shadow of [true, false]) {
        p.cr.save();
        if (shadow)
            p.cr.translate(0.8, 1.8);
        p.set(shadow ? [0, 0, 0, 0.4] : [1, 1, 1, 0.95]);
        hand(p, cx, cy, h / 12, 6, r * 0.5, 5.5);
        hand(p, cx, cy, m / 60, 6, r * 0.8, 3.5);
        if (seconds)
            hand(p, cx, cy, s / 60, 14, r * 0.9, 1.5);
        p.cr.restore();
    }
    p.circle(cx, cy, 4.5);
    p.set([1, 1, 1, 1]);
    p.cr.fill();
    p.circle(cx, cy, 1.6);
    p.set([0.08, 0.08, 0.1, 1]);
    p.cr.fill();
}

export class Clock {
    static id = 'clock';
    static title = 'Clock';
    static about = 'The time on a dial. The medium size adds the date.';
    static icon = 'clock';
    static sizes = ['small', 'medium', 'large'];
    static opens = ['org.gnome.clocks.desktop'];
    static options = [
        {key: 'seconds', type: 'switch', label: 'Second hand', default: true},
        {key: 'numbers', type: 'switch', label: 'Numbers', default: true},
    ];

    constructor(host) {
        this._host = host;
    }

    get interval() {
        return this._host.options.seconds ? 1 : 60;
    }

    draw(p, w, h) {
        const {options, size, now} = this._host;
        const r = Math.min(w, h) / 2;
        // the large dial is the small one, twice as big
        const scale = size === 'large' ? h / 170 : 1;
        p.cr.save();
        p.cr.scale(scale, scale);
        dial(p, r / scale, r / scale, r / scale - 10, now, options);
        p.cr.restore();
        if (size !== 'medium')
            return;
        const x = h + 6;
        p.set(p.C.accent);
        p.font('bold', 12).spaced(weekday(now).toLocaleUpperCase(), x, 52, 0.8);
        p.set(p.C.text);
        p.font('light', 46).text(hhmm(now), x - 2, 104);
        p.set(p.C.text2);
        p.font('medium', 13).text(p.fit(`${monthDay(now)}, ${now.get_year()}`, w - PAD - x), x, 128);
    }
}
