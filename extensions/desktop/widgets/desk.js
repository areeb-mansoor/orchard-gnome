// SPDX-FileCopyrightText: 2026 Orchard contributors
// SPDX-License-Identifier: GPL-3.0-or-later

// The desktop widgets: a layer right above the desktop (and above the window that desktop
// icons draw in), below every other window.
//
// The layer is a group of our own in the shell's window group. Whoever restacks windows
// may put the icons' window above it, so its place is checked after every restack.
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import NM from 'gi://NM';
import Pango from 'gi://Pango';
import Shell from 'gi://Shell';
import St from 'gi://St';

import {InjectionManager} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as AppFavorites from 'resource:///org/gnome/shell/ui/appFavorites.js';
import * as BoxPointer from 'resource:///org/gnome/shell/ui/boxpointer.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import {springTo} from '../spring.js';
import {Agenda} from './agenda.js';
import {WidgetCard} from './card.js';
import {EditMode} from './edit.js';
import {GlassSource} from './glass.js';
import {Grid, RADIUS, sizePx} from './grid.js';
import {KINDS} from './kinds/index.js';
import {destroyLater} from './later.js';
import {Music} from './music.js';
import {Pictures, toSurface} from './pictures.js';
import {DesktopHold, Pointer} from './pointer.js';
import {Store, freeId} from './store.js';
import {hhmm} from './when.js';

const SIZE_NAMES = {small: 'Small', medium: 'Medium', large: 'Large'};

export class DesktopWidgets {
    constructor() {
        this.cards = [];
        this.glass = new GlassSource();
        this.pointer = new Pointer(this);
        this.edit = new EditMode(this);
        this._store = new Store();
        this._hold = new DesktopHold(() => this.startEdit());
        this._injections = new InjectionManager();
    }

    enable() {
        this._enabled = true;
        this._start().catch(e => logError(e, 'orchard: could not start the desktop widgets'));
    }

    async _start() {
        this._interface = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
        this._interface.connectObject(
            'changed::font-name', () => this._restyle(),
            'changed::clock-format', () => this._restyle(),
            'changed::icon-theme', () => {
                this._icons = null;
                this._restyle();
            }, this);
        AppFavorites.getAppFavorites().connectObject('changed', () => this._refreshIfShown(), this);
        this._readStyle();

        this.layer = new St.Widget({name: 'orchard-widgets', reactive: false, layout_manager: new Clutter.FixedLayout()});
        global.window_group.add_child(this.layer);
        this._restack();
        global.display.connectObject(
            'restacked', () => this._restack(),
            'workareas-changed', () => this._layoutSoon(),
            'in-fullscreen-changed', () => this._refreshIfShown(), this);
        global.window_group.connectObject('child-added', (_g, actor) => {
            this._followType(actor);
            this._restack();
        }, this);
        global.window_group.get_children().forEach(actor => this._followType(actor));
        Main.layoutManager.connectObject('monitors-changed', () => this._layoutSoon(), this);
        St.ThemeContext.get_for_stage(global.stage).connectObject('notify::scale-factor', () => this._restyle(), this);
        // At logout nobody switches extensions off. The shell takes its interface down while
        // JavaScript still runs, but the window group goes after that, and glass still in there
        // then crashes the shell. (global's "shutdown" signal is too late: the interface is gone.)
        Main.layoutManager.uiGroup.connectObject('destroy', () => {
            this.edit.finish();
            this.disable();
        }, this);
        // back from the lock screen, or from the overview
        this.layer.connect('notify::mapped', () => this._refreshIfShown());
        Main.sessionMode.connectObject('updated', () => this.edit.stop(true), this);
        Main.overview.connectObject('showing', () => this.edit.stop(true), this);
        this._addToDesktopMenu();

        await Promise.all([this.glass.enable(), this._store.load()]);
        if (!this._enabled)
            return;
        for (const entry of this._store.widgets) {
            if (KINDS.has(entry.kind))
                this._addCard(entry);
        }
        this._layout();
        this._hold.enable();
        this._tick();
    }

