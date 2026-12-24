// SPDX-FileCopyrightText: 2026 Orchard contributors
// SPDX-FileCopyrightText: GNOME Shell contributors
// SPDX-License-Identifier: GPL-3.0-or-later
//
// The replacement bodies for MessageTray._updateShowingNotification / _hideNotification,
// OsdWindow.show / _hide and BoxPointer.open / close are adapted from GNOME Shell
// (js/ui/messageTray.js, osdWindow.js, boxpointer.js), which is GPL-2.0-or-later.

// Motion + glass placement for orchard-desktop@orchard-gnome.
// Real macOS is restrained: menus open INSTANTLY and fade out; Control Center
// and popovers materialize quickly; glass controls bounce a little when
// pressed (macOS 27); nothing lifts on hover and nothing staggers.
// Banners slide in from the right, the volume HUD is a
// pill under the menu bar, the bar turns solid under windows / reveals in
// full screen, windows scale in briefly, and the Dock + Search Light get glass.
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import St from 'gi://St';

import {InjectionManager} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as BoxPointer from 'resource:///org/gnome/shell/ui/boxpointer.js';
import * as MessageTray from 'resource:///org/gnome/shell/ui/messageTray.js';
import * as OsdWindow from 'resource:///org/gnome/shell/ui/osdWindow.js';
import * as Layout from 'resource:///org/gnome/shell/ui/layout.js';

import {springTo, springCurve, retime, QUICK_IN} from './spring.js';


const {PopupAnimation} = BoxPointer;

// ---------- Tunables (seconds / scale) ----------
const MENU_CLOSE_MS = 150;
const BANNER_IN = {duration: 0.42, bounce: 0.1};
const BANNER_OUT_MS = 260;
const HUD_IN = {duration: 0.3, bounce: 0.1};
const HUD_OUT_MS = 180;
const WINDOW_OPEN_S = 0.34;
const WINDOW_OPEN_FROM = 0.9;
const WINDOW_CLOSE_TO = 0.93;
const HOVER_SCALE = 1.025;
const PRESS_SCALE = 0.955;
const KNOB_HIDDEN = 3; // tucked inside the 8px bar
const KNOB_REST = 8;
const KNOB_ACTIVE = 11;
// While a slider is dragged its knob turns to glass, as the sliders
// in Settings do: a clear capsule a little larger than the knob, with a thin
// light edge, that the bar shows through. Sizes follow the Settings slider
// (30x20 at rest, 40x26 while dragged) scaled to this 22px knob.
const KNOB_GLASS_W = 36;
const KNOB_GLASS_H = 24;
const KNOB_GLASS_STYLE = 'border-radius: 12px; background-color: rgba(255, 255, 255, 0.10); ' +
    'border: 1px solid rgba(255, 255, 255, 0.62); box-shadow: inset 0 1px 0 0 rgba(255, 255, 255, 0.55);';

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

function animationsEnabled() {
    return St.Settings.get().enable_animations;
}

// Tell Clutter to forget a property's running transition without firing the
// "stopped" callbacks GNOME may have hung on another property's transition
function dropTransitions(actor, ...names) {
    for (const n of names)
        actor.remove_transition(n);
}

// ===================================================================
// Menus: grow out of the button that opened them
// ===================================================================

// Point of the box pointer nearest its source, in [0..1] pivot coordinates
function sourcePivot(bp) {
    let px = 0.5, py = 0.5;
    switch (bp._arrowSide) {
    case St.Side.TOP: py = 0; break;
    case St.Side.BOTTOM: py = 1; break;
    case St.Side.LEFT: px = 0; break;
    case St.Side.RIGHT: px = 1; break;
    }

    const src = bp._sourceActor;
    const box = bp.get_allocation_box();
    const w = box.x2 - box.x1, h = box.y2 - box.y1;
    if (!src?.get_stage() || w <= 0 || h <= 0)
        return [px, py];

    const [ox, oy] = bp.get_parent()?.get_transformed_position() ?? [0, 0];
    const bx = ox + box.x1, by = oy + box.y1;
    const [sx, sy] = src.get_transformed_position();
    const [sw, sh] = src.get_transformed_size();
    if (bp._arrowSide === St.Side.TOP || bp._arrowSide === St.Side.BOTTOM)
        px = clamp((sx + sw / 2 - bx) / w, 0, 1);
    else
        py = clamp((sy + sh / 2 - by) / h, 0, 1);
    return [px, py];
}

function aimPivot(bp) {
    const [px, py] = sourcePivot(bp);
    bp.set_pivot_point(px, py);
}

function boxPointerOpen(animate, onComplete) {
    this._muteKeys = false;
    this.remove_all_transitions();

    if (!(animate & PopupAnimation.FULL) || !animationsEnabled()) {
        this.opacity = 255;
        this.scale_x = this.scale_y = 1;
        this.translation_x = this.translation_y = 0;
        this.show();
        this._muteInput = false;
        onComplete?.();
        return;
    }

    // macOS menus appear instantly. Only Control Center materializes:
    // 180ms opacity + 0.97 -> 1 from its menu-bar icon.
    const cc = this === Main.panel.statusArea.quickSettings?.menu?._boxPointer;
    this.translation_x = this.translation_y = 0;
    if (!cc) {
        this.opacity = 255;
        this.scale_x = this.scale_y = 1;
        this.show();
        this._muteInput = false;
        onComplete?.();
        return;
    }
    this.opacity = 0;
    this.scale_x = this.scale_y = 0.97;
    aimPivot(this);
    this.show();
    this.ease({
        opacity: 255, scale_x: 1, scale_y: 1,
        duration: 180,
        mode: Clutter.AnimationMode.EASE_OUT_QUAD,
        onComplete: () => {
            this._muteInput = false;
            onComplete?.();
        },
    });
}

function boxPointerClose(animate, onComplete) {
    if (!this.visible)
        return;

    this._muteInput = true;
    this._muteKeys = true;
    this.remove_all_transitions();

    const done = () => {
        this.hide();
        this.opacity = 0;
        this.scale_x = this.scale_y = 1;
        this.translation_x = this.translation_y = 0;
        onComplete?.();
    };

    if (!(animate & PopupAnimation.FULL) || !animationsEnabled()) {
        done();
        return;
    }

    // macOS: the menu simply fades out
    this.ease({
        opacity: 0,
        duration: MENU_CLOSE_MS,
        mode: Clutter.AnimationMode.EASE_OUT_QUAD,
        onStopped: done,
    });
}

