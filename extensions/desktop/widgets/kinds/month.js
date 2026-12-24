// SPDX-FileCopyrightText: 2026 Orchard contributors
// SPDX-License-Identifier: GPL-3.0-or-later

// A month as a grid, for the Calendar widget
import GLib from 'gi://GLib';
import {weekday} from '../when.js';

export const midnight = time => GLib.DateTime.new_local(time.get_year(), time.get_month(), time.get_day_of_month(), 0, 0, 0);
export const sameDay = (a, b) => a.get_year() === b.get_year() && a.get_day_of_year() === b.get_day_of_year();

/// first: 0 = the week starts on Sunday, 1 = on Monday. dots: days of the month with something on
export function drawMonth(p, x, y, w, h, now, first, dots = new Set()) {
    const start = GLib.DateTime.new_local(now.get_year(), now.get_month(), 1, 0, 0, 0);
    const skip = (start.get_day_of_week() % 7 - first + 7) % 7;
    const days = start.add_months(1).add_days(-1).get_day_of_month();
    const rows = Math.ceil((skip + days) / 7), cw = w / 7, ch = h / (rows + 1);
    const px = Math.min(12, ch * 0.62, cw * 0.62), today = now.get_day_of_month();
    for (let i = 0; i < 7; i++) {
        // 2023-01-01 was a Sunday
        const day = GLib.DateTime.new_local(2023, 1, 1 + (first + i) % 7, 12, 0, 0);
        p.set(p.C.text3);
        p.font('semibold', px * 0.85).text([...weekday(day)][0], x + cw * (i + 0.5), y + ch * 0.5 + px * 0.33, 'c');
    }
    for (let d = 1; d <= days; d++) {
        const i = skip + d - 1, cx = x + cw * (i % 7 + 0.5), cy = y + ch * (Math.floor(i / 7) + 1.5);
        if (d === today) {
            p.circle(cx, cy, Math.min(ch * 0.5, cw * 0.5, px * 0.98));
            p.set(p.ink(0.95));
            p.cr.fill();
            p.set([0.1, 0.1, 0.13, 1]);
        } else {
            p.set(i % 7 === (7 - first) % 7 || i % 7 === (6 - first) % 7 ? p.C.text2 : p.C.text);
        }
        p.font(d === today ? 'bold' : 'medium', px).text(String(d), cx, cy + px * 0.35, 'c');
        if (dots.has(d) && d !== today) {
            p.circle(cx, cy + px * 0.78, 1.5);
            p.set(p.C.text2);
            p.cr.fill();
        }
    }
}
