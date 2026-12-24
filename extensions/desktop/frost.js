// SPDX-FileCopyrightText: 2026 Orchard contributors
// SPDX-License-Identifier: GPL-3.0-or-later

// Frost: how frosted all glass is.
//
// Every glass surface is one of two styles, each a Blur my Shell pipeline
// (theme/glass/presets.py):
//   style 1  pipeline_gg_control      Control Center tiles
//   style 2  pipeline_gg_frost        everything else: menus, launcher, Spotlight,
//                                     notifications, dialogs, the desktop menu
//            pipeline_gg_frost_dark   style 2 with its dark tint in light mode
//                                     too (the screenshot bar: white icons)
//            pipeline_gg_frost_menu   style 2 for the desktop right-click menu,
//                                     whose own GTK fill is taken off the tint
//   dock     pipeline_gg_dock_live    the Dock: measured on a real Mac
// A style is what a real Mac's glass does to what is behind it (fitted on screenshots): blur it, raise its saturation, lay a grey or white
// veil over it (the gg_glass effect's saturation, brightness, tint_r/g/b/a).
// All follow one number, the frost position 0..1, which the Control Center's
// "Glass" slider stores (orchard-control-center@orchard-gnome, key glass-frost). This
// module turns that number, and Dark Style, into the pipelines' values; Blur
// my Shell pushes changed values to every open surface, so the glass follows
// the slider live. pipeline_gg_lock (lock and login screens) is never touched.
//
// The scale is frost.json (from theme/tokens.json): per style a list of
// stops {f, dark: {blur, tint: [r, g, b, a], sat, bright, lens}, light: {...}}
// measured on a real Mac at minimum, middle and maximum frost (the older
// form {f, blur, dark: [r, g, b, a], light: [...]} still reads: blur and tint
// only). Blur is interpolated geometrically (equal steps look equal), the
// rest linearly. "rim" holds the edge lines that differ between light and
// dark: {style: {dark: {param: value}, light: {...}}}.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const FROST_KEY = 'glass-frost';
const SLIDER_EXTENSION = 'orchard-control-center@orchard-gnome';
const SLIDER_SCHEMA = 'org.gnome.shell.extensions.mac-control-center';
const PIPELINES = [
    {id: 'pipeline_gg_control', style: 'style1'},
    {id: 'pipeline_gg_frost', style: 'style2'},
    {id: 'pipeline_gg_frost_dark', style: 'style2', mode: 'dark'},
    {id: 'pipeline_gg_frost_menu', style: 'style2', under: true, rim: 'menu'},
    {id: 'pipeline_gg_menu', style: 'style2', rim: 'menu'},
    {id: 'pipeline_gg_dock_live', style: 'dock'},
];
const FALLBACK = /*FALLBACK*/{"default":0.5,"style1":[{"f":0.0,"dark":{"blur":1.0,"tint":[83,83,83,0.383],"sat":1.75,"bright":1.113,"lens":40.0},"light":{"blur":1.0,"tint":[83,83,83,0.383],"sat":1.75,"bright":1.113,"lens":40.0}},{"f":0.5,"dark":{"blur":10.2,"tint":[83,83,83,0.379],"sat":1.75,"bright":1.111,"lens":40.0},"light":{"blur":10.2,"tint":[83,83,83,0.379],"sat":1.75,"bright":1.111,"lens":40.0}},{"f":1.0,"dark":{"blur":76.0,"tint":[82,82,82,0.395],"sat":1.8,"bright":1.112,"lens":0.0},"light":{"blur":76.0,"tint":[82,82,82,0.395],"sat":1.8,"bright":1.112,"lens":0.0}}],"style2":[{"f":0.0,"dark":{"blur":40.0,"tint":[105,105,105,0.458],"sat":1.76,"bright":1.0},"light":{"blur":46.0,"tint":[255,255,255,0.427],"sat":1.73,"bright":1.079}},{"f":0.5,"dark":{"blur":49.0,"tint":[98,98,98,0.56],"sat":2.03,"bright":1.0},"light":{"blur":56.0,"tint":[255,255,255,0.547],"sat":1.8,"bright":1.083}},{"f":1.0,"dark":{"blur":88.0,"tint":[60,60,60,0.783],"sat":2.39,"bright":1.0},"light":{"blur":78.0,"tint":[255,255,255,0.716],"sat":2.08,"bright":1.089}}],"dock":[{"f":0.0,"dark":{"blur":3.2,"tint":[65,65,65,0.22],"sat":1.53,"bright":1.0},"light":{"blur":3.2,"tint":[65,65,65,0.22],"sat":1.53,"bright":1.0}},{"f":0.5,"dark":{"blur":10.8,"tint":[65,65,65,0.22],"sat":1.53,"bright":1.0},"light":{"blur":10.8,"tint":[65,65,65,0.22],"sat":1.53,"bright":1.0}},{"f":1.0,"dark":{"blur":70.0,"tint":[65,65,65,0.22],"sat":1.53,"bright":1.0},"light":{"blur":70.0,"tint":[65,65,65,0.22],"sat":1.53,"bright":1.0}}],"rim":{"_comment":"A Mac's dark popover: a black 0.5pt hairline all round, then a 1pt light line that adds +0.18 on the top and bottom and about half that on the sides. Light: no hairline, only the tight edge of the shadow, and a white line on the top and bottom. contour_outer here darkens the BACKDROP on the outermost pixel (outer_backdrop in the recipe).","style2":{"dark":{"contour_outer":0.58,"contour_inner":0.175,"light_sides":0.45},"light":{"contour_outer":0.22,"contour_inner":0.07,"light_sides":0.1}},"menu":{"_comment":"A Mac's menu (exact pair, dark, middle frost): on the sides one pixel showing what is outside it at 0.66x (0.67 over bright sky, 0.65 over dark), no light line; along the bottom a light line of +24..+32 levels on the edge itself, no dark line. Light mode is not measured: scaled like the launcher's rim.","dark":{"contour_outer":0.4,"contour_inner":0.095,"light_sides":1.0},"light":{"contour_outer":0.15,"contour_inner":0.04,"light_sides":1.0}}},"lock":60,"menu_under":{"_comment":"The desktop right-click menu (a GTK menu) must paint a fill of its own: Blur my Shell cuts its glass to the alpha of what the menu draws (coverage = alpha x 4). It paints its theme background colour (dark / light below) at this alpha; pipeline_gg_frost_menu carries a tint reduced by exactly that much, so the sum equals style 2.","alpha":0.26,"dark":[51,51,51],"light":[245,245,245]},"dock_r23":[{"f":0.0,"blur":13.0,"dark":[30,32,38,0.08],"light":[30,32,38,0.08]},{"f":0.5,"blur":27.0,"dark":[62,65,73,0.24],"light":[62,65,73,0.24]},{"f":1.0,"blur":56.0,"dark":[104,108,118,0.36],"light":[104,108,118,0.36]}]};/*END*/

