// SPDX-FileCopyrightText: 2026 Orchard contributors
// SPDX-License-Identifier: GPL-3.0-or-later

// For test computers only, never installed by Orchard: runs the JavaScript that
// ask.py sends over the session bus, to open things, move the pointer and take
// frames of an animation slowed down so far that a slow computer catches every one.
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

const pause = ms => new Promise(done => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
    done();
    return GLib.SOURCE_REMOVE;
}));

const seat = () => (global.stage.context?.get_backend?.() ?? Clutter.get_default_backend()).get_default_seat();
let pointer, keyboard;
const s = {
    move(x, y) {
        pointer ??= seat().create_virtual_device(Clutter.InputDeviceType.POINTER_DEVICE);
        pointer.notify_absolute_motion(GLib.get_monotonic_time(), x, y);
    },
    button(down, which = Clutter.BUTTON_PRIMARY) {
        pointer.notify_button(GLib.get_monotonic_time(), which, down ? Clutter.ButtonState.PRESSED : Clutter.ButtonState.RELEASED);
    },
    async click(x, y, which) {
        s.move(x, y);
        await pause(150);
        s.button(true, which);
        await pause(60);
        s.button(false, which);
    },
    key(...keys) {
        keyboard ??= seat().create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
        for (const k of keys)
            keyboard.notify_keyval(GLib.get_monotonic_time(), k, Clutter.KeyState.PRESSED);
        for (const k of keys.reverse())
            keyboard.notify_keyval(GLib.get_monotonic_time(), k, Clutter.KeyState.RELEASED);
    },
    async type(text) {
        for (const c of text) {
            s.key(Clutter.unicode_to_keysym(c.codePointAt(0)));
            await pause(80);
        }
    },
    windows: () => global.get_window_actors().map(a => a.meta_window).filter(w => w.get_window_type() === Meta.WindowType.NORMAL),
    slow(factor) {
        St.Settings.get().slow_down_factor = factor;
    },
    async shot(path, cursor = false) {
        const stream = Gio.File.new_for_path(path).replace(null, false, Gio.FileCreateFlags.NONE, null);
        const shot = new Shell.Screenshot();
        await new Promise((done, fail) => shot.screenshot(cursor, stream, (o, res) => {
            try {
                done(o.screenshot_finish(res));
            } catch (e) {
                fail(e);
            }
        }));
        stream.close(null);
    },
    where(actor) {
        const [x, y] = actor.get_transformed_position(), [w, h] = actor.get_transformed_size();
        return [x, y, w, h].map(Math.round);
    },
};

export default class Stage extends Extension {
    enable() {
        this._bus = Gio.DBusExportedObject.wrapJSObject(
            '<node><interface name="orchard.Stage"><method name="Run"><arg type="s" direction="in"/><arg type="s" direction="out"/></method></interface></node>', {
                RunAsync: async ([code], call) => {
                    let answer;
                    try {
                        const f = new Function('Main', 'Clutter', 'Gio', 'GLib', 'Meta', 'Shell', 'St', 's', 'pause', `return (async () => {${code}})()`);
                        answer = JSON.stringify(await f(Main, Clutter, Gio, GLib, Meta, Shell, St, s, pause)) ?? 'null';
                    } catch (e) {
                        answer = `ERROR ${e}\n${e.stack}`;
                    }
                    call.return_value(new GLib.Variant('(s)', [answer]));
                },
            });
        this._bus.export(Gio.DBus.session, '/orchard/Stage');
        this._name = Gio.bus_own_name(Gio.BusType.SESSION, 'orchard.Stage', Gio.BusNameOwnerFlags.NONE, null, null, null);
    }

    disable() {
        // stays on the bus: a restart of the add-ons must not cut a picture short
        this._bus.unexport();
        Gio.bus_unown_name(this._name);
    }
}
