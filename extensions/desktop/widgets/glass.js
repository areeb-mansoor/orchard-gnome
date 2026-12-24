// SPDX-FileCopyrightText: 2026 Orchard contributors
// SPDX-License-Identifier: GPL-3.0-or-later

// Glass for the desktop widgets and for the panels used to edit them, as Blur my Shell
// surfaces that sit inside the actor they belong to.
//
// The widgets have a glass of their own, next to the two styles of frost.js. A Mac's
// desktop widgets do not follow its glass slider: at the lowest, middle and highest
// position their colour is the same to within one level. They do differ between light and
// dark. So this module owns two fixed pipelines and picks one by appearance.
//
// Without Blur my Shell everything still works, on a plain translucent colour.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';
import {ExtensionState} from 'resource:///org/gnome/shell/misc/extensionUtils.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {bmsPath} from '../glass.js';

const BMS = 'blur-my-shell@orchard-gnome';

// Measured on a Mac's screenshots (six widgets, light and dark, clean strips against
// the wallpaper beside them; the fit is within 1 level of 255):
//   blur sigma 17.5pt in both; Blur my Shell's radius is about 4.3 times that
//   light  0.616 x backdrop at saturation 1.95, plus 29 levels of white
//   dark   0.300 x backdrop at saturation 2.67, nothing added
// Edge: on the top and bottom a line of +50 (light) or +57 (dark) levels and a glow of +12,
// +7, +4, +3, +2, the same over every backdrop; on the sides only a dark line.
const BLUR = 75;
const RECIPES = {
    light: {brightness: 0.696, saturation: 1.95, tint_a: 0.115,
        contour_inner: 0.12, side_shade: 0.13},
    dark: {brightness: 0.30, saturation: 2.67, tint_a: 0,
        contour_inner: 0.145, side_shade: 0.07},
};
const EDGE = {
    magnify: 0, refraction_width: 1, rgb_drift: 0, highlight_width: 3.8, highlight_strength: 0.053, highlight_even: 1, highlight_add: 1,
    contrast: 1, dock: 1, center_opacity: 1, gradient: 0, tint_r: 1, tint_g: 1, tint_b: 1,
    contour_outer: 0, contour_width: 1, contour_add: 1, streak: 1, adaptive: 0, side_width: 1,
};
// Glass style 2 (menus, launcher), which does follow the slider
const PANEL_PIPELINE = 'pipeline_gg_frost';

export const widgetPipeline = dark => `pipeline_orchard_widget_${dark ? 'dark' : 'light'}`;

function packPipeline(mode) {
    const effect = (type, params) => new GLib.Variant('a{sv}', {
        type: new GLib.Variant('s', type),
        id: new GLib.Variant('s', `effect_orchard_widget_${mode}_${type}`),
        params: new GLib.Variant('a{sv}', Object.fromEntries(
            Object.entries(params).map(([k, v]) => [k, new GLib.Variant('d', v)]))),
    });
    return {
        name: new GLib.Variant('s', `Desktop widgets, ${mode} (fixed)`),
        effects: new GLib.Variant('av', [
            effect('dual_kawase_blur', {unscaled_radius: BLUR, brightness: 1}),
            effect('gg_glass', {...EDGE, ...RECIPES[mode]}),
        ]),
    };
}

/// Puts our two pipelines in Blur my Shell's own list; written only when they differ
function writeWidgetPipelines(settings) {
    const before = settings.get_value('pipelines'), all = before.deepUnpack();
    for (const mode of Object.keys(RECIPES))
        all[widgetPipeline(mode === 'dark')] = packPipeline(mode);
    const after = new GLib.Variant('a{sa{sv}}', all);
    if (!after.equal(before) && settings.is_writable('pipelines'))
        settings.set_value('pipelines', after);
}

// The glass of one actor
class Plate {
    constructor(source, container, kind, radius) {
        this._source = source;
        this._container = container;
        this._kind = kind;
        this._radius = radius;
        container.connectObject(
            'destroy', () => {
                this._container = null;
                this._surface = this._plain = null;
                source.forget(this);
            },
            'notify::allocation', () => this.repaint(),
            'notify::translation-x', () => this.repaint(),
            'notify::translation-y', () => this.repaint(), this);
        this.build();
    }

    get container() {
        return this._container;
    }

