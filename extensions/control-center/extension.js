// SPDX-FileCopyrightText: 2026 Orchard contributors
// SPDX-License-Identifier: GPL-3.0-or-later

// macOS Control Center behaviour for quick settings tiles.
//
// GNOME splits a menu tile into [toggle | arrow button]. macOS has one tile:
// the round icon toggles, the name opens the details. We move the tile's
// title/subtitle out of the inner toggle into a second (transparent) button
// that opens the menu, and hide the arrow button.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';

import {Extension, InjectionManager} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {QuickMenuToggle, QuickSettingsMenu} from 'resource:///org/gnome/shell/ui/quickSettings.js';

import {NowPlayingItem} from './nowplaying.js';
import {DdcBrightnessItem} from './brightness.js';
import {HeadsetToggle} from './headset.js';
import {KeepAwakeToggle} from './keepawake.js';
import {FrostItem} from './frost.js';
import {CardFit} from './cardfit.js';
import {Equalizer} from './equalizer.js';
import {MacControlCenterLayout, kindOf} from './layout.js';

function setupTile(tile) {
    if (tile._macCC)
        return;

    const contents = tile._box?.get_first_child();
    const titleBox = contents?._title?.get_parent();
    const menuButton = tile._menuButton;
    if (!contents || !titleBox || !menuButton)
        return;

    const opener = new St.Button({
        style_class: 'mac-cc-opener',
        x_expand: true,
        y_expand: true,
        can_focus: true,
        accessible_name: tile.menuButtonAccessibleName,
    });

    contents._box.remove_child(titleBox);
    opener.set_child(titleBox);
    tile._box.insert_child_above(opener, contents);
    contents.x_expand = false;

    opener.connect('clicked', () => {
        if (tile.menuEnabled) {
            tile.menu.open();
        } else {
            // No details to show: behave like the rest of the tile
            if (contents.toggleMode)
                contents.checked = !contents.checked;
            contents.emit('clicked', 1);
        }
    });

    // menu-enabled is bound to the arrow's visibility; keep it hidden
    menuButton.hide();
    const visibleId = menuButton.connect('notify::visible', () => {
        if (menuButton.visible)
            menuButton.hide();
    });

    // Detail cards get their glass from Blur my Shell when they open
    const menuId = tile.menu?.connect('open-state-changed', (_m, open) => {
        if (open)
            GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
                applyAppearance(qsMenu());
                return GLib.SOURCE_REMOVE;
            });
    });

    tile._macCC = {contents, titleBox, opener, menuButton, visibleId, menuId};
}

// Safety net, run on every open: a tile that slipped past setupTile, or whose
// arrow came back, would show GNOME's split arrow (seen once on the desktop)
function recheckTiles() {
    for (const tile of existingTiles()) {
        if (!tile._macCC) {
            setupTile(tile);
            console.log(`mac-control-center: restyled late tile ${tile.constructor.name} (${tile.title})`);
        } else if (tile._macCC.menuButton.visible) {
            tile._macCC.menuButton.hide();
            console.log(`mac-control-center: re-hid arrow on ${tile.constructor.name} (${tile.title})`);
        }
    }
}

function teardownTile(tile) {
    const state = tile._macCC;
    if (!state)
        return;
    delete tile._macCC;

    const {contents, titleBox, opener, menuButton, visibleId, menuId} = state;
    menuButton.disconnect(visibleId);
    if (menuId)
        tile.menu?.disconnect(menuId);
    menuButton.visible = tile.menuEnabled;

    opener.set_child(null);
    contents._box.add_child(titleBox);
    contents.x_expand = true;
    opener.destroy();
}

// ---------- macOS layout: four-unit grid instead of GNOME's two columns ----------
function installLayout(menu) {
    const grid = menu?._grid;
    const old = grid?.layout_manager;
    if (!grid || grid._macLayout || !old?._overlay)
        return;
    // remember GNOME's column spans so disable() can hand the grid back intact
    const spans = new Map();
    for (const child of grid.get_children()) {
        if (child !== old._overlay)
            spans.set(child, old.get_child_meta(grid, child).columnSpan);
    }
    grid._macLayout = {old, spans};
    grid.layout_manager = new MacControlCenterLayout(old._overlay);
}

