// SPDX-FileCopyrightText: 2026 Orchard contributors
// SPDX-License-Identifier: GPL-3.0-or-later

// Shortcuts: buttons that open apps. Until some are chosen, those in the Dock.
import {PAD, hex} from '../draw.js';

const DEMO = [['music', 'FF5E6C'], ['calendar', '4C8DFF'], ['note', 'FFB020'], ['image', '35C26B'],
    ['clock', '8E6CF0'], ['globe', '2FB5C7'], ['phone', '5DC94F'], ['gamepad', 'F0708F']];

export class Shortcuts {
    static id = 'shortcuts';
    static title = 'Shortcuts';
    static about = 'Buttons that open the apps you choose.';
    static icon = 'apps';
    static sizes = ['small', 'medium'];
    static opens = [];
    static options = [
        {key: 'apps', type: 'apps', label: 'Apps', most: 8, default: []},
    ];

    interval = 0;

    constructor(host) {
        this._host = host;
    }

    /// A click between the buttons opens nothing
    open() {
        return true;
    }

    draw(p, w, h) {
        const {demo, size, options} = this._host, columns = size === 'small' ? 2 : 4;
        const apps = demo ? DEMO : options.apps.length ? options.apps : this._host.favorites();
        const cw = (w - PAD) / columns, ch = (h - PAD) / 2, side = 52;
        apps.slice(0, columns * 2).forEach((app, i) => {
            const x = PAD / 2 + cw * (i % columns + 0.5), y = PAD / 2 + ch * (Math.floor(i / columns) + 0.5);
            if (demo) {
                p.roundRect(x - 23, y - 23, 46, 46, 11);
                p.set(hex(app[1]));
                p.cr.fill();
                p.set([1, 1, 1, 0.95]);
                p.iconMiddle(app[0], 26, x, y);
                return;
            }
            const icon = this._host.appIcon(app, side * 2);
            if (icon)
                p.picture(icon, x - side / 2, y - side / 2, side, side, 0);
            this._host.spot(x - cw / 2, y - ch / 2, cw, ch, () => this._host.openApp(app));
        });
    }
}