// ===================================================================
// Control Center: tiles settle in; hover lift, press squish, knob growth
// ===================================================================

function* ccTiles(menu) {
    for (const child of menu._grid?.get_children() ?? []) {
        if (child.visible && child instanceof St.Widget)
            yield child;
    }
}

// Hover lift + press squish for one glass control
class Interactive {
    // skipClass: presses that start inside a descendant with this style class
    // belong to that control (e.g. a media button inside the Now Playing
    // tile), so the whole tile doesn't squish with it
    constructor(actor, {skipClass = null} = {}) {
        this.actor = actor;
        this.skipClass = skipClass;
        this.pressed = false;
        this.hadTrackHover = actor.track_hover;
        actor.track_hover = true;
        actor.set_pivot_point(0.5, 0.5);
        this.ids = [
            actor.connect('notify::hover', () => this.settle()),
            actor.connect('captured-event', (_a, event) => this.onEvent(event)),
        ];
    }

    fromSkipped(event) {
        if (!this.skipClass)
            return false;
        // (event.get_source() is null for button events in mutter 18)
        for (let a = global.stage.get_event_actor(event); a && a !== this.actor; a = a.get_parent()) {
            if (a.has_style_class_name?.(this.skipClass))
                return true;
        }
        return false;
    }

    onEvent(event) {
        switch (event.type()) {
        case Clutter.EventType.BUTTON_PRESS:
        case Clutter.EventType.TOUCH_BEGIN:
            if (this.fromSkipped(event))
                break;
            this.pressed = true;
            // Respond on pointer-down, not release
            this.actor.ease({
                scale_x: PRESS_SCALE,
                scale_y: PRESS_SCALE,
                duration: 90,
                mode: Clutter.AnimationMode.EASE_OUT_QUAD,
            });
            break;
        case Clutter.EventType.BUTTON_RELEASE:
        case Clutter.EventType.TOUCH_END:
        case Clutter.EventType.TOUCH_CANCEL:
            this.pressed = false;
            this.settle(0.2);
            break;
        }
        return Clutter.EVENT_PROPAGATE;
    }

    settle(bounce = 0.12) {
        if (this.pressed && this.actor.hover)
            return;
        this.pressed = false;
        const s = this.actor.hover ? HOVER_SCALE : 1;
        springTo(this.actor, {scale_x: s, scale_y: s}, {duration: 0.3, bounce});
    }

    destroy() {
        this.ids.forEach(id => this.actor.disconnect(id));
        this.actor.track_hover = this.hadTrackHover;
        this.actor.remove_transition('scale-x');
        this.actor.remove_transition('scale-y');
        this.actor.scale_x = this.actor.scale_y = 1;
    }
}

// Slider knob: grows out of the bar when the pointer arrives, shrinks back
// into it when the pointer leaves, and swells while being dragged (Tahoe's
// "knob becomes glass during interaction"). The slider is drawn on a canvas,
// so this animates its -slider-handle-radius and colour per frame.
class Knob {
    constructor(slider) {
        this.slider = slider;
        this.dragging = false;
        this.radius = KNOB_HIDDEN;
        this.alpha = 0;
        this.timeline = null;
        slider.track_hover = true;
        // The glass knob. A slider is a canvas and never lays out children,
        // so the knob sits on the top layer of the screen, over the handle.
        this.glass = new St.Widget({style: KNOB_GLASS_STYLE, width: KNOB_GLASS_W, height: KNOB_GLASS_H,
            visible: false, opacity: 0, reactive: false});
        this.glass.set_pivot_point(0.5, 0.5);
        Main.uiGroup.add_child(this.glass);
        this.ids = [
            slider.connect('notify::hover', () => this.update()),
            slider.connect('drag-begin', () => {
                this.dragging = true;
                this.update();
                this.showGlass(true);
            }),
            slider.connect('drag-end', () => {
                this.dragging = false;
                this.update();
                this.showGlass(false);
            }),
            slider.connect('notify::value', () => this.placeGlass()),
            slider.connect('notify::allocation', () => this.placeGlass()),
        ];
        this.apply(this.radius, this.alpha);
    }

    // Centred on the handle (same sum as GNOME's slider uses to draw it)
    placeGlass() {
        if (!this.glass?.visible)
            return;
        const {width, height} = this.slider;
        const max = this.slider.maximum_value || 1;
        const r = Math.max(0, this.radius);
        let x = r + (width - 2 * r) * (this.slider.value / max);
        if (this.slider.get_text_direction() === Clutter.TextDirection.RTL)
            x = width - x;
        const [sx, sy] = this.slider.get_transformed_position();
        this.glass.set_position(Math.round(sx + x - KNOB_GLASS_W / 2), Math.round(sy + (height - KNOB_GLASS_H) / 2));
    }

    showGlass(show) {
        const glass = this.glass;
        if (!glass)
            return;
        glass.remove_all_transitions();
        if (show) {
            Main.uiGroup.set_child_above_sibling(glass, null);
            glass.visible = true;
            this.placeGlass();
        }
        const done = () => {
            if (!this.dragging)
                glass.visible = false;
        };
        if (!animationsEnabled()) {
            glass.set({opacity: show ? 255 : 0, scale_x: 1, scale_y: 1});
            done();
            return;
        }
        if (show)
            glass.set({scale_x: 0.6, scale_y: 0.6});
        glass.ease({
            opacity: show ? 255 : 0,
            scale_x: show ? 1 : 0.6,
            scale_y: show ? 1 : 0.6,
            duration: show ? 220 : 160,
            mode: show ? Clutter.AnimationMode.EASE_OUT_BACK : Clutter.AnimationMode.EASE_OUT_QUAD,
            onStopped: done,
        });
    }

    target() {
        // dragged: the white disc gives way to the glass knob
        if (this.dragging)
            return [KNOB_ACTIVE, 0, 0.25];
        if (this.slider.hover)
            return [KNOB_REST, 1, 0.15];
        return [KNOB_HIDDEN, 0, 0];
    }

    update() {
        this.timeline?.stop();
        this.timeline = null;
        const [r1, a1, bounce] = this.target();
        if (!animationsEnabled()) {
            this.apply(r1, a1);
            return;
        }
        const r0 = this.radius, a0 = this.alpha;
        const appearing = a1 > a0;
        const curve = springCurve(0.28, bounce);
        this.timeline = new Clutter.Timeline({actor: this.slider, duration: appearing || r1 > r0 ? 340 : 200});
        this.timeline.connect('new-frame', tl => {
            const p = tl.get_progress();
            const k = r1 >= r0 ? curve(p) : 1 - (1 - p) * (1 - p);
            // Opacity settles quickly; the size carries the motion
            const ka = Math.min(1, p / (appearing ? 0.4 : 1));
            this.apply(r0 + (r1 - r0) * k, a0 + (a1 - a0) * ka);
        });
        this.timeline.connect('completed', () => this.apply(r1, a1));
        this.timeline.start();
    }

