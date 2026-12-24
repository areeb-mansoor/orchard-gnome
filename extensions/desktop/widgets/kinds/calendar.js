// SPDX-FileCopyrightText: 2026 Orchard contributors
// SPDX-License-Identifier: GPL-3.0-or-later

// Calendar. small: the month; medium: today with what comes next, and the month; large:
// a big month with a dot on days that have events, and what comes next.
import {PAD} from '../draw.js';
import {capital, monthDay, weekday} from '../when.js';
import {demoAgenda, drawDays, upcoming} from './events.js';
import {drawMonth} from './month.js';

export class Calendar {
    static id = 'calendar';
    static title = 'Calendar';
    static about = 'The month, with your events in the larger sizes.';
    static icon = 'calendar';
    static sizes = ['small', 'medium', 'large'];
    static opens = ['org.gnome.Calendar.desktop', 'org.gnome.Evolution.desktop'];
    static options = [];

    interval = 60;

    constructor(host) {
        this._host = host;
        if (!host.demo && host.size !== 'small')
            this._stop = host.agenda.listen(() => host.redraw());
    }

    update() {
        if (this._stop)
            this._host.agenda.refresh(300);
    }

    draw(p, w, h) {
        const {now, size, weekStart, demo} = this._host, month = capital(now.format('%B'));
        if (size === 'small') {
            p.set(p.C.text);
            p.font('semibold', 13).text(month, PAD, 28);
            drawMonth(p, PAD - 5, 34, w - 2 * PAD + 10, h - 34 - 10, now, weekStart);
            return;
        }
        const events = demo ? demoAgenda(now) : this._host.agenda.events, days = upcoming(events, now);
        if (size === 'medium') {
            const left = w * 0.5 - PAD - 8;
            p.set(p.C.text2);
            p.font('semibold', 12).text(p.fit(weekday(now), left), PAD, 28);
            p.set(p.C.text);
            p.font('light', 34).text(String(now.get_day_of_month()), PAD - 1, 60);
            this._next(p, days, PAD, 72, left, h - 8, now);
            drawMonth(p, w / 2, 14, w / 2 - PAD + 5, h - 26, now, weekStart);
            return;
        }
        p.set(p.C.text);
        p.font('semibold', 17).text(month, PAD, 34);
        p.set(p.C.text2);
        p.font('regular', 12).text(`${weekday(now)}, ${monthDay(now)}`, w - PAD, 34, 'r');
        const [y, m] = [now.get_year(), now.get_month()], dots = new Set();
        for (const {day, events: list} of upcoming(events, now)) {
            if (list.length && day.get_year() === y && day.get_month() === m)
                dots.add(day.get_day_of_month());
        }
        drawMonth(p, PAD - 6, 44, w - 2 * PAD + 12, 178, now, weekStart, dots);
        p.divider(PAD, 232, w - 2 * PAD);
        this._next(p, days, PAD, 243, w - 2 * PAD, h - 10, now);
    }

    _next(p, days, x, y, w, bottom, now) {
        if (days.length) {
            drawDays(p, days, x, y, w, bottom, now);
            return;
        }
        p.set(p.C.text2);
        p.font('regular', 11.5).text(p.fit('No upcoming events', w), x, y + 14);
    }

    destroy() {
        this._stop?.();
    }
}
