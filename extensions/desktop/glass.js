// SPDX-FileCopyrightText: 2026 Lester Cordero Murillo and macos-tahoe-liquid-kde contributors
// SPDX-FileCopyrightText: 2026 Orchard contributors
// SPDX-License-Identifier: GPL-3.0-only
//
// The shader in this file is a port to GNOME Shell of the acrylic-glass KWin effect
// (shaders/glass.glsl, sdf.glsl, distort.glsl, highlight.glsl) from
// https://github.com/lestercorderomurillo/macos-tahoe-liquid-kde at commit 48aef62.
// Modified: ported 2026-11-09, extended until 2026-11-19 (contour lines, bevel and side
// shade, streak, adaptive edge, tint, feather) and wired into Blur my Shell.
// This is an independent adaptation, not an official release of that project.

// Golden Gate glass for Blur my Shell.
//
// A port of the onscreen pass of macos-tahoe-liquid-kde's KWin "Acrylic Glass"
// shader (@48aef62: glass.glsl + sdf/distort/highlight.glsl): edge lens, RGB
// drift, rim highlight, colour matrix, optional 3-stop tint gradient and the
// Dock's centre coverage. Blur my Shell supplies the blurred backdrop.
//
// It is a Blur my Shell pipeline effect of type "gg_glass". Registration is
// lazy and early: Blur my Shell's Pipeline is patched once so that the first
// time any pipeline builds its effects, "gg_glass" already exists in that
// effects manager. No polling, no "effect not found" at startup.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';

const TYPE = 'gg_glass';

