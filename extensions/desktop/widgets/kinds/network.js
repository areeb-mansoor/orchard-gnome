// SPDX-FileCopyrightText: 2026 DeskWidgets contributors
// SPDX-FileCopyrightText: 2026 Orchard contributors
// SPDX-License-Identifier: GPL-3.0-or-later AND MIT

// Network: how fast it goes right now, and the last minute and a half as a graph.
// Drawing after DeskWidgets' network widget (MIT).
import {PAD} from '../draw.js';
import {readText} from '../read.js';

const SAMPLES = 90;

/// The interface the default route uses, from /proc/net/route
export function defaultInterface(route) {
    let best = null, lowest = Infinity;
    for (const line of (route ?? '').split('\n').slice(1)) {
        const f = line.trim().split(/\s+/);
        if (f[1] === '00000000' && Number(f[6]) < lowest)
            [best, lowest] = [f[0], Number(f[6])];
    }
    return best;
}

/// [received, sent] bytes of an interface, from /proc/net/dev
export function traffic(dev, name) {
    const line = (dev ?? '').split('\n').find(l => l.trim().startsWith(`${name}:`));
    const f = line?.slice(line.indexOf(':') + 1).trim().split(/\s+/).map(Number);
    return f?.length > 8 ? [f[0], f[8]] : null;
}

const speed = kib => (kib >= 1024 ? [(kib / 1024).toFixed(1), 'MB/s'] : [kib.toFixed(kib >= 100 ? 0 : 1), 'KB/s']);
const amount = b => (b >= 2 ** 30 ? `${(b / 2 ** 30).toFixed(1)} GB` : `${(b / 2 ** 20).toFixed(0)} MB`);

export class Network {
    static id = 'network';
    static title = 'Network';
    static about = 'How fast you are downloading and uploading.';
    static icon = 'wifi';
    static sizes = ['small', 'medium', 'large'];
    static opens = ['gnome-network-panel.desktop', 'gnome-wifi-panel.desktop'];
    static options = [];

    interval = 1;

    constructor(host) {
        this._host = host;
        this._down = [];
        this._up = [];
    }

    async update() {
        if (this._host.demo) {
            this._name = 'wlan0';
            this._total = [3.1e9, 4.2e8];
            for (let i = this._down.length; i < SAMPLES; i++) {
                this._down.push(400 + 300 * Math.sin(i / 6) + i % 7 * 40);
                this._up.push(90 + 60 * Math.cos(i / 5));
            }
            return;
        }
        const [route, dev] = await Promise.all([readText('/proc/net/route'), readText('/proc/net/dev')]);
        const name = defaultInterface(route), total = name ? traffic(dev, name) : null;
        const time = this._host.clock(), seconds = time - this._time;
        if (name !== this._name)
            this._total = null;
        // after a pause (locked, full-screen window) one sample would stand for the whole pause
        if (total && this._total && seconds > 0 && seconds < 3) {
            for (const [i, list] of [this._down, this._up].entries()) {
                list.push(Math.max(0, total[i] - this._total[i]) / 1024 / seconds);
                if (list.length > SAMPLES)
                    list.shift();
            }
        }
        [this._name, this._total, this._time] = [name, total, time];
    }

    _graph(p, x, y, w, h) {
        const peak = Math.max(24, ...this._down, ...this._up);
        const step = w / (SAMPLES - 1), cr = p.cr;
        p.set(p.ink(0.12));
        cr.rectangle(x, y + h, w, 1);
        cr.fill();
        if (this._down.length < 2)
            return;
        const path = list => list.forEach((v, i) =>
            cr[i ? 'lineTo' : 'moveTo'](x + w - (list.length - 1 - i) * step, y + h - v / peak * (h - 2) - 1));
        cr.setLineJoin(1);
        for (const [list, line, area] of [[this._up, 0.45, 0.12], [this._down, 0.95, 0.3]]) {
            path(list);
            cr.lineTo(x + w, y + h);
            cr.lineTo(x + w - (list.length - 1) * step, y + h);
            cr.closePath();
            p.gradient(y, y + h, p.ink(area), p.ink(0));
            cr.fill();
            path(list);
            cr.setLineWidth(1.6);
            p.set(p.ink(line));
            cr.stroke();
        }
        p.set(p.C.text3);
        p.font('regular', 9.5).text(`peak ${speed(peak).join(' ')}`, x + w, y - 3, 'r');
    }

    _speed(p, x, y, icon, kib, size, strength) {
        const [value, unit] = speed(kib ?? 0);
        p.set(p.ink(strength));
        p.icon(icon, size * 0.68, x, y);
        p.set(p.C.text);
        p.font('semibold', size).text(value, x + size * 0.72, y);
        const left = x + size * 0.72 + p.width(value) + 4;
        p.set(p.C.text2);
        p.font('medium', 11).text(unit, left, y);
    }

    draw(p, w, h) {
        const {size, network, demo} = this._host;
        const wireless = this._name?.startsWith('wl');
        const link = demo ? {name: 'Wi-Fi', address: '192.168.1.20'} : network?.(this._name);
        const where = !this._name ? 'offline' : [link?.name ?? (wireless ? 'Wi-Fi' : 'Ethernet'), link?.address].filter(s => s).join(' · ');
        p.header(w, wireless ? 'wifi' : 'ethernet', 'Network', size === 'small' ? '' : where);
        const down = this._down.at(-1), up = this._up.at(-1);
        if (size === 'small') {
            this._speed(p, PAD, 64, 'down', down, 20, 0.95);
            this._speed(p, PAD, 92, 'up', up, 16, 0.6);
            this._graph(p, PAD, 112, w - 2 * PAD, 40);
            return;
        }
        this._speed(p, PAD, 64, 'down', down, 22, 0.95);
        this._speed(p, PAD + 150, 64, 'up', up, 22, 0.6);
        const gh = size === 'large' ? h - 144 : 62;
        this._graph(p, PAD, size === 'large' ? 92 : 88, w - 2 * PAD, gh);
        if (size === 'large' && this._total) {
            p.set(p.C.text2);
            p.font('regular', 11.5).text(`Received ${amount(this._total[0])}`, PAD, 122 + gh);
            p.text(`Sent ${amount(this._total[1])}`, w - PAD, 122 + gh, 'r');
        }
    }
}
