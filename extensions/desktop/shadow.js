// SPDX-FileCopyrightText: 2026 Orchard contributors
// SPDX-License-Identifier: GPL-3.0-or-later

// Soft shadows for glass, measured on a real Mac's screenshots.
//
// St's box-shadow is painted under the whole surface, so through translucent
// glass it darkens the glass itself; that is why every glass surface has
// "box-shadow: none". These are drawn by a small shader instead: a black
// rectangle blurred by a Gaussian (the product of two soft edges per axis),
// optionally leaving the panel's own rounded shape untouched.
//
//   PanelShadow       the Apps launcher's drop shadow. Painted OUTSIDE the
//                     panel only, and above it in the stack, so the glass never
//                     blurs its own shadow. On a Mac it is one blurred box:
//                     18.5pt down, sigma 19.7pt, 69 % black in dark mode and
//                     38.5 % in light (within 0.02 of the Mac on all four
//                     sides; ~/.cache/macos-look-test/macref/shadowfit.py).
//   ControlCenterDim  a Mac dims everything behind the open Control Center by
//                     10 %, fading out around the panel (its bounds grown by
//                     51pt, sigma 37pt; macref/scrimfit.py), and softens it
//                     with a light blur (sigma 2.8pt, gone 20pt outside the
//                     panel). Both sit under the tiles' glass, which therefore
//                     sees a dimmed, softened desktop; the style-1 numbers in
//                     tokens.json are tuned with them in place.
import Clutter from 'gi://Clutter';
import Cogl from 'gi://Cogl';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Shell from 'gi://Shell';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const DECLARATIONS = `
uniform vec2 gg_tex;        // the offscreen texture this is drawn through, px (Clutter makes it a little larger than the actor)
uniform vec2 gg_pad;        // ... and where the actor's top-left corner is inside it
uniform vec4 gg_rect;       // the panel inside it: x, y, w, h
uniform float gg_grow;      // the blurred box is the panel grown by this much
uniform float gg_offset;    // ... and moved down by this much
uniform float gg_sigma;
uniform float gg_alpha;
uniform float gg_radius;    // the panel's corner radius
uniform float gg_outside;   // 1 = nothing is painted over the panel itself
float gg_cdf(float t) { return 1.0 / (1.0 + exp(-1.702 * clamp(t, -30.0, 30.0))); }   // ~ the normal distribution
`;
const CODE = `
vec2 gg_p = cogl_tex_coord_in[0].xy * gg_tex - gg_pad;
vec2 gg_lo = gg_rect.xy - vec2(gg_grow) + vec2(0.0, gg_offset);
vec2 gg_hi = gg_rect.xy + gg_rect.zw + vec2(gg_grow) + vec2(0.0, gg_offset);
float gg_cover = (gg_cdf((gg_p.x - gg_lo.x) / gg_sigma) - gg_cdf((gg_p.x - gg_hi.x) / gg_sigma))
               * (gg_cdf((gg_p.y - gg_lo.y) / gg_sigma) - gg_cdf((gg_p.y - gg_hi.y) / gg_sigma));
vec2 gg_half = gg_rect.zw * 0.5;
vec2 gg_q = abs(gg_p - gg_rect.xy - gg_half) - gg_half + vec2(gg_radius);
float gg_d = min(max(gg_q.x, gg_q.y), 0.0) + length(max(gg_q, vec2(0.0))) - gg_radius;
float gg_keep = mix(1.0, smoothstep(-0.5, 0.5, gg_d), step(0.5, gg_outside));
float gg_a = gg_alpha * gg_cover * gg_keep;
// a little noise, or a soft dark gradient shows its 8-bit steps
gg_a += (fract(52.9829189 * fract(dot(gg_p, vec2(0.06711056, 0.00583715)))) - 0.5) / 255.0 * step(0.004, gg_a);
cogl_color_out = vec4(0.0, 0.0, 0.0, clamp(gg_a, 0.0, 1.0)) * cogl_color_in.a;
`;

// GNOME 51 dropped Shell.GLSLEffect; Clutter.ShaderEffect takes the snippet there, and
// uniforms go by name. Up to 50 the old class stays.
const OLD = !!Shell.GLSLEffect;
const vfunc = OLD
    ? {vfunc_build_pipeline() {
        this.add_glsl_snippet(Cogl.SnippetHook.FRAGMENT, DECLARATIONS, CODE, false);
    }}
    : {vfunc_get_static_snippet() {
        return Cogl.Snippet.new(Cogl.SnippetHook.FRAGMENT, DECLARATIONS, CODE);
    }};
class GoldenGateBlurredBox extends (OLD ? Shell.GLSLEffect : Clutter.ShaderEffect) {
    uniform(name, v) {
        this.set_uniform_float(OLD ? this.get_uniform_location(name) : name, v.length, v);
    }

    shape(values) {
        for (const [name, v] of Object.entries(values))
            this.uniform(name, v);
        this.queue_repaint();
    }

