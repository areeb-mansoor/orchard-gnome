// SPDX-FileCopyrightText: 2026 Orchard contributors
// SPDX-License-Identifier: GPL-3.0-or-later

// Every kind of widget, in the order the gallery lists them. A kind is a class with
//   static id, title, about, icon, sizes (the first is the usual one), options
//   static opens     apps a click opens: the first one that is installed
//   static paper     a colour, if it has a card of its own instead of glass
//   static needs     the option without which it has nothing to show
//   static shared    options a new one takes over from another of its kind
//   static credit    a line for its settings, where a data source asks for one
//   interval         seconds between updates; 0 = only when something changes
//   update()         fetches what it shows (optional, asynchronous)
//   draw(p, w, h)    draws with a Painter (draw.js)
//   open()           what a click does instead of `opens`; true if it did something (optional)
//   destroy()        optional
// and is given a host:
//   options, size, now, demo, clock(), redraw(), weekStart (0 = Sunday), network(name)
//   agenda, music            shared sources: agenda.js, music.js
//   picture(uri, side)       a Cairo surface, or null until it is there (redraws then)
//   appIcon(id, side), openApp(id), favorites()
//   spot(x, y, w, h, act)    while drawing: a click there does this
import {Batteries} from './batteries.js';
import {Calendar} from './calendar.js';
import {Claude} from './claude.js';
import {Clock} from './clock.js';
import {NowPlaying} from './music.js';
import {Network} from './network.js';
import {Note} from './note.js';
import {Photos} from './photos.js';
import {Reminders} from './reminders.js';
import {ScreenTime} from './screentime.js';
import {Shortcuts} from './shortcuts.js';
import {System} from './system.js';
import {UpNext} from './upnext.js';
import {Weather} from './weather.js';
import {WorldClock} from './worldclock.js';

export const KINDS = new Map([
    Clock, WorldClock, Calendar, UpNext, Weather, Batteries, Reminders, Note, Photos, NowPlaying, ScreenTime, Shortcuts,
    System, Network, Claude,
].map(k => [k.id, k]));

/// The kind's options with whatever was saved, where that has the right type
export function optionsFor(kind, saved = {}) {
    return Object.fromEntries(kind.options.map(({key, type, choices, default: usual}) => {
        const value = saved[key];
        const ok = {
            switch: v => typeof v === 'boolean',
            text: v => typeof v === 'string',
            long: v => typeof v === 'string',
            choice: v => choices.some(([id]) => id === v),
            folder: v => typeof v === 'string',
            apps: v => Array.isArray(v) && v.every(a => typeof a === 'string'),
            add: () => false,
            zones: v => Array.isArray(v) && v.every(z => typeof z === 'string'),
            city: v => typeof v?.name === 'string' && Number.isFinite(v.lat) && Number.isFinite(v.lon),
        }[type];
        return [key, value !== undefined && ok(value) ? value : usual];
    }));
}
