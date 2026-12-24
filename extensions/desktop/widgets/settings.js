// SPDX-FileCopyrightText: 2026 Orchard contributors
// SPDX-License-Identifier: GPL-3.0-or-later

// The settings of one widget, in a small panel beside it. Every change shows at once.
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Pango from 'gi://Pango';
import Shell from 'gi://Shell';
import St from 'gi://St';

import {Switch} from 'resource:///org/gnome/shell/ui/popupMenu.js';

import {springTo} from '../spring.js';
import {findCities} from './forecast.js';
import {optionsFor} from './kinds/index.js';
import {zoneName} from './kinds/worldclock.js';
import {destroyLater} from './later.js';

const WIDTH = 320, PANEL_RADIUS = 22, MARGIN = 14;
const TYPING_MS = 250;

const vertical = Clutter.Orientation.VERTICAL;

const cities = text => findCities(text, 4).map(city => ({city, name: city.country ? `${city.name}, ${city.country}` : city.name}));

/// The folder the person picks, or null
function chooseFolder(title) {
    const token = `orchard${GLib.random_int()}`, bus = Gio.DBus.session, PORTAL = 'org.freedesktop.portal.Desktop';
    const request = `/org/freedesktop/portal/desktop/request/${bus.get_unique_name().slice(1).replaceAll('.', '_')}/${token}`;
    return new Promise((resolve, reject) => {
        const id = bus.signal_subscribe(PORTAL, 'org.freedesktop.portal.Request', 'Response', request, null, Gio.DBusSignalFlags.NONE, (_b, _s, _p, _i, _n, answer) => {
            bus.signal_unsubscribe(id);
            const [code, result] = answer.recursiveUnpack();
            resolve(code === 0 && result.uris?.length ? GLib.filename_from_uri(result.uris[0])[0] : null);
        });
        bus.call(PORTAL, '/org/freedesktop/portal/desktop', 'org.freedesktop.portal.FileChooser', 'OpenFile',
            new GLib.Variant('(ssa{sv})', ['', title, {handle_token: GLib.Variant.new_string(token), directory: GLib.Variant.new_boolean(true)}]),
            null, Gio.DBusCallFlags.NONE, -1, null, (_b, answer) => {
                try {
                    bus.call_finish(answer);
                } catch (e) {
                    bus.signal_unsubscribe(id);
                    reject(e);
                }
            });
    });
}

export class SettingsPanel {
    constructor(desk, root, card, close) {
        this._desk = desk;
        this.card = card;
        this._root = root;
        this.actor = new St.Widget({style_class: `orchard-panel ${desk.glass.dark ? 'orchard-dark' : 'orchard-light'}`,
            reactive: true, layout_manager: new Clutter.BinLayout()});
        this._box = new St.BoxLayout({orientation: vertical, style_class: 'orchard-settings', x_expand: true, y_expand: true});
        this.actor.add_child(this._box);
        desk.glass.add(this.actor, 'panel', Math.round(PANEL_RADIUS * desk.factor));

        const head = new St.BoxLayout({x_expand: true});
        head.add_child(new St.Label({text: card.kind.title, style_class: 'orchard-title', x_expand: true, y_align: Clutter.ActorAlign.CENTER}));
        const done = new St.Button({label: 'Done', style_class: 'orchard-button orchard-button-main', can_focus: true});
        done.connect('clicked', () => close());
        head.add_child(done);
        this._box.add_child(head);

        const values = optionsFor(card.kind, card.entry.options);
        for (const option of card.kind.options)
            this._box.add_child(this[`_${option.type}`](option, values[option.key]));
        if (card.kind.credit)
            this._box.add_child(new St.Label({text: card.kind.credit, style_class: 'orchard-dim orchard-small'}));

        root.add_child(this.actor);
        this._place();
        this.actor.set_pivot_point(0.5, 0.5);
        this.actor.set({scale_x: 0.94, scale_y: 0.94, opacity: 0});
        springTo(this.actor, {scale_x: 1, scale_y: 1, opacity: 255}, {duration: 0.3, bounce: 0.1});
        this._first?.grab_key_focus();
    }