const SHADER = `
uniform sampler2D tex;
uniform float width;
uniform float height;
uniform float clip_x0;
uniform float clip_y0;
uniform float clip_width;
uniform float clip_height;
uniform float corner_radius;
uniform int corners_top;     // Blur my Shell uploads these as integers
uniform int corners_bottom;
uniform float magnify;
uniform float refraction_width;
uniform float rgb_drift;
uniform float highlight_width;
uniform float highlight_strength;
uniform float brightness;
uniform float contrast;
uniform float saturation;
uniform float dock;
uniform float gradient;
uniform float g_r;
uniform float g_g;
uniform float g_b;
uniform float g_top;
uniform float g_center;
uniform float g_center_pos;
uniform float g_bottom;
uniform float center_opacity;
uniform float opacity_factor;
uniform float contour_outer;   // dark outer line (alpha)
uniform float contour_inner;   // light inner line (alpha)
uniform float contour_width;   // px per line (Golden Gate: 0.75 logical px)
uniform float outer_width;     // px of the dark outer line (0 = same as contour_width)
uniform float adaptive;        // 1 = the edge line contrasts with the backdrop (light on dark, dark on light)
uniform float streak;          // 1 = light line strongest on the top and bottom edges (Control Center)
uniform float trim_right;      // px cut off the right edge (Blur my Shell rounds the surface up; see mirrorDockEnds)
uniform float tint_r;          // the fill over the glass: colour 0..1 and alpha.
uniform float tint_g;          // It used to be each surface's CSS background; in the
uniform float tint_b;          // glass it follows the frost slider, the same everywhere.
uniform float tint_a;
uniform float side_shade;      // Apple's side shade: a thin line on the SIDES of the glass that
uniform float side_width;      // darkens whatever is there by this much (0..1, subtracted), side_width px wide
// Measured on a real Mac's screenshots. All default to "as before".
uniform float contour_add;     // 1 = the light line ADDS light (Apple's rim: the same +x over dark and bright glass) instead of mixing towards white
uniform float light_sides;     // how much of the light line is left on the sides (1 = the same all round)
uniform float outer_backdrop;  // 1 = the outer line shows the backdrop darkened by contour_outer (the edge of the shadow), not darkened glass
uniform float lines_over_tint; // 1 = both lines are drawn over the tint (as with the bevel), so the frost never washes them out
uniform float highlight_even;  // 1 = the soft glow is as strong along the bottom edge as along the top
uniform float highlight_add;   // 1 = the soft glow ADDS light, the same over any backdrop (a Mac's desktop widgets), instead of mixing towards white
uniform float lens_flat;       // px the rim bends the backdrop inward at the very edge, whatever the size of the glass (0 = in proportion to its size, as before)
uniform float feather;         // px over which the glass fades in from its edge (0 = a crisp edge): the soft backing behind the Control Center

float ggRadius(vec2 p) {
    bool top = p.y < 0.0;
    if ((top && corners_top == 0) || (!top && corners_bottom == 0))
        return 0.0;
    return corner_radius;
}

// sdf.glsl: lgRoundedRectDistance / lgRoundedRectNormal (circular corners)
float ggDistance(vec2 p, vec2 halfSize) {
    float r = min(ggRadius(p), min(halfSize.x, halfSize.y));
    vec2 q = abs(p) - halfSize + r;
    return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - r;
}

vec2 ggNormal(vec2 p, vec2 halfSize) {
    float r = min(ggRadius(p), min(halfSize.x, halfSize.y));
    vec2 q = abs(p) - halfSize + r;
    vec2 qc = max(q, 0.0);
    float ql = length(qc);
    vec2 n = (ql > 0.001) ? qc / ql : (q.x > q.y ? vec2(1.0, 0.0) : vec2(0.0, 1.0));
    return n * sign(p + 0.0001);
}

vec3 ggSample(vec2 uv) {
    vec4 c = bms_texture2D(tex, clamp(uv, vec2(0.0), vec2(1.0)));
    return c.a > 0.0001 ? c.rgb / c.a : vec3(0.0);
}

void main() {
    vec2 texSize = vec2(width, height);
    vec2 uv = cogl_tex_coord_in[0].xy;
    vec4 bounds = (clip_width < 0.0 || clip_height < 0.0)
        ? vec4(0.0, 0.0, width, height)
        : vec4(clip_x0, clip_y0, clip_width, clip_height);
    vec2 size = max(bounds.zw - vec2(max(trim_right, 0.0), 0.0), vec2(1.0));
    vec2 halfSize = size * 0.5;
    vec2 pos = uv * texSize - bounds.xy - halfSize;   // frame-local, y down

    float d = ggDistance(pos, halfSize);
    float mask = feather > 0.5 ? 1.0 - smoothstep(-feather, 0.5, d) : 1.0 - smoothstep(-0.5, 0.5, d);
    if (mask <= 0.0) {
        cogl_color_out = vec4(0.0);
        return;
    }
    vec2 outNorm = ggNormal(pos, halfSize);
    float inside = max(-d, 0.0);
    bool isDock = dock > 0.5;

    float refrBand = max(refraction_width * (isDock ? 1.25 : 1.0), 1.0);
    float edgeT = smoothstep(-refrBand, 0.0, d);
    float edgeQ = edgeT * edgeT * (isDock ? 1.0 : edgeT);

    // distort.glsl, in surface-local coordinates
    vec2 local = (pos + halfSize) / size;
    vec2 lens = local;
    if (magnify > 0.0) {
        if (isDock) {
            float thickness = lens_flat > 0.0 ? lens_flat : min(size.x, size.y) * magnify * 3.5;
            vec2 l = pos / max(halfSize, vec2(1.0));
            vec2 radial = l / max(length(l), 0.001);
            vec2 dir = normalize(mix(outNorm, radial, 0.65));
            lens = local - dir * thickness * edgeQ / size;
        } else {
            float totalMag = magnify * edgeQ * 4.5;
            lens = vec2(0.5) + (local - vec2(0.5)) * (1.0 - totalMag);
        }
    }
    vec2 lensUV = (bounds.xy + lens * size) / texSize;
    vec3 col = ggSample(lensUV);

    if (rgb_drift > 0.0) {
        vec2 drift = outNorm * rgb_drift / texSize;
        vec3 rgb = vec3(ggSample(lensUV + drift).r,
                        ggSample(lensUV + drift * 0.30).g,
                        ggSample(lensUV - drift * 0.25).b);
        col = mix(col, rgb, edgeQ);
    }

    // highlight.glsl
    float glowAdded = 0.0;
    if (highlight_strength > 0.0) {
        float band = max(highlight_width, 1.0);
        float rim = isDock
            ? 1.6 * exp(-inside * (2.0 / band))
            : exp(-inside * (3.0 / band)) * smoothstep(0.0, 2.0, inside);
        float angular = 0.65 + 0.55 * clamp(-outNorm.y * 0.5 + 0.5, 0.0, 1.0);
        angular = mix(angular, 1.2, clamp(highlight_even, 0.0, 1.0));
        // with a streak, the light sits on the top and bottom only: none on the sides
        float sideFade = outNorm.y * outNorm.y;
        rim *= mix(1.0, sideFade * sideFade, clamp(streak, 0.0, 1.0));
        float glow = rim * highlight_strength * angular;
        glowAdded = glow * clamp(highlight_add, 0.0, 1.0);
        col = mix(col, vec3(0.87, 0.93, 1.0), clamp(glow - glowAdded, 0.0, 0.95));
    }

    // colorTransformMatrix: v * (contrast * saturation * brightness)
    col = col * contrast + vec3((1.0 - contrast) * 0.5);
    float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
    col = mix(vec3(lum), col, saturation);
    col *= brightness;

    if (gradient > 0.5) {
        float hf = clamp((pos.y + halfSize.y) / size.y, 0.0, 1.0);
        float cp = clamp(g_center_pos, 0.0, 1.0);
        bool upper = hf < cp;
        float a0 = upper ? g_top : g_center;
        float a1 = upper ? g_center : g_bottom;
        float s0 = upper ? 0.0 : cp;
        float sl = upper ? cp : 1.0 - cp;
        float t = smoothstep(0.0, 1.0, (hf - s0) / max(sl, 0.000001));
        float tintAlpha = mix(a0, a1, t);
        vec3 tint = vec3(g_r, g_g, g_b) * tintAlpha;
        col = col * (1.0 - tintAlpha) + tint;
    }

    float coverage = isDock ? mix(center_opacity, 1.0, edgeQ) : 1.0;
    float a = mask * coverage;
    vec3 base = ggSample(uv);
    col = mix(base, clamp(col, 0.0, 1.0), opacity_factor);

    // Golden Gate contour: a dark outer line and a light inner line that
    // follow this same rounded mask (plasma-theme dialogs/background.svgz).
    // Drawn here so the outline and the glass can never disagree in shape.
    float cw = max(contour_width, 0.25);
    float ow = outer_width > 0.0 ? outer_width : cw;
    // With a streak the dark line tapers: widest and softest at the middle of
    // each side, thinning and sharpening as it runs out towards the top and
    // bottom, like the shaded edge of a rounded piece of glass.
    float sideAmt = 1.0 - outNorm.y * outNorm.y;
    float taper = mix(1.0, sideAmt * sideAmt, clamp(streak, 0.0, 1.0));
    ow *= mix(1.0, 0.2 + 0.8 * taper, clamp(streak, 0.0, 1.0));
    float soft = mix(0.5, 0.25 + 0.6 * taper, clamp(streak, 0.0, 1.0));
    float lineOuter = 1.0 - smoothstep(ow - soft, ow + soft, inside);
    // How far round the edge this point is: 0 = middle of a side, 90 = top or bottom
    float facing = abs(outNorm.y);
    float f2 = facing * facing;
    float edgeAngle = asin(clamp(facing, 0.0, 1.0)) * 57.29578;
    // Apple's edge (measured on iOS / macOS 26 screenshots), used
    // when side_shade is set: a light line that is full on the top and bottom
    // and fades evenly to nothing 15 degrees from the middle of a side, and a
    // thin shade that does the opposite (full at the middle of a side, gone
    // 75 degrees round). They overlap round the corners, so the edge reads as
    // one bevel. Both are drawn OVER the tint, so the frost slider never
    // washes the edge out.
    bool bevel = side_shade > 0.0;
    float shadeSpread = bevel ? pow(clamp((75.0 - edgeAngle) / 75.0, 0.0, 1.0), 1.3) : 0.0;
    float lightSpread = bevel
        ? pow(clamp((edgeAngle - 15.0) / 75.0, 0.0, 1.0), 1.2)
        // The other kind of edge: a thin bright streak along the top
        // and bottom edge, gone by the time the edge curves into a corner
        : f2 * f2 * f2 * f2;
    // The light line is the second pixel in (the dark outer line has the
    // first). With the bevel it moves out onto the very edge wherever there is
    // no shade, as on Apple's glass, and sits inside the shade on the sides.
    // Without the bevel the light line is the second pixel in; where a streak takes the dark outer
    // line away (top and bottom) it moves out onto the edge itself, as on a Mac's menu
    float sideOnly = (1.0 - f2) * (1.0 - f2);
    float lo = bevel ? cw * shadeSpread : cw * mix(1.0, sideOnly, clamp(streak, 0.0, 1.0));
    float lineInner = smoothstep(lo - 0.5, lo + 0.5, inside)
                    * (1.0 - smoothstep(lo + cw - 0.5, lo + cw + 0.5, inside));
    float ao = contour_outer * lineOuter;
    float ai = contour_inner * lineInner;
    ai *= mix(1.0, lightSpread, clamp(streak, 0.0, 1.0));
    // a Mac's dark popover: the light line is about half as strong on the sides
    ai *= mix(clamp(light_sides, 0.0, 1.0), 1.0, f2);
    // the dark line is the opposite: on the sides only, fading out towards the
    // top and bottom (a real Dock's ends carry a thin dark streak, not a light one)
    float side = 1.0 - f2;
    float outerCover = lineOuter * mix(1.0, side * side, clamp(streak, 0.0, 1.0));
    ao = contour_outer * outerCover;
    // The tint: the fill over the glass. Without the bevel it goes on last,
    // over the lines too, exactly as the CSS fill of the surface above the
    // glass did. It fades in with the surface.
    vec3 tintColor = vec3(tint_r, tint_g, tint_b);
    float tintAlpha = clamp(tint_a, 0.0, 1.0) * clamp(opacity_factor, 0.0, 1.0);
    bool tintFirst = bevel || lines_over_tint > 0.5;
    if (tintFirst)
        col = mix(col, tintColor, tintAlpha);
    col += vec3(glowAdded * clamp(opacity_factor, 0.0, 1.0));
    // The outer line: darkened glass, or (outer_backdrop) what is behind the
    // glass, darkened: on a Mac that pixel is the tight edge of the shadow, so
    // it is dark over a dark desktop and light grey over a white window.
    col = mix(mix(col, vec3(0.0), ao),
              mix(col, base * (1.0 - clamp(contour_outer, 0.0, 1.0)), outerCover * clamp(opacity_factor, 0.0, 1.0)),
              clamp(outer_backdrop, 0.0, 1.0));
    // Dock and Control Center: a white line vanishes over a bright backdrop
    // (one end of the Dock had an edge, the other none), so the line takes
    // the opposite tone of what is behind it.
    float backdrop = dot(col, vec3(0.2126, 0.7152, 0.0722));
    float onLight = smoothstep(0.50, 0.74, backdrop) * clamp(adaptive, 0.0, 1.0);
    ai *= mix(1.0, 0.42, onLight);
    vec3 mixedLine = mix(col, mix(vec3(1.0), vec3(0.0), onLight), ai);
    vec3 addedLine = min(col + vec3(ai), vec3(1.0));
    col = mix(mixedLine, addedLine, clamp(contour_add, 0.0, 1.0) * (1.0 - onLight));
    if (!tintFirst)
        col = mix(col, tintColor, tintAlpha);
    // The side shade SUBTRACTS a fixed amount instead of mixing towards black,
    // as Apple's does (the same -0.3 over a grey and over a white backdrop):
    // clear on light backdrops, invisible on black ones.
    if (bevel) {
        float sw = max(side_width, 0.25);
        float shadeLine = 1.0 - smoothstep(sw - 0.5, sw + 0.5, inside);
        col = max(col - vec3(side_shade * shadeSpread * shadeLine * clamp(opacity_factor, 0.0, 1.0)), vec3(0.0));
    }
    a = mask * max(coverage, max(ao, ai));
    cogl_color_out = vec4(col * a, a);
}
`;

