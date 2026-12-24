// SPDX-FileCopyrightText: 2026 Orchard contributors
// SPDX-License-Identifier: GPL-3.0-or-later

// Equalizer in the Sound slider's card: a switch, presets and ten bands.
//
// The sound is shaped by a PipeWire filter that extras/equalizer installs; this
// file only sets its controls, through pw-cli, and they apply while music plays.
// The filter always starts flat and remembers nothing, so the choice is kept in
// our settings and sent again when the session or the filter starts. Without the
// filter (or without pw-cli) the card stays as GNOME made it.

import Atk from 'gi://Atk';
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import St from 'gi://St';

import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import {BANDS, BAND_LABELS, MAX_GAIN, PRESETS, cleanGains, controls, presetOf} from './eqcurve.js';

const NODE = 'orchard.equalizer';
const WRITE_DELAY_MS = 40;      // while a band is dragged
const STORE_DELAY_MS = 400;
const START_TRIES = 8;          // the filter can start a little after the desktop
const START_WAIT_MS = 1500;
// systemd's name for filter-chain.service, the service that runs the filter
const FILTER_UNIT = '/org/freedesktop/systemd1/unit/filter_2dchain_2eservice';

function pwCli() {
    return GLib.getenv('MAC_CC_PWCLI') || GLib.find_program_in_path('pw-cli');
}

/// Sends the controls. True if the filter is there and took them (pw-cli reports a
/// missing node in words only: its exit status is 0 either way).
function send(path, params) {
    return new Promise(resolve => {
        try {
            const proc = Gio.Subprocess.new([path, 'set-param', NODE, 'Props', params],
                Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_MERGE);
            proc.communicate_utf8_async(null, null, (p, res) => {
                try {
                    const [, out] = p.communicate_utf8_finish(res);
                    resolve(p.get_successful() && !/error/i.test(out ?? ''));
                } catch {
                    resolve(false);
                }
            });
        } catch {
            resolve(false);
        }
    });
}

// One band: a vertical slider with its zero in the middle
const BandSlider = GObject.registerClass({
    Signals: {'changed': {}, 'released': {}},
}, class BandSlider extends St.DrawingArea {
    _init(name) {
        super._init({
            style_class: 'mac-cc-eq-band', reactive: true, can_focus: true, track_hover: true,
            x_expand: true, accessible_role: Atk.Role.SLIDER, accessible_name: name,
        });
        this._name = name;
        this._gain = 0;
        this._pan = new Clutter.PanGesture();
        this._pan.set_begin_threshold(0);
        this._pan.connect('recognize', () => {
            this._grab = global.stage.grab(this);
            this._follow();
        });
        this._pan.connect('pan-update', () => this._follow());
        this._pan.connect('end', () => this._letGo());
        this._pan.connect('cancel', () => this._letGo());
        this.add_action(this._pan);
        this.connect('destroy', () => this._dropGrab());
    }

    get gain() {
        return this._gain;
    }

    set gain(value) {
        this._gain = value;
        this.accessible_name = `${this._name}, ${value > 0 ? '+' : ''}${value.toFixed(1)} dB`;
        this.queue_repaint();
    }

    _dropGrab() {
        this._grab?.dismiss();
        this._grab = null;
    }

    _letGo() {
        this._dropGrab();
        this.emit('released');
    }

    _change(gain) {
        // half-decibel steps, with a small catch at zero
        let g = Math.round(Math.max(-MAX_GAIN, Math.min(MAX_GAIN, gain)) * 2) / 2;
        if (Math.abs(g) <= 0.5)
            g = 0;
        if (g === this._gain)
            return;
        this.gain = g;
        this.emit('changed');
    }

    _step(delta) {
        // over the catch, not into it
        const next = this._gain + delta;
        this._change(this._gain === 0 && Math.abs(delta) < 1 ? Math.sign(delta) : next);
        this.emit('released');
    }

    get _knob() {
        return this.get_theme_node().get_length('-knob-radius') || 7;
    }

    _follow() {
        const y = this._pan.get_centroid().y;
        const r = this._knob, travel = this.height - 2 * r;
        if (travel > 0)
            this._change((1 - 2 * (y - r) / travel) * MAX_GAIN);
    }

    vfunc_scroll_event(event) {
        if (event.get_flags() & Clutter.EventFlags.FLAG_POINTER_EMULATED)
            return Clutter.EVENT_PROPAGATE;
        const direction = event.get_scroll_direction();
        let delta = 0;
        if (direction === Clutter.ScrollDirection.UP)
            delta = 1;
        else if (direction === Clutter.ScrollDirection.DOWN)
            delta = -1;
        else if (direction === Clutter.ScrollDirection.SMOOTH)
            delta = -event.get_scroll_delta()[1];
        // a touchpad sends many small movements: collect them into whole steps
        this._scrolled = (this._scrolled ?? 0) + delta;
        const steps = Math.trunc(this._scrolled);
        if (steps) {
            this._scrolled -= steps;
            this._step(steps);
        }
        return Clutter.EVENT_STOP;
    }

    vfunc_key_press_event(event) {
        const key = event.get_key_symbol();
        if (key === Clutter.KEY_Up || key === Clutter.KEY_Down) {
            this._step(key === Clutter.KEY_Up ? 1 : -1);
            return Clutter.EVENT_STOP;
        }
        return super.vfunc_key_press_event(event);
    }

    vfunc_repaint() {
        const cr = this.get_context();
        const [width, height] = this.get_surface_size();
        const node = this.get_theme_node();
        const r = this._knob, x = width / 2, middle = height / 2;
        const knobY = middle - (this._gain / MAX_GAIN) * (middle - r);
        const line = (y1, y2, color) => {
            cr.setSourceColor(color);
            cr.setLineWidth(4);
            cr.setLineCap(1 /* round */);
            cr.moveTo(x, y1);
            cr.lineTo(x, y2);
            cr.stroke();
        };
        line(r, height - r, node.get_color('-track-color'));
        if (this._gain)
            line(middle, knobY, node.get_color('-fill-color'));
        cr.setSourceColor(node.get_foreground_color());
        cr.arc(x, knobY, this.has_key_focus() ? r + 1 : r, 0, 2 * Math.PI);
        cr.fill();
        cr.$dispose();
    }

    vfunc_key_focus_in() {
        super.vfunc_key_focus_in();
        this.queue_repaint();
    }

    vfunc_key_focus_out() {
        super.vfunc_key_focus_out();
        this.queue_repaint();
    }
});