function removeLayout(menu) {
    const grid = menu?._grid;
    const state = grid?._macLayout;
    if (!state)
        return;
    delete grid._macLayout;
    grid.layout_manager = state.old;
    for (const child of grid.get_children()) {
        if (child !== state.old._overlay)
            state.old.child_set_property(grid, child, 'column-span', state.spans.get(child) ?? child._macSpan ?? 1);
    }
}

// Order on the grid (first-fit packing, see layout.js) and the two shape
// exceptions: Do Not Disturb is a capsule ("Focus"), the rest of the plain
// toggles are round buttons.
function arrangeTiles(menu) {
    const qs = Main.panel.statusArea.quickSettings;
    const order = (indicator, n, kind = null) => {
        for (const item of indicator?.quickSettingsItems ?? []) {
            item._macOrder = n;
            if (kind)
                item._macKind = kind;
        }
    };
    // Layout (4 columns, first-fit; see layout.js):
    //   Wi-Fi      | Now Playing        Bluetooth under Wi-Fi, beside the 2x2
    //   Bluetooth  | Now Playing
    //   Headset    | Power Mode
    //   Focus
    //   Display / Sound / Microphone sliders
    //   Dark  Night  Shot  Record  Awake   every round button in one strip
    //   Edit Controls
    order(qs?._network, 10);
    order(qs?._bluetooth, 12);
    order(qs?._darkMode, 240);
    order(qs?._nightLight, 242);
    order(qs?._powerProfiles, 76);
    order(qs?._doNotDisturb, 80, 'capsule');
    // macOS calls it Focus (and the full name does not fit a capsule)
    for (const item of qs?._doNotDisturb?.quickSettingsItems ?? []) {
        if (item.title !== 'Focus') {
            item._macTitle = item.title;
            item.title = 'Focus';
        }
    }
    order(qs?._brightness, 205);
    order(qs?._backlight, 207);
    order(qs?._volumeOutput, 210);
    order(qs?._volumeInput, 220);
    order(qs?._backgroundApps, 230);
    order(qs?._system, 400);

    for (const child of menu._grid?.get_children() ?? []) {
        if (!child.has_style_class_name?.('quick-toggle') || child.has_style_class_name('quick-toggle-has-menu'))
            continue;
        const kind = kindOf(child);
        const label = child._title?.get_parent();
        if (kind === 'round') {
            // every round button sits in the strip under the sliders, also ones
            // GNOME adds later (e.g. Airplane Mode)
            child._macStrip = true;
            child._macOrder ??= 250;
            child.add_style_class_name('mac-cc-round');
            const content = child.get_first_child();
            if (content && content.x_align !== Clutter.ActorAlign.CENTER) {
                child._macAlign = content.x_align;
                content.x_align = Clutter.ActorAlign.CENTER;
            }
            // the name moves to the tooltip-less accessible name; the disc is the button
            if (label?.visible) {
                label.hide();
                child._macHidLabel = label;
            }
        } else if (kind === 'capsule') {
            child.add_style_class_name('mac-cc-capsule');
        }
    }
}

function unarrangeTiles(menu) {
    for (const child of menu?._grid?.get_children() ?? []) {
        if (child._macTitle !== undefined)
            child.title = child._macTitle;
        delete child._macTitle;
        delete child._macOrder;
        delete child._macKind;
        delete child._macStrip;
        child.remove_style_class_name?.('mac-cc-round');
        child.remove_style_class_name?.('mac-cc-capsule');
        if (child._macAlign !== undefined && child.get_first_child())
            child.get_first_child().x_align = child._macAlign;
        delete child._macAlign;
        child._macHidLabel?.show();
        delete child._macHidLabel;
    }
}

function* existingTiles() {
    const grid = Main.panel.statusArea.quickSettings?.menu?._grid;
    for (const child of grid?.get_children() ?? []) {
        if (child instanceof QuickMenuToggle)
            yield child;
    }
}

