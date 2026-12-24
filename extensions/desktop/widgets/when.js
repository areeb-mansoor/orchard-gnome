// SPDX-FileCopyrightText: 2026 Orchard contributors
// SPDX-License-Identifier: GPL-3.0-or-later

// Dates and times as the widgets write them (GLib.DateTime in, text out), in the
// person's own language where the date itself is concerned.

/// "14:05", or "2:05" where the desktop is set to 12 hours
export function hhmm(time) {
    return time.format(hhmm.twelve ? '%-l:%M' : '%H:%M');
}
hhmm.twelve = false;

export const capital = s => (s ? s[0].toLocaleUpperCase() + s.slice(1) : s);

export const weekday = time => capital(time.format('%A'));
export const weekdayShort = time => capital(time.format('%a'));
/// "December 23"
export const monthDay = time => `${capital(time.format('%B'))} ${time.get_day_of_month()}`;

/// Seconds as "2h 14m", "3d 4h" or "5m"
export function span(seconds) {
    const m = Math.max(1, Math.floor(seconds / 60));
    if (m >= 1440)
        return `${Math.floor(m / 1440)}d ${Math.floor(m % 1440 / 60)}h`;
    return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`;
}
