// SPDX-FileCopyrightText: 2026 DeskWidgets contributors
// SPDX-FileCopyrightText: 2026 Orchard contributors
// SPDX-License-Identifier: GPL-3.0-or-later AND MIT

// System: processor, memory, disk and temperature as rings (small: the first two).
// Drawing after DeskWidgets' system widget (MIT).
import {PAD} from '../draw.js';
import {diskSpace, listFolder, readText} from '../read.js';
import {span} from '../when.js';

const GIB = 2 ** 30;
const gib = bytes => (bytes / GIB >= 100 ? (bytes / GIB).toFixed(0) : (bytes / GIB).toFixed(1));

/// Busy and total time of all processors together, from /proc/stat
export function cpuTimes(stat) {
    const n = (stat?.match(/^cpu\s+(.*)$/m)?.[1] ?? '').split(/\s+/).map(Number);
    if (n.length < 5)
        return null;
    const total = n.slice(0, 8).reduce((a, b) => a + b, 0);
    return {total, busy: total - n[3] - n[4]};
}

export function memory(meminfo) {
    const kib = name => Number(meminfo?.match(new RegExp(`^${name}:\\s+(\\d+)`, 'm'))?.[1] ?? 0);
    const total = kib('MemTotal') * 1024;
    return total ? {total, used: total - kib('MemAvailable') * 1024} : null;
}

// Where the processor's temperature is: found once, the folder numbers change between starts
let sensor;
async function findSensor() {
    const names = {};
    for (const dir of await listFolder('/sys/class/hwmon'))
        names[(await readText(`/sys/class/hwmon/${dir}/name`))?.trim()] = `/sys/class/hwmon/${dir}/temp1_input`;
    return names.k10temp ?? names.coretemp ?? names.zenpower ?? names.cpu_thermal ?? names.acpitz ?? null;
}

export class System {
    static id = 'system';
    static title = 'System';
    static about = 'Processor, memory, disk and temperature.';
    static icon = 'gauge';
    static sizes = ['small', 'medium', 'large'];
    static opens = ['org.gnome.SystemMonitor.desktop', 'net.nokyan.Resources.desktop'];
    static options = [];

    interval = 2;

    constructor(host) {
        this._host = host;
        this._items = [];
    }

    async update() {
        if (this._host.demo) {
            this._items = [{part: 0.18, value: '18', unit: '%', name: 'CPU', note: '3.6 GHz'},
                {part: 0.44, value: '44', unit: '%', name: 'Memory', note: '13.9 / 31.3 GB'},
                {part: 0.61, value: '61', unit: '%', name: 'Disk', note: '285 / 467 GB'},
                {part: 0.52, value: '52°', unit: '', name: 'Temperature', note: ''}];
            this._up = 9240;
            return;
        }
        const full = this._host.size !== 'small';
        if (full && sensor === undefined)
            sensor = await findSensor();
        const [stat, meminfo, cpuinfo, uptime, disk, heat] = await Promise.all([
            readText('/proc/stat'), readText('/proc/meminfo'),
            readText('/sys/devices/system/cpu/cpu0/cpufreq/scaling_cur_freq'), readText('/proc/uptime'),
            full ? diskSpace('/') : null, full && sensor ? readText(sensor) : null]);
        const times = cpuTimes(stat), before = this._times;
        this._times = times;
        const span_ = times && before ? times.total - before.total : 0;
        const cpu = span_ > 0 ? Math.max(0, Math.min((times.busy - before.busy) / span_, 1)) : 0;
        const mem = memory(meminfo);
        const percent = v => String(Math.round(v * 100));
        this._up = parseFloat(uptime ?? '0');
        this._items = [
            {part: cpu, value: percent(cpu), unit: '%', name: 'CPU', note: cpuinfo ? `${(Number(cpuinfo) / 1e6).toFixed(1)} GHz` : ''},
            mem && {part: mem.used / mem.total, value: percent(mem.used / mem.total), unit: '%', name: 'Memory',
                note: `${gib(mem.used)} / ${gib(mem.total)} GB`},
            disk && {part: disk.used / disk.size, value: percent(disk.used / disk.size), unit: '%', name: 'Disk',
                note: `${gib(disk.used)} / ${gib(disk.size)} GB`},
            heat && {part: Number(heat) / 1e5, value: `${Math.round(Number(heat) / 1000)}°`, unit: '', name: 'Temperature', note: ''},
        ].filter(item => item);
    }

    draw(p, w, h) {
        const {size} = this._host;
        p.header(w, 'gauge', 'System', size !== 'small' && this._up ? span(this._up) : '', 'timer');
        const large = size === 'large';
        const items = size === 'small' ? this._items.slice(0, 2) : this._items;
        const columns = large ? 2 : items.length;
        const cw = (w - 2 * PAD) / columns, ch = (h - 48) / 2;
        items.forEach((item, i) => {
            const cx = PAD + cw * (i % columns + 0.5), top = large ? 44 + ch * Math.floor(i / 2) : 0;
            const [y, r, width, text, name] = large ? [top + 58, 44, 10, 24, top + 128] : [80, 26, 7.5, 16, 131];
            const grow = (text / 16) ** 0.4;
            p.ring(cx, y, r, width, item.part);
            p.set(p.C.text);
            p.valueUnit(item.value, item.unit, cx, y + text * 0.35, text);
            p.font('medium', 11.5 * grow).text(item.name, cx, name, 'c');
            p.set(p.C.text3);
            p.font('regular', 10.5 * grow).text(p.fit(item.note, cw - 4), cx, name + 17, 'c');
        });
    }
}