// macOS Tahoe has no panel behind the controls: they float as glass tiles.
// Blur my Shell picks what to blur by these two classes, so swapping them out
// removes the panel (and its blur) while other menus keep theirs.
const PANEL_CLASSES = ['popup-menu-content', 'quick-settings'];

function panelBox() {
    return Main.panel.statusArea.quickSettings?.menu?.box;
}

function floatPanel(box) {
    if (!box || box.has_style_class_name('mac-cc-panel'))
        return;
    PANEL_CLASSES.forEach(c => box.remove_style_class_name(c));
    box.add_style_class_name('mac-cc-panel');

    // Blur my Shell may already have attached a blur surface to the panel;
    // drop it so no ghost rectangle remains (no-op if its internals change)
    const bms = Main.extensionManager.lookup('blur-my-shell@orchard-gnome')?.stateObj;
    try {
        bms?._popup?.destroy_blur?.(box);
    } catch (e) {
        logError(e, 'mac-control-center: could not remove panel blur');
    }
}

// ---------- Liquid Glass per tile ----------
// Tahoe's Control Center has no panel: every module is its own piece of glass.
// Blur my Shell already draws refraction glass behind popups; we ask it to put
// one surface behind each module (tiles, sliders, round buttons) and give each
// surface the module's own capsule radius instead of a global setting.
function bmsPopup() {
    return Main.extensionManager.lookup('blur-my-shell@orchard-gnome')?.stateObj?._popup ?? null;
}

function* glassTargets(menu) {
    for (const child of menu._grid?.get_children() ?? []) {
        if (child.visible && (child.has_style_class_name?.('quick-toggle') ||
            child.has_style_class_name?.('quick-toggle-has-menu') ||
            child.has_style_class_name?.('mac-cc-media') ||
            child.has_style_class_name?.('quick-slider')))
            yield child;
    }
    // The round buttons in the top row (screenshot, settings, lock, power).
    // Only inside the system item: slider buttons sit on their slider's glass.
    const walk = function* (actor) {
        for (const c of actor.get_children()) {
            if (!c.visible)
                continue;
            if (c.has_style_class_name?.('icon-button'))
                yield c;
            else
                yield* walk(c);
        }
    };
    const system = menu._grid?.get_children().find(c => c.has_style_class_name?.('quick-settings-system-item'));
    if (system)
        yield* walk(system);
    // The "Edit Controls" pill at the bottom
    for (const child of menu._grid?.get_children() ?? []) {
        const pill = child.has_style_class_name?.('mac-cc-edit-row') && child.visible ? child.get_first_child() : null;
        if (pill)
            yield pill;
    }
}

// Now Playing and the labelled sliders are rounded rectangles, not capsules
// (same number as their border-radius in stylesheet.css)
const TILE_RADIUS = 24;

function capsuleRadius(actor) {
    if (actor.has_style_class_name?.('mac-cc-media') || actor.has_style_class_name?.('mac-cc-labelled'))
        return TILE_RADIUS;
    // The size the grid actually gave the tile. (actor.width / height fall back
    // to the tile's *preferred* size while a relayout is pending, e.g. right
    // after a theme reload, which made round tiles report 27px and get a
    // rounded square of glass.)
    const box = actor.get_allocation_box();
    const h = box.get_height(), w = box.get_width();
    return h > 0 && w > 0 ? Math.floor(Math.min(h, w) / 2) : 16;
}

