// SPDX-FileCopyrightText: 2026 Orchard contributors
// SPDX-License-Identifier: GPL-3.0-or-later

// Headset tile and card through HeadsetControl. Battery refreshes when Control
// Center opens, so nothing polls in the background.
//
// Some headsets (the Arctis Nova 7 is one) can't report sidetone, EQ or auto-off back, so the values
// the user last chose are kept in GSettings just so the card can show them.

import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import St from 'gi://St';

import {QuickMenuToggle} from 'resource:///org/gnome/shell/ui/quickSettings.js';
import {Slider} from 'resource:///org/gnome/shell/ui/slider.js';

import {runOnce} from './brightness.js';

const ICON = 'audio-headset-symbolic';
const SIDETONE_MAX = 128;
const WRITE_DELAY_MS = 250;
const EQ_PRESETS = ['Flat', 'Bass', 'Focus', 'Smiley'];   // headsetcontrol -p 0..3
const AUTO_OFF = [[0, 'Never'], [10, '10 min'], [30, '30 min'], [60, '1 hour']];

function headsetPath() {
    return GLib.getenv('MAC_CC_HEADSETCONTROL') ||
        GLib.find_program_in_path('headsetcontrol') ||
        '/usr/local/bin/headsetcontrol';
}

function label(text) {
    return new St.Label({text, style_class: 'mac-cc-headset-label', x_align: Clutter.ActorAlign.START});
}

export const HeadsetToggle = GObject.registerClass(
class HeadsetToggle extends QuickMenuToggle {
    _init(settings) {
        super._init({title: 'Headset', iconName: ICON});
        this.add_style_class_name('mac-cc-headset');
        this._settings = settings;
        this._path = headsetPath();
        this._present = false;
        this._online = false;
        this._hiddenBySession = false;
        this._writeId = 0;
        this._syncVisible();

        this.menu.setHeader(ICON, 'Headset', '');
        this._buildCard();

        this.connect('clicked', () => this.menu.open());
        this.connect('destroy', () => {
            this._destroyed = true;
            if (this._writeId)
                GLib.source_remove(this._writeId);
            this._writeId = 0;
        });
        this.refresh();
    }

    // Button rows, not menu lists: the tile sits low in Control Center, and
    // a card taller than about 290px would run off the bottom of the screen
    _buildCard() {
        const card = new St.BoxLayout({
            style_class: 'mac-cc-headset-card',
            orientation: Clutter.Orientation.VERTICAL,
            x_expand: true,
        });
        this.menu.box.add_child(card);

        const sidetone = new St.BoxLayout({style_class: 'mac-cc-headset-sidetone', x_expand: true});
        sidetone.add_child(label('Sidetone'));
        this._sidetone = new Slider(Math.max(0, this._settings.get_int('headset-sidetone')) / SIDETONE_MAX);
        this._sidetone.x_expand = true;
        this._sidetone.y_align = Clutter.ActorAlign.CENTER;
        this._sidetone.accessible_name = 'Sidetone';
        this._sidetone.connect('notify::value', () => this._queueSidetone());
        sidetone.add_child(this._sidetone);
        card.add_child(sidetone);

        card.add_child(label('Equalizer'));
        this._eq = this._choices(card, EQ_PRESETS.map((name, i) => [i, name]),
            'headset-eq-preset', '-p');

        card.add_child(label('Turn off when idle'));
        this._autoOff = this._choices(card, AUTO_OFF, 'headset-inactive-time', '-i');
    }

    _choices(card, options, key, flag) {
        const row = new St.BoxLayout({style_class: 'mac-cc-headset-choices', x_expand: true});
        row.layout_manager.homogeneous = true;
        const buttons = new Map();
        for (const [value, text] of options) {
            const button = new St.Button({
                label: text,
                style_class: 'mac-cc-headset-choice',
                can_focus: true,
                x_expand: true,
            });
            button.connect('clicked', async () => {
                if (await this._apply([flag, `${value}`]) && !this._destroyed) {
                    this._settings.set_int(key, value);
                    this._mark(buttons, value);
                }
            });
            row.add_child(button);
            buttons.set(value, button);
        }
        card.add_child(row);
        this._mark(buttons, this._settings.get_int(key));
        return buttons;
    }

    _mark(buttons, chosen) {
        for (const [value, button] of buttons)
            button.checked = value === chosen;
    }

    set hiddenBySession(hidden) {
        this._hiddenBySession = hidden;
        this._syncVisible();
    }

    _syncVisible() {
        this.visible = this._present && !this._hiddenBySession;
    }

    async _apply(args) {
        try {
            await runOnce([this._path, ...args]);
            return true;
        } catch (e) {
            console.log(`mac-control-center: headset ${args.join(' ')} failed: ${e.message}`);
            return false;
        }
    }

    _queueSidetone() {
        if (this._writeId)
            GLib.source_remove(this._writeId);
        this._writeId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, WRITE_DELAY_MS, () => {
            this._writeId = 0;
            const level = Math.round(this._sidetone.value * SIDETONE_MAX);
            this._apply(['-s', `${level}`]).then(ok => {
                if (ok && !this._destroyed)
                    this._settings.set_int('headset-sidetone', level);
            });
            return GLib.SOURCE_REMOVE;
        });
    }

    async refresh() {
        let device = null;
        try {
            // Exits non-zero while the headset is off; the JSON is still valid
            const out = await runOnce([this._path, '-b', '-o', 'json'], {allowFailure: true});
            device = JSON.parse(out).devices?.[0] ?? null;
        } catch (e) {
            console.log(`mac-control-center: headset status failed: ${e.message}`);
        }
        if (!this._destroyed)
            this._show(device);
    }

    _show(device) {
        const battery = device?.battery;
        this._present = !!device;
        this._online = !!battery && battery.status !== 'BATTERY_UNAVAILABLE';
        const name = device?.product ?? 'Headset';
        let status = 'Off';
        if (battery?.status === 'BATTERY_CHARGING')
            status = 'Charging';
        else if (this._online)
            status = `${battery.level}%`;

        // The capsule has room for about 11 letters: drop the brand ("Arctis Nova 7" -> "Nova 7")
        this.title = name.replace(/^(SteelSeries\s+)?Arctis\s+/i, '') || name;
        this.subtitle = status;
        this.checked = this._online;
        this.menu.setHeader(ICON, name,
            this._online ? status : 'Turn the headset on to change settings');

        // Nothing to talk to while it's off
        const canChange = this._online;
        this._sidetone.reactive = canChange;
        for (const button of [...this._eq.values(), ...this._autoOff.values()]) {
            button.reactive = canChange;
            button.can_focus = canChange;
        }
        this._syncVisible();
    }
});