    apply(r, a) {
        this.radius = r;
        this.alpha = a;
        this.slider.set_style(
            `-slider-handle-radius: ${Math.max(0, r).toFixed(2)}px; color: rgba(255, 255, 255, ${a.toFixed(3)});`);
        this.placeGlass();
    }

    destroy() {
        this.timeline?.stop();
        this.ids.forEach(id => this.slider.disconnect(id));
        this.glass?.destroy();
        this.glass = null;
        this.slider.set_style(null);
    }
}

// ===================================================================
// Notification banners: top-right, in from the edge, out to the edge
// ===================================================================

function bannerOffscreen(tray) {
    // The banner rests against the right edge (bannerAlignment END), so its
    // own width plus the margin takes it fully off screen. A new banner isn't
    // allocated yet, so ask for its preferred width.
    const bin = tray._bannerBin;
    let w = bin.width;
    if (!(w > 0))
        w = bin.get_preferred_width(-1)[1];
    if (!Number.isFinite(w) || w <= 0)
        w = 420;
    return Math.round(w + 48);
}

function updateShowingNotification() {
    this._notification.acknowledged = true;
    this._notification.playSound();

    if (this._notification.urgency === MessageTray.Urgency.CRITICAL ||
        this._notification.source.policy.forceExpanded)
        this._expandBanner(true);

    this._notificationState = MessageTray.State.SHOWING;
    const bin = this._bannerBin;
    bin.remove_all_transitions();

    const finish = () => {
        this._notificationState = MessageTray.State.SHOWN;
        this._showNotificationCompleted();
        this._updateState();
    };

    if (!animationsEnabled()) {
        bin.set({y: 0, opacity: 255, translation_x: 0, scale_x: 1, scale_y: 1});
        finish();
        return;
    }

    // A fresh banner starts parked past the screen edge
    if (bin.opacity === 0) {
        bin.y = 0;
        bin.scale_x = bin.scale_y = 1;
        bin.translation_x = bannerOffscreen(this);
    }
    bin.ease({
        opacity: 255,
        duration: 120,
        mode: Clutter.AnimationMode.EASE_OUT_QUAD,
    });
    springTo(bin, {translation_x: 0, y: 0}, {...BANNER_IN, onComplete: finish});
}

function hideNotification(animate) {
    this._notificationFocusGrabber.ungrabFocus();
    this._banner.disconnectObject(this);
    this._resetNotificationLeftTimeout();

    const bin = this._bannerBin;
    bin.remove_all_transitions();
    this._notificationState = MessageTray.State.HIDING;

    const done = () => {
        bin.translation_x = 0;
        bin.opacity = 0;
        this._notificationState = MessageTray.State.HIDDEN;
        this._hideNotificationCompleted();
        this._updateState();
    };

    const duration = animate && animationsEnabled() ? BANNER_OUT_MS : 0;
    if (!duration) {
        done();
        return;
    }
    // Back out the way it came, fading only at the very end
    bin.ease({
        translation_x: bannerOffscreen(this),
        duration,
        mode: Clutter.AnimationMode.EASE_IN_CUBIC,
    });
    bin.ease({
        opacity: 0,
        duration,
        mode: Clutter.AnimationMode.EASE_IN_EXPO,
        onStopped: done,
    });
}

// ===================================================================
// Volume / brightness HUD: a capsule under the Control Center icon
// ===================================================================

function placeHud(osd) {
    if (osd._macHud)
        return;
    osd._macHud = {x_align: osd.x_align, y_align: osd.y_align};
    osd.x_align = Clutter.ActorAlign.END;
    osd.y_align = Clutter.ActorAlign.START;
    osd._hbox.add_style_class_name('mac-hud');
}

function unplaceHud(osd) {
    if (!osd?._macHud)
        return;
    osd.x_align = osd._macHud.x_align;
    osd.y_align = osd._macHud.y_align;
    osd._hbox.remove_style_class_name('mac-hud');
    osd._hbox.set({scale_x: 1, scale_y: 1, translation_y: 0, opacity: 255});
    delete osd._macHud;
}

// Pivot: the point of the capsule right under the Control Center icon
function aimHud(osd) {
    const hbox = osd._hbox;
    const qs = Main.panel.statusArea.quickSettings;
    const [hx] = hbox.get_transformed_position();
    const w = hbox.width;
    let px = 0.85;
    if (qs?.get_stage() && w > 0 && Number.isFinite(hx)) {
        const [qx] = qs.get_transformed_position();
        const p = (qx + qs.width / 2 - hx) / w;
        if (Number.isFinite(p))
            px = clamp(p, 0, 1);
    }
    hbox.set_pivot_point(px, 0);
}

function osdShow() {
    if (!this._icon.gicon)
        return;
    placeHud(this);

    if (!this.visible) {
        global.compositor.disable_unredirect();
        Clutter.Actor.prototype.show.call(this);
        this.opacity = 255;
        this.get_parent().set_child_above_sibling(this, null);

        const hbox = this._hbox;
        hbox.remove_all_transitions();
        if (animationsEnabled()) {
            hbox.opacity = 0;
            hbox.scale_x = 0.55;
            hbox.scale_y = 0.4;
            hbox.translation_y = -14;
            aimHud(this);
            hbox.ease({opacity: 255, duration: 110, mode: Clutter.AnimationMode.EASE_OUT_QUAD});
            springTo(hbox, {scale_x: 1, scale_y: 1, translation_y: 0}, HUD_IN);
        } else {
            hbox.set({opacity: 255, scale_x: 1, scale_y: 1, translation_y: 0});
        }
    }

    if (this._hideTimeoutId)
        GLib.source_remove(this._hideTimeoutId);
    this._hideTimeoutId = GLib.timeout_add_once(
        GLib.PRIORITY_DEFAULT, 1500, this._hide.bind(this));
    GLib.Source.set_name_by_id(this._hideTimeoutId, '[mac-motion] osd hide');
}

