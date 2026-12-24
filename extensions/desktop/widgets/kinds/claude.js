// SPDX-FileCopyrightText: 2026 Orchard contributors
// SPDX-License-Identifier: GPL-3.0-or-later

// Claude usage: how much of the 5-hour and weekly plan limits is used, and when they
// reset. The numbers come from extras/claude-usage/statusline.py, which Claude Code runs
// after each reply, so they are as fresh as the last reply.
// small: two rings. medium: a bar per limit with a mark for how much of the time has
// passed (used less than the mark = it will last), and where the week ends at this pace.
import GLib from 'gi://GLib';
import {ALARM, PAD, WARNING} from '../draw.js';
import {readText} from '../read.js';
import {hhmm, span, weekdayShort} from '../when.js';

const LENGTH = {five_hour: 5 * 3600, seven_day: 7 * 86400};

/// null: never seen; {reset: true}: its reset time has passed since
export function limitOf(data, name, now) {
    const used = parseFloat(data[`${name}_used`]), resets = parseFloat(data[`${name}_resets`]);
    if (Number.isNaN(used) || Number.isNaN(resets))
        return null;
    if (resets <= now)
        return {reset: true};
    const left = resets - now, length = LENGTH[name];
    return {used, left, resets, length, passed: Math.max(0, Math.min(1 - left / length, 1))};
}

/// "14:10" within a day, "Fri 14:10" later
function clock(at, now) {
    const time = GLib.DateTime.new_from_unix_local(at);
    return at - now < 86400 ? hhmm(time) : `${weekdayShort(time)} ${hhmm(time)}`;
}

/// Where the week ends if it goes on like this; too early to say in its first half day
export function pace(week, now) {
    if (week?.used === undefined || week.passed < 0.07)
        return 'Mark: time passed';
    if (week.used >= 100)
        return 'Weekly limit reached';
    const total = week.used / week.passed;
    if (total <= 100)
        return `At this pace the week ends at ${Math.round(total)}%`;
    return `At this pace it runs out ${clock(week.resets - week.length + week.length * week.passed * 100 / week.used, now)}`;
}

export class Claude {
    static id = 'claude';
    static title = 'Claude';
    static about = 'How much of your Claude Code plan limits is used.';
    static icon = 'gauge';
    static sizes = ['small', 'medium'];
    static opens = [];
    static options = [];

    interval = 10;

    constructor(host) {
        this._host = host;
        this._data = {};
    }

    async update() {
        const now = this._host.now.to_unix();
        if (this._host.demo) {
            this._data = {five_hour_used: 23, five_hour_resets: now + 8040, seven_day_used: 41,
                seven_day_resets: now + 266400, updated: now - 300, day_start_used: 34, day: this._host.now.format('%Y%m%d')};
            return;
        }
        const text = await readText(`${GLib.get_user_cache_dir()}/orchard/claude-usage`);
        this._data = Object.fromEntries([...(text ?? '').matchAll(/^(\w+)=(.*)$/gm)].map(m => [m[1], m[2]]));
    }

    _color(p, used) {
        return used >= 90 ? ALARM : used >= 75 ? WARNING : p.C.accent;
    }

    draw(p, w) {
        const now = this._host.now.to_unix(), medium = this._host.size === 'medium';
        const five = limitOf(this._data, 'five_hour', now), week = limitOf(this._data, 'seven_day', now);
        const age = this._data.updated ? Math.max(0, now - parseFloat(this._data.updated)) : null;
        const note = age === null ? '' : age < 90 ? 'just now' : `${span(age)} ago`;
        p.header(w, 'gauge', 'Claude', medium ? note : '');
        if (!five && !week) {
            p.set(p.C.text2);
            p.font('regular', 11.5);
            p.wrap('Shows up after the next reply in Claude Code.', w - 2 * PAD, 4)
                .forEach((line, i) => p.text(line, PAD, 62 + i * 16));
            return;
        }
        const resetText = limit => (!limit ? 'no data' : limit.reset ? 'was reset' : span(limit.left));
        const rows = [[five, '5 hours'], [week, 'Week']];
        if (!medium) {
            const cw = (w - 2 * PAD) / 2;
            rows.forEach(([limit, name], i) => {
                const cx = PAD + cw * (i + 0.5), used = limit?.used ?? 0, color = this._color(p, used);
                p.ring(cx, 78, 27, 6.5, used / 100, used >= 75 ? [color, color] : p.C.ring);
                p.set(limit ? p.C.text : p.C.text3);
                if (limit)
                    p.valueUnit(String(Math.round(used)), '%', cx, 83, 14);
                else
                    p.font('semibold', 14).text('–', cx, 83, 'c');
                p.set(p.C.text);
                p.font('semibold', 11.5).text(name, cx, 128, 'c');
                p.set(p.C.text2);
                p.font('regular', 10.5).text(p.fit(resetText(limit), cw), cx, 145, 'c');
            });
            return;
        }
        rows.forEach(([limit, name], i) => {
            const y = 60 + i * 42, bw = w - 2 * PAD, used = limit?.used;
            p.set(p.C.text);
            p.font('semibold', 13).text(name, PAD, y);
            const x = PAD + p.width(name) + 8;
            if (used !== undefined)
                p.text(`${Math.round(used)}%`, x, y);
            p.set(p.C.text2);
            p.font('regular', 11).text(used === undefined ? resetText(limit)
                : `resets ${clock(limit.resets, now)} · in ${span(limit.left)}`, w - PAD, y, 'r');
            p.bar(PAD, y + 9, bw, 8, (used ?? 0) / 100, this._color(p, used ?? 0));
            if (used !== undefined) {
                p.roundRect(PAD + bw * limit.passed - 1, y + 6, 2, 14, 1);
                p.set(p.ink(0.9));
                p.cr.fill();
            }
        });
        p.set(p.C.text2);
        p.font('regular', 11);
        let right = w - PAD;
        const start = parseFloat(this._data.day_start_used);
        if (week?.used !== undefined && !Number.isNaN(start) && String(this._data.day) === this._host.now.format('%Y%m%d'))
            right = p.text(`Today ${Math.round(Math.max(0, week.used - start))}%`, right, 153, 'r') - 10;
        p.text(p.fit(pace(week, now), right - PAD), PAD, 153);
    }
}