function glassTiles(menu) {
    const popup = bmsPopup();
    if (!popup?.blur_actor || !popup.surfaces)
        return;
    for (const target of glassTargets(menu)) {
        try {
            if (!popup.surfaces.has(target))
                popup.blur_actor(target, menu.box);
            const surface = popup.surfaces.get(target);
            if (surface && !surface._macCCRadius) {
                surface._macCCRadius = true;
                surface.get_corner_radius = () => capsuleRadius(target);
                // Glass covers the whole control, not just its contents
                // (BMS sizes surfaces by content, which left a ring around
                // buttons whose minimum size is larger than their icon)
                surface.uses_full_actor_geometry = () => true;
                // Blur my Shell resets a surface's radius to a generic value when
                // its material is rebuilt (e.g. on a light/dark switch), which put
                // a rounded square behind round tiles. Whatever radius is asked
                // for, this tile's glass keeps the tile's own shape.
                const pipeline = surface.pipeline;
                if (pipeline?.set_corner_radius && !pipeline._macCCPinned) {
                    pipeline._macCCPinned = true;
                    pipeline.set_corner_radius = function () {
                        this.cornerRadius = capsuleRadius(target);
                        this.roundedPipeline?.update();
                    };
                }
                // The radius follows the tile's size, and a tile can be measured
                // while it is still small (before the grid has laid it out), so
                // refresh the glass whenever the tile is given a new size.
                target.connectObject('notify::allocation', () => {
                    if (capsuleRadius(target) !== surface.pipeline?.cornerRadius)
                        surface.update_settings?.();
                }, surface);
            }
            surface?.update_settings();
            surface?.queue_update?.();
        } catch (e) {
            logError(e, 'mac-control-center: could not add tile glass');
        }
    }
}

// ---------- Slider modules: name above the slider (macOS "Display", "Sound") ----------
// GNOME's slider is one row [icon | slider | arrow]; put a label above it.
function labelSlider(item, text, endIcon = null) {
    const row = item?.child;
    if (!row || item._macLabel)
        return;
    const column = new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL, x_expand: true, style_class: 'mac-cc-slider-column'});
    const label = new St.Label({text, style_class: 'mac-cc-slider-label', x_align: Clutter.ActorAlign.START});
    item.set_child(null);
    column.add_child(label);
    column.add_child(row);
    item.set_child(column);
    let end = null;
    if (endIcon) {
        // an icon name, or a GIcon (the frost slider ships its own glyphs)
        end = new St.Icon({...(typeof endIcon === 'string' ? {icon_name: endIcon} : {gicon: endIcon}),
            style_class: 'mac-cc-slider-end', y_align: Clutter.ActorAlign.CENTER});
        row.add_child(end);
    }
    item.add_style_class_name('mac-cc-labelled');
    item._macLabel = {row, column, end};
}

function unlabelSlider(item) {
    const state = item?._macLabel;
    if (!state)
        return;
    delete item._macLabel;
    state.end?.destroy();
    item.set_child(null);
    state.column.remove_child(state.row);
    item.set_child(state.row);
    state.column.destroy();
    item.remove_style_class_name('mac-cc-labelled');
}

// ---------- Light / dark appearance ----------
// Follows Dark Style (org.gnome.desktop.interface color-scheme): light mode
// swaps the panel's CSS (.mac-cc-light). The glass is pipeline_gg_control in
// both (orchard-desktop@orchard-gnome), drawn with its own outline.
const GLASS_PIPELINE = 'pipeline_gg_control';
const CARD_PIPELINE = 'pipeline_gg_frost_dark';
let lightMode = false;

function bmsState() {
    return Main.extensionManager.lookup('blur-my-shell@orchard-gnome')?.stateObj ?? null;
}

function glassPipeline(card) {
    const settings = bmsState()?._settings;
    const id = card ? CARD_PIPELINE : GLASS_PIPELINE;
    if (settings?.PIPELINES?.[id])
        return id;
    return settings?.popup?.PIPELINE ?? 'pipeline_default';
}

function applyAppearance(menu) {
    const box = menu?.box;
    if (!box)
        return;
    // No Blur my Shell (the login screen): CSS draws a frosted fallback
    if (bmsPopup()?.blur_actor)
        box.remove_style_class_name('mac-cc-noglass');
    else
        box.add_style_class_name('mac-cc-noglass');

    // Detail cards live in an overlay next to the panel box, not inside it
    const cards = (menu._overlay?.get_children() ?? [])
        .filter(c => c.has_style_class_name?.('quick-toggle-menu-container'));
    for (const actor of [box, ...cards]) {
        if (actor !== box)
            actor.add_style_class_name('mac-cc-cards');
        if (lightMode)
            actor.add_style_class_name('mac-cc-light');
        else
            actor.remove_style_class_name('mac-cc-light');
    }

    const popup = bmsPopup();
    if (!popup?.surfaces)
        return;
    for (const [target, surface] of popup.surfaces) {
        if (!menu.actor?.contains?.(target) || !surface.pipeline?.change_pipeline_to)
            continue;
        // Detail cards (Wi-Fi list etc.) are menus: glass style 2. Dark in light
        // mode too, like the tiles around them: their labels are white.
        const wanted = glassPipeline(cards.some(card => card === target || card.contains(target)));
        try {
            if (!surface._macCCPipeline) {
                surface._macCCPipeline = true;
                surface.update_pipeline = () => surface.pipeline.change_pipeline_to(surface._macCCPipelineId);
            }
            if (surface._macCCPipelineId !== wanted) {
                surface._macCCPipelineId = wanted;
                surface.update_pipeline();
                surface.update_settings();
            }
        } catch (e) {
            logError(e, 'mac-control-center: could not switch glass');
        }
    }
}