function osdHide() {
    this._hideTimeoutId = 0;
    const hbox = this._hbox;
    const done = () => {
        this._reset();
        hbox.set({opacity: 255, scale_x: 1, scale_y: 1, translation_y: 0});
        global.compositor.enable_unredirect();
    };
    if (!animationsEnabled()) {
        done();
        return;
    }
    aimHud(this);
    hbox.ease({
        scale_x: 0.55,
        scale_y: 0.4,
        translation_y: -14,
        duration: HUD_OUT_MS,
        mode: Clutter.AnimationMode.EASE_IN_QUAD,
    });
    hbox.ease({
        opacity: 0,
        duration: HUD_OUT_MS,
        mode: Clutter.AnimationMode.EASE_IN_CUBIC,
        onStopped: done,
    });
}

// ===================================================================
// Windows: open with a gentle scale-up, close with a short shrink
// ===================================================================
// GNOME's own handlers run first and start their transitions; we re-shape
// them. The opacity transition carries GNOME's completion callback, so we
// keep it (only re-timed) and replace the scale transitions.

function isNormalWindow(actor) {
    try {
        return Main.wm._getAnimationWindowType(actor) === Meta.WindowType.NORMAL;
    } catch (e) {
        return actor.meta_window?.get_window_type() === Meta.WindowType.NORMAL;
    }
}

function retouchMap(actor, attempt = 0) {
    if (actor._macMapDone || !actor.get_stage())
        return;
    const opacity = actor.get_transition('opacity');
    if (!opacity || !actor.get_transition('scale-x')) {
        // GNOME starts its animation a moment later (after an await, or once
        // the overview has hidden); look again before the next frame
        if (attempt < 40 && actor.opacity === 0) {
            const delay = attempt < 3 ? 0 : 25;
            actor._macMapRetry = GLib.timeout_add(GLib.PRIORITY_HIGH, delay, () => {
                actor._macMapRetry = 0;
                retouchMap(actor, attempt + 1);
                return GLib.SOURCE_REMOVE;
            });
        }
        return;
    }
    actor._macMapDone = true;
    if (!isNormalWindow(actor))
        return; // dialogs keep GNOME's unfold

    const slow = St.Settings.get().slow_down_factor || 1;
    const elapsed = opacity.get_elapsed_time();
    dropTransitions(actor, 'scale-x', 'scale-y');
    actor.set_pivot_point(0.5, 0.5);
    actor.scale_x = actor.scale_y = WINDOW_OPEN_FROM;
    // Opacity carries GNOME's "map done" callback: stretch it to the spring
    retime(opacity, elapsed + WINDOW_OPEN_S * 1.25 * 1000 * slow, QUICK_IN);
    springTo(actor, {scale_x: 1, scale_y: 1}, {duration: WINDOW_OPEN_S, bounce: 0.06});
}

function retouchDestroy(actor) {
    const opacity = actor.get_transition('opacity');
    if (!opacity || !actor.get_transition('scale-x') || !isNormalWindow(actor))
        return;
    const slow = St.Settings.get().slow_down_factor || 1;
    const remaining = Math.max(1, (opacity.get_duration() - opacity.get_elapsed_time()) / slow);
    dropTransitions(actor, 'scale-x', 'scale-y');
    actor.ease({
        scale_x: WINDOW_CLOSE_TO,
        scale_y: WINDOW_CLOSE_TO,
        duration: remaining,
        mode: Clutter.AnimationMode.EASE_OUT_QUAD,
    });
}

// ===================================================================
// Glass for the dock and Search Light (Blur my Shell surfaces)
// ===================================================================

const SEARCH_LIGHT_RADII = [0, 16, 18, 20, 22, 24, 28, 32];

function bmsPopup() {
    return Main.extensionManager.lookup('blur-my-shell@orchard-gnome')?.stateObj?._popup ?? null;
}

// Touch this file to keep the dock exactly as dash2dock-lite draws it
const DOCK_GLASS_OFF = GLib.build_filenamev([GLib.get_user_config_dir(), 'mac-motion', 'no-dock-glass']);

function dockGlassWanted() {
    return !GLib.file_test(DOCK_GLASS_OFF, GLib.FileTest.EXISTS);
}

function* dockBackgrounds() {
    for (const c of Main.uiGroup.get_children()) {
        if (c.get_name?.() === 'dashtodockContainer' && c._background && c.extension)
            yield c;
    }
}

// Dark Style, shared by the dock glass and the menu bar
let interfaceSettings = null;
function isLightMode() {
    return interfaceSettings ? interfaceSettings.get_string('color-scheme') !== 'prefer-dark' : false;
}

function glassTargets() {
    const out = [];
    // dash2dock-lite docks
    for (const c of dockGlassWanted() ? Main.uiGroup.get_children() : []) {
        if (c.get_name?.() === 'dashtodockContainer' && c._background && c.extension)
            out.push({target: c._background, dock: true, radius: () => c.extension.computed_border_radius ?? 20,
                // The Dock's own pipeline, measured on a real Mac: the same in
                // light and dark
                pipeline: 'pipeline_gg_dock_live'});
    }
    // Search Light
    const sl = Main.extensionManager.lookup('search-light@orchard-gnome')?.stateObj;
    if (sl?._background)
        // glass style 2, like the launcher (its old recipe: pipeline_gg_spot, saved)
        out.push({target: sl._background, spotlight: sl, pipeline: 'pipeline_gg_frost', radius: () => SEARCH_LIGHT_RADII[Math.floor(sl.border_radius ?? 3)] ?? 20});
    // The screenshot bar: style 2 with the dark tint in light mode too (its
    // icons and labels are white). Blur my Shell gives it the glass; here it
    // only gets that pipeline.
    const shot = Main.screenshotUI?._panel;
    if (shot)
        out.push({target: shot, existing: true, pipeline: 'pipeline_gg_frost_dark', radius: () => 24});
    return out;
}

// Spotlight is glass style 2, exactly like the launcher. Search Light itself
// paints its tint twice (on its container and on its background layer, with
// the alpha rounded to one decimal) and keeps that background layer at 78%
// opacity, which also weakens the blur behind it. So its own tint is set to
// fully transparent (extension.js _syncApps; the tint is part of the glass,
// frost.js), and the background layer is kept fully opaque.
function styleSpotlight(sl, background) {
    const opaque = () => {
        if (background.opacity > 0 && background.opacity < 255)
            background.opacity = 255;
    };
    if (!background._macSpotlight) {
        background._macSpotlight = sl;
        background.connectObject('notify::opacity', opaque, sl);
    }
    opaque();
}