    // Clutter draws an effect through a texture that is 3px larger than the
    // actor: 2px before its left and top edge, 1px after its right and bottom
    // (_clutter_actor_box_enlarge_for_effects). Without this the shadow sat
    // 2px away from the panel. The real texture size is asked for at paint
    // time, in case that padding ever differs.
    vfunc_paint_target(node, ctx) {
        const actor = this.get_actor();
        if (actor) {
            let tw = actor.width + 3, th = actor.height + 3;
            try {
                const [ok, w, h] = this.get_target_size();
                // real pixels; everything else here is in the actor's own, which are
                // twice as large on a 200 % screen
                const scale = actor.get_resource_scale() || 1;
                if (ok && w / scale >= actor.width && h / scale >= actor.height)
                    [tw, th] = [w / scale, h / scale];
            } catch (e) {
                // the usual padding
            }
            if (tw !== this._tw || th !== this._th) {
                [this._tw, this._th] = [tw, th];
                this.uniform('gg_tex', [tw, th]);
                this.uniform('gg_pad', [tw - actor.width - 1, th - actor.height - 1]);
            }
        }
        super.vfunc_paint_target(node, ctx);
    }
}
for (const [name, value] of Object.entries(vfunc))
    Object.defineProperty(GoldenGateBlurredBox.prototype, name, {value});
const BlurredBoxEffect = GObject.registerClass(GoldenGateBlurredBox);

/// A black box blurred by `sigma`: the rectangle given to place(), grown by
/// `grow` and moved down by `offset`, at `alpha`. With `outside` it leaves that
/// rectangle (rounded by `radius`) itself untouched.
export class SoftBox {
    constructor({sigma, offset = 0, grow = 0, radius = 0, outside = false, alpha = 0}) {
        this._shape = {sigma, offset, grow, radius, outside};
        this._alpha = alpha;
        this._margin = Math.ceil(grow + Math.abs(offset) + 3 * sigma);
        this._w = this._h = 0;
        this.actor = new St.Widget({name: 'ggSoftBox', reactive: false});
        this._effect = new BlurredBoxEffect();
        this.actor.add_effect(this._effect);
    }

    /// The panel's rectangle, in the coordinates of this actor's parent
    place(x, y, w, h) {
        const m = this._margin;
        this.actor.set_position(Math.round(x) - m, Math.round(y) - m);
        this.actor.set_size(Math.round(w) + 2 * m, Math.round(h) + 2 * m);
        this._w = Math.round(w);
        this._h = Math.round(h);
        this._update();
    }

    get alpha() {
        return this._alpha;
    }

    set alpha(value) {
        this._alpha = value;
        this._update();
    }

    _update() {
        if (!this._effect || this._w <= 0 || this._h <= 0)
            return;
        const {sigma, offset, grow, radius, outside} = this._shape;
        const m = this._margin;
        this._effect.shape({
            gg_rect: [m, m, this._w, this._h],
            gg_grow: [grow], gg_offset: [offset], gg_sigma: [sigma],
            gg_alpha: [this._alpha], gg_radius: [radius], gg_outside: [outside ? 1 : 0],
        });
    }

    destroy() {
        this.actor?.destroy();
        this.actor = null;
        this._effect = null;
    }
}

// The Apps launcher's drop shadow on a Mac
const PANEL_SHADOW = {sigma: 19.1, offset: 18.3, dark: 0.665, light: 0.373};   // set so that our render fits to the Mac's 19.8 / 18.1 / 0.695 / 0.387

export class PanelShadow extends SoftBox {
    constructor(radius) {
        super({sigma: PANEL_SHADOW.sigma, offset: PANEL_SHADOW.offset, radius, outside: true});
    }

    setAppearance(dark) {
        this.alpha = dark ? PANEL_SHADOW.dark : PANEL_SHADOW.light;
    }
}

// Behind the Control Center on a Mac (macref/scrimfit.py, and fits in the gaps
// between its tiles): the desktop is dimmed by 10 %, fading out around the
// panel, and softened by a blur of sigma 2.8pt that is gone 20pt outside it.
const DIM = {alpha: 0.098, grow: 51, sigma: 37, fade: 200};
const BACK = {pipeline: 'pipeline_gg_cc_back', grow: 24};     // its feather (24px) is in the pipeline

function bms() {
    return Main.extensionManager.lookup('blur-my-shell@orchard-gnome')?.stateObj ?? null;
}