const DEFAULTS = {
    width: 1, height: 1, clip: [0, 0, -1, -1],
    corner_radius: 0, corners_top: 1, corners_bottom: 1,
    magnify: 0.032, refraction_width: 64, rgb_drift: 8,
    highlight_width: 16, highlight_strength: 0.1,
    brightness: 1.1, contrast: 1, saturation: 1.13,
    dock: 0, gradient: 1, g_r: 0, g_g: 0, g_b: 0,
    g_top: 1, g_center: 0.69, g_center_pos: 0.56, g_bottom: 0,
    center_opacity: 0.98, opacity_factor: 1,
    contour_outer: 0.18, contour_inner: 0.22, contour_width: 1, outer_width: 0, streak: 0, adaptive: 0,
    trim_right: 0,
    tint_r: 0, tint_g: 0, tint_b: 0, tint_a: 0,
    side_shade: 0, side_width: 1,
    contour_add: 0, light_sides: 1, outer_backdrop: 0, lines_over_tint: 0, highlight_even: 0, highlight_add: 0, feather: 0, lens_flat: 0,
};

let effectClass = null;
let patched = null;

export function bmsPath() {
    for (const dir of [GLib.get_user_data_dir(), ...GLib.get_system_data_dirs()]) {
        const p = `${dir}/gnome-shell/extensions/blur-my-shell@orchard-gnome`;
        if (GLib.file_test(`${p}/pipelines/pipeline.js`, GLib.FileTest.EXISTS))
            return p;
    }
    return null;
}