// The Dock's launcher button shows the Golden Gate launcher icon (the icon
// theme's view-app-grid: light plate, or the graphite one in dark mode)
function dockLauncherIcon(dock) {
    const icon = dock.dash?._showAppsIcon?.icon;
    if (!icon || icon._ggGrid)
        return;
    icon._ggGrid = icon.createIcon;
    icon.createIcon = size => new St.Icon({icon_name: 'view-app-grid', icon_size: size});
    if (icon.iconSize)
        icon._createIconTexture?.(icon.iconSize);
    // The Dock keeps a reference to each icon's picture; this one was just
    // replaced, so have it look again (otherwise the new picture sits small
    // and low, outside the Dock's own sizing).
    try {
        dock._icons = null;
        dock.layout?.();
        dock._beginAnimation?.();
    } catch (e) {
        logError(e, 'golden-gate: could not refresh the Dock');
    }
}

// The Dock draws its open-app dot touching the icon. On a Mac the dot is
// small, sits clear of the icon and has room under it too. Measured on a
// macOS 26 Dock screenshot, in points with 52pt icon artwork: the
// dot is 4pt across, 8.5pt below the artwork and 3pt above the bright line
// along the Dock's bottom edge (the line, not the edge itself: measured to
// the edge, the dot ended up touching the line). Scaled to this Dock (44px
// artwork, 13px between artwork and line): a 3.5px dot, about 7px below the
// artwork and 2.5px above the line. On a 100 % screen that 2.5px gap next to
// the bright line read as "touching" from a normal distance, so the dot sits
// 1px higher than the Mac's proportions: 6px below the artwork, 3.5px above
// the line.
const DOT_GAP = 1.5;        // px lower than the Dock draws it
// The Dock offers three dot sizes (0.8, 0.5 and 1.0 of its bar height: 5px,
// 3px and 6px here); this is 3.5px.
const DOT_SIZE = 0.56;
// The separator: the Dock draws it at 75% of the icon height; a Mac's is a
// little taller than the icons.
const SEPARATOR_SCALE = 1.04 / 0.75;
let dotPatch = null;

// The dot's size (the Dock's own choices skip 4px). The class that draws the
// dot is not exported by the Dock, so it is reached through the first dot.
function sizeDockDot(renderer) {
    const canvas = renderer?._canvas;
    if (!canvas || !dotPatch || dotPatch.cproto)
        return;
    const cproto = Object.getPrototypeOf(canvas);
    if (typeof cproto?.dot_size !== 'function')
        return;
    dotPatch.cproto = cproto;
    dotPatch.dotSize = cproto.dot_size;
    cproto.dot_size = function (h) {
        return h * DOT_SIZE;
    };
    canvas.queue_repaint?.();
}

// The Dock scales the dot with its icon and hangs it from the icon's box, so
// when the pointer magnifies an icon its dot grew by half and dropped below
// the Dock's edge. On a Mac the dot stays one size on one line while the icon
// swells above it: keep it at its resting height and size, centred under the
// (moving) icon.
function pinDockDots(animator) {
    try {
        const dock = animator.dock;
        if (!dock || dock.isVertical?.())
            return;
        for (const icon of dock._icons ?? []) {
            const dots = animator._dots?.[icon._idx];
            const r = icon._renderer;
            if (!dots?.visible || !r)
                continue;
            const scale = icon._scale ?? 1;
            if (Math.abs(scale - 1) < 0.001) {
                animator._macDotRestY = r.y;        // every resting icon sits on this line
                continue;
            }
            if (animator._macDotRestY === undefined)
                continue;
            const size = dots.renderer?.width ?? r.width * r.scale_x / scale;
            dots.set_scale(1, 1);
            dots.x = r.x + (r.width * r.scale_x - size) / 2;
            dots.y = animator._macDotRestY;
        }
    } catch (e) {
        // the Dock changed its internals: its own dot placement stays
    }
}

async function lowerDockDots() {
    if (dotPatch)
        return;
    const dock = Main.extensionManager.lookup('dash2dock-lite@orchard-gnome');
    if (!dock?.path)
        return;
    dotPatch = {};      // claimed, so a second call does not patch twice
    try {
        const {DockItemDotsOverlay} = await import(`file://${dock.path}/dockItems.js`);
        const proto = DockItemDotsOverlay.prototype;
        const original = proto.update;
        proto.update = function (icon, data) {
            sizeDockDot(this.renderer);
            original.call(this, icon, data);
            if (!data.vertical && this.renderer)
                this.renderer.translationY += DOT_GAP;
        };
        const {Animator} = await import(`file://${dock.path}/animator.js`);
        const aproto = Animator.prototype;
        const animate = aproto.animate;
        aproto.animate = function (dt) {
            const ret = animate.call(this, dt);
            try {
                for (const actor of this.dock?._separators ?? []) {
                    if (!actor.visible || this.dock.isVertical?.())
                        continue;
                    // stretched about its own centre, so the Dock's layout and
                    // its centring on the icons are untouched
                    if (actor.scale_y !== SEPARATOR_SCALE) {
                        actor.set_pivot_point(0.5, 0.5);
                        actor.scale_y = SEPARATOR_SCALE;
                    }
                }
            } catch (e) {
                // the Dock changed its internals: leave its own separator
            }
            mirrorDockEnds(this.dock);
            pinDockDots(this);
            return ret;
        };
        dotPatch = {proto, original, aproto, animate};
    } catch (e) {
        dotPatch = null;
        logError(e, 'golden-gate: could not move the Dock dots');
    }
}

// The right end of the Dock is the mirror image of the left end.
// The Dock's background sits at fractions of a pixel (e.g. x = 574.75 and
// 775.5 wide), and Blur my Shell rounds the glass behind it UP to whole
// pixels (776). So the glass ran half a pixel past the Dock on the right
// only, and the thin shaded line at that end was smeared over two pixels
// while the left end's sat cleanly on one. The left end is left exactly as it
// is; the glass is cut on the right (gg_glass trim_right; Blur my Shell
// manages the effect's clip itself) so that its right edge lies as far past
// a pixel boundary as the left edge lies before one.
function mirrorDockEnds(dock) {
    try {
        const bg = dock?._background;
        const surface = bg && bmsPopup()?.surfaces?.get(bg);
        const actor = surface?.actor;
        if (!actor || dock.isVertical?.())
            return;
        const [left] = bg.get_transformed_position();
        const width = bg.width;
        if (!Number.isFinite(left) || !(width > 0))
            return;
        const right = Math.round(left + left + width) - left;
        const trim = Math.max(0, Math.min(actor.width - (right - left), 1));
        for (const effect of surface.pipeline?.effects ?? []) {
            if (effect._bms_manager_type !== 'gg_glass')
                continue;
            if (Math.abs((effect.trim_right ?? 0) - trim) < 0.001)
                continue;
            effect.trim_right = trim;
            effect.queue_repaint?.();
        }
    } catch (e) {
        // Blur my Shell or the Dock changed its internals: the glass keeps its own size
    }
}