    disable() {
        if (!this._enabled)
            return;
        this._enabled = false;
        Main.layoutManager.uiGroup.disconnectObject(this);
        for (const id of [this._tickId, this._layoutId])
            id && GLib.source_remove(id);
        this._tickId = this._layoutId = 0;
        this.pointer.cancel();
        this.edit.stop(true);
        this._hold.disable();
        this._menu?.destroy();
        this._menu = null;
        this._injections.clear();
        this._menuItems?.forEach(item => item.destroy());
        this._store.flush();
        Main.overview.disconnectObject(this);
        Main.sessionMode.disconnectObject(this);
        Main.layoutManager.disconnectObject(this);
        global.display.disconnectObject(this);
        global.window_group.disconnectObject(this);
        global.window_group.get_children().forEach(actor => actor.meta_window?.disconnectObject(this));
        St.ThemeContext.get_for_stage(global.stage).disconnectObject(this);
        this._interface?.disconnectObject(this);
        AppFavorites.getAppFavorites().disconnectObject(this);
        this._interface = null;
        this._target?.destroy();
        this._target = null;
        this.glass.disable();       // before the widgets it is in
        this.layer?.destroy();
        this.layer = null;
        this.cards = [];
        this._network = undefined;
        this._agenda?.destroy();
        this._music?.destroy();
        this._agenda = this._music = this._pictures = this._icons = this._iconTheme = null;
    }

    // what the widgets ask for

    get now() {
        return GLib.DateTime.new_now_local();
    }

    /// Seconds on a clock that is never set back
    get seconds() {
        return GLib.get_monotonic_time() / 1e6;
    }

    /// {name, address} of a network interface, or null while that is not known
    network(name) {
        if (this._network === undefined) {
            this._network = null;
            NM.Client.new_async(null, (_o, result) => {
                try {
                    this._network = NM.Client.new_finish(result);
                } catch (e) {
                    console.debug(`orchard: no NetworkManager: ${e.message}`);
                }
            });
        }
        const device = name && this._network?.get_device_by_iface(name);
        if (!device)
            return null;
        const ssid = device instanceof NM.DeviceWifi ? device.get_active_access_point()?.get_ssid() : null;
        return {name: ssid ? NM.utils_ssid_to_utf8(ssid.get_data()) : undefined,
            address: device.get_ip4_config()?.get_addresses()[0]?.get_address()};
    }

    /// 0 = the week starts on Sunday
    get weekStart() {
        return Shell.util_get_week_start();
    }

    // made when the first widget asks for them
    get agenda() {
        return (this._agenda ??= new Agenda());
    }

    get music() {
        return (this._music ??= new Music());
    }

    picture(uri, side, changed) {
        return (this._pictures ??= new Pictures()).get(uri, Math.round(side), changed);
    }

    openApp(id) {
        const app = Shell.AppSystem.get_default().lookup_app(id);
        app?.activate();
        return !!app;
    }

    /// The apps in the Dock
    favorites() {
        return AppFavorites.getAppFavorites().getFavorites().map(app => app.get_id());
    }

    /// An app's icon as a Cairo surface, or null
    appIcon(id, side) {
        this._icons ??= new Map();
        const key = `${id}|${side}`;
        if (!this._icons.has(key)) {
            let surface = null;
            try {
                const icon = Shell.AppSystem.get_default().lookup_app(id)?.get_icon();
                this._iconTheme ??= new St.IconTheme();
                const found = icon && this._iconTheme.lookup_by_gicon(icon, Math.round(side), St.IconLookupFlags.FORCE_SIZE);
                surface = found ? toSurface(found.load_icon()) : null;
            } catch (e) {
                console.debug(`orchard: icon of ${id}: ${e.message}`);
            }
            this._icons.set(key, surface);
        }
        return this._icons.get(key);
    }

    _readStyle() {
        this.factor = St.ThemeContext.get_for_stage(global.stage).scale_factor;
        this.fontFamily = Pango.FontDescription.from_string(this._interface.get_string('font-name')).get_family() ?? 'sans-serif';
        hhmm.twelve = this._interface.get_string('clock-format') === '12h';
    }

    _restyle() {
        this._readStyle();
        for (const card of this.cards)
            card.rebuild();
        this._layout();
    }

    // time

