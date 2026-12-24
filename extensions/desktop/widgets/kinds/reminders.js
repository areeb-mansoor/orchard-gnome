// SPDX-FileCopyrightText: 2026 Orchard contributors
// SPDX-License-Identifier: GPL-3.0-or-later

// Reminders: GNOME's own task list. A click on a circle ticks it off.
import GLib from 'gi://GLib';
import {ALARM, PAD, colorOf} from '../draw.js';
import {hhmm} from '../when.js';
import {dayName, demoAgenda} from './events.js';

const ROW = 27;
const TICK_MS = 700;        // long enough to see which one it was

export class Reminders {
    static id = 'reminders';
    static title = 'Reminders';
    static about = 'What is left to do. Click a circle to tick it off.';
    static icon = 'list';
    static sizes = ['small', 'medium', 'large'];
    static opens = ['org.gnome.Todo.desktop', 'io.github.mrvladus.List.desktop', 'org.gnome.Evolution.desktop'];
    static options = [
        {key: 'add', type: 'add', label: 'New reminder', hint: 'Type it and press Enter'},
    ];

    /// The settings' "add" option
    static add(host, text) {
        return host.agenda.add(text);
    }

    interval = 60;

    constructor(host) {
        this._host = host;
        this._ticked = new Set();
        if (!host.demo)
            this._stop = host.agenda.listen(() => host.redraw());
    }

    update() {
        if (this._stop)
            this._host.agenda.refresh(300);
    }

    get _list() {
        const {demo, now, agenda} = this._host;
        if (!demo)
            return agenda.reminders;
        const [first, second] = demoAgenda(now);
        return [['Call the bike shop', first.start, '#ff7800'], ['Water the plants', second.start, '#33d17a'], ['Buy a birthday card'], ['Book the train'],
            ['Return the library books'], ['Renew the passport'], ['Fix the kitchen lamp'], ['Plan the summer'], ['Clean the coffee machine']]
            .map(([title, due = null, color = '#62a0ea'], i) => ({id: String(i), title, due, color}));
    }

    draw(p, w, h) {
        const {size, now} = this._host, list = this._list, small = size === 'small';
        p.set(p.C.text2);
        p.font('semibold', 13).text(p.fit('Reminders', w - 2 * PAD - 34), PAD, 30);
        p.set(p.C.text);
        p.font('semibold', 20).text(String(list.length), w - PAD, 33, 'r');
        if (!list.length) {
            p.set(p.C.text2);
            p.font('regular', 12);
            p.wrap('All done.', w - 2 * PAD, 2).forEach((line, i) => p.text(line, PAD, 62 + i * 16));
            return;
        }
        const rows = Math.floor((h - 46 - 8) / ROW), unix = now.to_unix();
        list.slice(0, rows).forEach((item, i) => {
            const y = 46 + i * ROW, cy = y + ROW / 2, ticked = this._ticked.has(item.id);
            p.circle(PAD + 7, cy, 6.5);
            p.set(colorOf(item.color) ?? p.C.accent, ticked ? 1 : 0.9);
            p.cr.setLineWidth(1.5);
            p.cr.stroke();
            if (ticked) {
                p.circle(PAD + 7, cy, 4);
                p.cr.fill();
            }
            let right = w - PAD;
            if (item.due && !small) {
                const due = GLib.DateTime.new_from_unix_local(item.due), day = dayName(due, now);
                p.set(item.due < unix && !(item.allDay && day === 'Today') ? ALARM : p.C.text3);
                p.font('regular', 11);
                right = p.text(day === 'Today' && !item.allDay ? hhmm(due) : day, right, cy + 4, 'r') - 8;
            }
            p.set(ticked ? p.C.text3 : p.C.text);
            p.font('medium', 12.5).text(p.fit(item.title || 'Untitled', right - PAD - 22), PAD + 22, cy + 4.5);
            if (!this._host.demo)
                this._host.spot(PAD - 6, y, 26, ROW, () => this._tick(item));
        });
    }

    _tick(item) {
        if (this._ticked.has(item.id))
            return;
        this._ticked.add(item.id);
        this._host.redraw();
        this._later = GLib.timeout_add(GLib.PRIORITY_DEFAULT, TICK_MS, () => {
            this._later = 0;
            this._host.agenda.done(item).catch(logError).finally(() => {
                this._ticked.delete(item.id);
                this._host.redraw();
            });
            return GLib.SOURCE_REMOVE;
        });
    }

    destroy() {
        this._stop?.();
    }
}
