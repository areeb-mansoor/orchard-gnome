// SPDX-FileCopyrightText: 2026 DeskWidgets contributors
// SPDX-FileCopyrightText: 2026 Orchard contributors
// SPDX-License-Identifier: GPL-3.0-or-later AND MIT

// Weather. small: now; medium: now and the next hours; large: the coming days as well.
// Drawing after DeskWidgets' weather widget (MIT).
import {PAD} from '../draw.js';
import {Forecast} from '../forecast.js';
import {hhmm, weekday} from '../when.js';

const REFRESH = 1200;       // seconds; GNOME Weather uses about the same
const RETRY = 60;
const EVERY_HOURS = 3;

const symbol = (kind, day) => (kind === 'clear' ? (day ? 'sunny' : 'night') : kind === 'partly' && !day ? 'partly_night' : kind);
const degrees = t => (t === null || t === undefined ? '–' : `${Math.round(t) || 0}°`);

function sample(now) {
    const at = h => now.add_seconds(h * 3600 - now.get_minute() * 60);
    return {
        temp: 12, feels: 8, text: 'Scattered clouds', kind: 'partly', day: true, humidity: '53%', wind: '4 m/s',
        hours: [3, 6, 9, 12, 15].map((h, i) => ({time: at(h), temp: [15, 14, 11, 9, 8][i],
            kind: ['partly', 'clear', 'clear', 'cloudy', 'rain'][i], day: i < 2})),
        days: [[7, 17, 'partly'], [6, 14, 'rain'], [8, 19, 'clear'], [9, 16, 'cloudy'], [5, 12, 'rain']]
            .map(([low, high, kind], i) => ({low, high, kind, time: at(24 * i)})),
    };
}

export class Weather {
    static id = 'weather';
    static title = 'Weather';
    static about = 'The weather now, in the next hours and the coming days.';
    static icon = 'partly';
    static sizes = ['small', 'medium', 'large'];
    static opens = ['org.gnome.Weather.desktop'];
    static needs = 'city';
    static shared = ['unit'];
    static credit = 'Weather data from MET Norway';
    static options = [
        {key: 'city', type: 'city', label: 'City', default: null},
        {key: 'unit', type: 'choice', label: 'Temperature', default: 'auto',
            choices: [['auto', 'Automatic'], ['celsius', '°C'], ['fahrenheit', '°F']]},
    ];

    interval = 60;

    constructor(host) {
        this._host = host;
        if (host.demo)
            this._data = sample(host.now);
    }

    async update() {
        const {options, demo} = this._host;
        if (demo || !options.city)
            return;
        const time = this._host.clock();
        if (!this._forecast) {
            this._forecast = new Forecast(options.city, options.unit, () => this._host.redraw());
            this._asked = time;
        } else if (time - this._asked >= (this._forecast.data && !this._forecast.failed ? REFRESH : RETRY)) {
            this._asked = time;
            this._forecast.update();
        }
    }

    destroy() {
        this._forecast?.destroy();
        this._forecast = null;
    }

    draw(p, w, h) {
        const {size, options, demo} = this._host;
        const data = this._data ?? this._forecast?.data;
        const city = options.city?.name ?? (demo ? 'Oslo' : null);
        if (!data) {
            p.header(w, 'partly', city ?? 'Weather');
            p.set(p.C.text2);
            p.font('regular', 11.5);
            const text = !city ? 'Right-click and choose Edit to pick a city.'
                : this._forecast?.failed ? 'No connection to the weather service. Trying again soon.' : 'Loading…';
            p.wrap(text, w - 2 * PAD, 4).forEach((line, i) => p.text(line, PAD, 62 + i * 16));
            return;
        }
        const today = data.days[0], range = today ? `H:${degrees(today.high)}  L:${degrees(today.low)}` : '';
        p.set(p.C.text);
        p.font('semibold', 14).text(p.fit(city, w - 2 * PAD - (size === 'small' ? 0 : 130)), PAD, 30);
        if (size === 'small') {
            p.font('light', 46).text(degrees(data.temp), PAD - 2, 86);
            p.icon(symbol(data.kind, data.day), 24, w - PAD, 82, 'r');
            p.font('semibold', 12.5);
            p.wrap(data.text, w - 2 * PAD, 2).forEach((line, i) => p.text(line, PAD, 112 + i * 16));
            p.set(p.C.text2);
            p.font('regular', 11).text(range, PAD, 152);
            return;
        }
        this._now(p, w, data, range);
        this._hours(p, w, data);
        if (size === 'large') {
            p.divider(PAD, 176, w - 2 * PAD);
            this._days(p, w, 180, h - 188, data.days.slice(0, 5));
        }
    }

