// SPDX-FileCopyrightText: 2026 Orchard contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Runs inside the test shell only: waits until the shell is up, logs one line per
// fact ("probe: ..."), saves a screenshot to $PROBE_OUT, then stops the shell.
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import Shell from 'gi://Shell';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as Config from 'resource:///org/gnome/shell/misc/config.js';
import {ExtensionState} from 'resource:///org/gnome/shell/misc/extensionUtils.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

const pause = ms => new Promise(done => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
    done();
    return GLib.SOURCE_REMOVE;
}));
const say = text => print(`probe: ${text}`);

// changing the extension list makes GNOME restart the extensions after it, this one too:
// the steps must still run only once
let started = false;

export default class Probe extends Extension {
    enable() {
        if (started)
            return;
        const wait = parseInt(GLib.getenv('PROBE_WAIT') ?? '6');
        this._timer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, wait, () => {
            this._timer = 0;
            started = true;
            this._report().catch(e => say(`FAILED ${e}\n${e.stack}`))
                .finally(() => global.context.terminate());
            return GLib.SOURCE_REMOVE;
        });
    }

    async _report() {
        say(`shell ${Config.PACKAGE_VERSION}`);
        const names = Object.fromEntries(Object.entries(ExtensionState).map(([k, v]) => [v, k]));
        for (const uuid of Main.extensionManager.getUuids()) {
            const ext = Main.extensionManager.lookup(uuid);
            say(`extension ${uuid} ${names[ext.state] ?? ext.state} ${ext.error ?? ''}`);
        }
        const {width, height} = global.stage;
        say(`stage ${width}x${height}`);
        Main.overview.hide();
        await pause(1500);
        await this._shoot('desktop');
        for (const step of (GLib.getenv('PROBE_STEPS') ?? '').split(',').filter(x => x)) {
            try {
                await this[`_${step}`]();
                say(`step ${step} ok`);
            } catch (e) {
                say(`step ${step} FAILED ${e}\n${e.stack}`);
            }
        }
    }

    /// Types on a virtual keyboard, so the keys take the same way as real ones
    async _type(...keys) {
        const backend = global.stage.context?.get_backend?.() ?? Clutter.get_default_backend();
        this._keyboard ??= backend.get_default_seat()
            .create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
        for (const key of keys) {
            for (const state of [Clutter.KeyState.PRESSED, Clutter.KeyState.RELEASED])
                this._keyboard.notify_keyval(GLib.get_monotonic_time(), key, state);
            await pause(120);
        }
    }

    /// Files and the terminal next to each other, on an empty desktop
    async _apps() {
        const windows = () => global.get_window_actors().map(a => a.meta_window).filter(w => w.get_window_type() === 0);
        for (const [i, cmd] of [['nautilus', '--new-window'], ['ptyxis', '--new-window']].entries()) {
            if (!GLib.find_program_in_path(cmd[0]))
                continue;
            const before = windows();
            Gio.Subprocess.new(cmd, Gio.SubprocessFlags.NONE);
            let w;
            for (let n = 0; n < 40 && !w; n++) {
                await pause(250);
                w = windows().find(x => !before.includes(x) && x.get_frame_rect().width > 1);
            }
            await pause(1500);
            w?.unmaximize?.();
            await pause(500);
            w?.move_resize_frame(true, 60 + i * 920, 100, 860, 560);
            await pause(1500);
        }
        for (const w of windows()) {
            const r = w.get_frame_rect(), a = w.get_compositor_private();
            say(`window ${w.get_wm_class()} ${r.x},${r.y} ${r.width}x${r.height} minimized ${w.minimized} actor visible ${a.visible} mapped ${a.mapped} opacity ${a.opacity} effects ${a.get_effects().length}/${a.get_first_child()?.get_effects().length}`);
        }
        await this._shoot('apps');
        // into the Dock and back
        windows()[0]?.minimize();
        await pause(250);
        await this._shoot('minimise');
        await pause(1500);
        say(`minimised ${windows()[0]?.minimized}`);
        windows()[0]?.unminimize();
        await pause(1500);
        global.get_window_actors().forEach(a => a.meta_window.delete(global.get_current_time()));
        await pause(1000);
    }

    async _spotlight() {
        const light = Main.overview.searchLight;
        light._toggle_search_light();
        await pause(1200);
        await this._shoot('spotlight');
        await this._type(Clutter.KEY_s, Clutter.KEY_e, Clutter.KEY_t);
        await pause(1500);
        await this._shoot('spotlight-search');
        for (let i = 0; i < 3 && light._visible; i++) {
            await this._type(Clutter.KEY_Escape);
            await pause(700);
        }
        if (light._visible)
            throw new Error('still open after Escape');
    }

    async _menu(name, menu) {
        menu.open();
        await pause(1200);
        await this._shoot(name);
        menu.close();
        await pause(600);
    }

    _controls() {
        return this._menu('controls', Main.panel.statusArea.quickSettings.menu);
    }

    /// The cards that open inside Control Center, one picture each (DARK=1 for dark mode)
    async _cards() {
        const menu = Main.panel.statusArea.quickSettings.menu;
        menu.open();
        await pause(1200);
        const items = menu._grid.get_children().filter(c => c.visible && c.menu?.open);
        say(`cards: ${items.map(c => c.title ?? c.constructor.name).join(', ')}`);
        for (const [i, item] of items.slice(0, 5).entries()) {
            item.menu.open();
            await pause(1000);
            await this._shoot(`card-${i}`);
            item.menu.close();
            await pause(500);
        }
        menu.close();
        await pause(600);
    }

    _calendar() {
        return this._menu('calendar', Main.panel.statusArea.dateMenu.menu);
    }

    /// Switches every other extension off, as someone uninstalling would
    async _off() {
        const others = Main.extensionManager.getUuids().filter(u => u !== this.uuid);
        for (const uuid of others.reverse()) {
            // one at a time: the shell restarts the ones after it in the list
            Main.extensionManager.disableExtension(uuid);
            for (let i = 0; i < 40 && Main.extensionManager.lookup(uuid).state !== ExtensionState.INACTIVE; i++)
                await pause(50);
        }
        await pause(1500);
        for (const uuid of others) {
            const {state, error} = Main.extensionManager.lookup(uuid);
            if (state !== ExtensionState.INACTIVE)
                say(`left on: ${uuid} ${state} ${error ?? ''}`);
        }
        await this._shoot('off');
    }

    /// Switches the test monitor to 200 %
    async _scale2() {
        const run = Gio.Subprocess.new(['gdctl', 'set', '--logical-monitor', '--primary', '--scale', '2',
            '--monitor', 'Meta-0'], Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_MERGE);
        const text = await new Promise(done => run.communicate_utf8_async(null, null,
            (p, res) => done(p.communicate_utf8_finish(res)[1])));
        await pause(2500);
        const {scaleFactor} = St.ThemeContext.get_for_stage(global.stage);
        say(`scale ${Main.layoutManager.primaryMonitor.geometry_scale} theme ${scaleFactor} ${text}`);
        await this._shoot('scale2');
    }

    /// "orchard wallpaper" without names: picks two pictures in the two windows, by keyboard
    async _pick() {
        const home = GLib.get_home_dir();
        GLib.spawn_command_line_sync(`mkdir -p "${home}/Downloads"`);
        for (const n of ['one', 'two'])
            GLib.spawn_command_line_sync(`cp /src/wallpaper.png "${home}/Downloads/${n}.png"`);
        const windows = () => global.get_window_actors().map(a => a.meta_window).filter(w => !w.skip_taskbar || w.get_window_type() !== 2);
        const run = Gio.Subprocess.new([`${home}/.local/bin/orchard`, 'wallpaper'],
            Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_MERGE);
        const ended = new Promise(done => run.communicate_utf8_async(null, null, (p, res) => done(p.communicate_utf8_finish(res)[1])));
        const seen = [];
        for (const n of ['one', 'two']) {
            let w;
            for (let i = 0; i < 60 && !w; i++) {
                await pause(250);
                w = windows().find(x => !seen.includes(x) && x.get_frame_rect().width > 1);
            }
            if (!w)
                throw new Error(`no window for picture ${n}`);
            seen.push(w);
            say(`window "${w.title}" ${w.get_wm_class()}`);
            await pause(1500);
            w.activate(global.get_current_time());
            await pause(500);
            await this._type();
            // Ctrl+L: type a path instead of searching
            this._keyboard.notify_keyval(GLib.get_monotonic_time(), Clutter.KEY_Control_L, Clutter.KeyState.PRESSED);
            await this._type(Clutter.KEY_l);
            this._keyboard.notify_keyval(GLib.get_monotonic_time(), Clutter.KEY_Control_L, Clutter.KeyState.RELEASED);
            await pause(500);
            await this._type(Clutter.KEY_BackSpace);
            await this._type(...[...`${home}/Downloads/${n}.png`].map(c => Clutter.unicode_to_keysym(c.codePointAt(0))));
            await pause(800);
            await this._shoot(`pick-${n}`);
            for (let i = 0; i < 3 && windows().includes(w); i++) {
                await this._type(Clutter.KEY_Return);
                await pause(900);
            }
        }
        const text = await Promise.race([ended, pause(8000).then(() => null)]);
        print(text);
        await pause(1500);
        await this._shoot('picked');
        const bg = new Gio.Settings({schema_id: 'org.gnome.desktop.background'});
        const now = [bg.get_string('picture-uri'), bg.get_string('picture-uri-dark')];
        if (!now[0].endsWith('orchard-own/light/one.png') || !now[1].endsWith('orchard-own/dark/two.png'))
            throw new Error(`wallpaper is ${now}`);
        say('PASS picking wallpapers in a window');
    }

    /// Runs the real uninstaller while the desktop is up
    async _uninstall() {
        const run = Gio.Subprocess.new([`${GLib.get_home_dir()}/.local/bin/orchard`, 'uninstall'],
            Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_MERGE);
        const text = await new Promise((done, fail) => run.communicate_utf8_async(null, null, (p, res) => {
            try {
                done(p.communicate_utf8_finish(res)[1]);
            } catch (e) {
                fail(e);
            }
        }));
        print(text);
        await pause(1500);
        const active = Main.extensionManager.getUuids().filter(u => u !== this.uuid &&
            Main.extensionManager.lookup(u).state === ExtensionState.ACTIVE);
        if (active.length || !run.get_successful())
            throw new Error(`still running: ${active}`);
        await this._shoot('uninstalled');
    }

    async _shoot(name) {
        const file = Gio.File.new_for_path(`${GLib.getenv('PROBE_OUT')}/${name}.png`);
        const stream = file.replace(null, false, Gio.FileCreateFlags.NONE, null);
        const shot = new Shell.Screenshot();
        await new Promise((done, fail) => shot.screenshot(false, stream, (o, res) => {
            try {
                done(o.screenshot_finish(res));
            } catch (e) {
                fail(e);
            }
        }));
        stream.close(null);
        say(`screenshot ${name}`);
    }

    disable() {
        if (this._timer)
            GLib.source_remove(this._timer);
        this._timer = 0;
    }
}
