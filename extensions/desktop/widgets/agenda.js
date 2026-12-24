// SPDX-FileCopyrightText: 2026 Orchard contributors
// SPDX-License-Identifier: GPL-3.0-or-later

// The calendar and the reminders, shared by every widget that shows them. The reading is
// done by agenda-helper.js, a program of its own (see there why).
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const HELPER = GLib.filename_from_uri(GLib.Uri.resolve_relative(import.meta.url, 'agenda-helper.js', GLib.UriFlags.NONE))[0];
const GIVE_UP = 20;         // seconds
const DAYS = 45;

export class Agenda {
    constructor() {
        this.events = [];
        this.reminders = [];
        this.ready = false;
        this._listeners = new Set();
        this._running = new Set();
        this._read = 0;
        // GNOME's own calendar service says when something changed
        this._signal = Gio.DBus.session.signal_subscribe('org.gnome.Shell.CalendarServer', 'org.gnome.Shell.CalendarServer',
            null, '/org/gnome/Shell/CalendarServer', null, Gio.DBusSignalFlags.NONE, () => this._soon());
    }

    listen(changed) {
        this._listeners.add(changed);
        return () => this._listeners.delete(changed);
    }

    /// Reads everything again unless that was done in the last maxAge seconds
    async refresh(maxAge = 0) {
        const now = GLib.get_monotonic_time() / 1e6;
        if (this._read && now - this._read < maxAge)
            return;
        this._read = now;
        const today = GLib.DateTime.new_now_local();
        const month = GLib.DateTime.new_local(today.get_year(), today.get_month(), 1, 0, 0, 0);
        const answer = await this._run('list', `${month.add_days(-7).to_unix()}`, `${today.add_days(DAYS).to_unix()}`);
        if (!answer.events)
            return;
        this.events = answer.events;
        this.reminders = answer.reminders;
        this.ready = true;
        this._listeners.forEach(changed => changed());
    }

    async done(reminder) {
        await this._run('done', reminder.list, reminder.id);
        await this.refresh();
    }

    async add(title) {
        await this._run('add', title);
        await this.refresh();
    }

    _soon() {
        if (this._soonId)
            return;
        this._soonId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT_IDLE, 2, () => {
            this._soonId = 0;
            this.refresh(5).catch(logError);
            return GLib.SOURCE_REMOVE;
        });
    }

    /// The helper's one line of JSON; {error} if there was none
    _run(...args) {
        return new Promise(resolve => {
            let process, timer = 0;
            const finish = answer => {
                if (timer)
                    GLib.source_remove(timer);
                timer = 0;
                this._running.delete(process);
                process?.force_exit();
                if (answer.error && !this._gone)
                    console.warn(`orchard: calendar: ${answer.error}`);
                resolve(answer);
            };
            try {
                process = Gio.Subprocess.new(['gjs', '-m', HELPER, ...args], Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE);
            } catch (e) {
                finish({error: e.message});
                return;
            }
            this._running.add(process);
            timer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, GIVE_UP, () => {
                timer = 0;
                process.force_exit();       // ends the reading below
                return GLib.SOURCE_REMOVE;
            });
            const stream = new Gio.DataInputStream({base_stream: process.get_stdout_pipe()});
            stream.read_line_async(GLib.PRIORITY_DEFAULT, null, (_s, result) => {
                try {
                    const [line] = stream.read_line_finish_utf8(result);
                    finish(line ? JSON.parse(line) : {error: 'no answer'});
                } catch (e) {
                    finish({error: e.message});
                }
            });
        });
    }

    destroy() {
        this._gone = true;
        Gio.DBus.session.signal_unsubscribe(this._signal);
        if (this._soonId)
            GLib.source_remove(this._soonId);
        this._soonId = 0;
        this._listeners.clear();
        this._running.forEach(process => process.force_exit());
    }
}