function qsMenu() {
    return Main.panel.statusArea.quickSettings?.menu ?? null;
}

function unglassTiles(menu) {
    const popup = bmsPopup();
    if (!popup?.surfaces || !menu)
        return;
    for (const target of glassTargets(menu)) {
        try {
            popup.destroy_blur(target);
        } catch (e) {
            logError(e, 'mac-control-center: could not remove tile glass');
        }
    }
}

// ---------- Extra modules: Now Playing + monitor brightness ----------
// Desktop session only: the lock screen hides them, the login screen never
// builds them (no media session, no i2c access for the gdm user).
function hideOnLockScreen() {
    return Main.sessionMode.isLocked || Main.sessionMode.isGreeter;
}

const BRIGHTNESS_KEYS = {'brightness-up': +1, 'brightness-down': -1};
// Taken over from gnome-settings-daemon. The Stop key can open a music app
// instead (MPRIS Stop makes browsers end the media session); off unless somebody
// sets both media-stop and media-stop-app
const MEDIA_KEYS = {'media-next': 'next', 'media-previous': 'previous', 'media-stop': 'music'};

// Menu bar: the macOS Control Center glyph (two switches) stands where GNOME
// shows its power icon.
function addBarIcon(path) {
    const qs = Main.panel.statusArea.quickSettings;
    if (!qs?._indicators || qs._macCCIcon)
        return;
    const icon = new St.Icon({gicon: Gio.icon_new_for_string(`${path}/control-center-symbolic.svg`),
        style_class: 'system-status-icon mac-cc-bar-icon'});
    qs._indicators.add_child(icon);
    const power = qs._system?._indicator ?? null;
    const hide = () => power?.hide();
    power?.connectObject('notify::visible', () => { if (power.visible) hide(); }, icon);
    hide();
    qs._macCCIcon = {icon, power};
}

function removeBarIcon() {
    const qs = Main.panel.statusArea.quickSettings;
    const state = qs?._macCCIcon;
    if (!state)
        return;
    delete qs._macCCIcon;
    state.power?.disconnectObject(state.icon);
    state.icon.destroy();
    qs._system?._sync?.();
    state.power?.show();
}

class Modules {
    constructor(settings, dir) {
        this._items = [];
        this._settings = settings;
        this._dir = dir;             // the extension's folder (frost.js reads its scale and glyphs there)
        this._keys = [];
        this._waitId = 0;
        this._tries = 0;
        this._place();
        Main.sessionMode.connectObject('updated', () => this._syncSession(), this);
    }

    // Lock screen: no microphone slider (like Now Playing and brightness).
    // GNOME decides its visibility in _shouldBeVisible(); add "not locked"
    _micSlider() {
        return Main.panel.statusArea.quickSettings?._volumeInput?.quickSettingsItems?.[0] ?? null;
    }

    _hideMicWhenLocked() {
        const mic = this._micSlider();
        const proto = mic && Object.getPrototypeOf(mic);
        if (!proto?._shouldBeVisible)
            return;
        this._micInjections = new InjectionManager();
        this._micInjections.overrideMethod(proto, '_shouldBeVisible', original => function () {
            return original.call(this) && !hideOnLockScreen();
        });
    }

