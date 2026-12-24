// SPDX-FileCopyrightText: 2026 Orchard contributors
// SPDX-License-Identifier: GPL-3.0-or-later

// Up Next: the coming events from GNOME's calendar.
import {PAD} from '../draw.js';
import {weekday} from '../when.js';
import {demoAgenda, drawDays, upcoming} from './events.js';

export class UpNext {
    static id = 'upnext';
    static title = 'Up Next';
    static about = 'Your next events, from GNOME’s calendar.';
    static icon = 'schedule';
    static sizes = ['small', 'medium', 'large'];
    static opens = ['org.gnome.Calendar.desktop', 'org.gnome.Evolution.desktop'];
    static options = [];

    interval = 60;

    constructor(host) {
        this._host = host;
        if (!host.demo)
            this._stop = host.agenda.listen(() => host.redraw());
    }

    update() {
        if (this._stop)
            this._host.agenda.refresh(300);
    }

    draw(p, w, h) {
        const {now, size, demo} = this._host, days = upcoming(demo ? demoAgenda(now) : this._host.agenda.events, now);
        const medium = size === 'medium', x = medium ? 112 : PAD, y = medium ? 18 : 74;
        p.set(p.C.text2);
        p.font('semibold', 12).text(p.fit(weekday(now), medium ? x - PAD - 6 : w - 2 * PAD), PAD, 28);
        p.set(p.C.text);
        p.font('light', 34).text(String(now.get_day_of_month()), PAD - 1, 60);
        if (days.length) {
            drawDays(p, days, x, y, w - x - PAD, h - 8, now);
            return;
        }
        p.set(p.C.text2);
        p.font('regular', 12).text('No upcoming events', x, medium ? 30 : 92);
    }

    destroy() {
        this._stop?.();
    }
}