/// The two layers under the open Control Center, lowest first: the dimming
/// (SoftBox) and the soft backing blur (a Blur my Shell surface on an empty
/// actor). Both sit in the menu's own parent, under the tiles' glass, so the
/// tiles (style 1) blur and veil what these have already dimmed and softened;
/// the style-1 numbers in tokens.json are tuned with both in place.
export class ControlCenterDim {
    enable() {
        this._menu = Main.panel.statusArea.quickSettings?.menu ?? null;
        const parent = this._menu?.actor?.get_parent();
        if (!this._menu?._grid || !parent)
            return;
        this._dim = new SoftBox({sigma: DIM.sigma, grow: DIM.grow, alpha: DIM.alpha});
        this._back = new St.Widget({name: 'ggControlBack', reactive: false});
        for (const actor of [this._dim.actor, this._back]) {
            actor.set({opacity: 0, visible: false});
            parent.insert_child_below(actor, this._menu.actor);
        }
        this._menu.connectObject('open-state-changed', (_m, open) => this._sync(open), this);
        this._menu._grid.connectObject('notify::allocation', () => this._place(), this);
        if (this._menu.isOpen)
            this._sync(true);
    }

    disable() {
        if (this._later)
            GLib.source_remove(this._later);
        this._later = 0;
        this._menu?.disconnectObject(this);
        this._menu?._grid?.disconnectObject(this);
        this._menu = null;
        try {
            if (this._back)
                bms()?._popup?.destroy_blur(this._back);
        } catch (e) {
            logError(e, 'golden-gate: could not remove the Control Center backing');
        }
        this._back?.destroy();
        this._back = null;
        this._dim?.destroy();
        this._dim = null;
    }

    // The tile grid's place on the stage (its parent sits at the stage origin)
    _place() {
        const grid = this._menu?._grid;
        if (!this._dim?.actor || !this._back || !grid?.mapped)
            return;
        const [x, y] = grid.get_transformed_position();
        const [w, h] = grid.get_transformed_size();
        if (!(w > 0 && h > 0))
            return;
        this._dim.place(x, y, w, h);
        const g = BACK.grow;
        this._back.set_position(Math.round(x) - g, Math.round(y) - g);
        this._back.set_size(Math.round(w) + 2 * g, Math.round(h) + 2 * g);
    }

    // The backing's glass: a Blur my Shell surface with its own pipeline
    _glass() {
        const popup = bms()?._popup;
        if (!popup?.blur_actor || !popup.surfaces || !this._back)
            return null;
        try {
            if (!popup.surfaces.has(this._back))
                popup.blur_actor(this._back, this._back);
            const surface = popup.surfaces.get(this._back);
            if (!surface)
                return null;
            surface.get_corner_radius = () => 2 * BACK.grow;
            surface.uses_full_actor_geometry = () => true;
            const pipelines = bms()?._settings?.PIPELINES ?? {};
            if (pipelines[BACK.pipeline] && surface.pipeline?.change_pipeline_to && surface._macPipelineId !== BACK.pipeline) {
                surface._macPipelineId = BACK.pipeline;
                surface.update_pipeline = () => surface.pipeline.change_pipeline_to(BACK.pipeline);
                surface.update_pipeline();
                surface.update_settings();
                surface.queue_update?.();
            }
            return surface;
        } catch (e) {
            logError(e, 'golden-gate: could not add the Control Center backing');
            return null;
        }
    }

    // Blur my Shell puts each surface's blur right under the menu, so the
    // tiles' blurs pile up there in the order they were made. Ours go under
    // all of them: dimming, backing blur, backing, then the tiles' blurs.
    _restack() {
        const menu = this._menu?.actor;
        const parent = menu?.get_parent();
        if (!parent || !this._back || !this._dim?.actor)
            return;
        const own = this._glass()?.actor ?? null;
        const mine = new Set([this._back, this._dim.actor, own]);
        let lowest = menu;
        for (let a = menu.get_previous_sibling(); a; a = a.get_previous_sibling()) {
            if (mine.has(a))
                continue;
            if (!a.has_style_class_name?.('bms-popup-blurred-widget'))
                break;
            lowest = a;
        }
        parent.set_child_below_sibling(this._back, lowest);
        if (own && own.get_parent() === parent)
            parent.set_child_below_sibling(own, this._back);
        parent.set_child_below_sibling(this._dim.actor, own && own.get_parent() === parent ? own : this._back);
    }

    _sync(open) {
        const actors = [this._dim?.actor, this._back].filter(a => a);
        if (!actors.length)
            return;
        if (this._later)
            GLib.source_remove(this._later);
        this._later = 0;
        for (const actor of actors)
            actor.remove_all_transitions();
        if (open) {
            for (const actor of actors)
                actor.show();
            this._place();
            this._restack();
            // the tiles' glass is added while the menu opens, and the menu settles into place
            this._later = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 60, () => {
                this._later = 0;
                this._place();
                this._restack();
                return GLib.SOURCE_REMOVE;
            });
            for (const actor of actors) {
                actor.ease({opacity: 255, duration: DIM.fade, mode: Clutter.AnimationMode.EASE_OUT_QUAD,
                    onStopped: () => { this._place(); this._restack(); }});
            }
        } else {
            for (const actor of actors) {
                actor.ease({opacity: 0, duration: DIM.fade, mode: Clutter.AnimationMode.EASE_OUT_QUAD,
                    onStopped: () => actor.hide()});
            }
        }
    }
}
