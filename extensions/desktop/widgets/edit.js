// SPDX-FileCopyrightText: 2026 Orchard contributors
// SPDX-License-Identifier: GPL-3.0-or-later

// Editing the widgets, on the desktop itself. The windows step aside: a copy of the
// desktop fades in over them and the widgets' layer moves on top of it. At the bottom is a
// bar with "Add Widgets" and "Done"; Esc and a click on the desktop also end it.
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Background from 'resource:///org/gnome/shell/ui/background.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {springTo} from '../spring.js';
import {Gallery} from './gallery.js';
import {SettingsPanel} from './settings.js';

const FADE_MS = 200;
const BAR_RADIUS = 22;
const ABOVE_DOCK = 104;

export class EditMode {
    constructor(desk) {
        this._desk = desk;
        this.active = false;
    }

    start(gallery = false) {
        if (this.active) {
            if (gallery)
                this.openGallery();
            return;
        }
        const monitor = Main.layoutManager.primaryMonitor, {layer} = this._desk;
        if (!monitor || !layer)
            return;
        if (Main.overview.visible)
            Main.overview.hide();
        this._root = new St.Widget({name: 'orchard-edit', reactive: true, clip_to_allocation: true,
            layout_manager: new Clutter.FixedLayout()});
        this._root.set_position(monitor.x, monitor.y);
        this._root.set_size(monitor.width, monitor.height);
        this._buildDesktop(monitor);
        Main.layoutManager.uiGroup.insert_child_above(this._root, global.window_group);

        const grab = Main.pushModal(this._root, {actionMode: Shell.ActionMode.POPUP});
        if (grab.is_revoked?.()) {      // something else has the screen
            Main.popModal(grab);
            this._root.destroy();
            this._root = null;
            return;
        }
        this._grab = grab;
        this.active = true;

        this._offset = [monitor.x, monitor.y];
        layer.get_parent().remove_child(layer);
        this._root.add_child(layer);
        layer.set_position(-monitor.x, -monitor.y);
        for (const card of this._desk.cards)
            card.setEditing(true);

        this._buildBar(monitor);
        this._root.connect('event', (_a, event) => this._onEvent(event));
        if (gallery)
            this.openGallery();
    }

    // The wallpaper and the desktop icons, fading in over the windows
    _buildDesktop(monitor) {
        this._desktop = new St.Widget({reactive: false, opacity: 0, layout_manager: new Clutter.FixedLayout()});
        this._desktop.set_size(monitor.width, monitor.height);
        const group = new Meta.BackgroundGroup();
        this._desktop.add_child(group);
        this._background = new Background.BackgroundManager({container: group, monitorIndex: monitor.index, controlPosition: false});
        for (const actor of global.window_group.get_children()) {
            const window = actor.meta_window;
            if (window?.window_type !== Meta.WindowType.DESKTOP || window.get_monitor() !== monitor.index)
                continue;
            const clone = new Clutter.Clone({source: actor, reactive: false});
            clone.set_position(actor.x - monitor.x, actor.y - monitor.y);
            this._desktop.add_child(clone);
        }
        const dim = new St.Widget({style_class: 'orchard-edit-dim', reactive: false});
        dim.set_size(monitor.width, monitor.height);
        this._desktop.add_child(dim);
        this._root.add_child(this._desktop);
        this._desktop.ease({opacity: 255, duration: FADE_MS, mode: Clutter.AnimationMode.EASE_OUT_QUAD});
    }

    _buildBar(monitor) {
        this._bar = new St.BoxLayout({style_class: 'orchard-edit-bar', reactive: true});
        this._bar.add_style_class_name(this._desk.glass.dark ? 'orchard-dark' : 'orchard-light');
        const add = new St.Button({label: 'Add Widgets', style_class: 'orchard-button', can_focus: true});
        add.connect('clicked', () => this.openGallery());
        const done = new St.Button({label: 'Done', style_class: 'orchard-button orchard-button-main', can_focus: true});
        done.connect('clicked', () => this.stop());
        this._bar.add_child(add);
        this._bar.add_child(done);
        this._root.add_child(this._bar);
        const [, w] = this._bar.get_preferred_width(-1), [, h] = this._bar.get_preferred_height(w);
        this._bar.set_position(Math.round((monitor.width - w) / 2), Math.round(monitor.height - ABOVE_DOCK * this._desk.factor - h));
        // glass goes behind the buttons: a sibling below, not a child of the row
        this._barGlass = this._backing(this._bar, w, h, BAR_RADIUS);
        this._showBar(true);
    }

