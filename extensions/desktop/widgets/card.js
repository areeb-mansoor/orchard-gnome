// SPDX-FileCopyrightText: 2026 Orchard contributors
// SPDX-License-Identifier: GPL-3.0-or-later

// One widget on the desktop: its glass, its drawing and its clock tick. Also the smaller,
// lifeless copies the gallery shows.
import Atk from 'gi://Atk';
import Clutter from 'gi://Clutter';
import GObject from 'gi://GObject';
import St from 'gi://St';

import {Painter} from './draw.js';
import {RADIUS, sizePx} from './grid.js';
import {KINDS, optionsFor} from './kinds/index.js';

// An empty pixel all round: a picture that is turned a little has smooth edges only inside itself
const SOFT = 1;

/// What a widget draws on. `desk` knows the time, the font and the network.
export const Drawing = GObject.registerClass(
class OrchardWidgetDrawing extends St.DrawingArea {
    _init(desk, kind, size, saved, {demo = false, zoom = 1} = {}) {
        const [w, h] = sizePx(size);
        const factor = desk.factor * zoom;
        super._init({width: Math.round(w * factor) + 2 * SOFT, height: Math.round(h * factor) + 2 * SOFT, reactive: false});
        this.set_position(-SOFT, -SOFT);
        this._size = [w, h];
        this._factor = factor;
        this._kind = kind;
        this._desk = desk;
        const area = this;
        this._host = {
            options: optionsFor(kind, saved), size, demo,
            get now() {
                return desk.now;
            },
            clock: () => desk.seconds,
            redraw: () => area._alive && area.queue_repaint(),
            network: name => desk.network(name),
            get weekStart() {
                return desk.weekStart;
            },
            get agenda() {
                return desk.agenda;
            },
            get music() {
                return desk.music;
            },
            picture: (uri, side) => desk.picture(uri, side * desk.factor, this._host.redraw),
            appIcon: (id, side) => desk.appIcon(id, side * desk.factor),
            openApp: id => desk.openApp(id),
            favorites: () => desk.favorites(),
            spot: (...spot) => this._spots.push(spot),
        };
        this._spots = [];
        this._alive = true;
        this.connect('destroy', () => {
            this._alive = false;
            this._guard(() => this._widget?.destroy?.());
        });
        this._guard(() => {
            this._widget = new kind(this._host);
        });
        this.refresh();
    }

    get interval() {
        return this._widget?.interval ?? 0;
    }

    // A widget that fails says so on itself; it must never reach the rest of the desktop
    _guard(action) {
        try {
            return action();
        } catch (e) {
            this._fail(e);
            return null;
        }
    }

    _fail(error) {
        if (!this._failed)
            logError(error, `orchard: the ${this._kind.id} widget`);
        this._failed = true;
    }

    /// A click at a place in the widget; true if the widget did something with it
    click(x, y) {
        const hit = this._spots.find(([sx, sy, w, h]) => x >= sx && y >= sy && x < sx + w && y < sy + h);
        return !!this._guard(() => {
            if (!hit)
                return this._widget.open?.();
            hit[4]();
            return true;
        });
    }

    /// Fetches what it shows, then draws it
    async refresh() {
        if (this._busy || !this._alive)
            return;
        this._busy = true;
        try {
            await this._widget?.update?.();
        } catch (e) {
            this._fail(e);
        }
        this._busy = false;
        if (this._alive)
            this.queue_repaint();
    }

    vfunc_repaint() {
        const cr = this.get_context();
        const [w, h] = this._size;
        this._spots = [];
        try {
            cr.translate(SOFT, SOFT);
            cr.scale(this._factor, this._factor);
            const p = new Painter(cr, this._desk.fontFamily, this._kind.paper);
            if (!this._failed)
                this._guard(() => this._widget.draw(p, w, h));
            if (this._failed) {
                cr.setOperator(0);      // clear what was drawn before it failed
                cr.paint();
                cr.setOperator(2);
                p.card(w, h);
                p.set(p.C.text2);
                p.font('regular', 11.5);
                p.wrap(`${this._kind.title} ran into a problem.`, w - 32, 3).forEach((line, i) => p.text(line, 16, 30 + i * 16));
            }
        } finally {
            cr.$dispose();
        }
    }
});