    // Quick settings fills its grid asynchronously at startup; wait for the
    // volume slider so the modules sit above Sound like on macOS
    _place() {
        const qs = Main.panel.statusArea.quickSettings;
        const sibling = qs?._volumeOutput?.quickSettingsItems?.[0];
        if (!qs?.menu || (!sibling?.get_parent() && this._tries++ < 40)) {
            this._waitId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 250, () => {
                this._waitId = 0;
                this._place();
                return GLib.SOURCE_REMOVE;
            });
            return;
        }
        const menu = qs.menu;
        const anchor = sibling?.get_parent() === menu._grid ? sibling : null;

        // The login screen gets brightness only (no media players there)
        const greeter = Main.sessionMode.isGreeter;
        this.media = greeter ? null : new NowPlayingItem();
        this.brightness = new DdcBrightnessItem();
        if (this.media)
            this.media._macOrder = 11;   // right of Wi-Fi, so Bluetooth (12) packs under Wi-Fi
        this.brightness._macOrder = 200;
        // Media first, then Display, then the existing Sound slider
        for (const item of [this.media, this.brightness].filter(Boolean)) {
            if (anchor)
                menu.insertItemBefore(item, anchor, 2);
            else
                menu.addItem(item, 2);
            this._items.push(item);
        }

        // The headset sits with the other tiles, after them. Not at the
        // login screen: its program only runs inside a session
        if (!greeter) {
            this.headset = new HeadsetToggle(this._settings);
            this.headset._macOrder = 40;
            // Round screenshot button (GNOME keeps its own inside the system row,
            // which only shows on the lock and login screens here)
            this.screenshot = new St.Button({
                style_class: 'quick-toggle button mac-cc-round mac-cc-action', can_focus: true,
                accessible_name: 'Screenshot',
                child: new St.Icon({icon_name: 'screenshot-app-symbolic', style_class: 'quick-toggle-icon'}),
            });
            this.screenshot._macKind = 'round';
            this.screenshot._macStrip = true;
            this.screenshot._macOrder = 244;
            this.screenshot.connect('clicked', () => {
                menu.close();
                Main.screenshotUI?.open().catch(logError);
            });
            // Round Screen Recording button (macOS has it as a Control Center
            // control): GNOME's screenshot tool, opened in its video mode
            this.record = new St.Button({
                style_class: 'quick-toggle button mac-cc-round mac-cc-action', can_focus: true,
                accessible_name: 'Screen Recording',
                child: new St.Icon({icon_name: 'screencast-recorded-symbolic', style_class: 'quick-toggle-icon'}),
            });
            this.record._macKind = 'round';
            this.record._macStrip = true;
            this.record._macOrder = 246;
            this.keepAwake = new KeepAwakeToggle();
            this.keepAwake._macStrip = true;
            this.keepAwake._macOrder = 248;
            this.record.connect('clicked', () => {
                menu.close();
                Main.screenshotUI?.open(1 /* UIMode.SCREENCAST */).catch(logError);
            });
            for (const item of [this.headset, this.screenshot, this.record, this.keepAwake]) {
                menu.addItem(item);
                this._items.push(item);
            }
        }

        // The frost slider: how frosted all glass is (frost.js). Desktop
        // only; under Microphone, above the round buttons.
        if (!greeter && this._settings.settings_schema.has_key('glass-frost')) {
            this.frost = new FrostItem(this._settings, this._dir);
            this.frost._macOrder = 225;
            menu.addItem(this.frost, 2);
            this._items.push(this.frost);
        }

        // The equalizer, in the Sound slider's card (equalizer.js)
        if (!greeter && sibling && this._settings.settings_schema.has_key('equalizer-gains')) {
            this.equalizer = new Equalizer(sibling, this._settings);
            this._cardFit = new CardFit(menu, sibling);
        }

        // Names above the sliders, and the big sun at the end of Display
        const qsItems = Main.panel.statusArea.quickSettings;
        this._labelled = [
            [this.brightness, 'Display', 'weather-clear-symbolic'],
            [qsItems._volumeOutput?.quickSettingsItems?.[0], 'Sound', null],
            [qsItems._volumeInput?.quickSettingsItems?.[0], 'Microphone', null],
            [this.frost, 'Glass', this.frost?.endIcon],
        ].filter(([item]) => item);
        for (const [item, text, end] of this._labelled)
            labelSlider(item, text, end);

