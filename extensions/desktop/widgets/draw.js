// SPDX-FileCopyrightText: 2026 DeskWidgets contributors
// SPDX-FileCopyrightText: 2026 Orchard contributors
// SPDX-License-Identifier: GPL-3.0-or-later AND MIT

// What the desktop widgets draw with. Ported from DeskWidgets' engine/lib.lua (MIT, see
// LICENSES/MIT-DeskWidgets.txt), with Pango for text and outlines for symbols.
//
// Everything is in "base" units: a small widget is 170 x 170, x and y start at the
// widget's own corner, and a text's y is its baseline.
import Cairo from 'cairo';
import Pango from 'gi://Pango';
import PangoCairo from 'gi://PangoCairo';
import {ICONS} from './icons.js';

export const PAD = 16;
const RADIUS = 22;

export const WEIGHT = {light: 300, regular: 400, medium: 500, semibold: 600, bold: 700};

export const hex = (h, a = 1) => [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16) / 255).concat(a);
const shade = (c, t) => [...c.slice(0, 3).map(v => (t > 0 ? v + (1 - v) * t : v * (1 + t))), c[3] ?? 1];
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);

// On glass, like a Mac's widgets: white text, fainter white for what matters less, and
// white symbols (measured 75 % and 53 % on a Mac; a little more here, because thin
// strokes come out lighter)
const GLASS = {
    dark: true, text: hex('FFFFFF', 0.78), text2: hex('FFFFFF', 0.62), text3: hex('FFFFFF', 0.5),
    accent: hex('FFFFFF'), ring: [shade(hex('FFFFFF'), -0.15), hex('FFFFFF')],
};
const PAPER = {
    dark: false, text: hex('1C1C1E'), text2: hex('3C3C43', 0.74), text3: hex('3C3C43', 0.48),
    accent: hex('1C1C1E'), ring: [hex('1C1C1E'), hex('1C1C1E')],
};
export const PAPER_YELLOW = hex('FFD60A');
export const PAPER_GREY = hex('D1D1D6');

