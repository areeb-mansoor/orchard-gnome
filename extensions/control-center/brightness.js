// SPDX-FileCopyrightText: 2026 Orchard contributors
// SPDX-License-Identifier: GPL-3.0-or-later

// Display brightness slider for external monitors (DDC/CI through ddcutil).
//
// GNOME 50 only dims built-in panels (sysfs backlights); a monitor on
// HDMI/DisplayPort has no backlight it can see, so GNOME's own brightness
// slider never appears. ddcutil talks to the monitor itself over the video
// cable (VCP feature 0x10 = luminance).
//
// Stays hidden until ddcutil is installed and finds a monitor. Needs
// /dev/i2c-* access for the user (the ddcutil package's udev rule + i2c-dev).

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {QuickSlider} from 'resource:///org/gnome/shell/ui/quickSettings.js';

const VCP_BRIGHTNESS = '10';
const REDETECT_US = 60 * 1000000;      // retry detection at most once a minute
const READ_GRACE_US = 3 * 1000000;     // don't read back right after writing
const STEPS = 16;                      // keyboard steps, like macOS
const TRIES = 3;                       // talking to a monitor over HDMI fails now and then

function ddcutilPath() {
    return GLib.getenv('MAC_CC_DDCUTIL') || GLib.find_program_in_path('ddcutil');
}

// allowFailure: resolve with stdout even on a non-zero exit (some tools still
// print useful output when a device is offline)
export function runOnce(argv, {allowFailure = false} = {}) {
    return new Promise((resolve, reject) => {
        let proc;
        try {
            proc = Gio.Subprocess.new(argv,
                Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE);
        } catch (e) {
            reject(e);
            return;
        }
        proc.communicate_utf8_async(null, null, (p, res) => {
            try {
                const [, out, err] = p.communicate_utf8_finish(res);
                if (p.get_successful() || allowFailure)
                    resolve(out ?? '');
                else
                    reject(new Error((err || out || `${argv[0]} failed`).trim()));
            } catch (e) {
                reject(e);
            }
        });
    });
}

function wait(ms) {
    return new Promise(resolve => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
        resolve();
        return GLib.SOURCE_REMOVE;
    }));
}

// The monitor sometimes answers a request with an I/O error; a moment later
// it's fine again, so retry a couple of times before giving up
async function run(argv) {
    for (let i = 1; ; i++) {
        try {
            return await runOnce(argv);
        } catch (e) {
            if (i >= TRIES || argv[1] === 'detect')
                throw e;
            await wait(80 * i);
        }
    }
}