    _backing(actor, w, h, radius) {
        const back = new St.Widget({reactive: false});
        back.set_position(actor.x, actor.y);
        back.set_size(w, h);
        this._root.insert_child_below(back, actor);
        this._desk.glass.add(back, 'panel', Math.round(radius * this._desk.factor));
        return back;
    }

    _showBar(show) {
        for (const actor of [this._bar, this._barGlass]) {
            actor.reactive = show && actor === this._bar;
            if (show)
                actor.translation_y = 160;
            springTo(actor, {translation_y: show ? 0 : 160}, {duration: 0.35, bounce: show ? 0.1 : 0});
        }
    }

    openGallery() {
        if (!this.active || this._gallery)
            return;
        this.closeSettings();
        this._showBar(false);
        this._gallery = new Gallery(this._desk, this._root, ABOVE_DOCK * this._desk.factor, () => this.closeGallery());
    }

    closeGallery() {
        if (!this._gallery)
            return;
        this._gallery.close();
        this._gallery = null;
        if (this.active) {
            this._showBar(true);
            this._root.grab_key_focus();
        }
    }

    openSettings(card) {
        if (!this.active || !card.kind.options.length)
            return;
        this.closeSettings();
        this.closeGallery();
        this._showBar(false);       // the panel has a "Done" of its own
        this._settings = new SettingsPanel(this._desk, this._root, card, () => this.closeSettings());
    }

    closeSettings() {
        if (!this._settings)
            return;
        this._settings.close();
        this._settings = null;
        if (this.active) {
            this._showBar(true);
            this._root.grab_key_focus();
        }
    }

    _onEvent(event) {
        const type = event.type();
        if (type === Clutter.EventType.KEY_PRESS && event.get_key_symbol() === Clutter.KEY_Escape) {
            this._back();
            return Clutter.EVENT_STOP;
        }
        if (type === Clutter.EventType.BUTTON_PRESS && global.stage.get_event_actor(event) === this._root) {
            this._back();
            return Clutter.EVENT_STOP;
        }
        return Clutter.EVENT_PROPAGATE;
    }

    // One step back: the open panel first, then editing itself
    _back() {
        if (this._settings)
            this.closeSettings();
        else if (this._gallery)
            this.closeGallery();
        else
            this.stop();
    }

    /// Right after a widget was added: some show nothing until something is chosen
    added(card) {
        const {needs} = card.kind;
        if (needs && !card.entry.options[needs])
            this.openSettings(card);
    }

    removed(card) {
        if (this._settings?.card === card)
            this.closeSettings();
    }

    /// Ends editing and leaves nothing for later: at logout there is no later
    finish() {
        this.stop(true);
        this._drop?.();
    }

    /// now: without fading (the screen locks, the monitor changes)
    stop(now = false) {
        if (!this.active)
            return;
        this._desk.pointer.cancel();
        this.active = false;
        this._gallery?.close(true);
        this._settings?.close(true);
        this._gallery = this._settings = null;
        const {layer, cards} = this._desk, root = this._root;
        root.remove_child(layer);
        global.window_group.add_child(layer);       // the desk puts it in its place
        layer.set_position(0, 0);
        for (const card of cards)
            card.setEditing(false);
        Main.popModal(this._grab);
        this._grab = null;
        root.reactive = false;
        for (const actor of [this._bar, this._barGlass]) {
            actor.reactive = false;
            springTo(actor, {translation_y: 160}, {duration: 0.3});
        }
        this._desktop.ease({opacity: 0, duration: FADE_MS, mode: Clutter.AnimationMode.EASE_OUT_QUAD});
        const background = this._background;
        let gone = false;
        const drop = this._drop = () => {
            if (this._drop === drop)
                this._drop = null;
            if (gone)
                return GLib.SOURCE_REMOVE;
            gone = true;
            this._desk.glass.release(root);
            background.destroy();
            root.destroy();
            return GLib.SOURCE_REMOVE;
        };
        this._root = this._desktop = this._bar = this._barGlass = this._background = null;
        // never inside the click that ended it
        if (now)
            GLib.idle_add(GLib.PRIORITY_HIGH, drop);
        else
            GLib.timeout_add(GLib.PRIORITY_DEFAULT, FADE_MS + 150, drop);
    }
}
