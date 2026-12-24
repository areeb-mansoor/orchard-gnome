// SPDX-FileCopyrightText: 2026 Orchard contributors
// SPDX-License-Identifier: GPL-3.0-or-later

// The frost slider ("Glass"): one control for how frosted all glass is.
//
// It only stores a position, 0 (clearest) to 1 (most frosted), in this
// extension's settings (glass-frost). orchard-desktop@orchard-gnome/frost.js owns the
// glass: it turns that position into blur and tint for both glass styles, and
// Blur my Shell pushes the new values to every open surface, so the glass
// follows the drag live.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';

import {QuickSlider} from 'resource:///org/gnome/shell/ui/quickSettings.js';

export const FROST_KEY = 'glass-frost';
const DRAG_MS = 40;            // settings writes while dragging: at most 25 a second

// Detents: the slider catches at a quarter, a half and three quarters, so
// those positions are easy to hit. Coming within ZONE of one, the handle
// sits on it; it lets go when you move on out of the zone. Every position
// stays reachable: stay in the zone longer than HOLD_US and keep moving, and
// the handle follows freely again until you leave that zone.
const DETENTS = [0.25, 0.5, 0.75];
const ZONE = 0.03;
const HOLD_US = 600 * 1000;

export const FrostItem = GObject.registerClass(
class FrostItem extends QuickSlider {
    _init(settings, dir) {
        super._init({
            gicon: Gio.icon_new_for_string(`${dir}/frost-clear-symbolic.svg`),
            iconLabel: 'Glass',
        });
        this.add_style_class_name('mac-cc-frost');
        this.slider.accessible_name = 'Glass frost';
        this._settings = settings;
        this._dir = dir;
        this._timeout = 0;
        this._setting = false;
        this._held = null;

        // GNOME's slider runs every new position (drag, scroll, keys) through
        // _snapToMark before using it; ours adds the detents there.
        this.slider._snapToMark = value => this._detent(value);
        this.slider.connect('drag-end', () => {
            this._held = null;
        });

        this._syncSlider();
        this.slider.connect('notify::value', () => {
            if (!this._setting)
                this._queue();
        });
        // the stored value is the truth: also follows changes made elsewhere
        this._settings.connectObject(`changed::${FROST_KEY}`, () => this._syncSlider(), this);
        this.connect('destroy', () => {
            if (this._timeout)
                GLib.source_remove(this._timeout);
            this._timeout = 0;
            this._settings.disconnectObject(this);
        });
    }

    get endIcon() {
        return Gio.icon_new_for_string(`${this._dir}/frost-full-symbolic.svg`);
    }

    // The position to use for the raw position `value` (see DETENTS above)
    _detent(value) {
        const detent = DETENTS.find(d => Math.abs(value - d) <= ZONE);
        if (detent === undefined) {
            this._held = null;
            return value;
        }
        const now = GLib.get_monotonic_time();
        if (this._held?.detent !== detent)
            this._held = {detent, since: now, free: false};
        else if (!this._held.free && now - this._held.since > HOLD_US)
            this._held.free = true;
        return this._held.free ? value : detent;
    }

    _syncSlider() {
        const value = this._settings.get_double(FROST_KEY);
        if (Math.abs(this.slider.value - value) < 0.001)
            return;
        this._setting = true;
        this.slider.value = value;
        this._setting = false;
    }

    // While dragging: store the newest position at most every DRAG_MS
    _queue() {
        if (this._timeout)
            return;
        this._store();
        this._timeout = GLib.timeout_add(GLib.PRIORITY_DEFAULT, DRAG_MS, () => {
            this._timeout = 0;
            this._store();
            return GLib.SOURCE_REMOVE;
        });
    }

    _store() {
        const value = Math.round(this.slider.value * 1000) / 1000;
        if (Math.abs(this._settings.get_double(FROST_KEY) - value) >= 0.001)
            this._settings.set_double(FROST_KEY, value);
    }
});