        // "Edit Controls" pill under the tiles (opens Settings); desktop only
        if (!greeter) {
            const pill = new St.Button({label: 'Edit Controls', style_class: 'mac-cc-edit', can_focus: true,
                x_align: Clutter.ActorAlign.CENTER});
            pill.connect('clicked', () => {
                menu.close();
                Shell.AppSystem.get_default().lookup_app('org.gnome.Settings.desktop')?.activate();
            });
            this.edit = new St.Bin({style_class: 'mac-cc-edit-row', child: pill, x_expand: true});
            this.edit._macOrder = 300;
            menu.addItem(this.edit, 2);
            this._items.push(this.edit);
        }

        // Detail card: same appearance/glass handling as the other tiles' cards
        this.media?.menu.connect('open-state-changed', (_m, open) => {
            if (open) {
                GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
                    applyAppearance(qsMenu());
                    return GLib.SOURCE_REMOVE;
                });
            }
        });
        menu.connectObject('open-state-changed', (_m, open) => {
            if (open) {
                this.brightness?.refresh();
                this.headset?.refresh();
            }
        }, this);

        // monitor brightness down / up (also locked / at login); no keys unless set
        for (const [name, direction] of Object.entries(BRIGHTNESS_KEYS)) {
            const ok = Main.wm.addKeybinding(name, this._settings,
                Meta.KeyBindingFlags.NONE,
                Shell.ActionMode.NORMAL | Shell.ActionMode.OVERVIEW | Shell.ActionMode.POPUP |
                Shell.ActionMode.LOCK_SCREEN | Shell.ActionMode.UNLOCK_SCREEN |
                Shell.ActionMode.LOGIN_SCREEN,
                () => this.brightness?.step(direction));
            if (ok !== Meta.KeyBindingAction.NONE)
                this._keys.push(name);
            else
                console.log(`mac-control-center: could not bind ${name} (shortcut taken?)`);
        }
        for (const [name, action] of Object.entries(greeter ? {} : MEDIA_KEYS)) {
            const ok = Main.wm.addKeybinding(name, this._settings,
                Meta.KeyBindingFlags.IGNORE_AUTOREPEAT,
                Shell.ActionMode.NORMAL | Shell.ActionMode.OVERVIEW | Shell.ActionMode.POPUP |
                Shell.ActionMode.LOCK_SCREEN | Shell.ActionMode.UNLOCK_SCREEN,
                () => action === 'music' ? this._openMusic() : this.media?.mediaKey(action));
            if (ok !== Meta.KeyBindingAction.NONE)
                this._keys.push(name);
            else
                console.log(`mac-control-center: could not bind ${name} (shortcut taken?)`);
        }
        this._hideMicWhenLocked();
        this._syncSession();
    }

    // Stop key: the chosen app (activate() focuses it if it's already open)
    _openMusic() {
        if (hideOnLockScreen())
            return;
        Main.panel.statusArea.quickSettings?.menu?.close();
        if (Main.overview.visible)
            Main.overview.hide();
        Shell.AppSystem.get_default().lookup_app(this._settings.get_string('media-stop-app'))?.activate();
    }

    _syncSession() {
        const hide = hideOnLockScreen();
        if (this.media) {
            if (hide)
                this.media.menu.close();
            this.media.visible = !hide;
        }
        for (const item of [this.headset]) {
            if (!item)
                continue;
            if (hide)
                item.menu.close();
            item.hiddenBySession = hide;
        }
        if (this.edit)
            this.edit.visible = !hide;
        if (this.frost)
            this.frost.visible = !hide;
        if (this.equalizer)
            this.equalizer.hidden = hide;
        for (const button of [this.screenshot, this.record, this.keepAwake]) {
            if (button)
                button.visible = !hide;
        }
        // Lock / power / settings buttons: on the desktop they live in the Apple
        // menu (as on a Mac); the lock and login screens keep the row
        const system = Main.panel.statusArea.quickSettings?._system?.quickSettingsItems?.[0];
        if (system)
            system.visible = hide;
        this._micSlider()?._sync?.();
    }

    destroy() {
        if (this._waitId)
            GLib.source_remove(this._waitId);
        this._waitId = 0;
        for (const name of this._keys)
            Main.wm.removeKeybinding(name);
        this._keys = [];
        const system = Main.panel.statusArea.quickSettings?._system?.quickSettingsItems?.[0];
        if (system)
            system.visible = true;
        this._micInjections?.clear();
        this._micInjections = null;
        this._micSlider()?._sync?.();
        Main.sessionMode.disconnectObject(this);
        Main.panel.statusArea.quickSettings?.menu?.disconnectObject(this);
        this._cardFit?.destroy();
        this._cardFit = null;
        this.equalizer?.destroy();
        this.equalizer = null;
        for (const [item] of this._labelled ?? [])
            unlabelSlider(item);
        this._labelled = [];
        const popup = bmsPopup();
        for (const item of this._items) {
            try {
                popup?.destroy_blur?.(item);
                if (item === this.edit)
                    popup?.destroy_blur?.(item.child);
            } catch (e) {
                // no glass on it
            }
            item.menu?.destroy();
            item.destroy();
        }
        this._items = [];
        this.media = this.brightness = this.headset = this.edit = this.screenshot = this.record = this.keepAwake = this.frost = null;
    }
}

