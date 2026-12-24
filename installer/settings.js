// SPDX-License-Identifier: GPL-3.0-or-later
// Reads and writes settings for orchard.py. Runs with gjs, which every GNOME desktop has.
// Input: a JSON list of steps on standard input. Output: a JSON list of answers.
//   {op: 'check'}                              is there a real settings store?
//   {op: 'get', schema, key, dir?}             the person's own value as text, or null
//   {op: 'default', schema, key, dir?}         what it is when nobody has set it
//   {op: 'set', schema, key, value, dir?}      value null = back to the default
//                                              path: for schemas without a fixed place
//   {op: 'tree', dir}                          every value set in the schemas of that folder
//   {op: 'clear', dir}                         all of those back to the default
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const cache = new Map();
const standard = Gio.SettingsSchemaSource.get_default();

function source(dir) {
    if (!dir)
        return standard;
    if (!cache.has(dir))
        cache.set(dir, Gio.SettingsSchemaSource.new_from_directory(dir, standard, false));
    return cache.get(dir);
}

function open(id, dir, path) {
    const schema = source(dir).lookup(id, true);
    if (schema && !schema.get_path() && path)
        return new Gio.Settings({settings_schema: schema, path});
    return schema && schema.get_path() ? new Gio.Settings({settings_schema: schema}) : null;
}

function each(dir, visit) {
    const own = Gio.SettingsSchemaSource.new_from_directory(dir, null, false);
    for (const id of own.list_schemas(false)[0]) {
        const settings = open(id, dir);
        for (const key of settings?.settings_schema.list_keys() ?? [])
            visit(settings, id, key);
    }
}

const steps = {
    check: () => Gio.SettingsBackend.get_default().constructor.$gtype.name,
    get({schema, key, dir, path}) {
        const settings = open(schema, dir, path);
        if (!settings?.settings_schema.has_key(key))
            return {missing: true};
        return {value: settings.get_user_value(key)?.print(true) ?? null, effective: settings.get_value(key).print(true)};
    },
    default({schema, key, dir}) {
        return open(schema, dir)?.settings_schema.get_key(key).get_default_value().print(true) ?? null;
    },
    set({schema, key, value, dir, path}) {
        const settings = open(schema, dir, path);
        if (!settings?.settings_schema.has_key(key))
            return {missing: true};
        if (value === null) {
            settings.reset(key);
            return {value: null};
        }
        const type = settings.settings_schema.get_key(key).get_value_type();
        const variant = GLib.Variant.parse(type, value, null, null);
        if (!settings.set_value(key, variant))
            return {error: 'not writable'};
        return {value: variant.print(true)};
    },
    tree({dir}) {
        const values = [];
        each(dir, (settings, schema, key) => {
            const value = settings.get_user_value(key);
            if (value)
                values.push({schema, key, value: value.print(true)});
        });
        return values;
    },
    clear({dir}) {
        each(dir, (settings, schema, key) => {
            if (settings.get_user_value(key))
                settings.reset(key);
        });
        return true;
    },
};

const stdin = new Gio.DataInputStream({base_stream: new Gio.UnixInputStream({fd: 0, close_fd: false})});
let text = '';
for (let line; ([line] = stdin.read_line_utf8(null))[0] !== null;)
    text += `${line}\n`;
const answers = JSON.parse(text).map(step => {
    try {
        return steps[step.op](step);
    } catch (e) {
        return {error: `${step.schema ?? step.dir ?? step.op} ${step.key ?? ''}: ${e.message}`};
    }
});
Gio.Settings.sync();
print(JSON.stringify(answers));
