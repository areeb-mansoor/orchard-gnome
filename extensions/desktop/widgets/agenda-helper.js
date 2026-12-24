// SPDX-FileCopyrightText: 2026 Orchard contributors
// SPDX-License-Identifier: GPL-3.0-or-later

// Reads and changes the calendar and the reminders in GNOME's own storage (Evolution Data
// Server), as a program of its own that agenda.js starts:
//
//   gjs -m agenda-helper.js list FROM TO       events in that time (Unix seconds), open reminders
//   gjs -m agenda-helper.js done LIST ID       ticks a reminder off
//   gjs -m agenda-helper.js add TITLE          a new reminder in the default list
//
// It prints one line of JSON and then waits to be killed. The library crashes gjs when it
// ends by itself (seen with 3.58 on Ubuntu 26.04), which is also why none of this runs
// inside the desktop.
import ECal from 'gi://ECal?version=2.0';
import EDataServer from 'gi://EDataServer?version=1.2';
import GLib from 'gi://GLib';
import ICalGLib from 'gi://ICalGLib?version=3.0';

const WAIT = 0xffffffff;    // do not wait for the word "connected": a new local calendar never sends it
const {EVENTS, TASKS} = ECal.ClientSourceType;

const registry = EDataServer.SourceRegistry.new_sync(null);

const connect = (source, type) => ECal.Client.connect_sync(source, type, WAIT, null);

const colorOf = (source, extension) => source.get_extension(extension).get_color?.() ?? null;

/// A date stays a date (its midnight here); a time is turned into Unix seconds
function seconds(time, zone) {
    if (time.is_date())
        return GLib.DateTime.new_local(time.get_year(), time.get_month(), time.get_day(), 0, 0, 0).to_unix();
    return time.as_timet_with_zone(time.is_utc() ? ICalGLib.Timezone.get_utc_timezone() : time.get_timezone() ?? zone);
}

function localZone() {
    return ECal.util_get_system_timezone() ?? ICalGLib.Timezone.get_utc_timezone();
}

function eachSource(extension, type, read) {
    const out = [];
    for (const source of registry.list_enabled(extension)) {
        try {
            out.push(...read(connect(source, type), source));
        } catch (e) {
            printerr(`orchard: ${source.get_display_name()}: ${e.message}`);     // an account that is offline
        }
    }
    return out;
}

function events(from, to) {
    const zone = localZone();
    return eachSource(EDataServer.SOURCE_EXTENSION_CALENDAR, EVENTS, (client, source) => {
        const color = colorOf(source, EDataServer.SOURCE_EXTENSION_CALENDAR), out = [];
        client.set_default_timezone(zone);
        client.generate_instances_sync(from, to, null, (component, start, end) => {
            out.push({title: component.get_summary() ?? '', place: component.get_location() ?? '', color,
                start: seconds(start, zone), end: seconds(end, zone), allDay: start.is_date()});
            return true;
        });
        return out;
    }).sort((a, b) => a.start - b.start || a.end - b.end);
}

function reminders() {
    const zone = localZone();
    return eachSource(EDataServer.SOURCE_EXTENSION_TASK_LIST, TASKS, (client, source) => {
        const color = colorOf(source, EDataServer.SOURCE_EXTENSION_TASK_LIST);
        const [, found] = client.get_object_list_sync('(not (is-completed?))', null);
        return found.map(component => {
            const due = component.get_due();
            return {list: source.get_uid(), id: component.get_uid(), title: component.get_summary() ?? '', color,
                due: due && !due.is_null_time() ? seconds(due, zone) : null, allDay: !!due?.is_date()};
        });
    }).sort((a, b) => (a.due ?? Infinity) - (b.due ?? Infinity) || a.title.localeCompare(b.title));
}

function done(list, id) {
    const client = connect(registry.ref_source(list), TASKS);
    const [, component] = client.get_object_sync(id, null, null);
    const set = (kind, property) => {
        for (let old = component.get_first_property(kind); old; old = component.get_first_property(kind))
            component.remove_property(old);
        component.add_property(property);
    };
    const now = ICalGLib.Time.new_current_with_zone(ICalGLib.Timezone.get_utc_timezone());
    set(ICalGLib.PropertyKind.STATUS_PROPERTY, ICalGLib.Property.new_status(ICalGLib.PropertyStatus.COMPLETED));
    set(ICalGLib.PropertyKind.PERCENTCOMPLETE_PROPERTY, ICalGLib.Property.new_percentcomplete(100));
    set(ICalGLib.PropertyKind.COMPLETED_PROPERTY, ICalGLib.Property.new_completed(now));
    client.modify_object_sync(component, ECal.ObjModType.THIS, ECal.OperationFlags.NONE, null);
}

function add(title) {
    const client = connect(registry.ref_default_task_list(), TASKS);
    const component = ICalGLib.Component.new_vtodo();
    component.set_uid(GLib.uuid_string_random());
    component.set_summary(title);
    client.create_object_sync(component, ECal.OperationFlags.NONE, null);
}

let answer;
try {
    const [command, ...args] = ARGV;
    if (command === 'list')
        answer = {events: events(...args.map(Number)), reminders: reminders()};
    else if (command === 'done')
        done(...args);
    else if (command === 'add')
        add(args.join(' '));
    else
        throw new Error(`unknown command ${command}`);
    answer ??= {ok: true};
} catch (e) {
    answer = {error: e.message};
}
print(JSON.stringify(answer));
new GLib.MainLoop(null, false).run();
