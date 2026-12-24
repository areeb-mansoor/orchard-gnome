// SPDX-FileCopyrightText: 2026 DeskWidgets contributors
// SPDX-FileCopyrightText: 2026 Orchard contributors
// SPDX-License-Identifier: GPL-3.0-or-later AND MIT

// Notes: a yellow note with your own text. Drawing after DeskWidgets' note widget (MIT).
import {PAD, PAPER_YELLOW} from '../draw.js';

const TEXT_SIZE = {small: 13.5, medium: 15, large: 18};

export class Note {
    static id = 'note';
    static title = 'Notes';
    static about = 'A note with your own text.';
    static icon = 'note';
    static sizes = ['small', 'medium', 'large'];
    static opens = [];
    static paper = PAPER_YELLOW;
    static options = [
        {key: 'title', type: 'text', label: 'Title', default: 'Note'},
        {key: 'text', type: 'long', label: 'Text', default: ''},
    ];

    interval = 0;

    constructor(host) {
        this._host = host;
    }

    draw(p, w, h) {
        const {options, size, demo} = this._host;
        const text = options.text || (demo ? 'Milk, bread, coffee\nCall the bike shop' : 'Right-click and choose Edit to write something.');
        const px = TEXT_SIZE[size], line = px * 1.33;
        p.card(w, h);
        let y = 32;
        if (options.title) {
            p.set(p.C.text);
            p.icon('pin', 13, PAD, 31);
            p.font('semibold', 13.5).text(p.fit(options.title, w - 2 * PAD - 20), PAD + 19, 30);
            y = 38 + px * 1.3;
        }
        p.set(p.C.text2);
        p.font('regular', px);
        p.wrap(text, w - 2 * PAD, Math.max(1, Math.floor((h - 12 - y) / line) + 1))
            .forEach((s, i) => p.text(s, PAD, y + i * line));
    }
}