/// One of the widgets' symbols, in the text colour of where it is
export const Symbol = GObject.registerClass(
class OrchardSymbol extends St.DrawingArea {
    _init(name, size) {
        super._init({width: size, height: size, reactive: false, y_align: Clutter.ActorAlign.CENTER});
        this._name = name;
    }

    vfunc_repaint() {
        const cr = this.get_context(), [w, h] = this.get_surface_size();
        const color = this.get_theme_node().get_foreground_color();
        const p = new Painter(cr, 'sans-serif');
        p.set([color.red / 255, color.green / 255, color.blue / 255, color.alpha / 255]);
        p.iconMiddle(this._name, h, w / 2, h / 2);
        cr.$dispose();
    }
});

export const WidgetCard = GObject.registerClass(
class OrchardWidgetCard extends St.Widget {
    _init(desk, entry) {
        super._init({
            name: `orchard-widget-${entry.id}`, reactive: true, track_hover: true,
            accessible_role: Atk.Role.PANEL,
        });
        this.set_pivot_point(0.5, 0.5);
        this.desk = desk;
        this.entry = entry;
        this.kind = KINDS.get(entry.kind);
        this.accessible_name = this.kind.title;
        this.connect('destroy', () => {
            this._gone = true;
            this._plate?.destroy();
            this._plate = null;
        });
        this.rebuild();
    }

    /// After a change of size, options, scale or font
    rebuild() {
        const [w, h] = sizePx(this.entry.size), f = this.desk.factor;
        this.set_size(Math.round(w * f), Math.round(h * f));
        this._drawing?.destroy();
        this._drawing = new Drawing(this.desk, this.kind, this.entry.size, this.entry.options);
        this.add_child(this._drawing);
        if (!this.kind.paper)
            this._plate ??= this.desk.glass.add(this, 'widget', Math.round(RADIUS * f));
        if (this._remove)
            this.set_child_above_sibling(this._remove, null);
    }

    /// Called every second with whole seconds since 1970
    tick(second) {
        const every = this._drawing.interval;
        if (every && second % every === 0)
            this._drawing.refresh();
    }

    refresh() {
        this._drawing.refresh();
    }

    /// x and y on the stage; true if the widget itself did something with the click
    click(x, y) {
        const [ok, cx, cy] = this.transform_stage_point(x, y);
        return ok && this._drawing.click(cx / this.desk.factor, cy / this.desk.factor);
    }

    /// The round button that takes the widget off the desktop, while editing
    setEditing(editing) {
        if (editing && !this._remove) {
            this._remove = new St.Button({style_class: 'orchard-widget-remove', can_focus: true,
                accessible_name: `Remove ${this.kind.title}`,
                child: new St.Icon({icon_name: 'list-remove-symbolic', icon_size: 12})});
            this._remove.set_position(-9, -9);
            this._remove.connect('clicked', () => this.desk.remove(this));
            this.add_child(this._remove);
        } else if (!editing && this._remove) {
            this._remove.destroy();
            this._remove = null;
        }
        this._wiggle(editing);
    }

    _wiggle(on) {
        this.remove_transition('orchard-wiggle');
        this.rotation_angle_z = 0;
        if (!on || !St.Settings.get().enable_animations)
            return;
        // bigger widgets turn less, so every corner moves about as far
        const angle = this.entry.size === 'small' ? 0.9 : 0.5;
        const wiggle = new Clutter.PropertyTransition({property_name: 'rotation-angle-z',
            duration: 130 + Math.round(Math.random() * 25), repeat_count: -1, auto_reverse: true,
            progress_mode: Clutter.AnimationMode.EASE_IN_OUT_SINE});
        wiggle.set_from(-angle);
        wiggle.set_to(angle);
        this.add_transition('orchard-wiggle', wiggle);
    }

    vfunc_event(event) {
        // the remove button handles its own clicks
        if (this._remove && this._remove.contains(global.stage.get_event_actor(event) ?? this))
            return Clutter.EVENT_PROPAGATE;
        return this.desk.pointer.handle(this, event);
    }
});
