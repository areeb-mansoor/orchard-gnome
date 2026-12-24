// SPDX-FileCopyrightText: 2026 Orchard contributors
// SPDX-License-Identifier: GPL-3.0-or-later

// Events as the Calendar and Up Next widgets show them
import GLib from 'gi://GLib';
import {colorOf} from '../draw.js';
import {hhmm, monthDay, weekday} from '../when.js';
import {midnight, sameDay} from './month.js';

const at = unix => GLib.DateTime.new_from_unix_local(unix);

export function demoAgenda(now) {
    const day = midnight(now), t = (d, h, m = 0) => day.add_days(d).add_hours(h).add_minutes(m).to_unix();
    const base = Math.min(now.get_hour() + 1, 20);
    const e = (title, start, end, color, place = '', allDay = false) => ({title, start, end, color, place, allDay});
    return [
        e('Design review', t(0, base), t(0, base + 1), '#62a0ea', 'Room 4'),
        e('Coffee with Kim', t(0, base + 2, 30), t(0, base + 3), '#ff7800'),
        e('Mum’s birthday', t(1, 0), t(2, 0), '#33d17a', '', true),
        e('Dentist', t(1, 10, 15), t(1, 11), '#e01b24', 'Main Street 12'),
        e('Swimming', t(1, 18), t(1, 19), '#33d17a'),
        e('Train to the cabin', t(3, 8, 40), t(3, 12), '#ff7800', 'Platform 2'),
        e('Team lunch', t(5, 12), t(5, 13), '#62a0ea'),
    ];
}

/// What is still to come or going on now, as [{day, events}]
export function upcoming(events, now) {
    const unix = now.to_unix(), today = midnight(now), days = [];
    for (const event of events.filter(e => e.end > unix || (e.start === e.end && e.start >= unix))) {
        const start = midnight(at(event.start)), day = start.compare(today) < 0 ? today : start;
        if (!days.length || !sameDay(days.at(-1).day, day))
            days.push({day, events: []});
        days.at(-1).events.push(event);
    }
    return days;
}

export function dayName(day, now) {
    if (sameDay(day, now))
        return 'Today';
    if (sameDay(day, now.add_days(1)))
        return 'Tomorrow';
    return day.difference(now) < 6 * 86400e6 ? weekday(day) : monthDay(day);
}

const timeText = event => (event.allDay ? 'All day' : event.end > event.start
    ? `${hhmm(at(event.start))} – ${hhmm(at(event.end))}` : hhmm(at(event.start)));

export const ROW = 34;

/// A coloured bar, the title and the time. y is the top of the row.
export function drawEvent(p, event, x, y, w) {
    p.roundRect(x, y + 1, 3, 27, 1.5);
    p.set(colorOf(event.color) ?? p.C.accent);
    p.cr.fill();
    p.set(p.C.text);
    p.font('semibold', 12).text(p.fit(event.title || 'Untitled', w - 9), x + 9, y + 12);
    p.set(p.C.text2);
    p.font('regular', 11).text(p.fit(event.place ? `${timeText(event)} · ${event.place}` : timeText(event), w - 9), x + 9, y + 26);
}

/// Days with their events until there is no more room; returns where it ended
export function drawDays(p, days, x, y, w, bottom, now) {
    days.forEach(({day, events}, i) => {
        const heading = !(i === 0 && sameDay(day, now));
        if (y + (heading ? 20 : 0) + ROW - 6 > bottom)
            return;
        if (heading) {
            p.set(p.C.text3);
            p.font('semibold', 11).text(dayName(day, now), x, y + 11);
            y += 20;
        }
        for (const event of events) {
            if (y + ROW - 6 > bottom)
                return;
            drawEvent(p, event, x, y, w);
            y += ROW;
        }
        y += 4;
    });
    return y;
}