function restoreDockDots() {
    if (dotPatch?.proto)
        dotPatch.proto.update = dotPatch.original;
    if (dotPatch?.aproto)
        dotPatch.aproto.animate = dotPatch.animate;
    if (dotPatch?.cproto && dotPatch.dotSize)
        dotPatch.cproto.dot_size = dotPatch.dotSize;
    dotPatch = null;
    for (const dock of labelPatched)
        delete dock._cleanupIcon;       // back to the Dock's own method
    labelPatched.clear();
}

// The Dock detaches an icon's name label from the screen whenever that icon's
// picture is re-made (our launcher icon above, or any icon-theme change such
// as switching Dark Style), but the icon itself lives on and the Dock keeps
// positioning the detached label on every frame while the pointer is over
// it. Each of those calls logs a warning: tens of thousands of lines in one
// session. Keep the label on the screen for as long as its icon is.
const labelPatched = new Set();
function keepDockLabels(dock) {
    try {
        if (!labelPatched.has(dock) && typeof dock._cleanupIcon === 'function') {
            const cleanup = dock._cleanupIcon;
            dock._cleanupIcon = function (c) {
                const label = c?._label;
                const parent = label?.get_parent();
                cleanup.call(this, c);
                if (label && parent && !label.get_parent() && c.get_stage?.())
                    parent.add_child(label);
            };
            labelPatched.add(dock);
            dock.connectObject?.('destroy', () => labelPatched.delete(dock), labelPatched);
        }
        // labels that were already detached before this ran
        for (const c of dock._icons ?? []) {
            const label = c._label;
            if (label && !label.get_parent() && c.get_stage?.())
                Main.uiGroup.add_child(label);
        }
    } catch (e) {
        // the Dock changed its internals: nothing to keep
    }
}

function ensureGlass(tracked) {
    lowerDockDots();
    for (const dock of dockBackgrounds()) {
        keepDockLabels(dock);
        dockLauncherIcon(dock);
        mirrorDockEnds(dock);
    }
    const popup = bmsPopup();
    if (!popup?.blur_actor || !popup.surfaces)
        return;
    if (!dockGlassWanted()) {
        for (const dock of dockBackgrounds()) {
            if (tracked.has(dock._background)) {
                popup.destroy_blur(dock._background);
                tracked.delete(dock._background);
            }
            dock._background.remove_style_class_name('mac-dock-glass');
            dock._background.remove_style_class_name('mac-dock-light');
        }
    }
    const pipelines = Main.extensionManager.lookup('blur-my-shell@orchard-gnome')?.stateObj?._settings?.PIPELINES ?? {};
    for (const {target, radius, pipeline, dock, spotlight, existing} of glassTargets()) {
        if (!target.get_stage())
            continue;
        try {
            if (existing && !popup.surfaces.has(target))
                continue;                   // Blur my Shell has not given it glass (yet)
            if (!popup.surfaces.has(target))
                popup.blur_actor(target, target.get_parent() ?? target);
            const surface = popup.surfaces.get(target);
            if (!surface)
                continue;
            if (!surface._macRadius && !existing) {
                surface._macRadius = true;
                surface.get_corner_radius = radius;
                surface.uses_full_actor_geometry = () => true;
            }
            // Its own material; re-picked when the appearance changes.
            // Falls back to the popup glass if the pipeline is missing.
            const id = typeof pipeline === 'function' ? pipeline() : pipeline;
            if (id && pipelines[id] && surface.pipeline?.change_pipeline_to && surface._macPipelineId !== id) {
                surface._macPipelineId = id;
                surface.update_pipeline = () => surface.pipeline.change_pipeline_to(id);
                surface.update_pipeline();
                surface.update_settings();
                surface.queue_update?.();
            }
            if (spotlight)
                styleSpotlight(spotlight, target);
            if (dock) {
                target.add_style_class_name('mac-dock-glass');
            }
            if (!existing)                  // Blur my Shell's own surface: not ours to remove
                tracked.add(target);
        } catch (e) {
            logError(e, 'mac-motion: could not add glass');
        }
    }
}

function dropGlass(tracked) {
    const popup = bmsPopup();
    for (const target of tracked) {
        try {
            if (target._macSpotlight) {
                target.disconnectObject(target._macSpotlight);
                delete target._macSpotlight;
            }
            popup?.destroy_blur(target);
            target.remove_style_class_name?.('mac-dock-glass');
            target.remove_style_class_name?.('mac-dock-light');
        } catch (e) {
            logError(e, 'mac-motion: could not remove glass');
        }
    }
    tracked.clear();
}

// ===================================================================
// Menu bar in full screen: hidden, slides down when the pointer touches the
// top edge, slides away when the pointer leaves it (and no menu is open)
// ===================================================================

const REVEAL_SLACK = 24; // px below the bar before it hides again

// The lock and login screens have no app windows in view: the windows are
// still there under the lock screen, but must not change the bar's look
function onDesktop() {
    return !Main.sessionMode.isLocked && !Main.sessionMode.isGreeter;
}

class MenuBarReveal {
    constructor() {
        this.revealed = false;
        this.pollId = 0;
        this.edge = new Clutter.Actor({name: 'macMenuBarEdge', reactive: true, visible: false});
        Main.layoutManager.addChrome(this.edge, {trackFullscreen: false});
        this.edge.connect('enter-event', () => {
            this.reveal();
            return Clutter.EVENT_PROPAGATE;
        });
        Main.layoutManager.connectObject('monitors-changed', () => this.sync(), this);
        global.display.connectObject('in-fullscreen-changed', () => this.sync(), this);
        Main.overview.connectObject('showing', () => this.conceal(true), this);
        Main.sessionMode.connectObject('updated', () => this.sync(), this);
        this.sync();
    }

    get panelBox() {
        return Main.layoutManager.panelBox;
    }

    fullscreen() {
        return onDesktop() && !!Main.layoutManager.primaryMonitor?.inFullscreen && !Main.overview.visible;
    }

    sync() {
        const m = Main.layoutManager.primaryMonitor;
        if (m)
            this.edge.set({x: m.x, y: m.y, width: m.width, height: 1});
        if (!this.fullscreen())
            this.conceal(true);
        this.edge.visible = this.fullscreen() && !this.revealed;
    }

