// SPDX-FileCopyrightText: 2026 Orchard contributors
// SPDX-License-Identifier: GPL-3.0-or-later

// macOS 27 Apps launcher, bound to Super+A and to the Dock's launcher icon.
// Reference: Apple's own screenshot of macOS 27 (backup/reference/
// apple-apps-launcher-default.png, 1470pt-wide screen; 1pt = 1px here):
//   ONE panel 843 x 577, radius 26, top edge at 19.9% of the screen height
//   search row 56 high inside it: glyph, "Applications" 26px light, "..." right
//   hairline, category tabs 26 high in a 48 row, hairline
//   Suggestions row, hairline, bold section header, then the grid
//   7 columns 115 apart, rows 102 apart, icons 60, labels 13px
// Glass = plain frosted (pipeline_gg_frost), light or dark with the appearance.
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Pango from 'gi://Pango';
import Shell from 'gi://Shell';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as AppFavorites from 'resource:///org/gnome/shell/ui/appFavorites.js';
import {PanelShadow} from './shadow.js';

const COLUMNS = 7;
const ICON = 60;
const CELL_W = 115;
const CELL_H = 102;
const PAD = 19;
const PANEL_W = COLUMNS * CELL_W + 2 * PAD;   // 843
const PANEL_H = 577;
const RADIUS = 26;
const TOP = 0.199;          // panel top / screen height
const PIPELINE = 'pipeline_gg_frost';
const FALLBACK_PIPELINE = 'pipeline_default';

// Pill label -> freedesktop main categories
const CATEGORIES = [
    ['Development', ['Development']],
    ['Education', ['Education', 'Science']],
    ['Games', ['Game']],
    ['Graphics', ['Graphics']],
    ['Internet', ['Network', 'WebBrowser', 'Email']],
    ['Multimedia', ['AudioVideo', 'Audio', 'Video']],
    ['Office', ['Office']],
    ['System', ['System', 'Settings']],
    ['Utilities', ['Utility', 'Accessories']],
];

function bmsPopup() {
    return Main.extensionManager.lookup('blur-my-shell@orchard-gnome')?.stateObj?._popup ?? null;
}

export class Launcher {
    constructor(path) {
        this.path = path;
    }

    enable() {
        this._appSystem = Shell.AppSystem.get_default();
        this._cells = new Map();
        this._category = null;      // no tab selected = every app
        this._open = false;
        this._glass = new Set();
        this._installedId = this._appSystem.connect('installed-changed', () => this._dropCells());
        Main.wm.setCustomKeybindingHandler('toggle-application-view',
            Shell.ActionMode.NORMAL | Shell.ActionMode.OVERVIEW, () => this.toggle());
        this._overviewId = Main.overview.connect('showing', () => this.close());
        // The Dock's launcher icon asks the overview for its app grid; send it here
        this._showApps = Main.overview.showApps;
        Main.overview.showApps = () => this.toggle();
    }

    disable() {
        this.close(true);
        Main.overview.disconnect(this._overviewId);
        if (this._showApps)
            Main.overview.showApps = this._showApps;
        this._showApps = null;
        this._appSystem.disconnect(this._installedId);
        const controls = Main.overview._overview?._controls;
        if (controls)
            Main.wm.setCustomKeybindingHandler('toggle-application-view',
                Shell.ActionMode.NORMAL | Shell.ActionMode.OVERVIEW, controls._toggleAppsPage.bind(controls));
        this._dropCells();
        this._shadow?.destroy();
        this._shadow = null;
        this._root?.destroy();
        this._root = null;
    }

    toggle() {
        if (this._open)
            this.close();
        else
            this.open();
    }

