// SPDX-FileCopyrightText: 2026 Orchard contributors
// SPDX-License-Identifier: GPL-3.0-or-later

// Menus on a Mac: the launcher's glass with a softer edge and a
// light shadow. Measured on an exact pair of Mac screenshots (Apple menu open /
// closed, dark mode, middle frost):
//   edge    a dark line on the sides only, a light line on the top and bottom
//           edge: pipeline_gg_menu (theme/glass/presets.py MENU2 + frost.rim.menu)
//   shadow  one blurred box 10pt down, sigma 16.5pt, 24 % black (within 0.01 of
//           the Mac below and beside the menu). Light mode is not measured: it
//           is scaled as the launcher's shadow is (x 0.56).
//
// Blur my Shell gives every popup one pipeline. This switches the surfaces
// that are menus (.popup-menu-content: menu-bar menus, context menus, the
// calendar popover) to the menu pipeline as they are made, and hangs a shadow
// around each. The shadow is drawn outside the menu only and sits above it in
// the stack, so the glass never blurs it (see shadow.js).
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {SoftBox} from './shadow.js';

const PIPELINE = 'pipeline_gg_menu';
const SHADOW = {sigma: 16.5, offset: 9.9, dark: 0.243, light: 0.136};
const MENU_RADIUS = 12;

function bms() {
    return Main.extensionManager.lookup('blur-my-shell@orchard-gnome')?.stateObj ?? null;
}

export class MenuGlass {
    enable() {
        this._shadows = new Map();      // menu box -> {box: SoftBox, binding}
        this._interface = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
        this._hook();
        // Blur my Shell is enabled after us, and makes a new popup component when it is switched off and on
        this._timer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 2, () => {
            this._hook();
            return GLib.SOURCE_CONTINUE;
        });
    }

    disable() {
        if (this._timer)
            GLib.source_remove(this._timer);
        this._timer = 0;
        if (this._hooked?.popup.blur_actor === this._hooked?.wrapper)
            this._hooked.popup.blur_actor = this._hooked.original;
        this._hooked = null;
        for (const target of [...(this._shadows?.keys() ?? [])])
            this._drop(target);
        this._shadows = null;
        this._interface = null;
    }

    _hook() {
        const popup = bms()?._popup;
        if (!popup?.blur_actor || this._hooked?.popup === popup)
            return;
        const original = popup.blur_actor;
        const self = this;
        const wrapper = function (target, root) {
            const result = original.call(this, target, root);
            try {
                self._adopt(target);
            } catch (e) {
                logError(e, 'golden-gate: menu glass');
            }
            return result;
        };
        popup.blur_actor = wrapper;
        this._hooked = {popup, original, wrapper};
        for (const target of popup.surfaces?.keys() ?? []) {
            try {
                this._adopt(target);
            } catch (e) {
                logError(e, 'golden-gate: menu glass');
            }
        }
    }

    _isMenu(target) {
        if (!target?.has_style_class_name?.('popup-menu-content'))
            return false;
        // the Control Center's panel is a menu too, without glass of its own
        return !Main.panel.statusArea.quickSettings?.menu?.actor?.contains?.(target);
    }

    _adopt(target) {
        if (!this._shadows || !this._isMenu(target))
            return;
        const popup = this._hooked?.popup;
        const surface = popup?.surfaces?.get(target);
        const pipelines = bms()?._settings?.PIPELINES ?? {};
        if (surface && pipelines[PIPELINE] && surface.pipeline?.change_pipeline_to && surface._macPipelineId !== PIPELINE) {
            surface._macPipelineId = PIPELINE;
            surface.update_pipeline = () => surface.pipeline.change_pipeline_to(PIPELINE);
            surface.update_pipeline();
            surface.update_settings();
            surface.queue_update?.();
        }
        // Blur my Shell keeps a surface for every menu, open or not: the shadow
        // only exists while its menu is on screen
        if (surface && !this._shadows.has(target)) {
            this._shadows.set(target, null);
            target.connectObject(
                'notify::mapped', () => target.mapped ? this._show(target) : this._hide(target),
                'destroy', () => this._drop(target), this);
            if (target.mapped)
                this._show(target);
        }
    }

    // The actor of the menu that sits directly in one of the shell's top groups
    _top(target) {
        const groups = [Main.uiGroup, Main.layoutManager.modalDialogGroup, Main.layoutManager.screenShieldGroup];
        for (let actor = target; actor?.get_parent(); actor = actor.get_parent()) {
            if (groups.includes(actor.get_parent()))
                return actor;
        }
        return null;
    }

    _show(target) {
        if (!this._shadows || this._shadows.get(target))
            return;
        const top = this._top(target);
        if (!top)
            return;
        const dark = this._interface.get_string('color-scheme') === 'prefer-dark' || Main.sessionMode.isGreeter;
        const box = new SoftBox({sigma: SHADOW.sigma, offset: SHADOW.offset, radius: MENU_RADIUS, outside: true,
            alpha: dark ? SHADOW.dark : SHADOW.light});
        top.get_parent().insert_child_above(box.actor, top);
        const place = () => {
            if (!box.actor || !target.mapped)
                return;
            const [x, y] = target.get_transformed_position();
            const [w, h] = target.get_transformed_size();
            if (w > 0 && h > 0)
                box.place(x, y, w, h);
        };
        // it fades with the menu, and follows it when a submenu makes it grow
        const binding = top.bind_property('opacity', box.actor, 'opacity', GObject.BindingFlags.SYNC_CREATE);
        const sizeId = target.connect('notify::allocation', () => place());
        this._shadows.set(target, {box, binding, sizeId});
        place();
        GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
            place();
            return GLib.SOURCE_REMOVE;
        });
    }

    _hide(target) {
        const entry = this._shadows?.get(target);
        if (!entry)
            return;
        this._shadows.set(target, null);
        target.disconnect(entry.sizeId);
        entry.binding?.unbind();
        entry.box.destroy();
    }

    _drop(target) {
        if (!this._shadows?.has(target))
            return;
        this._hide(target);
        this._shadows.delete(target);
        try {
            target.disconnectObject(this);
        } catch (e) {
            // already gone
        }
    }
}
