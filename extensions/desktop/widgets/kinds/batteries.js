// SPDX-FileCopyrightText: 2026 Orchard contributors
// SPDX-License-Identifier: GPL-3.0-or-later

// Batteries: this computer and what is connected to it, from UPower; a gaming headset
// through HeadsetControl where that is installed.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {ALARM, PAD, WARNING} from '../draw.js';

// UPower's types; what is not here (mains, monitors) has no place in the widget
const KINDS = {2: ['laptop', 'This computer'], 3: ['flash', 'UPS'], 5: ['mouse', 'Mouse'], 6: ['keyboard', 'Keyboard'], 8: ['phone', 'Phone'],
    10: ['tablet', 'Tablet'], 12: ['gamepad', 'Controller'], 13: ['pen', 'Pen'], 17: ['headset', 'Headset'], 19: ['headset', 'Headphones']};
const CHARGING = 1;
const HEADSET_EVERY = 300;  // seconds: asking wakes the headset's radio

const call = (path, iface, method, args = null) => new Promise((resolve, reject) => {
    Gio.DBus.system.call('org.freedesktop.UPower', path, iface, method, args, null, Gio.DBusCallFlags.NONE, 3000, null, (bus, result) => {
        try {
            resolve(bus.call_finish(result).recursiveUnpack());
        } catch (e) {
            reject(e);
        }
    });
});

async function fromUPower() {
    const [paths] = await call('/org/freedesktop/UPower', 'org.freedesktop.UPower', 'EnumerateDevices');
    const all = await Promise.all(paths.map(path =>
        call(path, 'org.freedesktop.DBus.Properties', 'GetAll', new GLib.Variant('(s)', ['org.freedesktop.UPower.Device'])).catch(() => null)));
    return all.filter(d => d?.[0].IsPresent && KINDS[d[0].Type]).map(([d]) => {
        const [icon, name] = KINDS[d.Type];
        return {icon, name: d.Type === 2 ? name : d.Model || name, level: d.Percentage, charging: d.State === CHARGING};
    });
}

function fromHeadset() {
    const path = GLib.find_program_in_path('headsetcontrol');
    if (!path)
        return Promise.resolve([]);
    return new Promise(resolve => {
        const process = Gio.Subprocess.new([path, '-b', '-o', 'json'], Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE);
        process.communicate_utf8_async(null, null, (_p, result) => {
            try {
                const devices = JSON.parse(process.communicate_utf8_finish(result)[1]).devices ?? [];
                resolve(devices.map(({product, battery}) => ({
                    icon: 'headset', name: (product ?? 'Headset').replace(/^(SteelSeries\s+)?Arctis\s+/i, ''),
                    level: battery?.status === 'BATTERY_UNAVAILABLE' || !(battery?.level >= 0) ? null : battery.level,
                    charging: battery?.status === 'BATTERY_CHARGING',
                })));
            } catch {
                resolve([]);        // it is off
            }
        });
    });
}

export class Batteries {
    static id = 'batteries';
    static title = 'Batteries';
    static about = 'How full your devices are.';
    static icon = 'battery';
    static sizes = ['small', 'medium', 'large'];
    static opens = [];
    static options = [];

    interval = 60;

    constructor(host) {
        this._host = host;
        this._devices = null;
        this._headset = [];
    }

    async update() {
        if (this._host.demo) {
            this._devices = [{icon: 'laptop', name: 'This computer', level: 82, charging: true}, {icon: 'headset', name: 'Headphones', level: 64},
                {icon: 'mouse', name: 'Mouse', level: 17}, {icon: 'keyboard', name: 'Keyboard', level: 91}];
            return;
        }
        const now = this._host.clock();
        if (!this._asked || now - this._asked > HEADSET_EVERY) {
            this._asked = now;
            this._headset = await fromHeadset();
        }
        const others = await fromUPower().catch(() => []);
        this._devices = [...others, ...this._headset.filter(h => !others.some(o => o.icon === 'headset' && o.name.includes(h.name)))];
    }

    _color(p, level) {
        return level <= 10 ? ALARM : level <= 20 ? WARNING : p.C.accent;
    }

    _ring(p, device, x, y, r, width) {
        const {icon, level, charging} = device;
        const color = this._color(p, level ?? 100);
        p.ring(x, y, r, width, (level ?? 0) / 100, level !== null && level <= 20 ? [color, color] : p.C.ring);
        p.set(level === null ? p.C.text3 : p.C.text);
        p.iconMiddle(icon, r * 0.95, x, y);
        if (charging) {
            // the ring opens up for the lightning, as on a Mac
            p.cr.setOperator(0);
            p.circle(x, y - r, width * 1.35);
            p.cr.fill();
            p.cr.setOperator(2);
            p.set(p.C.text);
            p.iconMiddle('flash', width * 2.3, x, y - r);
        }
    }

    draw(p, w, h) {
        const {size} = this._host, all = this._devices, text = d => (d.level === null ? 'Off' : `${Math.round(d.level)}%`);
        if (!all?.length) {
            p.header(w, 'battery', 'Batteries');
            if (all) {
                p.set(p.C.text2);
                p.font('regular', 11.5);
                p.wrap('No device with a battery is connected.', w - 2 * PAD, 4).forEach((line, i) => p.text(line, PAD, 58 + i * 16));
            }
            return;
        }
        if (size === 'small') {
            if (all.length === 1) {
                this._ring(p, all[0], w / 2, 66, 34, 7);
                p.set(p.C.text);
                p.font('semibold', 17).text(text(all[0]), w / 2, 128, 'c');
                p.set(p.C.text2);
                p.font('regular', 11).text(p.fit(all[0].name, w - 2 * PAD), w / 2, 146, 'c');
                return;
            }
            all.slice(0, 4).forEach((d, i) => this._ring(p, d, w / 2 + (i % 2 ? 36 : -36), h / 2 + (i > 1 ? 36 : all.length > 2 ? -36 : 0), 25, 6));
        } else if (size === 'medium') {
            const shown = all.slice(0, 4), cw = (w - PAD) / 4, x0 = (w - cw * shown.length) / 2;
            shown.forEach((d, i) => {
                const x = x0 + cw * (i + 0.5);
                this._ring(p, d, x, 66, 28, 6.5);
                p.set(p.C.text);
                p.font('semibold', 15).text(text(d), x, 124, 'c');
                p.set(p.C.text2);
                p.font('regular', 11).text(p.fit(d.name, cw - 8), x, 142, 'c');
            });
        } else {
            p.header(w, 'battery', 'Batteries');
            all.slice(0, 5).forEach((d, i) => {
                const y = 76 + i * 58;
                this._ring(p, d, PAD + 21, y, 18, 4.5);
                p.set(p.C.text);
                const right = p.font('semibold', 15).text(text(d), w - PAD, y + 5, 'r');
                p.font('medium', 13.5).text(p.fit(d.name, right - PAD - 64), PAD + 52, y + 5);
            });
        }
    }
}