    // ---------------------------------------------------------------- build
    _build() {
        if (this._root)
            return;
        this._root = new St.Widget({name: 'macLauncher', style_class: 'mgl-root', reactive: true, visible: false});
        // A click or touch anywhere outside the panel closes the launcher. The
        // root holds the modal grab, so presses on other monitors arrive here
        // too. (Clutter.Event.get_source() is null for button events in
        // mutter 18; the stage knows which actor the event is for.)
        this._root.connect('captured-event', (_a, ev) => {
            const type = ev.type();
            if (type !== Clutter.EventType.BUTTON_PRESS && type !== Clutter.EventType.TOUCH_BEGIN)
                return Clutter.EVENT_PROPAGATE;
            const target = global.stage.get_event_actor(ev);
            if (target && this._panel?.contains(target))
                return Clutter.EVENT_PROPAGATE;
            this.close();
            return Clutter.EVENT_STOP;      // not passed on to whatever is underneath
        });

        // One panel: search row, tabs, grid
        this._panel = new St.BoxLayout({style_class: 'mgl-panel', orientation: Clutter.Orientation.VERTICAL,
            width: PANEL_W, height: PANEL_H, reactive: true});

        this._search = new St.BoxLayout({style_class: 'mgl-search', x_expand: true});
        // symbolic, so it takes the text colour of the current appearance
        this._glyph = new St.Icon({style_class: 'mgl-search-glyph', y_align: Clutter.ActorAlign.CENTER,
            gicon: Gio.icon_new_for_string(`${this.path}/apps-symbolic.svg`)});
        this._search.add_child(this._glyph);
        this._entry = new St.Entry({style_class: 'mgl-search-entry', hint_text: 'Applications', can_focus: true,
            x_expand: true, y_align: Clutter.ActorAlign.CENTER});
        this._entry.clutter_text.connect('text-changed', () => this._refresh());
        this._entry.clutter_text.connect('key-press-event', (_a, ev) => this._onKey(ev));
        this._search.add_child(this._entry);
        // "..." opens the Apps page of Settings
        const more = new St.Button({style_class: 'mgl-more', label: '•••', can_focus: true,
            y_align: Clutter.ActorAlign.CENTER, accessible_name: 'App settings'});
        more.connect('clicked', () => {
            this.close();
            try {
                Gio.Subprocess.new(['gnome-control-center', 'applications'], Gio.SubprocessFlags.NONE);
            } catch (e) {
                logError(e, 'golden-gate: could not open Settings');
            }
        });
        this._search.add_child(more);
        this._panel.add_child(this._search);
        this._panel.add_child(new St.Widget({style_class: 'mgl-hairline', x_expand: true}));

        // Category tabs: they share the row when few, scroll sideways when many
        this._pills = new St.BoxLayout({style_class: 'mgl-pills', x_expand: true});
        this._pillScroll = new St.ScrollView({style_class: 'mgl-pill-scroll', x_expand: true,
            hscrollbar_policy: St.PolicyType.EXTERNAL, vscrollbar_policy: St.PolicyType.NEVER});
        this._pillScroll.child = this._pills;
        this._panel.add_child(this._pillScroll);
        this._panel.add_child(new St.Widget({style_class: 'mgl-hairline', x_expand: true}));

        this._scroll = new St.ScrollView({style_class: 'mgl-scroll', x_expand: true, y_expand: true,
            hscrollbar_policy: St.PolicyType.NEVER, vscrollbar_policy: St.PolicyType.EXTERNAL,
            overlay_scrollbars: true});
        this._grid = new St.BoxLayout({style_class: 'mgl-grid', orientation: Clutter.Orientation.VERTICAL, x_expand: true});
        this._scroll.child = this._grid;
        this._panel.add_child(this._scroll);

        this._root.add_child(this._panel);
        // The drop shadow a Mac's launcher casts. Above the panel in
        // the stack and painted outside it only: the glass never blurs it.
        this._shadow = new PanelShadow(RADIUS);
        this._root.add_child(this._shadow.actor);
        Main.layoutManager.addTopChrome(this._root);
    }

    _layout() {
        const m = Main.layoutManager.primaryMonitor;
        this._root.set_position(m.x, m.y);
        this._root.set_size(m.width, m.height);
        const x = Math.round((m.width - PANEL_W) / 2), y = Math.round(m.height * TOP);
        this._panel.set_position(x, y);
        this._shadow?.place(x, y, PANEL_W, PANEL_H);
        this._shadow?.setAppearance(new Gio.Settings({schema_id: 'org.gnome.desktop.interface'}).get_string('color-scheme') === 'prefer-dark');
    }

    // ---------------------------------------------------------------- data
    _apps() {
        const seen = new Set();
        const apps = [];
        for (const info of this._appSystem.get_installed()) {
            if (!info.should_show())
                continue;
            const app = this._appSystem.lookup_app(info.get_id());
            if (!app || seen.has(app.get_id()))
                continue;
            seen.add(app.get_id());
            apps.push(app);
        }
        return apps.sort((a, b) => a.get_name().localeCompare(b.get_name()));
    }

    _favorites() {
        return AppFavorites.getAppFavorites().getFavorites().filter(a => a.get_app_info()?.should_show?.() ?? true);
    }

    _inCategory(app, cats) {
        const list = (app.get_app_info()?.get_categories() ?? '').split(';');
        return cats.some(c => list.includes(c));
    }