    reveal() {
        if (this.revealed || !this.fullscreen())
            return;
        this.revealed = true;
        this.edge.hide();

        const pb = this.panelBox;
        Main.panel.add_style_class_name('mac-panel-revealed');
        pb.remove_transition('translation-y');
        pb.show();
        pb.get_parent()?.set_child_above_sibling(pb, null);
        pb.translation_y = -pb.height;
        springTo(pb, {translation_y: 0}, {duration: 0.3, bounce: 0});

        this.pollId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 120, () => {
            if (!this.revealed)
                return GLib.SOURCE_REMOVE;
            const [, y] = global.get_pointer();
            const top = Main.layoutManager.primaryMonitor?.y ?? 0;
            const menuOpen = !!Main.panel.menuManager.activeMenu;
            if (!menuOpen && y > top + pb.height + REVEAL_SLACK) {
                this.pollId = 0;
                this.conceal(false);
                return GLib.SOURCE_REMOVE;
            }
            return GLib.SOURCE_CONTINUE;
        });
    }

    conceal(immediate) {
        if (!this.revealed)
            return;
        this.revealed = false;
        if (this.pollId) {
            GLib.source_remove(this.pollId);
            this.pollId = 0;
        }
        const pb = this.panelBox;
        const finish = () => {
            pb.translation_y = 0;
            Main.panel.remove_style_class_name('mac-panel-revealed');
            Main.layoutManager._updateVisibility();
            this.edge.visible = this.fullscreen();
        };
        if (immediate || !animationsEnabled()) {
            pb.remove_transition('translation-y');
            finish();
            return;
        }
        pb.ease({
            translation_y: -pb.height,
            duration: 220,
            mode: Clutter.AnimationMode.EASE_IN_QUAD,
            onStopped: finish,
        });
    }

    destroy() {
        this.conceal(true);
        Main.layoutManager.disconnectObject(this);
        global.display.disconnectObject(this);
        Main.overview.disconnectObject(this);
        Main.sessionMode.disconnectObject(this);
        this.edge.destroy();
    }
}

let menuBarReveal = null;

// ===================================================================
// Menu bar background: transparent over the desktop (Tahoe), frosted as soon
// as a window reaches it (maximized, tiled to the top, or dragged up to it),
// so a maximized app doesn't sit under a strip of wallpaper. This is macOS's
// "Show Menu Bar Background", applied only when an app is up against the bar.
// ===================================================================

const SOLID_SIGNALS = ['position-changed', 'size-changed', 'notify::minimized',
    'notify::fullscreen', 'workspace-changed', 'notify::maximized-vertically'];

// Desk widgets (conky "DeskWidget" windows) and other helper windows are
// normal-type windows that skip the taskbar; they're desktop decoration, not apps
const DESKTOP_CLASSES = /^(DeskWidget|conky)$/i;

function isAppWindow(w) {
    if (w.skip_taskbar || w.is_skip_taskbar?.())
        return false;
    return !DESKTOP_CLASSES.test(w.get_wm_class() ?? '');
}

// The maximize API moved between mutter versions; accept whichever exists
function isMaximized(w) {
    try {
        if (typeof w.get_maximize_flags === 'function')
            return (w.get_maximize_flags() & Meta.MaximizeFlags.VERTICAL) !== 0;
        if ('maximized_vertically' in w)
            return !!w.maximized_vertically;
        return w.is_maximized?.() ?? false;
    } catch (e) {
        return false;
    }
}

class MenuBarSolidity {
    constructor() {
        this.windows = new Map();
        this.laterId = 0;
        global.display.connectObject(
            'window-created', (_d, w) => this.track(w),
            'restacked', () => this.queue(),
            this);
        global.workspace_manager.connectObject('active-workspace-changed', () => this.queue(), this);
        Main.overview.connectObject('showing', () => this.queue(), 'hidden', () => this.queue(), this);
        // locking and unlocking: the bar is never black on the lock screen
        Main.sessionMode.connectObject('updated', () => this.update(), this);
        for (const actor of global.get_window_actors())
            this.track(actor.meta_window);
        this.queue();
    }

    track(w) {
        if (!w || this.windows.has(w))
            return;
        const ids = SOLID_SIGNALS.map(s => w.connect(s, () => this.queue()));
        ids.push(w.connect('unmanaged', () => {
            this.untrack(w);
            this.queue();
        }));
        this.windows.set(w, ids);
    }

    untrack(w) {
        const ids = this.windows.get(w);
        if (!ids)
            return;
        ids.forEach(id => w.disconnect(id));
        this.windows.delete(w);
    }

    queue() {
        if (this.laterId)
            return;
        this.laterId = global.compositor.get_laters().add(Meta.LaterType.BEFORE_REDRAW, () => {
            this.laterId = 0;
            this.update();
            return GLib.SOURCE_REMOVE;
        });
    }

    touching() {
        const m = Main.layoutManager.primaryMonitor;
        if (!m || Main.overview.visible || !onDesktop())
            return false;
        const ws = global.workspace_manager.get_active_workspace();
        const top = ws.get_work_area_for_monitor(m.index).y;
        return ws.list_windows().some(w =>
            w.get_monitor() === m.index &&
            !w.minimized && w.showing_on_its_workspace() &&
            w.get_window_type() === Meta.WindowType.NORMAL &&
            isAppWindow(w) &&
            (isMaximized(w) || w.get_frame_rect().y <= top + 2));
    }

    update() {
        if (this.touching())
            Main.panel.add_style_class_name('mac-panel-solid');
        else
            Main.panel.remove_style_class_name('mac-panel-solid');
    }

    destroy() {
        if (this.laterId)
            global.compositor.get_laters().remove(this.laterId);
        global.display.disconnectObject(this);
        global.workspace_manager.disconnectObject(this);
        Main.overview.disconnectObject(this);
        Main.sessionMode.disconnectObject(this);
        for (const w of [...this.windows.keys()])
            this.untrack(w);
        Main.panel.remove_style_class_name('mac-panel-solid');
    }
}

let menuBarSolidity = null;

// Menu bar glyphs are white in light and dark mode alike: Tahoe
// picks the bar's text colour from the wallpaper, not from Dark Style.



// ===================================================================