    build() {
        this.drop();
        const {Pipeline, manager, dark} = this._source;
        const id = this._kind === 'widget' ? widgetPipeline(dark) : PANEL_PIPELINE;
        if (Pipeline && manager?._pipelines_manager?.pipelines?.[id]) {
            const surface = new Pipeline(manager._effects_manager, manager._pipelines_manager, id,
                {corner_radius: this._radius, get_corners: () => 0});
            try {
                surface.attach_to_container(this._container, 'orchard-glass');
                this._surface = surface;
                return;
            } catch (e) {
                logError(e, 'orchard: could not add widget glass');
            }
        }
        this._plain = new St.Widget({name: 'orchard-plain', reactive: false,
            style: `border-radius: ${this._radius}px; background-color: ${dark || this._kind === 'widget' ? 'rgba(40,42,54,0.72)' : 'rgba(240,240,245,0.85)'};`});
        this._container.insert_child_at_index(this._plain, 0);
        this._size();
    }

    _size() {
        this._plain?.set_size(this._container.width, this._container.height);
    }

    repaint() {
        this._size();
        if (this._surface?.actor?.mapped)
            this._surface.repaint_effect();
    }

    drop() {
        try {
            this._surface?.destroy();
        } catch (e) {
            // Blur my Shell was switched off first and already emptied it
            console.debug(`orchard: glass was already gone: ${e.message}`);
        }
        this._surface = null;
        this._plain?.destroy();
        this._plain = null;
    }

    destroy() {
        this._container?.disconnectObject(this);
        this.drop();
        this._container = null;
        this._source.forget(this);
    }
}

export class GlassSource {
    constructor() {
        this._plates = new Set();
    }

    async enable() {
        this._enabled = true;
        this._interface = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
        this._interface.connectObject('changed::color-scheme', () => this._rebuild(), this);
        // Blur my Shell takes its managers with it when it is switched off, so the glass has
        // to be gone before that (state DEACTIVATING)
        Main.extensionManager.connectObject('extension-state-changed', (_m, extension) => {
            if (extension.uuid === BMS)
                this._rebuild();
        }, this);
        const path = bmsPath();
        if (!path)
            return;
        const {DynamicPipeline} = await import(`file://${path}/render/dynamic_surface.js`);
        const source = Gio.SettingsSchemaSource.new_from_directory(`${path}/schemas`, Gio.SettingsSchemaSource.get_default(), false);
        const schema = source.lookup('org.gnome.shell.extensions.blur-my-shell', false);
        if (!this._enabled || !schema)
            return;
        this.Pipeline = DynamicPipeline;
        this._settings = new Gio.Settings({settings_schema: schema});
        const ids = [widgetPipeline(true), widgetPipeline(false)];
        const known = () => ids.every(id => this.manager?._pipelines_manager?.pipelines?.[id]);
        const before = known();
        // Blur my Shell hears about a new pipeline a moment later than we do
        this._settings.connectObject('changed::pipelines', () => {
            this._laterId ||= GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
                this._laterId = 0;
                if (!this._complete && known()) {
                    this._complete = true;
                    this._rebuild();
                }
                return GLib.SOURCE_REMOVE;
            });
        }, this);
        this._complete = before;
        writeWidgetPipelines(this._settings);
        this._rebuild();
    }

    disable() {
        this._enabled = false;
        if (this._laterId)
            GLib.source_remove(this._laterId);
        this._laterId = 0;
        for (const plate of [...this._plates])
            plate.destroy();
        this._settings?.disconnectObject(this);
        this._settings = null;
        this._interface?.disconnectObject(this);
        this._interface = null;
        Main.extensionManager.disconnectObject(this);
    }

    get dark() {
        return this._interface?.get_string('color-scheme') === 'prefer-dark';
    }

    get manager() {
        return Main.extensionManager.lookup(BMS)?.state === ExtensionState.ACTIVE ? global.blur_my_shell : null;
    }

    /// kind: 'widget' (fixed) or 'panel' (style 2)
    add(container, kind, radius) {
        const plate = new Plate(this, container, kind, radius);
        this._plates.add(plate);
        return plate;
    }

    /// Takes the glass out of an actor and everything in it. Call it before the actor is
    /// destroyed: Blur my Shell logs an error for each effect that goes with its actor.
    release(actor) {
        for (const plate of [...this._plates]) {
            if (actor.contains(plate.container))
                plate.destroy();
        }
    }

    forget(plate) {
        this._plates.delete(plate);
    }

    _rebuild() {
        for (const plate of this._plates)
            plate.build();
    }
}