function makeClass(utils, uniforms) {
    class GoldenGateGlassEffect extends utils.ShaderEffect {
        constructor(params) {
            super();
            utils.initialize_shader_effect(this, SHADER);
            for (const k of Object.keys(DEFAULTS))
                this['_' + k] = null;
            this.set({...DEFAULTS, ...params});
        }

        static get default_params() {
            return DEFAULTS;
        }

        // Effects are pooled; Blur my Shell calls set() when reusing one.
        set(params) {
            for (const [k, v] of Object.entries(params ?? {}))
                if (k in DEFAULTS)
                    this[k] = v;
        }

        // Treated like Blur my Shell's refraction: it hands us the surface
        // corner radius and we cut our own rounded mask.
        get _bms_effect_type() {
            return 'refraction';
        }

        set _bms_effect_type(_v) {}

        get clip() {
            return this._clip ?? DEFAULTS.clip;
        }

        set clip(value) {
            const c = Array.isArray(value) && value.length === 4 ? value : DEFAULTS.clip;
            this._clip = c;
            ['clip_x0', 'clip_y0', 'clip_width', 'clip_height'].forEach((n, i) =>
                uniforms.set_uniform(this, n, parseFloat(c[i])));
        }

        vfunc_paint_target(node, ctx) {
            uniforms.upload_uniforms(this);
            super.vfunc_paint_target(node, ctx);
        }
    }

    for (const k of Object.keys(DEFAULTS)) {
        if (k === 'clip')
            continue;
        Object.defineProperty(GoldenGateGlassEffect.prototype, k, {
            get() {
                return this['_' + k];
            },
            set(v) {
                const n = typeof v === 'boolean' ? (v ? 1 : 0) : Number(v);
                if (!Number.isFinite(n) || this['_' + k] === n)
                    return;
                this['_' + k] = n;
                uniforms.set_uniform(this, k, parseFloat(n));
            },
        });
    }
    return GObject.registerClass({GTypeName: 'GoldenGateGlassEffect'}, GoldenGateGlassEffect);
}