    // Beside the widget, on the side with more room, and always on the screen
    _place() {
        const f = this._desk.factor, m = MARGIN * f, w = WIDTH * f;
        const h = this._box.get_preferred_height(w)[1];
        // from its place in the grid: the widget may still be on its way there
        const layer = this.card.get_parent(), [cx, cy] = this._desk.position(this.card.spot);
        const x = cx + layer.x, y = cy + layer.y;
        const right = x + this.card.width + m;
        const left = right + w + m <= this._root.width ? right : Math.max(m, x - w - m);
        this.actor.set_size(w, h);
        this.actor.set_position(Math.round(left), Math.round(Math.max(40 * f, Math.min(y, this._root.height - h - 100 * f))));
    }

    _set(option, value) {
        this._desk.setOption(this.card, option.key, value);
    }

    _setSoon(option, value) {
        if (this._typingId)
            GLib.source_remove(this._typingId);
        this._typing = () => {
            this._typing = null;
            this._set(option, value);
        };
        this._typingId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, TYPING_MS, () => {
            this._typingId = 0;
            this._typing?.();
            return GLib.SOURCE_REMOVE;
        });
    }

    _titled(label) {
        const box = new St.BoxLayout({orientation: vertical, style_class: 'orchard-setting', x_expand: true});
        box.add_child(new St.Label({text: label, style_class: 'orchard-dim orchard-small'}));
        return box;
    }

    // one function per type of option

    _switch(option, value) {
        const toggle = new Switch(value);
        const button = new St.Button({style_class: 'orchard-setting-row', x_expand: true, can_focus: true, accessible_name: option.label});
        const row = new St.BoxLayout({x_expand: true});
        row.add_child(new St.Label({text: option.label, x_expand: true, y_align: Clutter.ActorAlign.CENTER}));
        row.add_child(toggle);
        toggle.reactive = false;
        button.child = row;
        button.connect('clicked', () => {
            toggle.toggle();
            this._set(option, toggle.state);
        });
        return button;
    }

    _choice(option, value) {
        const box = this._titled(option.label);
        const row = new St.BoxLayout({style_class: 'orchard-choices', x_expand: true});
        row.layout_manager.homogeneous = true;
        const buttons = option.choices.map(([id, label]) => {
            const button = new St.Button({label, style_class: 'orchard-choice', x_expand: true, can_focus: true});
            button.checked = id === value;
            button.connect('clicked', () => {
                buttons.forEach(b => (b.checked = b === button));
                this._set(option, id);
            });
            row.add_child(button);
            return button;
        });
        box.add_child(row);
        return box;
    }

    _entry(hint, text = '') {
        const entry = new St.Entry({style_class: 'orchard-entry', hint_text: hint, text, can_focus: true, x_expand: true});
        this._first ??= entry;
        return entry;
    }

    _text(option, value) {
        const box = this._titled(option.label), entry = this._entry('', value);
        entry.clutter_text.connect('text-changed', () => this._setSoon(option, entry.get_text()));
        box.add_child(entry);
        return box;
    }

    _long(option, value) {
        const box = this._titled(option.label), entry = this._entry('', '');
        entry.add_style_class_name('orchard-entry-long');
        const text = entry.clutter_text;
        text.set({single_line_mode: false, activatable: false, line_wrap: true, line_wrap_mode: Pango.WrapMode.WORD_CHAR,
            y_align: Clutter.ActorAlign.START, y_expand: true});
        text.set_text(value);
        text.connect('text-changed', () => this._setSoon(option, text.get_text()));
        this._first = entry;
        box.add_child(entry);
        return box;
    }

    // An entry with what matches under it. find(text): [{name, ...}]
    _search(hint, find, chosen) {
        const box = new St.BoxLayout({orientation: vertical, x_expand: true});
        const entry = this._entry(hint);
        const list = new St.BoxLayout({orientation: vertical, x_expand: true});
        entry.clutter_text.connect('text-changed', () => {
            list.destroy_all_children();
            for (const match of find(entry.get_text())) {
                const {name} = match;
                const row = new St.BoxLayout({x_expand: true});
                row.add_child(new St.Label({text: name, y_align: Clutter.ActorAlign.CENTER}));
                const button = new St.Button({style_class: 'orchard-gallery-row', child: row, x_expand: true, can_focus: true,
                    accessible_name: name});
                button.connect('clicked', () => {
                    // after the click: the row it came from goes away
                    GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
                        if (!this._closed) {
                            chosen(match, entry);
                            this._place();
                        }
                        return GLib.SOURCE_REMOVE;
                    });
                });
                list.add_child(button);
            }
            this._place();
        });
        box.add_child(entry);
        box.add_child(list);
        return box;
    }

    _city(option, value) {
        const box = this._titled(option.label);
        const current = new St.Label({text: value?.name ?? 'None chosen', style_class: 'orchard-setting-value'});
        box.add_child(current);
        box.add_child(this._search('Search for a city', cities, ({city: {name, lat, lon}}, entry) => {
            current.text = name;
            entry.set_text('');
            this._set(option, {name, lat, lon});
        }));
        return box;
    }

    _zones(option, value) {
        return this._several(option, value, zoneName, 'Add a city', cities, ({city}) =>
            (city.zone && !city.zone.endsWith(`/${city.name.replaceAll(' ', '_')}`) ? `${city.zone}|${city.name}` : city.zone));
    }

    _apps(option, value) {
        const system = Shell.AppSystem.get_default();
        const find = text => (text.trim() ? Shell.AppSystem.search(text).flat() : []).map(id => system.lookup_app(id))
            .filter(app => app?.should_show?.() ?? app).slice(0, 4).map(app => ({name: app.get_name(), id: app.get_id()}));
        return this._several(option, value, id => system.lookup_app(id)?.get_name() ?? id, 'Add an app', find, ({id}) => id);
    }

    _add(option) {
        const box = this._titled(option.label), entry = this._entry(option.hint);
        entry.clutter_text.connect('activate', () => {
            const text = entry.get_text().trim();
            entry.set_text('');
            if (text)
                this.card.kind.add(this._desk, text).catch(logError);
        });
        box.add_child(entry);
        return box;
    }

    // The desktop's own dialog, which needs the screen for itself: editing ends first
    _folder(option, value) {
        const box = this._titled(option.label);
        const path = value || GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_PICTURES) || GLib.get_home_dir();
        const current = new St.Label({text: path.replace(GLib.get_home_dir(), '~'), style_class: 'orchard-setting-value'});
        current.clutter_text.ellipsize = Pango.EllipsizeMode.MIDDLE;
        const button = new St.Button({label: 'Choose Folder…', style_class: 'orchard-button', can_focus: true, x_align: Clutter.ActorAlign.START});
        button.connect('clicked', () => {
            const {_desk: desk, card} = this;
            GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
                desk.edit.stop();
                chooseFolder('Choose a folder with pictures').then(folder => {
                    if (folder && !card._gone)
                        desk.setOption(card, option.key, folder);
                }).catch(e => logError(e, 'orchard: folder dialog'));
                return GLib.SOURCE_REMOVE;
            });
        });
        box.add_child(current);
        box.add_child(button);
        return box;
    }

    // A list to add to and take from. nameOf(id) is shown; idOf(match) is what is saved
    _several(option, value, nameOf, hint, find, idOf) {
        const box = this._titled(option.label);
        const list = new St.BoxLayout({orientation: vertical, x_expand: true});
        let ids = [...value];
        const show = () => {
            list.destroy_all_children();
            for (const id of ids) {
                const row = new St.BoxLayout({style_class: 'orchard-setting-row', x_expand: true});
                row.add_child(new St.Label({text: nameOf(id), x_expand: true, y_align: Clutter.ActorAlign.CENTER}));
                const remove = new St.Button({style_class: 'orchard-icon-button', can_focus: true, y_align: Clutter.ActorAlign.CENTER,
                    accessible_name: `Remove ${nameOf(id)}`, child: new St.Icon({icon_name: 'list-remove-symbolic', icon_size: 12})});
                remove.connect('clicked', () => GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
                    if (!this._closed)
                        change(ids.filter(i => i !== id));
                    return GLib.SOURCE_REMOVE;
                }));
                row.add_child(remove);
                list.add_child(row);
            }
            search.visible = ids.length < option.most;
        };
        const change = next => {
            ids = next;
            this._set(option, ids);
            show();
            this._place();
        };
        const search = this._search(hint, find, (match, entry) => {
            entry.set_text('');
            const id = idOf(match);
            if (id && !ids.includes(id))
                change([...ids, id]);
        });
        box.add_child(list);
        box.add_child(search);
        show();
        return box;
    }

    close(now = false) {
        this._closed = true;
        if (this._typingId)
            GLib.source_remove(this._typingId);
        this._typingId = 0;
        this._typing?.();
        const {actor} = this;
        actor.reactive = false;
        actor.ease({opacity: 0, duration: 150});
        if (!now)       // otherwise it goes with the whole edit screen
            destroyLater(actor, 200, () => this._desk.glass.release(actor));
    }
}