function readScale(dir) {
    try {
        const [ok, bytes] = GLib.file_get_contents(`${dir}/frost.json`);
        const data = ok ? JSON.parse(new TextDecoder().decode(bytes)) : null;
        if (data?.style1?.length >= 2 && data?.style2?.length >= 2)
            return data;
    } catch (e) {
        // the built-in numbers are the same scale
    }
    return FALLBACK;
}

// {blur, tint: [r, g, b, a]} (colour 0..1) of one style at frost position f
export function frostValues(stops, f, mode) {
    f = Math.min(1, Math.max(0, f));
    let a = stops[0], b = stops[stops.length - 1];
    for (let i = 1; i < stops.length; i++) {
        if (f <= stops[i].f) {
            a = stops[i - 1];
            b = stops[i];
            break;
        }
    }
    const t = b.f > a.f ? Math.min(1, Math.max(0, (f - a.f) / (b.f - a.f))) : 0;
    const read = stop => {
        const v = stop[mode];
        return Array.isArray(v) ? {blur: stop.blur, tint: v} : {blur: v.blur ?? stop.blur, tint: v.tint, sat: v.sat, bright: v.bright, lens: v.lens};
    };
    const va = read(a), vb = read(b);
    const mix = i => va.tint[i] + (vb.tint[i] - va.tint[i]) * t;
    const lerp = key => va[key] === undefined || vb[key] === undefined ? undefined
        : Math.round((va[key] + (vb[key] - va[key]) * t) * 1000) / 1000;
    return {
        blur: Math.round(va.blur * (vb.blur / va.blur) ** t * 10) / 10,
        tint: [mix(0) / 255, mix(1) / 255, mix(2) / 255, mix(3)].map(v => Math.round(v * 1000) / 1000),
        sat: lerp('sat'),
        bright: lerp('bright'),
        lens: lerp('lens'),
    };
}

// The desktop menu paints a fill of its own over its glass: colour `under`
// (0..255) at alpha u (see tokens.json frost.menu_under). The tint under it
// that gives the same result as `tint` alone:
//   glass*(1-a)*(1-u) + t*a*(1-u) + under*u  ==  glass*(1-A) + T*A
export function tintUnder(tint, under, u) {
    const A = tint[3];
    const a = Math.max(0, 1 - (1 - A) / (1 - u));
    const part = i => a > 0.001 ? Math.min(1, Math.max(0, (tint[i] * A - under[i] / 255 * u) / (a * (1 - u)))) : tint[i];
    return [part(0), part(1), part(2), a].map(v => Math.round(v * 1000) / 1000);
}

