// SPDX-FileCopyrightText: 2026 Orchard contributors
// SPDX-License-Identifier: GPL-3.0-or-later

// The gallery: every kind of widget on the left, the chosen one in each of its sizes on
// the right. A click adds it; dragging puts it where you let go.
import Clutter from 'gi://Clutter';
import St from 'gi://St';

import {springTo} from '../spring.js';
import {Drawing, Symbol} from './card.js';
import {CELL, GAP, RADIUS} from './grid.js';
import {KINDS} from './kinds/index.js';
import {destroyLater} from './later.js';

const WIDTH = 900, HEIGHT = 356, PANEL_RADIUS = 26;
const LIST_WIDTH = 218;
const ZOOM = 0.62;          // a large widget still fits next to the list
const DRAG_PX = 6;
const SIZE_NAMES = {small: 'Small', medium: 'Medium', large: 'Large'};

export class Gallery {
    constructor(desk, root, bottom, close) {
        this._desk = desk;
        this._close = close;
        const f = desk.factor, w = Math.min(WIDTH * f, root.width - 40), h = HEIGHT * f;
        this.actor = new St.Widget({style_class: `orchard-panel ${desk.glass.dark ? 'orchard-dark' : 'orchard-light'}`,
            reactive: true, layout_manager: new Clutter.BinLayout()});
        this.actor.set_position(Math.round((root.width - w) / 2), Math.round(root.height - bottom - h));
        this.actor.set_size(w, h);
        desk.glass.add(this.actor, 'panel', Math.round(PANEL_RADIUS * f));

        const row = new St.BoxLayout({style_class: 'orchard-gallery', x_expand: true, y_expand: true});
        row.add_child(this._buildList());
        this._page = new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL, style_class: 'orchard-gallery-page',
            x_expand: true, y_expand: true});
        row.add_child(this._page);
        this.actor.add_child(row);
        root.add_child(this.actor);

        this._filter('');
        this.actor.translation_y = h + bottom;
        springTo(this.actor, {translation_y: 0}, {duration: 0.4, bounce: 0.06});
        this._entry.grab_key_focus();
    }

    _buildList() {
        const column = new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL, style_class: 'orchard-gallery-list',
            width: LIST_WIDTH * this._desk.factor});
        this._entry = new St.Entry({style_class: 'orchard-entry', hint_text: 'Search Widgets', can_focus: true, x_expand: true});
        this._entry.set_primary_icon(new St.Icon({icon_name: 'edit-find-symbolic', icon_size: 14}));
        this._entry.clutter_text.connect('text-changed', () => this._filter(this._entry.get_text()));
        this._entry.clutter_text.connect('key-press-event', (_t, event) => {
            const step = {[Clutter.KEY_Down]: 1, [Clutter.KEY_Up]: -1}[event.get_key_symbol()];
            if (!step)
                return Clutter.EVENT_PROPAGATE;
            const kinds = [...this._rows.keys()], next = kinds[kinds.indexOf(this._kind) + step];
            if (next)
                this._select(next);
            return Clutter.EVENT_STOP;
        });
        column.add_child(this._entry);
        this._list = new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL, style_class: 'orchard-gallery-rows', x_expand: true});
        this._scroll = new St.ScrollView({x_expand: true, y_expand: true, child: this._list,
            hscrollbar_policy: St.PolicyType.NEVER, vscrollbar_policy: St.PolicyType.EXTERNAL});
        column.add_child(this._scroll);
        return column;
    }

    _filter(text) {
        const want = text.trim().toLocaleLowerCase();
        const kinds = [...KINDS.values()].filter(k => `${k.title} ${k.about}`.toLocaleLowerCase().includes(want));
        this._list.destroy_all_children();
        this._rows = new Map(kinds.map(kind => {
            const row = new St.BoxLayout({style_class: 'orchard-gallery-kind', x_expand: true});
            row.add_child(new Symbol(kind.icon, 16 * this._desk.factor));
            row.add_child(new St.Label({text: kind.title, y_align: Clutter.ActorAlign.CENTER}));
            const button = new St.Button({child: row, style_class: 'orchard-gallery-row', x_expand: true, can_focus: false,
                accessible_name: kind.title});
            button.connect('clicked', () => this._select(kind));
            this._list.add_child(button);
            return [kind, button];
        }));
        this._select(kinds.includes(this._kind) ? this._kind : kinds[0] ?? null);
    }

    _select(kind) {
        for (const [k, button] of this._rows)
            button[k === kind ? 'add_style_pseudo_class' : 'remove_style_pseudo_class']('checked');
        const button = this._rows.get(kind);
        if (button) {
            const {vadjustment} = this._scroll, {y1, y2} = button.get_allocation_box();
            if (y1 < vadjustment.value)
                vadjustment.value = y1;
            else if (y2 > vadjustment.value + vadjustment.page_size)
                vadjustment.value = y2 - vadjustment.page_size;
        }
        if (kind === this._kind && kind)
            return;
        this._kind = kind;
        this._page.destroy_all_children();
        if (!kind) {
            this._page.add_child(new St.Label({text: 'No Results', style_class: 'orchard-dim'}));
            return;
        }
        this._page.add_child(new St.Label({text: kind.title, style_class: 'orchard-title'}));
        this._about = new St.Label({text: kind.about, style_class: 'orchard-dim'});
        this._page.add_child(this._about);
        const samples = new St.BoxLayout({style_class: 'orchard-gallery-samples', x_expand: true, y_expand: true});
        for (const size of ['small', 'medium', 'large'].filter(s => kind.sizes.includes(s)))
            samples.add_child(this._sample(kind, size));
        this._page.add_child(samples);
    }

    _sample(kind, size) {
        const box = new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL, style_class: 'orchard-gallery-sample',
            y_align: Clutter.ActorAlign.END});
        const radius = Math.round(RADIUS * ZOOM * this._desk.factor);
        const button = new St.Button({style_class: 'orchard-gallery-widget', can_focus: true,
            accessible_name: `${kind.title}, ${SIZE_NAMES[size]}`, style: `border-radius: ${radius}px;`,
            child: this._drawing(kind, size)});
        // on the panel's light or dark glass a widget keeps its own look: a dark tile
        button.add_style_class_name(kind.paper ? 'orchard-paper' : 'orchard-tile');
        button.connect('clicked', () => {
            const card = this._desk.add(kind, size);
            if (card) {
                this._close();
                this._desk.edit.added(card);
            } else {
                this._full();
            }
        });
        button.connect('captured-event', (_b, event) => {
            const type = event.type();
            if (type === Clutter.EventType.BUTTON_PRESS) {
                this._pressed = event.get_coords();
            } else if (type === Clutter.EventType.BUTTON_RELEASE) {
                this._pressed = null;
            } else if (type === Clutter.EventType.MOTION && this._pressed) {
                const [x, y] = event.get_coords();
                if (Math.hypot(x - this._pressed[0], y - this._pressed[1]) > DRAG_PX) {
                    this._pressed = null;
                    this._dragOut(button, kind, size, x, y);
                    return Clutter.EVENT_STOP;
                }
            }
            return Clutter.EVENT_PROPAGATE;
        });
        box.add_child(button);
        box.add_child(new St.Label({text: SIZE_NAMES[size], style_class: 'orchard-dim', x_align: Clutter.ActorAlign.CENTER}));
        return box;
    }

    _drawing(kind, size) {
        const drawing = new Drawing(this._desk, kind, size, {}, {demo: true, zoom: ZOOM});
        const holder = new St.Widget({reactive: false});
        holder.set_size(drawing.width - 2, drawing.height - 2);     // without its empty edge
        holder.add_child(drawing);
        return holder;
    }

    _dragOut(button, kind, size, x, y) {
        button.fake_release();
        if (this._desk.addDragging(kind, size, x, y))
            this._close();
        else
            this._full();
    }

    _full() {
        if (this._about)
            this._about.text = 'There is no room for this size. Remove or move a widget first.';
    }

    close(now = false) {
        const {actor} = this;
        actor.reactive = false;
        springTo(actor, {translation_y: actor.height + 200}, {duration: 0.35});
        if (!now)       // otherwise it goes with the whole edit screen
            destroyLater(actor, 450, () => this._desk.glass.release(actor));
    }
}
