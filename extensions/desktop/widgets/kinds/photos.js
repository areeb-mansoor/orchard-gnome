// SPDX-FileCopyrightText: 2026 Orchard contributors
// SPDX-License-Identifier: GPL-3.0-or-later

// Photos: a picture from a folder, another one every hour.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import {PAD, PAPER_GREY} from '../draw.js';
import {listFolder} from '../read.js';

const TYPES = /\.(jpe?g|png|webp|avif|heic|heif|jxl|tiff?)$/i;

// FNV-1a: any even spread will do
const hash = text => [...text].reduce((h, c) => Math.imul(h ^ c.codePointAt(0), 16777619) >>> 0, 2166136261);

/// The same picture for the whole hour, a different one the next; `seed` tells two widgets apart
export function choose(names, hour, seed) {
    const score = name => hash(`${hour}|${seed}|${name}`);
    return names.length ? names.reduce((a, b) => (score(a) > score(b) ? a : b)) : null;
}

export class Photos {
    static id = 'photos';
    static title = 'Photos';
    static about = 'A picture from a folder you choose, a new one every hour.';
    static icon = 'image';
    static sizes = ['small', 'medium', 'large'];
    static opens = [];
    static paper = PAPER_GREY;
    static options = [
        {key: 'folder', type: 'folder', label: 'Folder', default: ''},
    ];

    interval = 60;

    constructor(host) {
        this._host = host;
        this._folder = host.options.folder || GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_PICTURES) || GLib.get_home_dir();
        this._path = null;
    }

    async update() {
        if (this._host.demo)
            return;
        const names = (await listFolder(this._folder)).filter(n => TYPES.test(n) && !n.startsWith('.'));
        const name = choose(names, Math.floor(this._host.now.to_unix() / 3600), this._host.size);
        this._path = name && GLib.build_filenamev([this._folder, name]);
        this._looked = true;
    }

    open() {
        if (this._path)
            Gio.AppInfo.launch_default_for_uri(GLib.filename_to_uri(this._path, null), null);
        return true;
    }

    draw(p, w, h) {
        if (this._host.demo) {
            this._landscape(p, w, h);
            return;
        }
        const picture = this._path && this._host.picture(this._path, 2 * Math.max(w, h));
        if (picture)
            this._shown = picture;      // stays until the next one is there
        p.card(w, h);
        if (this._shown && this._path) {
            p.picture(this._shown, 0, 0, w, h, 22);
            this._edge(p, w, h);
        } else if (this._looked && !this._path) {
            p.set(p.C.text2);
            p.icon('image', 22, PAD, 40);
            p.font('regular', 12);
            p.wrap('No pictures in this folder. Right-click and choose Edit to pick another.', w - 2 * PAD, 5)
                .forEach((line, i) => p.text(line, PAD, 66 + i * 16));
        }
    }

    _edge(p, w, h) {
        p.roundRect(0.5, 0.5, w - 1, h - 1, 21.5);
        p.set([1, 1, 1, 0.16]);
        p.cr.setLineWidth(1);
        p.cr.stroke();
    }

    // the gallery's sample: hills, so that no photograph has to be shipped
    _landscape(p, w, h) {
        const {cr} = p;
        cr.save();
        p.roundRect(0, 0, w, h, 22);
        cr.clip();
        p.gradient(0, h, [0.36, 0.55, 0.85, 1], [0.99, 0.80, 0.62, 1]);
        cr.paint();
        p.circle(w * 0.7, h * 0.42, h * 0.09);
        p.set([1, 0.95, 0.82, 1]);
        cr.fill();
        [[0.62, 0.10, [0.42, 0.48, 0.66]], [0.74, 0.08, [0.27, 0.36, 0.50]], [0.88, 0.06, [0.14, 0.22, 0.30]]].forEach(([y, high, color], i) => {
            cr.newPath();
            cr.moveTo(0, h);
            for (let x = 0; x < w + 4; x += 4)
                cr.lineTo(x, h * (y - high * Math.sin(x / h * (2.2 + i * 0.7) + i * 1.9)));
            cr.lineTo(w, h);
            cr.closePath();
            p.set([...color, 1]);
            cr.fill();
        });
        cr.restore();
        this._edge(p, w, h);
    }
}