function schemaSettings(dir, id) {
    const source = Gio.SettingsSchemaSource.new_from_directory(dir, Gio.SettingsSchemaSource.get_default(), false);
    const schema = source.lookup(id, false);
    return schema ? new Gio.Settings({settings_schema: schema}) : null;
}

const near = (variant, value) => variant && Math.abs(Number(variant.deepUnpack()) - value) < 0.0005;

export class FrostControl {
    constructor(dir) {
        this._scale = readScale(dir);
    }

    enable() {
        this._interface = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
        this._interface.connectObject('changed::color-scheme', () => this.apply(), this);
        Main.extensionManager.connectObject('extension-state-changed', () => this._findSlider(), this);
        this._findSlider();
        this.apply();
    }

    disable() {
        this._interface?.disconnectObject(this);
        this._interface = null;
        Main.extensionManager.disconnectObject(this);
        this._slider?.disconnectObject(this);
        this._slider = null;
        this._bms = null;
    }

    // The slider's stored position (the Control Center may be enabled after us)
    _findSlider() {
        if (this._slider)
            return;
        try {
            const path = Main.extensionManager.lookup(SLIDER_EXTENSION)?.path;
            const settings = path ? schemaSettings(`${path}/schemas`, SLIDER_SCHEMA) : null;
            if (!settings?.settings_schema.has_key(FROST_KEY))
                return;
            this._slider = settings;
            settings.connectObject(`changed::${FROST_KEY}`, () => this.apply(), this);
            this.apply();
        } catch (e) {
            // no slider: the default position
        }
    }

    get position() {
        return this._slider ? this._slider.get_double(FROST_KEY) : this._scale.default ?? 0.5;
    }

    get dark() {
        return this._interface?.get_string('color-scheme') === 'prefer-dark' || Main.sessionMode.isGreeter;
    }

    // Writes blur, saturation, brightness, tint and the rim lines for the
    // current position and appearance. Only the style pipelines' own values
    // are rebuilt; every other pipeline and parameter goes back to Blur my
    // Shell exactly as it was.
    apply() {
        try {
            this._apply();
        } catch (e) {
            logError(e, 'golden-gate: could not set the glass frost');
        }
    }

    _apply() {
        if (!this._bms) {
            const path = Main.extensionManager.lookup('blur-my-shell@orchard-gnome')?.path;
            this._bms = path ? schemaSettings(`${path}/schemas`, 'org.gnome.shell.extensions.blur-my-shell') : null;
        }
        const settings = this._bms;
        if (!settings || !settings.is_writable('pipelines'))      // the login screen: fixed values
            return;
        const all = settings.get_value('pipelines').deepUnpack();   // {id: {name, effects}} of variants
        let changed = false;
        for (const {id, style, mode, under, rim} of PIPELINES) {
            const pipeline = all[id];
            if (!pipeline?.effects)
                continue;
            const appearance = mode ?? (this.dark ? 'dark' : 'light');
            const stops = this._scale[style] ?? FALLBACK[style];
            if (!stops)
                continue;
            const want = frostValues(stops, this.position, appearance);
            const menu = this._scale.menu_under ?? FALLBACK.menu_under;
            if (under)
                want.tint = tintUnder(want.tint, menu[appearance], menu.alpha);
            const glass = {tint_r: want.tint[0], tint_g: want.tint[1], tint_b: want.tint[2], tint_a: want.tint[3],
                ...Object.fromEntries(Object.entries(this._scale.rim?.[rim ?? style]?.[appearance] ?? {}).filter(([k]) => !k.startsWith('_')))};
            if (want.sat !== undefined)
                glass.saturation = want.sat;
            if (want.bright !== undefined)
                glass.brightness = want.bright;
            // how far the rim bends the backdrop inward, px: clear glass has a strong lens, frosted glass none
            if (want.lens !== undefined)
                glass.lens_flat = Math.max(want.lens, 0.01);
            const effects = pipeline.effects.deepUnpack().map(packed => {
                const effect = packed.deepUnpack();              // {type, id, params} of variants
                const type = effect.type?.deepUnpack();
                if (!effect.params || (type !== 'dual_kawase_blur' && type !== 'gg_glass'))
                    return packed;
                const params = effect.params.deepUnpack();
                const values = type === 'dual_kawase_blur' ? {unscaled_radius: want.blur} : glass;
                if (Object.entries(values).every(([k, v]) => near(params[k], v)))
                    return packed;
                changed = true;
                for (const [k, v] of Object.entries(values))
                    params[k] = new GLib.Variant('d', v);
                return new GLib.Variant('a{sv}', {...effect, params: new GLib.Variant('a{sv}', params)});
            });
            pipeline.effects = new GLib.Variant('av', effects);
        }
        if (changed)
            settings.set_value('pipelines', new GLib.Variant('a{sa{sv}}', all));
    }
}
