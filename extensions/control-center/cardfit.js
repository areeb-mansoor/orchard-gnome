// SPDX-FileCopyrightText: 2026 Orchard contributors
// SPDX-License-Identifier: GPL-3.0-or-later

// Makes room for a tall detail card. A card pushes the rows below it down, and the
// Sound card with its equalizer can push the last ones off the screen. While it is
// open, as many rows as needed are hidden, from the bottom up; they come back when
// it closes.

import GLib from 'gi://GLib';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {GAP, WIDTH} from './layout.js';

const EDGE = 12;        // px kept free at the bottom of the screen

export class CardFit {
    /// menu: Control Center's menu. item: the tile or slider that owns the card.
    constructor(menu, item) {
        this._menu = menu;
        this._item = item;
        this._hidden = [];
        this._idleId = 0;
        item.menu.connectObject('open-state-changed', (_m, open) => this._queue(open), this);
        menu.connectObject('open-state-changed', (_m, open) => {
            if (!open)
                this._queue(false);
        }, this);
        item.connectObject('destroy', () => (this._item = null), this);
    }

    // Never inside the click itself: hiding something while GNOME Shell 50 is
    // still delivering an event to it brings the shell down.
    _queue(open) {
        if (this._idleId)
            GLib.source_remove(this._idleId);
        this._idleId = GLib.idle_add(GLib.PRIORITY_HIGH_IDLE, () => {
            this._idleId = 0;
            this._restore();
            if (open && this._item?.menu.isOpen)
                this._fit();
            return GLib.SOURCE_REMOVE;
        });
    }

    _fit() {
        const grid = this._menu._grid;
        const layout = grid?.layout_manager;
        const monitor = Main.layoutManager.primaryMonitor;
        if (!layout?._pack || !monitor)
            return;
        const {rows, spots} = layout._pack(grid);
        const own = spots.get(this._item);
        if (!own)
            return;
        const [, top] = grid.get_transformed_position();
        // the card's full height, not where its opening animation has got to
        const [, card] = this._item.menu.box.get_preferred_height(WIDTH);
        let bottom = top + card + rows.reduce((sum, row) => sum + row.height + GAP, 0);
        const limit = monitor.y + monitor.height - EDGE;
        for (let r = rows.length - 1; r > own.row && bottom > limit; r--) {
            for (const [child, spot] of spots) {
                if (spot.row === r) {
                    child.hide();
                    this._hidden.push(child);
                }
            }
            bottom -= rows[r].height + GAP;
        }
    }

    _restore() {
        for (const child of this._hidden)
            child.show();
        this._hidden = [];
    }

    destroy() {
        if (this._idleId)
            GLib.source_remove(this._idleId);
        this._idleId = 0;
        this._item?.menu.disconnectObject(this);
        this._item?.disconnectObject(this);
        this._menu.disconnectObject(this);
        this._restore();
    }
}
