// SPDX-FileCopyrightText: 2026 DeskWidgets contributors
// SPDX-FileCopyrightText: 2026 Orchard contributors
// SPDX-License-Identifier: GPL-3.0-or-later AND MIT

// The grid the desktop widgets sit on. Ported from DeskWidgets' grid.py (MIT, see
// LICENSES/MIT-DeskWidgets.txt). A cell holds one small widget; medium is two cells
// side by side, large is two by two. Nothing here touches the shell, so
// tests/widgets/ can run it on its own.

export const SIZES = {small: [1, 1], medium: [2, 1], large: [2, 2]};
export const CELL = 170;
export const GAP = 16;
export const RADIUS = 22;
const SIDE = 24;            // at least this much is free left and right
const TOP = 30;             // below the menu bar
const BOTTOM = 16;          // above the Dock

export function sizePx(size) {
    const [w, h] = SIZES[size];
    return [w * CELL + (w - 1) * GAP, h * CELL + (h - 1) * GAP];
}

const key = (col, row) => `${col},${row}`;

export class Grid {
    /// The usable part of the screen: {x, y, width, height}
    constructor(area) {
        const pitch = CELL + GAP;
        this.cols = Math.max(0, Math.floor((area.width - 2 * SIDE + GAP) / pitch));
        this.rows = Math.max(0, Math.floor((area.height - TOP - BOTTOM + GAP) / pitch));
        this.x0 = area.x + Math.floor((area.width - (this.cols * pitch - GAP)) / 2);
        this.y0 = area.y + TOP;
    }

    /// Where a widget's top left corner is
    xy(col, row) {
        return [this.x0 + col * (CELL + GAP), this.y0 + row * (CELL + GAP)];
    }

    fits(col, row, size) {
        const [w, h] = SIZES[size];
        return col >= 0 && row >= 0 && col + w <= this.cols && row + h <= this.rows;
    }

    cells(col, row, size) {
        const [w, h] = SIZES[size];
        const out = [];
        for (let c = col; c < col + w; c++) {
            for (let r = row; r < row + h; r++)
                out.push(key(c, r));
        }
        return out;
    }

    isFree(col, row, size, taken) {
        return this.fits(col, row, size) && !this.cells(col, row, size).some(c => taken.has(c));
    }

    /// The cell closest to a position on the screen
    nearest(x, y, size) {
        const [w, h] = SIZES[size];
        const clamp = (v, max) => Math.max(0, Math.min(Math.round(v), Math.max(0, max)));
        return [clamp((x - this.x0) / (CELL + GAP), this.cols - w), clamp((y - this.y0) / (CELL + GAP), this.rows - h)];
    }

    /// The free spot closest to a cell, or null when nothing fits
    freeNear(col, row, size, taken) {
        let best = null, distance = Infinity;
        for (let r = 0; r < this.rows; r++) {
            for (let c = 0; c < this.cols; c++) {
                const d = (c - col) ** 2 + (r - row) ** 2;
                if (d < distance && this.isFree(c, r, size, taken))
                    [best, distance] = [[c, r], d];
            }
        }
        return best;
    }

    /// Where a new widget goes: down the left side first. Desktop icons start on the right.
    firstFree(size, taken) {
        const last = this.cols - SIZES[size][0];
        for (let c = 0; c <= last; c++) {
            for (let r = 0; r < this.rows; r++) {
                if (this.isFree(c, r, size, taken))
                    return [c, r];
            }
        }
        return null;
    }

    /// Cells used by the given placed widgets ({col, row, size}), leaving one out
    taken(widgets, except = null) {
        const out = new Set();
        for (const w of widgets) {
            if (w !== except) {
                for (const cell of this.cells(w.col, w.row, w.size))
                    out.add(cell);
            }
        }
        return out;
    }

    /// Where everything goes on this screen: Map of widget -> [col, row], or null if there is
    /// no room. A saved place that is free is kept; on a smaller screen the others move to the
    /// closest free spot. The saved places are not changed, so they return with the big screen.
    arrange(widgets) {
        const taken = new Set(), out = new Map();
        const put = (w, spot) => {
            out.set(w, spot);
            for (const cell of spot ? this.cells(...spot, w.size) : [])
                taken.add(cell);
        };
        const later = [];
        for (const w of widgets) {
            if (this.isFree(w.col, w.row, w.size, taken))
                put(w, [w.col, w.row]);
            else
                later.push(w);
        }
        for (const w of later)
            put(w, this.freeNear(w.col, w.row, w.size, taken));
        return out;
    }
}