// GNOME closes the card when a switch row is clicked; this one stays open
const SwitchRow = GObject.registerClass(
class SwitchRow extends PopupMenu.PopupSwitchMenuItem {
    activate() {
        this.toggle();
    }
});

export class Equalizer {
    /// slider: GNOME's Sound slider. settings: Control Center's.
    constructor(slider, settings) {
        this._slider = slider;
        this._settings = settings;
        this._path = pwCli();
        this._present = false;
        this._hidden = false;
        this._timers = new Set();
        this._gains = cleanGains(settings.get_value('equalizer-gains').deepUnpack());
        this._on = settings.get_boolean('equalizer-enabled');
        if (!this._path)
            return;

        this._build();
        this._wrapSync();
        slider.connectObject('destroy', () => {
            this._slider = null;
            this._section = null;
        }, this);
        this._watchFilter();
        this._start(START_TRIES);
    }

    _build() {
        this._section = new PopupMenu.PopupMenuSection();
        this._section.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        this._switch = new SwitchRow('Equalizer', this._on);
        this._switch.connect('toggled', (_i, on) => this._set(this._gains, on));
        this._section.addMenuItem(this._switch);

        const card = new St.BoxLayout({style_class: 'mac-cc-eq-card', x_expand: true,
            orientation: Clutter.Orientation.VERTICAL});
        const presets = new St.BoxLayout({style_class: 'mac-cc-headset-choices', x_expand: true});
        presets.layout_manager.homogeneous = true;
        this._buttons = new Map();
        for (const [id, {name, gains}] of Object.entries(PRESETS)) {
            const button = new St.Button({label: name, can_focus: true, x_expand: true,
                style_class: 'mac-cc-headset-choice mac-cc-eq-preset'});
            button.connect('clicked', () => this._set([...gains], true));
            presets.add_child(button);
            this._buttons.set(id, button);
        }
        card.add_child(presets);

        const row = new St.BoxLayout({style_class: 'mac-cc-eq-bands', x_expand: true});
        row.layout_manager.homogeneous = true;
        this._bands = BANDS.map((freq, i) => {
            const column = new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL, x_expand: true});
            const band = new BandSlider(freq < 1000 ? `${freq} Hz` : `${freq / 1000} kHz`);
            band.connect('changed', () => {
                const gains = [...this._gains];
                gains[i] = band.gain;
                this._set(gains, true);
            });
            band.connect('released', () => this._store());
            column.add_child(band);
            column.add_child(new St.Label({text: BAND_LABELS[i], style_class: 'mac-cc-eq-freq',
                x_align: Clutter.ActorAlign.CENTER}));
            row.add_child(column);
            return band;
        });
        card.add_child(row);
        this._card = card;
        this._section.box.add_child(card);

        // right under the list of outputs
        this._slider.menu.addMenuItem(this._section, 1);
        this._show();
        this._syncVisible();
    }

    // GNOME offers the card only when there is more than one output to choose from
    _wrapSync() {
        const slider = this._slider, equalizer = this;
        const original = slider._sync;
        slider._sync = function () {
            original.call(this);
            if (equalizer._available)
                this.menuEnabled = true;
        };
        slider._sync();
    }

    get _available() {
        return this._present && !this._hidden;
    }

    _syncVisible() {
        if (this._section)
            this._section.box.visible = this._available;
        this._slider?._sync();
    }

    /// Lock screen: no equalizer, like the other extras.
    set hidden(hidden) {
        this._hidden = hidden;
        this._syncVisible();
    }

    _show() {
        this._switch.setToggleState(this._on);
        this._bands.forEach((band, i) => (band.gain = this._gains[i]));
        const preset = presetOf(this._gains);
        for (const [id, button] of this._buttons)
            button.checked = this._on && id === preset;
        if (this._on)
            this._card.remove_style_class_name('mac-cc-eq-off');
        else
            this._card.add_style_class_name('mac-cc-eq-off');
    }

    _set(gains, on) {
        this._gains = cleanGains(gains);
        this._on = on;
        this._show();
        this._queueSend();
        this._storeId ||= this._later(STORE_DELAY_MS, () => {
            this._storeId = 0;
            this._store();
        });
    }

    _store() {
        this._settings.set_boolean('equalizer-enabled', this._on);
        this._settings.set_value('equalizer-gains', new GLib.Variant('ad', this._gains));
    }

    _later(ms, callback) {
        const id = GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
            this._timers.delete(id);
            callback();
            return GLib.SOURCE_REMOVE;
        });
        this._timers.add(id);
        return id;
    }

    // One pw-cli at a time, always ending with the latest setting
    _queueSend() {
        this._sendId ||= this._later(WRITE_DELAY_MS, () => {
            this._sendId = 0;
            this._sendNow();
        });
    }

    async _sendNow() {
        if (this._sending) {
            this._again = true;
            return this._present;
        }
        this._sending = true;
        let ok;
        do {
            this._again = false;
            ok = await send(this._path, controls(this._gains, this._on));
        } while (this._again && !this._destroyed);
        this._sending = false;
        if (!this._destroyed && ok !== this._present) {
            this._present = ok;
            this._syncVisible();
        }
        return ok;
    }

    async _start(tries) {
        if (await this._sendNow() || this._destroyed || tries <= 1)
            return;
        this._startId ||= this._later(START_WAIT_MS, () => {
            this._startId = 0;
            this._start(tries - 1);
        });
    }

    // The filter comes back flat when its service restarts: send the setting again
    _watchFilter() {
        const bus = Gio.DBus.session;
        bus.call('org.freedesktop.systemd1', '/org/freedesktop/systemd1',
            'org.freedesktop.systemd1.Manager', 'Subscribe', null, null,
            Gio.DBusCallFlags.NO_AUTO_START, -1, null, (c, res) => {
                try {
                    c.call_finish(res);
                } catch {
                    // no systemd here: the setting is still sent at login and on every change
                }
            });
        this._unitId = bus.signal_subscribe('org.freedesktop.systemd1',
            'org.freedesktop.DBus.Properties', 'PropertiesChanged', FILTER_UNIT, null,
            Gio.DBusSignalFlags.NONE, (_c, _s, _p, _i, _n, params) => {
                const state = params.deepUnpack()[1].ActiveState?.deepUnpack();
                if (state === 'active' || state === 'inactive' || state === 'failed')
                    this._start(state === 'active' ? 4 : 1);
            });
    }

    destroy() {
        this._destroyed = true;
        if (this._storeId)
            this._store();
        for (const id of this._timers)
            GLib.source_remove(id);
        this._timers.clear();
        if (this._unitId)
            Gio.DBus.session.signal_unsubscribe(this._unitId);
        this._unitId = 0;
        this._section?.destroy();
        this._section = null;
        if (this._slider && this._path) {
            this._slider.disconnectObject(this);
            delete this._slider._sync;
            this._slider._sync();
        }
        this._slider = null;
    }
}