/// '#62a0ea' or 'rgb(98,160,234)' as a colour; null if it is neither
export function colorOf(text) {
    if (/^#[0-9a-f]{6}/i.test(text ?? ''))
        return hex(text.slice(1, 7));
    const rgb = /^rgba?\((\d+), *(\d+), *(\d+)/.exec(text ?? '');
    return rgb ? [...rgb.slice(1, 4).map(v => v / 255), 1] : null;
}

// Pango layouts are costly to set up; the font descriptions are kept
const fonts = new Map();
function fontDescription(family, weight, size) {
    const id = `${family}|${weight}|${size}`;
    let font = fonts.get(id);
    if (!font) {
        font = new Pango.FontDescription();
        font.set_family(family);
        font.set_weight(WEIGHT[weight]);
        font.set_absolute_size(size * Pango.SCALE);
        if (fonts.size > 200)
            fonts.clear();
        fonts.set(id, font);
    }
    return font;
}

const outlines = new Map();
function outline(name) {
    let shape = outlines.get(name);
    if (!shape) {
        const steps = [...ICONS[name].matchAll(/([MLCZ])([^MLCZ]*)/g)]
            .map(([, kind, numbers]) => [kind, numbers ? numbers.split(' ').map(Number) : []]);
        const xs = [], ys = [];
        for (const [, n] of steps)
            n.forEach((v, i) => (i % 2 ? ys : xs).push(v));
        shape = {steps, left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys)};
        outlines.set(name, shape);
    }
    return shape;
}

export class Painter {
    /// paper: a colour for a widget with a card of its own (notes) instead of glass
    constructor(cr, family, paper = null) {
        this.cr = cr;
        this.paper = paper;
        this.C = paper ? PAPER : GLASS;
        this._family = family;
        this._layout = PangoCairo.create_layout(cr);
    }

    set(color, alpha = color[3] ?? 1) {
        this.cr.setSourceRGBA(color[0], color[1], color[2], alpha);
    }

    /// The text colour (white on glass) at some strength: lines, tracks, hands
    ink(alpha) {
        return this.C.dark ? [1, 1, 1, alpha] : [0, 0, 0, alpha];
    }

    // text

    font(weight, size) {
        this._layout.set_font_description(fontDescription(this._family, weight, size));
        return this;
    }

    width(text) {
        this._layout.set_attributes(null);
        this._layout.set_text(text, -1);
        return this._layout.get_size()[0] / Pango.SCALE;
    }

    /// align 'l', 'c' or 'r' around x. Returns the left edge.
    text(text, x, y, align = 'l') {
        const w = this.width(text);
        return this._show(x, y, w, align);
    }

    _show(x, y, w, align) {
        const left = align === 'c' ? x - w / 2 : align === 'r' ? x - w : x;
        this.cr.moveTo(left, y - this._layout.get_baseline() / Pango.SCALE);
        PangoCairo.show_layout(this.cr, this._layout);
        this.cr.newPath();
        return left;
    }

    /// Letter-spaced capitals
    spaced(text, x, y, spacing, align = 'l') {
        this._layout.set_text(text, -1);
        const attributes = new Pango.AttrList();
        attributes.insert(Pango.attr_letter_spacing_new(spacing * Pango.SCALE));
        this._layout.set_attributes(attributes);
        this._show(x, y, this._layout.get_size()[0] / Pango.SCALE, align);
        this._layout.set_attributes(null);
    }

    /// The text, or as much of it as fits with an ellipsis
    fit(text, room) {
        if (this.width(text) <= room)
            return text;
        const letters = [...text];
        let low = 0, high = letters.length;
        while (low < high) {
            const middle = Math.ceil((low + high) / 2);
            if (this.width(`${letters.slice(0, middle).join('').trimEnd()}…`) <= room)
                low = middle;
            else
                high = middle - 1;
        }
        return `${letters.slice(0, low).join('').replace(/[\s,.;:·-]+$/, '')}…`;
    }

    /// Word-wrapped lines, at most `lines`; the last one ends in an ellipsis if text is left over
    wrap(text, room, lines) {
        const out = [];
        for (const paragraph of text.split('\n')) {
            let line = '';
            for (const word of paragraph.split(/\s+/).filter(w => w)) {
                const longer = line ? `${line} ${word}` : word;
                if (!line || this.width(longer) <= room) {
                    line = longer;
                } else {
                    out.push(line);
                    line = word;
                }
            }
            out.push(line);
        }
        if (out.length > lines)
            out.splice(lines - 1, Infinity, out.slice(lines - 1).join(' '));
        while (out.length && !out[out.length - 1])
            out.pop();
        return out.map(line => this.fit(line, room));
    }

    /// "63" big and "%" small, centred together on x
    valueUnit(value, unit, x, y, size, weight = 'semibold') {
        const w1 = this.font(weight, size).width(value);
        const w2 = this.font('medium', size * 0.62).width(unit);
        const left = x - (w1 + w2) / 2;
        this.font(weight, size).text(value, left, y);
        this.font('medium', size * 0.62).text(unit, left + w1, y);
    }

    // symbols, aligned by what is visible of them

    /// y is the baseline. Returns the left edge.
    icon(name, size, x, y, align = 'l') {
        const shape = outline(name);
        const w = (shape.right - shape.left) * size;
        const left = align === 'c' ? x - w / 2 : align === 'r' ? x - w : x;
        this._fillOutline(shape, size, left - shape.left * size, y);
        return left;
    }

    iconMiddle(name, size, x, y) {
        const shape = outline(name);
        this._fillOutline(shape, size, x - (shape.left + shape.right) / 2 * size, y - (shape.top + shape.bottom) / 2 * size);
    }

    _fillOutline({steps}, size, x, y) {
        const cr = this.cr;
        cr.newPath();
        for (const [kind, n] of steps) {
            if (kind === 'M')
                cr.moveTo(x + n[0] * size, y + n[1] * size);
            else if (kind === 'L')
                cr.lineTo(x + n[0] * size, y + n[1] * size);
            else if (kind === 'C')
                cr.curveTo(x + n[0] * size, y + n[1] * size, x + n[2] * size, y + n[3] * size, x + n[4] * size, y + n[5] * size);
            else
                cr.closePath();
        }
        cr.fill();
    }

    // shapes

    roundRect(x, y, w, h, r) {
        const cr = this.cr;
        r = Math.max(0, Math.min(r, w / 2, h / 2));
        cr.newSubPath();
        cr.arc(x + w - r, y + r, r, -Math.PI / 2, 0);
        cr.arc(x + w - r, y + h - r, r, 0, Math.PI / 2);
        cr.arc(x + r, y + h - r, r, Math.PI / 2, Math.PI);
        cr.arc(x + r, y + r, r, Math.PI, 3 * Math.PI / 2);
        cr.closePath();
    }

    /// A picture that fills the rectangle; what sticks out is cut off
    picture(surface, x, y, w, h, radius) {
        const cr = this.cr, sw = surface.getWidth(), sh = surface.getHeight();
        const scale = Math.max(w / sw, h / sh);
        cr.save();
        this.roundRect(x, y, w, h, radius);
        cr.clip();
        cr.translate(x + (w - sw * scale) / 2, y + (h - sh * scale) / 2);
        cr.scale(scale, scale);
        cr.setSourceSurface(surface, 0, 0);
        cr.paint();
        cr.restore();
    }

    circle(x, y, r) {
        this.cr.newPath();
        this.cr.arc(x, y, r, 0, 2 * Math.PI);
    }

    /// A straight line with round ends
    line(x1, y1, x2, y2, width) {
        const cr = this.cr;
        cr.setLineCap(1);
        cr.setLineWidth(width);
        cr.moveTo(x1, y1);
        cr.lineTo(x2, y2);
        cr.stroke();
    }

    divider(x, y, w) {
        this.set(this.ink(0.16));
        this.cr.rectangle(x, y, w, 1);
        this.cr.fill();
    }

    /// The widget's own card; on glass there is none
    card(w, h) {
        if (!this.paper)
            return;
        const cr = this.cr;
        this.roundRect(0, 0, w, h, RADIUS);
        this.gradient(0, h, shade(this.paper, 0.12), shade(this.paper, -0.12));
        cr.fill();
        this.roundRect(0.5, 0.5, w - 1, h - 1, RADIUS - 0.5);
        this.gradient(0, h, [1, 1, 1, 0.45], [1, 1, 1, 0.12]);
        cr.setLineWidth(1);
        cr.stroke();
    }

    /// Fills or strokes what comes next with a gradient from y0 to y1
    gradient(y0, y1, from, to) {
        const gradient = new Cairo.LinearGradient(0, y0, 0, y1);
        gradient.addColorStopRGBA(0, ...from);
        gradient.addColorStopRGBA(1, ...to);
        this.cr.setSource(gradient);
    }

    /// Symbol and title on the left, a note (with its own symbol) on the right
    header(w, icon, title, note = '', noteIcon = null) {
        this.set(this.C.accent);
        this.icon(icon, 14, PAD, 31);
        this.set(this.C.text2);
        this.font('semibold', 13).text(this.fit(title, w - 2 * PAD - 20), PAD + 20, 30);
        const room = w - 2 * PAD - 32 - this.width(title) - (noteIcon ? 15 : 0);
        if (!note || room < 20)
            return;
        this.set(this.C.text3);
        const left = this.font('regular', 11).text(this.fit(note, room), w - PAD, 30, 'r');
        if (noteIcon)
            this.icon(noteIcon, 11, left - 4, 31, 'r');
    }

    /// A ring filled clockwise from the top; value 0..1
    ring(x, y, r, width, value, [from, to] = this.C.ring) {
        const cr = this.cr, start = -Math.PI / 2, STEPS = 24;
        value = Math.max(0, Math.min(value || 0, 1));
        cr.setLineWidth(width);
        cr.setLineCap(0);
        this.circle(x, y, r);
        this.set(from, 0.2);
        cr.stroke();
        if (value <= 0)
            return;
        // round ends, then the ring in short pieces that go from one colour to the other
        this.circle(x, y - r, width / 2);
        this.set(from);
        cr.fill();
        const total = value * 2 * Math.PI, pieces = Math.max(1, Math.ceil(value * STEPS));
        for (let i = 0; i < pieces; i++) {
            this.set(mix(from, to, (i + 0.5) / pieces));
            cr.newPath();
            cr.arc(x, y, r, start + total * i / pieces, Math.min(start + total * (i + 1) / pieces + 0.015, start + total));
            cr.stroke();
        }
        this.circle(x + r * Math.cos(start + total), y + r * Math.sin(start + total), width / 2);
        this.set(to);
        cr.fill();
    }

    bar(x, y, w, h, value, color = this.C.accent) {
        this.roundRect(x, y, w, h, h / 2);
        this.set(this.ink(this.C.dark ? 0.15 : 0.1));
        this.cr.fill();
        value = Math.max(0, Math.min(value || 0, 1));
        if (!value)
            return;
        this.roundRect(x, y, Math.max(h, w * value), h, h / 2);
        this.set(color);
        this.cr.fill();
    }
}

export const WARNING = hex('FFD60A');
export const ALARM = hex('FF5E4D');