    // Once a second, right after the second has changed
    _tick() {
        const now = GLib.get_real_time();
        this._tickId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1010 - Math.floor(now / 1000) % 1000, () => {
            this._tick();
            return GLib.SOURCE_REMOVE;
        });
        if (this._shown) {
            for (const card of this.cards)
                card.visible && card.tick(Math.floor(now / 1e6));
        }
    }

    /// Nothing is updated on the lock screen, in the overview or behind a full-screen window
    get _shown() {
        return this.layer?.mapped && (this.editing || !Main.layoutManager.primaryMonitor?.inFullscreen);
    }

    _refreshIfShown() {
        if (this._shown)
            this.cards.forEach(card => card.refresh());
    }

    // place

    // The icons' window is marked as a desktop window only after it is on the screen, and no
    // restack has to follow
    _followType(actor) {
        actor.meta_window?.connectObject('notify::window-type', () => this._restack(), this);
    }

    _restack() {
        const group = global.window_group;
        if (this.layer?.get_parent() !== group)
            return;
        const children = group.get_children();
        const below = children.filter(c => c === Main.layoutManager._backgroundGroup ||
            c.meta_window?.window_type === Meta.WindowType.DESKTOP).at(-1);
        if (below && children.indexOf(this.layer) !== children.indexOf(below) + 1)
            group.set_child_above_sibling(this.layer, below);
    }

    _layoutSoon() {
        this._layoutId ||= GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._layoutId = 0;
            this.edit.stop(true);
            this._layout();
            return GLib.SOURCE_REMOVE;
        });
    }

    get grid() {
        const monitor = Main.layoutManager.primaryMonitor;
        const area = Main.layoutManager.getWorkAreaForMonitor(monitor.index), f = this.factor;
        // the space is the same whether or not the Dock hides itself
        const bottom = Math.min(area.y + area.height, monitor.y + monitor.height - DOCK * f);
        return new Grid({x: area.x / f, y: area.y / f, width: area.width / f, height: (bottom - area.y) / f});
    }

    _layout() {
        if (!Main.layoutManager.primaryMonitor)
            return;
        const places = this.grid.arrange(this.cards.map(card => card.entry));
        for (const card of this.cards) {
            card.spot = places.get(card.entry);
            card.visible = !!card.spot;
            if (card.spot)
                card.set_position(...this.position(card.spot));
        }
    }

    position(spot) {
        return this.grid.xy(...spot).map(v => Math.round(v * this.factor));
    }

    _taken(except = null) {
        return this.grid.taken(this.cards.filter(c => c.spot && c !== except)
            .map(c => ({col: c.spot[0], row: c.spot[1], size: c.entry.size})));
    }

    _settle(card, spot) {
        card.spot = spot;
        [card.entry.col, card.entry.row] = spot;
        const [x, y] = this.position(spot);
        springTo(card, {x, y}, {duration: 0.35, bounce: 0.15});
        this._store.save();
    }

    // changes

    _addCard(entry) {
        const card = new WidgetCard(this, entry);
        this.layer.add_child(card);
        this.cards.push(card);
        card.setEditing(this.editing);
        return card;
    }

    _create(kind, size) {
        const entry = {id: freeId(kind.id, this._store.widgets), kind: kind.id, size, col: 0, row: 0, options: {}};
        const other = this._store.widgets.findLast(w => w.kind === kind.id)?.options ?? {};
        for (const key of kind.shared ?? []) {
            if (key in other)
                entry.options[key] = other[key];
        }
        this._store.widgets.push(entry);
        return this._addCard(entry);
    }

    hasRoomFor(size) {
        return !!this.grid.firstFree(size, this._taken());
    }

    /// Puts a new widget in the first free place; null when the desktop is full
    add(kind, size) {
        const spot = this.grid.firstFree(size, this._taken());
        if (!spot)
            return null;
        const card = this._create(kind, size);
        card.set_position(...this.position(spot));
        this._settle(card, spot);
        card.set({scale_x: 0.6, scale_y: 0.6, opacity: 0});
        springTo(card, {scale_x: 1, scale_y: 1, opacity: 255}, {duration: 0.4, bounce: 0.15});
        return card;
    }

    /// A new widget that hangs on the pointer until the button is let go
    addDragging(kind, size, x, y) {
        const spot = this.grid.firstFree(size, this._taken());
        if (!spot)
            return false;
        const card = this._create(kind, size), [w, h] = sizePx(size);
        card.set_position(Math.round(x - w * this.factor / 2), Math.round(y - h * this.factor / 2));
        card.spot = spot;
        [card.entry.col, card.entry.row] = spot;
        card.fresh = true;
        this.pointer.begin(card, x, y, true);
        return true;
    }

    remove(card) {
        this.cards = this.cards.filter(c => c !== card);
        this._store.widgets = this._store.widgets.filter(w => w !== card.entry);
        this._store.save();
        this.pointer.cancel();
        this.edit.removed(card);
        card.reactive = false;
        springTo(card, {scale_x: 0.6, scale_y: 0.6, opacity: 0}, {duration: 0.25});
        // not from an animation's end: without animations that is still inside the click
        destroyLater(card, 320, () => this.glass.release(card));
    }

    canResize(card, size) {
        return !!card.spot && !!this.grid.freeNear(...card.spot, size, this._taken(card));
    }

    resize(card, size) {
        const spot = this.grid.freeNear(...card.spot, size, this._taken(card));
        if (!spot || size === card.entry.size)
            return;
        card.entry.size = size;
        card.rebuild();
        card.setEditing(this.editing);
        this._settle(card, spot);
    }

    setOption(card, key, value) {
        card.entry.options = {...card.entry.options, [key]: value};
        card.rebuild();
        this._store.save();
    }

    clicked(card, x, y) {
        if (this.editing)
            this.edit.openSettings(card);
        else if (!card.click(x, y))
            card.kind.opens.some(id => this.openApp(id));
    }

    // dragging

    dragBegin(card) {
        card.remove_all_transitions();
        card.rotation_angle_z = 0;
        this.layer.set_child_above_sibling(card, null);
        this._target = new St.Widget({style_class: 'orchard-widget-target', reactive: false, opacity: 0,
            style: `border-radius: ${Math.round(RADIUS * this.factor)}px;`});
        this._target.set_size(card.width, card.height);
        this.layer.insert_child_below(this._target, card);
        this._target.ease({opacity: 255, duration: 120});
        springTo(card, {scale_x: 1.04, scale_y: 1.04}, {duration: 0.25});
        this.dragMove(card);
    }

    dragMove(card) {
        const f = this.factor, {size} = card.entry;
        const near = this.grid.nearest(card.x / f, card.y / f, size);
        card.dropSpot = this.grid.freeNear(...near, size, this._taken(card)) ?? card.spot;
        this._target.set_position(...this.position(card.dropSpot));
    }

    dragEnd(card) {
        this._dropTarget();
        springTo(card, {scale_x: 1, scale_y: 1}, {duration: 0.3, bounce: 0.15});
        this._settle(card, card.dropSpot);
        card.setEditing(this.editing);
        if (card.fresh && this.editing) {
            // the panel goes beside the place it lands on, not where it was let go
            card.fresh = false;
            this.edit.added(card);
        }
    }

    dragCancel(card) {
        card.dropSpot = card.spot;
        this.dragEnd(card);
    }

    _dropTarget() {
        const target = this._target;
        this._target = null;
        if (!target)
            return;
        target.ease({opacity: 0, duration: 120});
        destroyLater(target, 160);
    }

    // editing and menus

    get editing() {
        return this.edit.active;
    }

    startEdit(gallery = false) {
        if (Main.sessionMode.currentMode !== 'user' && Main.sessionMode.parentMode !== 'user')
            return;
        this.edit.start(gallery);
    }

    openMenu(card, x, y) {
        this._menu?.destroy();
        const menu = this._menu = new PopupMenu.PopupMenu(Main.layoutManager.dummyCursor, 0, St.Side.TOP);
        menu.actor.add_style_class_name('background-menu');
        Main.layoutManager.uiGroup.add_child(menu.actor);
        menu.actor.hide();
        for (const size of ['small', 'medium', 'large'].filter(s => card.kind.sizes.includes(s))) {
            const item = menu.addAction(SIZE_NAMES[size], () => this.resize(card, size));
            const current = size === card.entry.size;
            item.setOrnament(current ? PopupMenu.Ornament.CHECK : PopupMenu.Ornament.NONE);
            item.setSensitive(current || this.canResize(card, size));
        }
        menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        if (card.kind.options.length) {
            menu.addAction(`Edit “${card.kind.title}”`, () => {
                this.startEdit();
                this.edit.openSettings(card);
            });
        }
        if (!this.editing)
            menu.addAction('Edit Widgets…', () => this.startEdit(true));
        menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        menu.addAction('Remove Widget', () => this.remove(card));

        const manager = new PopupMenu.PopupMenuManager(this.layer);
        manager.addMenu(menu);
        menu.connect('destroy', () => {
            if (this._menu === menu)
                this._menu = null;
        });
        Main.layoutManager.setDummyCursorGeometry(x, y, 0, 0);
        menu.open(BoxPointer.PopupAnimation.FULL);
    }

    // The shell's own desktop menu, on systems without desktop icons (those have a menu of
    // their own, in a program we cannot add to)
    _addToDesktopMenu() {
        this._menuItems = new Set();
        const add = actor => {
            const menu = actor?._backgroundMenu;
            if (!menu)
                return;
            const item = new PopupMenu.PopupMenuItem('Edit Widgets…');
            item.connect('activate', () => this.startEdit(true));
            item.connect('destroy', () => this._menuItems.delete(item));
            menu.addMenuItem(item, 0);
            this._menuItems.add(item);
        };
        const layout = Main.layoutManager;
        this._injections.overrideMethod(layout, '_addBackgroundMenu', original => function (manager) {
            original.call(this, manager);
            add(manager.backgroundActor);
        });
        layout._bgManagers?.forEach(manager => add(manager.backgroundActor));
    }
}

const DOCK = 88;            // the Dock and the space around it