export const DdcBrightnessItem = GObject.registerClass(
class DdcBrightnessItem extends QuickSlider {
    _init() {
        super._init({
            iconName: 'display-brightness-symbolic',
            iconLabel: 'Brightness',
        });
        this.add_style_class_name('mac-cc-brightness');
        this.slider.accessible_name = 'Brightness';

        this._available = false;
        this._hiddenBySession = false;
        this._bus = null;
        this._max = 100;
        this._current = -1;        // last value the monitor has (0.._max)
        this._writing = false;
        this._pending = null;
        this._lastWrite = 0;
        this._lastDetect = 0;
        this._detecting = false;
        this._syncVisible();

        this.slider.connect('notify::value', () => {
            if (this._settingSlider)
                return;
            this._queueWrite(Math.round(this.slider.value * this._max));
        });

        this.connect('destroy', () => {
            this._destroyed = true;
        });

        this._detect();
    }

    set hiddenBySession(hidden) {
        this._hiddenBySession = hidden;
        this._syncVisible();
    }

    _syncVisible() {
        this.visible = this._available && !this._hiddenBySession;
    }

    // Called whenever the Control Center opens
    refresh() {
        if (!this._available) {
            if (GLib.get_monotonic_time() - this._lastDetect > REDETECT_US)
                this._detect();
            return;
        }
        if (this._writing || GLib.get_monotonic_time() - this._lastWrite < READ_GRACE_US)
            return;
        this._read();
    }

    // Keyboard shortcut: one of 16 steps up (+1) or down (-1), with the OSD
    step(direction) {
        if (!this._available) {
            this.refresh();
            return;
        }
        const level = Math.round(this.slider.value * STEPS);
        const next = Math.min(STEPS, Math.max(0, level + direction)) / STEPS;
        this.slider.value = next;   // queues the write through notify::value
        Main.osdWindowManager.showAll(this._osdIcon ??= new Gio.ThemedIcon({
            name: 'display-brightness-symbolic',
        }), null, next, 1);
    }

    async _detect() {
        const ddcutil = ddcutilPath();
        this._lastDetect = GLib.get_monotonic_time();
        if (!ddcutil || this._detecting) {
            if (!ddcutil && !this._warned) {
                this._warned = true;
                console.log('mac-control-center: brightness slider hidden (ddcutil is not installed)');
            }
            return;
        }
        this._detecting = true;
        try {
            const out = await run([ddcutil, 'detect', '--terse']);
            // First valid display block with an I2C bus
            let bus = null, model = null, invalid = false;
            for (const line of out.split('\n')) {
                if (/^\S/.test(line)) {
                    if (bus !== null && !invalid)
                        break;
                    bus = null;
                    model = null;
                    invalid = /invalid/i.test(line);
                    continue;
                }
                const b = line.match(/I2C bus:\s*\/dev\/i2c-(\d+)/);
                if (b)
                    bus = b[1];
                const m = line.match(/Monitor:\s*(.+)/);
                if (m)
                    model = m[1].trim();
            }
            if (this._destroyed)
                return;
            if (bus === null || invalid) {
                console.log('mac-control-center: brightness slider hidden (ddcutil found no DDC/CI monitor)');
                return;
            }
            this._bus = bus;
            this._model = model;
            await this._read();
        } catch (e) {
            console.log(`mac-control-center: brightness slider hidden (${e.message})`);
        } finally {
            this._detecting = false;
        }
    }

    async _read() {
        const ddcutil = ddcutilPath();
        if (!ddcutil || this._bus === null)
            return;
        try {
            const out = await run([ddcutil, '--bus', this._bus, 'getvcp', VCP_BRIGHTNESS, '--terse']);
            const m = out.match(/VCP\s+10\s+C\s+(\d+)\s+(\d+)/i);
            if (!m)
                throw new Error(`unexpected getvcp output: ${out.trim()}`);
            if (this._destroyed)
                return;
            this._max = Math.max(1, Number(m[2]));
            this._current = Number(m[1]);
            // A write that started while we were reading wins
            if (!this._writing && this._pending === null) {
                this._settingSlider = true;
                this.slider.value = this._current / this._max;
                this._settingSlider = false;
            }
            if (!this._available) {
                this._available = true;
                this._syncVisible();
                console.log(`mac-control-center: brightness via ddcutil on /dev/i2c-${this._bus} (${this._model ?? 'monitor'})`);
            }
        } catch (e) {
            console.log(`mac-control-center: could not read brightness: ${e.message}`);
        }
    }

    // One ddcutil at a time; while it runs only the newest value is kept, so a
    // drag sends a handful of steps and always ends on where the knob stopped
    _queueWrite(value) {
        if (!this._available)
            return;
        this._pending = value;
        if (!this._writing)
            this._flush();
    }

    async _flush() {
        const ddcutil = ddcutilPath();
        while (this._pending !== null && !this._destroyed) {
            const value = this._pending;
            this._pending = null;
            if (value === this._current)
                continue;
            this._writing = true;
            try {
                await run([ddcutil, '--bus', this._bus, '--noverify', '--sleep-multiplier', '.3',
                    'setvcp', VCP_BRIGHTNESS, String(value)]);
                this._current = value;
            } catch (e) {
                console.log(`mac-control-center: could not set brightness: ${e.message}`);
            }
            this._lastWrite = GLib.get_monotonic_time();
            this._writing = false;
        }
    }
});
