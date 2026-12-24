// SPDX-FileCopyrightText: 2026 Orchard contributors
// SPDX-License-Identifier: GPL-3.0-or-later

// macOS Control Center layout for GNOME's quick settings grid.
//
// GNOME lays tiles out in two equal columns. macOS uses a four-unit grid:
//   round button   1 x 1      (simple toggles)
//   capsule        2 x 1      (icon disc + name + status)
//   square         2 x 2      (Now Playing)
//   wide           4 x auto   (sliders, Edit Controls)
// Every unit is UNIT px, so round buttons are true circles and a capsule is
// exactly two rounds plus the gap. Items are placed first-fit in the order
// given by their `_macOrder` (extension.js), like the Mac's own packing.
//
// Round buttons marked `_macStrip` all go into one strip, at the place of the
// first of them: up to four are ordinary 72 px circles, more shrink so that
// they still fit one row when fitStrip is true. The user chose fitStrip = false:
// full-size circles, four to a row, the rest wrapping onto the next row.
//
// Tile detail cards keep GNOME's behaviour: the card opens under the row of
// the tile it belongs to and pushes the rows below it down.
import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';

export const UNIT = 72;
export const GAP = 12;
export const COLUMNS = 4;
export const WIDTH = COLUMNS * UNIT + (COLUMNS - 1) * GAP;

const SIZES = {round: [1, 1], capsule: [2, 1], square: [2, 2]};

const MacLayoutMeta = GObject.registerClass({
    Properties: {
        // set by QuickSettingsMenu.addItem(); kept so that call keeps working
        'column-span': GObject.ParamSpec.int('column-span', null, null,
            GObject.ParamFlags.READWRITE, 1, 100, 1),
    },
}, class MacControlCenterLayoutMeta extends Clutter.LayoutMeta {});

export function kindOf(child) {
    if (child._macKind)
        return child._macKind;
    if (child.has_style_class_name?.('mac-cc-media'))
        return 'square';
    if (child.has_style_class_name?.('quick-toggle-has-menu'))
        return 'capsule';
    if (child.has_style_class_name?.('quick-toggle') && !child.has_style_class_name('background-apps-quick-toggle'))
        return 'round';
    return 'wide';
}

export const MacControlCenterLayout = GObject.registerClass(
class MacControlCenterLayout extends Clutter.LayoutManager {
    _init(overlay) {
        super._init();
        this._overlay = overlay;
        this.fitStrip = false;   // user chose full-size circles, four to a row (2026-11-14)
    }

    vfunc_get_child_meta_type() {
        return MacLayoutMeta.$gtype;
    }

    _items(container) {
        const items = [];
        let i = 0;
        for (const child of container) {
            if (child === this._overlay || !child.visible)
                continue;
            items.push({child, order: child._macOrder ?? 500, index: i++});
        }
        items.sort((a, b) => a.order - b.order || a.index - b.index);
        return items.map(i => i.child);
    }

    // -> [{wide: child | null, cells: [child | null x4], height}], plus where each child sits
    _pack(container) {
        const rows = [];
        const spots = new Map();
        const unitRow = () => {
            const row = {wide: null, cells: new Array(COLUMNS).fill(null), height: UNIT};
            rows.push(row);
            return row;
        };
        const free = (r, c, w, h) => {
            for (let y = r; y < r + h; y++) {
                const row = rows[y];
                if (row && (row.wide || row.strip || row.cells.slice(c, c + w).some(Boolean)))
                    return false;
            }
            return true;
        };
        const items = this._items(container);
        const strip = items.filter(c => c._macStrip && kindOf(c) === 'round');
        let stripDone = false;
        for (const child of items) {
            if (strip.includes(child)) {
                if (stripDone)
                    continue;
                stripDone = true;
                const n = strip.length;
                const perRow = this.fitStrip ? n : COLUMNS;
                const size = Math.min(UNIT, Math.floor((WIDTH - (perRow - 1) * GAP) / perRow));
                for (let i = 0; i < n; i += perRow) {
                    rows.push({wide: null, strip: true, cells: [], height: size});
                    strip.slice(i, i + perRow).forEach((c, j) =>
                        spots.set(c, {row: rows.length - 1, col: j, w: 1, h: 1, size}));
                }
                continue;
            }
            const kind = kindOf(child);
            if (kind === 'wide') {
                const [, height] = child.get_preferred_height(WIDTH);
                rows.push({wide: child, cells: [], height});
                spots.set(child, {row: rows.length - 1, col: 0, w: COLUMNS, h: 1});
                continue;
            }
            const [w, h] = SIZES[kind];
            let placed = false;
            for (let r = 0; !placed; r++) {
                if (rows[r]?.wide || rows[r]?.strip)
                    continue;
                for (let c = 0; c + w <= COLUMNS && !placed; c++) {
                    if (!free(r, c, w, h))
                        continue;
                    for (let y = r; y < r + h; y++) {
                        const row = rows[y] ?? unitRow();
                        row.cells.fill(child, c, c + w);
                    }
                    spots.set(child, {row: r, col: c, w, h});
                    placed = true;
                }
                if (r > rows.length + 2)
                    break;      // cannot happen; guards against an endless loop
            }
        }
        return {rows, spots};
    }

    vfunc_get_preferred_width(_container, _forHeight) {
        return [WIDTH, WIDTH];
    }

    vfunc_get_preferred_height(container, forWidth) {
        const {rows} = this._pack(container);
        let [, height] = this._overlay.get_preferred_height(forWidth);
        for (const row of rows)
            height += row.height;
        height += Math.max(rows.length - 1, 0) * GAP;
        return [height, height];
    }

    vfunc_allocate(container, box) {
        const {rows, spots} = this._pack(container);
        const [, overlayHeight] = this._overlay.get_preferred_height(box.get_width());
        this._overlay.allocate_available_size(0, 0, box.get_width(), overlayHeight);

        // top edge of every row; an open detail card pushes later rows down
        const tops = [];
        let y = box.y1;
        rows.forEach((row, r) => {
            tops.push(y);
            y += row.height + GAP;
            const open = c => c?.menu?.actor.visible && spots.get(c).row + spots.get(c).h - 1 === r;
            if (open(row.wide) || row.cells.some(open))
                y += overlayHeight;
        });

        const childBox = new Clutter.ActorBox();
        for (const [child, spot] of spots) {
            if (spot.size) {
                childBox.set_origin(box.x1 + spot.col * (spot.size + GAP), tops[spot.row]);
                childBox.set_size(spot.size, spot.size);
                child.allocate(childBox);
                continue;
            }
            const last = spot.row + spot.h - 1;
            const height = tops[last] + rows[last].height - tops[spot.row];
            childBox.set_origin(box.x1 + spot.col * (UNIT + GAP), tops[spot.row]);
            childBox.set_size(spot.w * UNIT + (spot.w - 1) * GAP, height);
            child.allocate(childBox);
        }
    }
});