export default class MacControlCenterExtension extends Extension {
    enable() {
        this._injections = new InjectionManager();

        // The menu can be rebuilt after we start, so (re)apply on every open.
        // Glass goes on once the tiles are allocated (their size sets the radius).
        this._injections.overrideMethod(QuickSettingsMenu.prototype, 'open', original => function (...args) {
            floatPanel(this.box);
            installLayout(this);
            arrangeTiles(this);
            const ret = original.call(this, ...args);
            const menu = this;
            global.compositor.get_laters().add(Meta.LaterType.BEFORE_REDRAW, () => {
                recheckTiles();
                glassTiles(menu);
                applyAppearance(menu);
                return GLib.SOURCE_REMOVE;
            });
            return ret;
        });
        floatPanel(panelBox());
        installLayout(qsMenu());

        // Tiles created later (e.g. Bluetooth appearing when an adapter shows up)
        this._injections.overrideMethod(QuickMenuToggle.prototype, '_init', original => function (...args) {
            original.call(this, ...args);
            try {
                setupTile(this);
            } catch (e) {
                logError(e, 'mac-control-center: could not restyle tile');
            }
        });

        for (const tile of existingTiles())
            setupTile(tile);

        this._interface = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
        // macOS: the Control Center looks the same in light and dark mode
        // (white labels on frosted glass), so there is no light variant.
        const syncScheme = () => {
            lightMode = false;
            applyAppearance(qsMenu());
        };
        this._schemeId = this._interface.connect('changed::color-scheme', syncScheme);
        syncScheme();

        this._modules = new Modules(this.getSettings(), this.path);
        try {
            addBarIcon(this.path);
        } catch (e) {
            logError(e, 'mac-control-center: no menu bar icon');
        }
    }

    disable() {
        removeBarIcon();
        this._modules?.destroy();
        this._modules = null;
        this._interface?.disconnect(this._schemeId);
        this._interface = null;
        lightMode = false;
        panelBox()?.remove_style_class_name('mac-cc-light');
        panelBox()?.remove_style_class_name('mac-cc-noglass');
        for (const c of qsMenu()?._overlay?.get_children() ?? []) {
            c.remove_style_class_name?.('mac-cc-cards');
            c.remove_style_class_name?.('mac-cc-light');
        }
        unglassTiles(Main.panel.statusArea.quickSettings?.menu);
        unarrangeTiles(qsMenu());
        removeLayout(qsMenu());
        const box = panelBox();
        if (box) {
            box.remove_style_class_name('mac-cc-panel');
            PANEL_CLASSES.forEach(c => box.add_style_class_name(c));
        }

        this._injections.clear();
        this._injections = null;

        for (const tile of existingTiles())
            teardownTile(tile);
    }
}