function register(manager) {
    if (!manager?.PIPELINE_EFFECTS || manager.PIPELINE_EFFECTS[TYPE])
        return;
    const cls = effectClass;
    const info = {class: cls, name: 'Golden Gate glass', description: 'macOS 27 Golden Gate material', editable_params: {}};
    manager.PIPELINE_EFFECTS[TYPE] = info;
    manager.SUPPORTED_EFFECTS[TYPE] = info;
    manager[TYPE + '_effects'] = [];
    manager['new_' + TYPE + '_effect'] = function (params) {
        params = {...cls.default_params, ...params};
        let effect = this[TYPE + '_effects'].pop();
        if (effect) {
            effect.set(params);
        } else {
            effect = new cls(params);
            this.connect_to_destroy(effect);
        }
        effect._bms_manager_type = TYPE;
        this.used.add(effect);
        return effect;
    };
}

/// Called once when orchard-desktop@orchard-gnome's module is first loaded (before any
/// extension is enabled). Safe to call again.
export async function installGoldenGateGlass() {
    if (patched)
        return true;
    const path = bmsPath();
    if (!path)
        return false;
    try {
        const utils = await import(`file://${path}/conveniences/utils.js`);
        const uniforms = await import(`file://${path}/render/shader/uniforms.js`);
        const {Pipeline} = await import(`file://${path}/pipelines/pipeline.js`);
        effectClass ??= makeClass(utils, uniforms);
        const original = Pipeline.prototype.update_effects_from_pipeline;
        Pipeline.prototype.update_effects_from_pipeline = function (pipeline) {
            register(this.effects_manager);
            return original.call(this, pipeline);
        };
        // A changed pipeline value reaches a live effect only if Blur my Shell
        // thinks the effect has that parameter, and it looks that up by the
        // effect's type. Ours answers "refraction" (see _bms_effect_type), so
        // every value of our own (tint, contour, streak...) was ignored on a
        // live surface and only showed after the surface was rebuilt. The
        // frost slider needs the tint to follow live.
        const supported = Pipeline.prototype.is_effect_param_supported;
        Pipeline.prototype.is_effect_param_supported = function (effect, key) {
            if (effect?._bms_manager_type === TYPE)
                return Object.hasOwn(DEFAULTS, key);
            return supported.call(this, effect, key);
        };
        const defaultParam = Pipeline.prototype.get_effect_default_param;
        Pipeline.prototype.get_effect_default_param = function (effect, key) {
            if (effect?._bms_manager_type === TYPE)
                return DEFAULTS[key];
            return defaultParam.call(this, effect, key);
        };
        patched = {Pipeline, original, supported, defaultParam};
        return true;
    } catch (e) {
        logError(e, 'golden-gate: could not install the glass effect');
        return false;
    }
}

export function removeGoldenGateGlass() {
    if (!patched)
        return;
    patched.Pipeline.prototype.update_effects_from_pipeline = patched.original;
    patched.Pipeline.prototype.is_effect_param_supported = patched.supported;
    patched.Pipeline.prototype.get_effect_default_param = patched.defaultParam;
    patched = null;
}

/// The popup material follows Dark Style (the gradient is black in dark
/// mode and #cecece in light mode, as in the Golden Gate preset).
export function setMenuGlass(dark) {
    const path = bmsPath();
    if (!path)
        return;
    try {
        const source = Gio.SettingsSchemaSource.new_from_directory(`${path}/schemas`, Gio.SettingsSchemaSource.get_default(), false);
        const schema = source.lookup('org.gnome.shell.extensions.blur-my-shell.popup', false);
        const settings = new Gio.Settings({settings_schema: schema});
        // One glass (style 2) in light and dark; only the CSS tint differs
        const want = 'pipeline_gg_frost';
        if (settings.get_string('pipeline') !== want)
            settings.set_string('pipeline', want);
    } catch (e) {
        logError(e, 'golden-gate: could not set the menu glass');
    }
}