    _matches(app, q) {
        const info = app.get_app_info();
        const hay = [app.get_name(), info?.get_generic_name?.() ?? '', ...(info?.get_keywords?.() ?? []),
            app.get_id(), info?.get_executable?.() ?? ''].join(' ').toLowerCase();
        return q.split(/\s+/).every(w => hay.includes(w));
    }

    // ---------------------------------------------------------------- views
    _cell(app, section = '') {
        // A tile can only sit in one place, so the Suggestions row gets its own
        const key = `${section}:${app.get_id()}`;
        let cell = this._cells.get(key);
        if (cell)
            return cell;
        cell = new St.Button({style_class: 'mgl-cell', width: CELL_W, height: CELL_H, can_focus: false, reactive: true});
        const box = new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL, x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.CENTER});
        const icon = app.create_icon_texture(ICON);
        icon.x_align = Clutter.ActorAlign.CENTER;
        box.add_child(icon);
        const label = new St.Label({style_class: 'mgl-cell-label', text: app.get_name(), x_align: Clutter.ActorAlign.CENTER});
        label.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        box.add_child(label);
        cell.set_child(box);
        cell._app = app;
        cell.connect('clicked', () => this._launch(app));
        cell.connect('notify::hover', () => { if (cell.hover) this._select(this._order.indexOf(cell), false); });
        this._cells.set(key, cell);
        return cell;
    }

    _dropCells() {
        for (const cell of this._cells.values()) {
            cell.get_parent()?.remove_child(cell);
            cell.destroy();
        }
        this._cells.clear();
    }

    _buildPills(apps) {
        this._pills.destroy_all_children();
        const names = CATEGORIES.filter(([, c]) => apps.some(a => this._inCategory(a, c))).map(([n]) => n);
        if (!names.includes(this._category))
            this._category = null;
        for (const name of names) {
            const pill = new St.Button({style_class: 'mgl-pill', label: name, can_focus: false, x_expand: true});
            if (name === this._category)
                pill.add_style_pseudo_class('checked');
            pill.connect('clicked', () => {
                // a second click on the selected tab goes back to every app
                this._category = this._category === name ? null : name;
                for (const p of this._pills.get_children())
                    p[p === pill && this._category ? 'add_style_pseudo_class' : 'remove_style_pseudo_class']('checked');
                this._refresh();
            });
            this._pills.add_child(pill);
        }
    }

    _row(cells) {
        const row = new St.BoxLayout({style_class: 'mgl-row'});
        for (const c of cells) {
            c.get_parent()?.remove_child(c);
            row.add_child(c);
        }
        return row;
    }

    _refresh() {
        if (!this._grid)
            return;
        for (const row of this._grid.get_children()) {
            for (const c of row.get_children?.() ?? [])
                if (c._app) row.remove_child(c);
            row.destroy();
        }
        const all = this._allApps ?? [];
        const q = this._entry.get_text().trim().toLowerCase();
        // [header, apps, kind]; the first row with no search is Suggestions (the Dock's apps)
        let sections;
        if (q) {
            sections = [['', all.filter(a => this._matches(a, q)), '']];
        } else {
            const cats = CATEGORIES.find(([n]) => n === this._category)?.[1];
            sections = [
                ['', this._favorites().slice(0, COLUMNS), 'suggested'],
                [this._category ?? 'All Apps', cats ? all.filter(a => this._inCategory(a, cats)) : all, ''],
            ];
        }
        this._order = [];
        sections.forEach(([header, apps, kind], i) => {
            if (!apps.length)
                return;
            if (i > 0 && sections[i - 1][1].length)
                this._grid.add_child(new St.Widget({style_class: 'mgl-hairline mgl-hairline-grid', x_expand: true}));
            if (header)
                this._grid.add_child(new St.Label({style_class: 'mgl-section', text: header}));
            const cells = apps.map(a => this._cell(a, kind));
            for (let r = 0; r < cells.length; r += COLUMNS)
                this._grid.add_child(this._row(cells.slice(r, r + COLUMNS)));
            this._order.push(...cells);
        });
        if (!this._order.length)
            this._grid.add_child(new St.Label({style_class: 'mgl-empty', text: 'No Results', x_align: Clutter.ActorAlign.CENTER}));
        this._scroll.vadjustment.value = 0;
        this._select(q && this._order.length ? 0 : -1, false);
    }

    _select(i, scroll = true) {
        this._order?.forEach((c, j) => c[j === i ? 'add_style_pseudo_class' : 'remove_style_pseudo_class']('selected'));
        this._selected = i;
        const cell = this._order?.[i];
        if (scroll && cell) {
            const adj = this._scroll.vadjustment;
            const [, y] = cell.get_parent().get_position();
            if (y < adj.value)
                adj.value = y;
            else if (y + CELL_H > adj.value + adj.page_size)
                adj.value = y + CELL_H - adj.page_size;
        }
    }

    _onKey(ev) {
        const key = ev.get_key_symbol();
        const n = this._order?.length ?? 0;
        const move = d => {
            const cur = this._selected < 0 ? 0 : this._selected + d;
            this._select(Math.max(0, Math.min(n - 1, cur)));
            return Clutter.EVENT_STOP;
        };
        switch (key) {
        case Clutter.KEY_Escape:
            if (this._entry.get_text())
                this._entry.set_text('');
            else
                this.close();
            return Clutter.EVENT_STOP;
        case Clutter.KEY_Return:
        case Clutter.KEY_KP_Enter: {
            const cell = this._order?.[Math.max(0, this._selected)];
            if (cell)
                this._launch(cell._app);
            return Clutter.EVENT_STOP;
        }
        case Clutter.KEY_Right: return this._entry.get_text() && this._selected < 0 ? Clutter.EVENT_PROPAGATE : move(1);
        case Clutter.KEY_Left: return this._entry.get_text() && this._selected < 0 ? Clutter.EVENT_PROPAGATE : move(-1);
        case Clutter.KEY_Down: return move(this._selected < 0 ? 0 : COLUMNS);
        case Clutter.KEY_Up: return move(-COLUMNS);
        }
        return Clutter.EVENT_PROPAGATE;
    }

    _launch(app) {
        this.close();
        app.activate();
    }

    // ---------------------------------------------------------------- glass
    _addGlass() {
        const popup = bmsPopup();
        if (!popup?.blur_actor || !popup.surfaces)
            return;
        const pipelines = Main.extensionManager.lookup('blur-my-shell@orchard-gnome')?.stateObj?._settings?.PIPELINES ?? {};
        const id = pipelines[PIPELINE] ? PIPELINE : FALLBACK_PIPELINE;
        for (const [target, radius] of [[this._panel, RADIUS]]) {
            try {
                if (!popup.surfaces.has(target))
                    popup.blur_actor(target, this._root);
                const surface = popup.surfaces.get(target);
                if (!surface)
                    continue;
                surface.get_corner_radius = () => radius;
                surface.uses_full_actor_geometry = () => true;
                if (pipelines[id] && surface.pipeline?.change_pipeline_to && surface._macPipelineId !== id) {
                    surface._macPipelineId = id;
                    surface.update_pipeline = () => surface.pipeline.change_pipeline_to(id);
                    surface.update_pipeline();
                    surface.update_settings();
                    surface.queue_update?.();
                }
                this._glass.add(target);
            } catch (e) {
                logError(e, 'mac-launcher: could not add glass');
            }
        }
    }

    _dropGlass() {
        const popup = bmsPopup();
        for (const t of this._glass) {
            try {
                popup?.destroy_blur(t);
            } catch (e) {
                logError(e, 'mac-launcher: could not remove glass');
            }
        }
        this._glass.clear();
    }

    // ---------------------------------------------------------------- open/close
    open() {
        if (this._open)
            return;
        if (Main.overview.visible)
            Main.overview.hide();
        this._build();
        this._layout();
        this._allApps = this._apps();
        this._buildPills(this._allApps);
        this._entry.set_text('');
        this._refresh();

        this._grab = Main.pushModal(this._root, {actionMode: Shell.ActionMode.POPUP});
        this._open = true;
        this._root.show();
        this._addGlass();
        global.stage.set_key_focus(this._entry.clutter_text);
        // St's text caret does not blink on its own
        const text = this._entry.clutter_text;
        text.cursor_visible = true;
        this._blinkId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 530, () => {
            text.cursor_visible = !text.cursor_visible;
            return GLib.SOURCE_CONTINUE;
        });

        // A quick fade; nothing grows or slides
        this._root.remove_all_transitions();
        this._root.opacity = 0;
        this._root.ease({opacity: 255, duration: 140, mode: Clutter.AnimationMode.EASE_OUT_QUAD});
    }

    close(immediate = false) {
        if (!this._open)
            return;
        this._open = false;
        if (this._blinkId)
            GLib.source_remove(this._blinkId);
        this._blinkId = 0;
        if (this._grab) {
            Main.popModal(this._grab);
            this._grab = null;
        }
        const finish = () => {
            if (this._open)
                return;
            this._dropGlass();
            this._root?.hide();
        };
        if (immediate || !this._root) {
            finish();
            return;
        }
        this._root.ease({opacity: 0, duration: 150, mode: Clutter.AnimationMode.EASE_IN_QUAD, onStopped: finish});
    }
}