export class Motion {
    enable() {
        this._injections = new InjectionManager();
        const inj = this._injections;

        // Menus
        inj.overrideMethod(BoxPointer.BoxPointer.prototype, 'open', () => boxPointerOpen);
        inj.overrideMethod(BoxPointer.BoxPointer.prototype, 'close', () => boxPointerClose);

        // Banners
        this._oldBannerAlign = Main.messageTray.bannerAlignment;
        Main.messageTray.bannerAlignment = Clutter.ActorAlign.END;
        inj.overrideMethod(MessageTray.MessageTray.prototype, '_updateShowingNotification', () => updateShowingNotification);
        inj.overrideMethod(MessageTray.MessageTray.prototype, '_hideNotification', () => hideNotification);

        // HUD
        inj.overrideMethod(OsdWindow.OsdWindow.prototype, 'show', () => osdShow);
        inj.overrideMethod(OsdWindow.OsdWindow.prototype, '_hide', () => osdHide);

        // Full-screen menu bar reveal; keep the bar visible while revealed
        // (GNOME hides full-screen-tracked chrome on every relayout)
        inj.overrideMethod(Layout.LayoutManager.prototype, '_updateActorVisibility', original => function (actorData) {
            original.call(this, actorData);
            if (menuBarReveal?.revealed && actorData.actor === this.panelBox)
                actorData.actor.visible = true;
        });
        menuBarReveal = new MenuBarReveal();
        menuBarSolidity = new MenuBarSolidity();

        // Windows (connected after GNOME's own handlers, so they run second)
        const shellwm = Main.wm._shellwm;
        this._wmIds = [
            shellwm.connect('map', (_wm, actor) => retouchMap(actor)),
            shellwm.connect('destroy', (_wm, actor) => retouchDestroy(actor)),
        ];

        // Control Center
        this._interactive = new Map();
        this._knobs = new Map();
        const qsMenu = Main.panel.statusArea.quickSettings?.menu;
        if (qsMenu) {
            this._qsMenu = qsMenu;
            this._qsId = qsMenu.connect('open-state-changed', (menu, open) => {
                if (!open)
                    return;
                this._wireTiles(menu);
            });
        }

        // Glass for the dock and Search Light; Blur my Shell can rebuild its
        // surfaces at any time (settings changes, monitor changes), so recheck
        this._glass = new Set();
        interfaceSettings = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
        // (the Dock rebuilds itself when the icon theme changes; ensureGlass
        // then gives the new launcher button its icon again)
        interfaceSettings.connectObject('changed::color-scheme', () => ensureGlass(this._glass),
            'changed::icon-theme', () => {
                this._iconRefreshId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 600, () => {
                    this._iconRefreshId = 0;
                    ensureGlass(this._glass);
                    return GLib.SOURCE_REMOVE;
                });
            }, this);
        ensureGlass(this._glass);
        this._glassId = GLib.timeout_add_seconds(GLib.PRIORITY_LOW, 2, () => {
            ensureGlass(this._glass);
            return GLib.SOURCE_CONTINUE;
        });
    }

    _wireTiles(menu) {
        for (const tile of ccTiles(menu)) {
            if (!this._interactive.has(tile) && !tile.has_style_class_name('quick-settings-system-item') &&
                !tile.has_style_class_name('quick-slider')) {
                const media = tile.has_style_class_name('mac-cc-media');
                this._interactive.set(tile, new Interactive(tile, {skipClass: media ? 'mac-cc-media-btn' : null}));
                tile.connectObject('destroy', () => this._interactive.delete(tile), this);
            }
            // Now Playing (mac-control-center): its buttons, in the tile and in
            // the detail card, lift and squish on their own; the card's
            // scrubber gets the same knob as the sliders
            if (tile.has_style_class_name('mac-cc-media')) {
                const wireButtons = actor => {
                    for (const c of actor.get_children()) {
                        if (c.has_style_class_name?.('mac-cc-media-btn')) {
                            if (!this._interactive.has(c)) {
                                this._interactive.set(c, new Interactive(c));
                                c.connectObject('destroy', () => this._interactive.delete(c), this);
                            }
                        } else {
                            wireButtons(c);
                        }
                    }
                };
                wireButtons(tile);
                if (tile.menu?.box)
                    wireButtons(tile.menu.box);
                const scrubber = tile._macScrubber;
                if (scrubber && !this._knobs.has(scrubber)) {
                    this._knobs.set(scrubber, new Knob(scrubber));
                    scrubber.connectObject('destroy', () => this._knobs.delete(scrubber), this);
                }
            }
            if (tile.has_style_class_name('quick-slider')) {
                const slider = tile.slider ?? tile._slider;
                if (slider && !this._knobs.has(slider)) {
                    this._knobs.set(slider, new Knob(slider));
                    slider.connectObject('destroy', () => this._knobs.delete(slider), this);
                }
            }
        }
        // Round buttons in the top row
        const system = [...ccTiles(menu)].find(c => c.has_style_class_name('quick-settings-system-item'));
        const walk = actor => {
            for (const c of actor.get_children()) {
                if (c.visible && c.has_style_class_name?.('icon-button')) {
                    if (!this._interactive.has(c)) {
                        this._interactive.set(c, new Interactive(c));
                        c.connectObject('destroy', () => this._interactive.delete(c), this);
                    }
                } else {
                    walk(c);
                }
            }
        };
        if (system)
            walk(system);
    }

    disable() {
        menuBarReveal?.destroy();
        menuBarReveal = null;
        menuBarSolidity?.destroy();
        menuBarSolidity = null;
        this._injections.clear();
        this._injections = null;

        Main.messageTray.bannerAlignment = this._oldBannerAlign ?? Clutter.ActorAlign.CENTER;
        for (const osd of Main.osdWindowManager._osdWindows ?? [])
            unplaceHud(osd);

        const shellwm = Main.wm._shellwm;
        this._wmIds.forEach(id => shellwm.disconnect(id));
        this._wmIds = null;

        if (this._qsMenu && this._qsId)
            this._qsMenu.disconnect(this._qsId);
        this._qsMenu = null;
        for (const [actor, i] of this._interactive) {
            actor.disconnectObject(this);
            i.destroy();
        }
        this._interactive = null;
        for (const [slider, k] of this._knobs) {
            slider.disconnectObject(this);
            k.destroy();
        }
        this._knobs = null;

        GLib.source_remove(this._glassId);
        this._glassId = 0;
        dropGlass(this._glass);
        restoreDockDots();
        this._glass = null;
        if (this._iconRefreshId)
            GLib.source_remove(this._iconRefreshId);
        this._iconRefreshId = 0;
        interfaceSettings?.disconnectObject(this);
        interfaceSettings = null;
    }
}