    _now(p, w, data, range) {
        const right = w - PAD;
        p.set(p.C.text);
        p.font('light', 48).text(degrees(data.temp), PAD - 2, 80);
        const after = PAD + p.width(degrees(data.temp)) + 4;
        p.set(p.C.text2);
        if (data.feels !== null)
            p.font('regular', 11.5).text(`feels ${degrees(data.feels)}`, after, 80);

        p.font('regular', 11);
        let x = right;
        for (const [text, icon] of [[data.wind, 'wind'], [data.humidity, 'water']]) {
            if (!text || text === '-')
                continue;
            p.set(p.C.text2);
            x = p.text(text, x, 30, 'r');
            x = p.icon(icon, 11, x - 4, 31, 'r') - 10;
        }
        p.set(p.C.text);
        x = p.font('semibold', 13).text(p.fit(data.text, w * 0.38), right, 59, 'r');
        p.icon(symbol(data.kind, data.day), 18, x - 6, 61, 'r');
        p.set(p.C.text2);
        p.font('regular', 11.5).text(range, right, 79, 'r');
        p.divider(PAD, 95, w - 2 * PAD);
    }

    _hours(p, w, data) {
        const slots = [{label: 'Now', temp: data.temp, kind: data.kind, day: data.day}];
        let next = null;
        for (const hour of data.hours) {
            if (slots.length < 6 && (next === null || hour.time.to_unix() >= next)) {
                slots.push({...hour, label: hhmm(hour.time)});
                next = hour.time.to_unix() + EVERY_HOURS * 3600;
            }
        }
        const cw = (w - 2 * PAD) / 6;
        slots.forEach((slot, i) => {
            const cx = PAD + cw * (i + 0.5);
            p.set(i ? p.C.text2 : p.C.text);
            p.font('medium', 10.5).text(slot.label, cx, 116, 'c');
            p.set(p.C.text);
            p.icon(symbol(slot.kind, slot.day), 17, cx, 139, 'c');
            p.font('semibold', 13).text(degrees(slot.temp), cx + 2, 157, 'c');
        });
    }

    _days(p, w, top, h, days) {
        const low = Math.min(...days.map(d => d.low)), high = Math.max(...days.map(d => d.high));
        const span = Math.max(high - low, 1), row = h / days.length, right = w - PAD;
        const bx = PAD + 170, bw = right - 34 - bx;
        days.forEach((day, i) => {
            const y = top + row * (i + 0.5) + 5;
            p.set(p.C.text);
            p.font('medium', 13).text(p.fit(i ? weekday(day.time) : 'Today', 92), PAD, y);
            p.icon(symbol(day.kind, true), 17, PAD + 104, y + 1, 'c');
            p.set(p.C.text2);
            p.font('medium', 12.5).text(degrees(day.low), bx - 8, y, 'r');
            p.bar(bx, y - 6, bw, 5, 0);
            const from = bx + bw * (day.low - low) / span;
            p.roundRect(from, y - 6, Math.max(5, bw * (day.high - day.low) / span), 5, 2.5);
            p.set(p.ink(0.85));
            p.cr.fill();
            p.set(p.C.text);
            p.font('semibold', 12.5).text(degrees(day.high), right, y, 'r');
        });
    }
}
