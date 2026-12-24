// SPDX-FileCopyrightText: 2026 Orchard contributors
// SPDX-FileCopyrightText: GNOME Shell contributors
// SPDX-License-Identifier: GPL-3.0-or-later
//
// MacUnlockLayout is adapted from UnlockDialogLayout in GNOME Shell (js/ui/unlockDialog.js),
// which is GPL-2.0-or-later.

// macOS-style lock and login screen.
//
// Lock screen (UnlockDialog) and login screen (LoginDialog) both get:
// date + large clock at the top, sharp wallpaper, and the avatar / password
// field pinned to the bottom center. Everything is done by patching
// methods on the shell's own classes, so disabling the extension restores
// stock behaviour.

import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import GnomeDesktop from 'gi://GnomeDesktop';
import St from 'gi://St';

import {Extension, InjectionManager} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as Layout from 'resource:///org/gnome/shell/ui/layout.js';
import {UnlockDialog} from 'resource:///org/gnome/shell/ui/unlockDialog.js';
import {LoginDialog} from 'resource:///org/gnome/shell/gdm/loginDialog.js';
import {AuthPrompt, AuthPromptStatus} from 'resource:///org/gnome/shell/gdm/authPrompt.js';

// Fractions of the primary monitor height, measured from macOS lock screens
const CLOCK_TOP = 0.085;
const TIME_SIZE = 0.14;
const DATE_SIZE = 0.026;
const NOTIFICATIONS_TOP = 0.3;
const PROMPT_BOTTOM = 0.035;

// the group at the bottom right got a new name in GNOME 51
const bottomButtons = dialog => dialog._menuButtons ?? dialog._bottomButtonGroup;

const MacClock = GObject.registerClass(
class MacClock extends St.BoxLayout {
    _init() {
        super._init({
            style_class: 'mac-lock-clock',
            orientation: Clutter.Orientation.VERTICAL,
            x_align: Clutter.ActorAlign.CENTER,
            y_align: Clutter.ActorAlign.START,
            x_expand: true,
            y_expand: true,
        });

        this._date = new St.Label({
            style_class: 'mac-lock-clock-date',
            x_align: Clutter.ActorAlign.CENTER,
        });
        this._time = new St.Label({
            style_class: 'mac-lock-clock-time',
            x_align: Clutter.ActorAlign.CENTER,
        });
        this.add_child(this._date);
        this.add_child(this._time);

        this._wallClock = new GnomeDesktop.WallClock({time_only: true});
        this._wallClock.connect('notify::clock', () => this._update());
        this._update();

        this.connect('destroy', () => {
            this._wallClock.run_dispose();
            this._wallClock = null;
        });
    }

    _update() {
        // macOS shows the bare time, without AM/PM
        this._time.text = this._wallClock.clock.trim().replace(/\s*[AaPp]\.?[Mm]\.?$/, '');
        this._date.text = GLib.DateTime.new_now_local().format('%a %-d %b');
    }

    fitTo(height) {
        this.translation_y = Math.round(height * CLOCK_TOP);
        this._time.style = `font-size: ${Math.round(height * TIME_SIZE)}px;`;
        this._date.style = `font-size: ${Math.round(height * DATE_SIZE)}px;`;
    }
});

// Replaces UnlockDialogLayout: prompt at the bottom, notifications under the clock
const MacUnlockLayout = GObject.registerClass(
class MacUnlockLayout extends Clutter.LayoutManager {
    _init(stack, promptBox, notifications, menuButtons, indicator) {
        super._init();

        this._stack = stack;
        this._promptBox = promptBox;
        this._notifications = notifications;
        this._menuButtons = menuButtons;
        this._indicator = indicator;        // GNOME 51: other ways to sign in, bottom left
    }

    vfunc_get_preferred_width(container, forHeight) {
        return this._stack.get_preferred_width(forHeight);
    }

    vfunc_get_preferred_height(container, forWidth) {
        return this._stack.get_preferred_height(forWidth);
    }

    vfunc_allocate(container, box) {
        const [width, height] = box.get_size();

        // Size from the prompt alone: the stack also holds the stock clock,
        // which is hidden but would otherwise widen the prompt to its size.
        const [, , stackWidth, stackHeight] = this._promptBox.get_preferred_size();
        const [, , notificationsWidth, notificationsHeight] =
            this._notifications.get_preferred_size();

        // The prompt keeps its own (narrow) width; notifications get theirs
        const actorBox = new Clutter.ActorBox();

        const stackX1 = Math.floor((width - stackWidth) / 2);
        const stackY = Math.max(0, height - stackHeight - Math.round(height * PROMPT_BOTTOM));
        actorBox.x1 = stackX1;
        actorBox.y1 = stackY;
        actorBox.x2 = stackX1 + stackWidth;
        actorBox.y2 = stackY + stackHeight;
        this._stack.allocate(actorBox);

        const notificationsX1 = Math.floor((width - notificationsWidth) / 2);
        const notificationsY = Math.round(height * NOTIFICATIONS_TOP);
        actorBox.x1 = notificationsX1;
        actorBox.y1 = notificationsY;
        actorBox.x2 = notificationsX1 + notificationsWidth;
        actorBox.y2 = notificationsY +
            Math.max(0, Math.min(notificationsHeight, stackY - notificationsY));
        this._notifications.allocate(actorBox);

        if (this._menuButtons.visible) {
            const [, , natWidth, natHeight] = this._menuButtons.get_preferred_size();

            if (this._menuButtons.get_text_direction() === Clutter.TextDirection.RTL)
                actorBox.x1 = box.x1 + natWidth;
            else
                actorBox.x1 = box.x2 - natWidth;

            actorBox.y1 = box.y2 - natHeight;
            actorBox.x2 = actorBox.x1 + natWidth;
            actorBox.y2 = actorBox.y1 + natHeight;
            this._menuButtons.allocate(actorBox);
        }

        if (this._indicator?.visible) {
            const [, , natWidth, natHeight] = this._indicator.get_preferred_size();
            const rtl = this._indicator.get_text_direction() === Clutter.TextDirection.RTL;
            actorBox.x1 = rtl ? box.x2 - natWidth : box.x1;
            actorBox.y1 = box.y2 - natHeight;
            actorBox.x2 = actorBox.x1 + natWidth;
            actorBox.y2 = box.y2;
            this._indicator.allocate(actorBox);
        }
    }
});

// GNOME Shell's text entries never blink their caret; macOS's do (and stay
// solid while typing). Toggle ClutterText:cursor-visible on a timer.
const BLINK_MS = 530;
const blinkingEntries = new Set();
const TEXT_NUDGE_Y = 2;   // exact centre is 1px, but by eye 2px looks centred

function addCaretBlink(entry) {
    if (!entry || entry._macBlink)
        return;

    const text = entry.clutter_text;
    let timeoutId = 0;
    // The typed dots and the caret are drawn by clutter_text, the
    // "Enter Password" placeholder by a separate hint label. The CSS padding
    // centres the placeholder; the dots and caret sat 1px higher than it
    // (dots rows 944-954, caret 943-955, placeholder capitals 946-954 in a
    // 935-966 capsule). 1px down puts all three on the same centre.
    text.translation_y = TEXT_NUDGE_Y;

    const stop = visible => {
        if (timeoutId) {
            GLib.source_remove(timeoutId);
            timeoutId = 0;
        }
        text.cursor_visible = visible;
    };
    const start = () => {
        stop(true);
        timeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, BLINK_MS, () => {
            text.cursor_visible = !text.cursor_visible;
            return GLib.SOURCE_CONTINUE;
        });
    };

    text.connectObject(
        'key-focus-in', start,
        'key-focus-out', () => stop(false),
        // Solid caret while typing, blinking resumes after a pause
        'text-changed', () => timeoutId && start(),
        entry);
    entry.connect('destroy', () => {
        stop(false);
        blinkingEntries.delete(entry);
    });

    entry._macBlink = {stop};
    blinkingEntries.add(entry);
    if (text.has_key_focus())
        start();
}

function removeCaretBlinks() {
    for (const entry of blinkingEntries) {
        entry._macBlink.stop(entry.clutter_text.has_key_focus());
        entry.clutter_text.translation_y = 0;
        entry.clutter_text.disconnectObject(entry);
        delete entry._macBlink;
    }
    blinkingEntries.clear();
}

function blinkAuthPrompt(authPrompt) {
    addCaretBlink(authPrompt?._passwordEntry);
    addCaretBlink(authPrompt?._textEntry);
}

function addClockOverlay(dialog) {
    const overlay = new St.Widget({
        style_class: 'mac-lock-overlay',
        layout_manager: new Clutter.BinLayout(),
    });
    overlay.add_constraint(new Layout.MonitorConstraint({primary: true}));

    const clock = new MacClock();
    overlay.add_child(clock);
    overlay.connect('notify::height', () => clock.fitTo(overlay.height));

    dialog.get_parent().insert_child_above(overlay, dialog);
    dialog.bind_property('visible', overlay, 'visible', GObject.BindingFlags.SYNC_CREATE);
    dialog.bind_property('opacity', overlay, 'opacity', GObject.BindingFlags.SYNC_CREATE);
    dialog.connectObject('destroy', () => overlay.destroy(), overlay);

    return overlay;
}

function focusPromptEntry(dialog) {
    GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
        const entry = dialog._authPrompt?._entry;
        if (dialog._macLock && entry?.is_mapped())
            entry.grab_key_focus();
        return GLib.SOURCE_REMOVE;
    });
}

// macOS: a round "?" beside the password field. A Mac shows the password hint
// there; here it says whose password is wanted. It sits in the spinner's slot
// to the right of the field, so the field stays centred.
function addHelpButton(dialog) {
    const prompt = dialog._authPrompt;
    const well = prompt?._defaultButtonWell;
    if (!well || prompt._macHelp)
        return;
    // its own label, centred in the circle (a button's built-in label is
    // laid out from the top-left of the padding box)
    const button = new St.Button({style_class: 'mac-lock-help', can_focus: true,
        accessible_name: 'Password help',
        x_align: Clutter.ActorAlign.CENTER, y_align: Clutter.ActorAlign.CENTER,
        child: new St.Label({text: '?', style_class: 'mac-lock-help-label',
            x_align: Clutter.ActorAlign.CENTER, y_align: Clutter.ActorAlign.CENTER})});
    button.connect('clicked', () => {
        const name = GLib.get_real_name() || GLib.get_user_name();
        prompt.setMessage(`Enter the password for ${name}`, 1 /* GdmUtil.MessageType.HINT */);
        prompt._entry?.grab_key_focus();
    });
    well.add_child(button);
    // the spinner uses the same slot while the password is being checked
    const spinner = prompt._spinner;
    const sync = () => { button.visible = !(spinner?.visible && spinner.opacity > 0); };
    spinner?.connectObject('notify::visible', sync, 'notify::opacity', sync, button);
    sync();
    prompt._macHelp = button;
    // GNOME 51 has this slot inside the field, over the eye, with an arrow button in it, and
    // nothing to the right that balances the Back button's room: move both to where they were
    const area = prompt._entryArea;
    if (!area)
        return;
    prompt._nextButton?.hide();
    const place = () => {
        area.translation_x = Math.round((prompt._mainBox.width - area.width) / 2 - area.x);
        well.translation_x = Math.round(well.width) + 8;
    };
    area.connectObject('notify::allocation', place, button);
    well.connectObject('notify::allocation', place, button);
    place();
}

function removeHelpButton(dialog) {
    const prompt = dialog._authPrompt;
    prompt?._macHelp?.destroy();
    if (prompt?._entryArea) {
        prompt._entryArea.translation_x = 0;
        prompt._defaultButtonWell.translation_x = 0;
        prompt._nextButton?.show();
    }
    if (prompt)
        delete prompt._macHelp;
}

// ---------- Frosted glass behind the password pill and the avatar ----------
// On a Mac both are frosted glass: the wallpaper behind them is blurred and
// brightened, so they stay readable over any picture. A flat translucent fill
// (what the CSS alone can do) vanishes over a busy, bright photo. Blur my Shell
// draws the blur (pipeline_gg_frost, the launcher's heavy frost); it runs on
// the lock screen and, from the system copy, on the login screen. Without it
// the CSS fill alone remains.
// pipeline_gg_lock: the launcher's frost as it was before the frost slider
//, fixed, so the slider never changes the lock and login screens.
// Older settings (a login screen not yet updated) only have pipeline_gg_frost.
const FROST_PIPELINES = ['pipeline_gg_lock', 'pipeline_gg_frost'];
const frosted = new Set();

function bmsPopup() {
    return Main.extensionManager.lookup('blur-my-shell@orchard-gnome')?.stateObj?._popup ?? null;
}

function frostTargets(dialog) {
    const prompt = dialog._authPrompt;
    const targets = [prompt?._passwordEntry, prompt?._textEntry];
    const walk = actor => {
        for (const child of actor?.get_children?.() ?? []) {
            if (child.has_style_class_name?.('user-icon'))
                targets.push(child);
            else
                walk(child);
        }
    };
    walk(prompt?._userWell);
    return targets.filter(Boolean);
}

// The password pill has no outline: the frost pipeline's glass
// draws a 1px dark+light contour ring, which stays on the avatar and the
// launcher but is switched off for this one surface, also when Blur my Shell
// later re-sends those keys.
const NO_RING = {contour_outer: 0, contour_inner: 0};

function dropRing(pipeline) {
    for (const effect of pipeline?.effects ?? []) {
        if (effect._bms_manager_type === 'gg_glass')
            effect.set?.(NO_RING);
    }
    if (!pipeline || pipeline._macNoRing)
        return;
    pipeline._macNoRing = true;
    const setParam = pipeline.set_effect_param;
    pipeline.set_effect_param = function (effect, key, value) {
        if (effect?._bms_manager_type === 'gg_glass' && key in NO_RING)
            value = NO_RING[key];
        return setParam.call(this, effect, key, value);
    };
}

function roundRadius(actor) {
    const box = actor.get_allocation_box();
    const h = box.get_height(), w = box.get_width();
    return h > 0 && w > 0 ? Math.floor(Math.min(h, w) / 2) : 16;
}

function frostPrompt(dialog) {
    const popup = bmsPopup();
    if (!dialog?._macLock || !popup?.blur_actor || !popup.surfaces)
        return;
    const known = popup.settings?.PIPELINES ?? bmsState()?._settings?.PIPELINES ?? {};
    const frostPipeline = FROST_PIPELINES.find(id => known[id]);
    const pipelineOk = !!frostPipeline;
    for (const target of frostTargets(dialog)) {
        if (popup.surfaces.has(target))
            continue;
        // Blur my Shell would put the glass under the whole lock screen (its
        // overlay groups), i.e. below the wallpaper. Lock screen: the wallpaper
        // is inside the dialog, so the glass goes in the dialog right below the
        // part that holds the prompt. Login screen: the wallpaper is the
        // background of the dialog's parent, and LoginDialog only lays out its
        // own children, so the glass goes in that parent, right below the dialog.
        const host = dialog instanceof LoginDialog ? dialog.get_parent() : dialog;
        if (!host)
            continue;
        let sibling = target;
        while (sibling.get_parent() && sibling.get_parent() !== host)
            sibling = sibling.get_parent();
        if (sibling.get_parent() !== host)
            continue;
        const own = Object.prototype.hasOwnProperty.call(popup, 'get_overlay_parent');
        const original = popup.get_overlay_parent;
        popup.get_overlay_parent = t => t === target ? {parent: host, sibling} : original.call(popup, t);
        try {
            popup.blur_actor(target, dialog);
        } catch (e) {
            logError(e, 'mac-lockscreen: no frosted glass');
        } finally {
            if (own)
                popup.get_overlay_parent = original;
            else
                delete popup.get_overlay_parent;
        }
        const surface = popup.surfaces.get(target);
        if (!surface)
            continue;
        frosted.add(target);
        target.connectObject('destroy', () => frosted.delete(target), surface);
        try {
            surface.get_corner_radius = () => roundRadius(target);
            surface.uses_full_actor_geometry = () => true;
            const pipeline = surface.pipeline;
            if (pipeline?.set_corner_radius) {
                pipeline.set_corner_radius = function () {
                    this.cornerRadius = roundRadius(target);
                    this.roundedPipeline?.update();
                };
            }
            if (pipelineOk && pipeline?.change_pipeline_to) {
                const isPill = target === dialog._authPrompt?._passwordEntry ||
                    target === dialog._authPrompt?._textEntry;
                surface.update_pipeline = () => {
                    surface.pipeline.change_pipeline_to(frostPipeline);
                    if (isPill)
                        dropRing(surface.pipeline);
                };
                surface.update_pipeline();
            }
            target.connectObject('notify::allocation', () => {
                if (roundRadius(target) !== surface.pipeline?.cornerRadius)
                    surface.update_settings?.();
            }, surface);
            surface.update_settings?.();
            surface.queue_update?.();
        } catch (e) {
            logError(e, 'mac-lockscreen: frosted glass setup');
        }
    }
}

function bmsState() {
    return Main.extensionManager.lookup('blur-my-shell@orchard-gnome')?.stateObj ?? null;
}

// The avatar and the entries appear in steps (the login screen picks the user
// first), so try again shortly after each change.
function frostSoon(dialog) {
    GLib.timeout_add(GLib.PRIORITY_DEFAULT, 120, () => {
        try {
            frostPrompt(dialog);
        } catch (e) {
            logError(e, 'mac-lockscreen: frosted glass');
        }
        return GLib.SOURCE_REMOVE;
    });
}

function unfrostAll() {
    const popup = bmsPopup();
    for (const target of frosted) {
        try {
            popup?.destroy_blur?.(target);
        } catch (e) {
            // already gone
        }
    }
    frosted.clear();
}

// Lock screen and login screen: no Control Center. The corner of the bar
// shows only the Wi-Fi status, and clicking it does nothing (as on a Mac).
// Set up when the screen locks, undone when the desktop comes back.
const loginBar = {token: {}, timer: 0, tries: 0, hidden: new Set()};

function setupLoginBar() {
    const qs = Main.panel.statusArea.quickSettings;
    const box = qs?._indicators;
    // quick settings builds its indicators asynchronously at startup
    if (!box || !qs._network) {
        if (loginBar.tries++ < 40) {
            loginBar.timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 250, () => {
                loginBar.timer = 0;
                setupLoginBar();
                return GLib.SOURCE_REMOVE;
            });
        }
        return;
    }
    if (loginBar.active)
        return;
    qs.reactive = false;
    qs.can_focus = false;
    qs.menu.close();
    const only = () => {
        for (const child of box.get_children()) {
            if (child !== qs._network && child.visible) {
                child.hide();
                loginBar.hidden.add(child);
            }
        }
    };
    const watch = child => child.connectObject('notify::visible', only, loginBar.token);
    box.get_children().forEach(watch);
    box.connectObject('child-added', (_b, child) => { watch(child); only(); }, loginBar.token);
    only();
    loginBar.active = true;
}

function teardownLoginBar() {
    if (loginBar.timer)
        GLib.source_remove(loginBar.timer);
    loginBar.timer = 0;
    loginBar.tries = 0;
    if (!loginBar.active)
        return;
    loginBar.active = false;
    const qs = Main.panel.statusArea.quickSettings;
    const box = qs?._indicators;
    box?.disconnectObject(loginBar.token);
    for (const child of box?.get_children() ?? [])
        child.disconnectObject(loginBar.token);
    if (qs) {
        qs.reactive = true;
        qs.can_focus = true;
    }
    // back on the desktop: show what was hidden, then let each indicator
    // decide for itself again (it hides itself if it has nothing to show)
    for (const child of loginBar.hidden) {
        try {
            child.show();
            child._syncIndicatorsVisible?.();
        } catch (e) {
            // destroyed while locked
        }
    }
    loginBar.hidden.clear();
}

function setupUnlockDialog(dialog) {
    if (dialog._macLock)
        return;

    const mainBox = dialog._stack.get_parent();
    dialog._macLock = {mainBox, oldLayout: mainBox.layout_manager};

    mainBox.layout_manager = new MacUnlockLayout(
        dialog._stack, dialog._promptBox, dialog._notificationsBox, bottomButtons(dialog),
        dialog._authIndicatorButton);
    dialog.add_style_class_name('mac-login');
    dialog._updateBackgroundEffects();
    dialog._macLock.overlay = addClockOverlay(dialog);

    dialog._showPrompt();
    focusPromptEntry(dialog);
    frostSoon(dialog);
    try {
        addHelpButton(dialog);
    } catch (e) {
        logError(e, 'mac-lockscreen: no help button');
    }
}

function teardownUnlockDialog(dialog) {
    const state = dialog._macLock;
    if (!state)
        return;
    delete dialog._macLock;
    unfrostAll();

    state.overlay?.destroy();
    removeHelpButton(dialog);
    if (state.oldLayout)
        state.mainBox.layout_manager = state.oldLayout;
    dialog.remove_style_class_name('mac-login');
    for (const widget of dialog._backgroundGroup)
        widget.get_effect('blur')?.set_enabled(true);
    dialog._updateBackgroundEffects();
    dialog._setTransitionProgress(dialog._adjustment.value);
}

// macOS: with one account the login window goes straight to that account's
// password (avatar, name, field stacked); with several it shows the list.
function maybeSelectOnlyUser(dialog, attempt = 0) {
    GLib.timeout_add(GLib.PRIORITY_DEFAULT, 50, () => {
        if (!dialog._macLock || !dialog._userSelectionBox.visible ||
            dialog._userList.numItems() !== 1)
            return GLib.SOURCE_REMOVE;

        // Let the row be laid out once first; GNOME's name label can't paint
        // before its first allocation
        const item = [...dialog._userList._items.values()][0];
        if (!item.has_allocation() && attempt < 20)
            maybeSelectOnlyUser(dialog, attempt + 1);
        else
            dialog._onUserListActivated(item);
        return GLib.SOURCE_REMOVE;
    });
}

// Login screen wallpaper: the same picture as the desktop and lock screen.
// orchard-desktop@orchard-gnome keeps a copy of the current wallpaper in a folder the
// login screen can read (it cannot read the home folder). Without that copy
// the theme's built-in picture stays.
// (MAC_LOGIN_WALL: another path, for the headless test harness)
const LOGIN_WALL = GLib.getenv('MAC_LOGIN_WALL') || '/var/lib/orchard-wallpaper/background';
let loginWallSet = false;

function setupLoginWallpaper() {
    const group = Main.screenShield?._lockDialogGroup;
    if (!group || !Main.sessionMode.isGreeter || !GLib.file_test(LOGIN_WALL, GLib.FileTest.IS_REGULAR))
        return;
    group.set_style(`background-image: url("file://${LOGIN_WALL}"); background-size: cover;`);
    loginWallSet = true;
}

function teardownLoginWallpaper() {
    if (!loginWallSet)
        return;
    loginWallSet = false;
    const shield = Main.screenShield;
    // Ubuntu's shell sets this style from its own login-screen settings
    if (shield?._refreshBackground)
        shield._refreshBackground();
    else
        shield?._lockDialogGroup?.set_style(null);
}

function setupLoginDialog(dialog) {
    if (dialog._macLock)
        return;

    dialog._macLock = {logoWasVisible: dialog._logoBin.visible};
    dialog._logoBin.hide();
    dialog.add_style_class_name('mac-login');
    dialog._macLock.overlay = addClockOverlay(dialog);
    dialog._notListedButton.hide();
    dialog._macLock.itemAddedId = dialog._userList.connect('item-added',
        () => maybeSelectOnlyUser(dialog));
    dialog.queue_relayout();
    maybeSelectOnlyUser(dialog);
    // macOS has no accessibility button on its login window (the lock screen
    // has none either); the options stay available in Settings after login
    frostSoon(dialog);
    dialog._macLock.a11yWasVisible = dialog._a11yMenuButton?.visible ?? false;
    dialog._a11yMenuButton?.hide();
    try {
        addHelpButton(dialog);
    } catch (e) {
        logError(e, 'mac-lockscreen: no help button');
    }
}

function teardownLoginDialog(dialog) {
    const state = dialog._macLock;
    if (!state)
        return;
    delete dialog._macLock;
    unfrostAll();

    state.overlay?.destroy();
    removeHelpButton(dialog);
    if (state.a11yWasVisible)
        dialog._a11yMenuButton?.show();
    dialog._userList.disconnect(state.itemAddedId);
    if (dialog._userSelectionBox.visible)
        dialog._notListedButton.show();
    dialog._authPrompt.cancelButton.opacity = 255;
    if (state.logoWasVisible)
        dialog._logoBin.show();
    dialog.remove_style_class_name('mac-login');
    dialog.queue_relayout();
}

function setupDialog(dialog) {
    if (!dialog._macDestroyId) {
        dialog._macDestroyId = dialog.connect('destroy', () => {
            if (dialog._macRetry)
                GLib.source_remove(dialog._macRetry);
            delete dialog._macRetry;
            delete dialog._macLock;
            delete dialog._macDestroyId;
        });
    }
    blinkAuthPrompt(dialog._authPrompt);
    try {
        if (dialog instanceof UnlockDialog)
            setupUnlockDialog(dialog);
        else if (dialog instanceof LoginDialog)
            setupLoginDialog(dialog);
    } catch (e) {
        // Never leave a half-patched lock screen: fall back to stock
        logError(e, 'mac-lockscreen: setup failed, using the stock layout');
        teardownDialog(dialog);
    }
}

function teardownDialog(dialog) {
    try {
        if (dialog instanceof UnlockDialog)
            teardownUnlockDialog(dialog);
        else if (dialog instanceof LoginDialog)
            teardownLoginDialog(dialog);
    } catch (e) {
        logError(e, 'mac-lockscreen: teardown failed');
    }
}

export default class MacLockscreenExtension extends Extension {
    enable() {
        this._injections = new InjectionManager();
        const inj = this._injections;

        // --- Lock screen ---
        inj.overrideMethod(UnlockDialog.prototype, 'open', original => function (...args) {
            const ret = original.call(this, ...args);
            setupDialog(this);
            return ret;
        });

        // Clock and prompt are shown together, so "back to the clock" means
        // "reset the prompt", and the prompt is never torn down.
        inj.overrideMethod(UnlockDialog.prototype, '_showClock', original => function () {
            if (!this._macLock) {
                original.call(this);
                return;
            }
            this._activePage = this._promptBox;
            if (!this._authPrompt) {
                this._showPrompt();
                return;
            }
            // GNOME calls this in the middle of a reset, just before it starts the next
            // password check itself. Starting one here too made the two restart each other
            // until the login service had no files left and nobody could unlock. So look
            // again when GNOME is done, and start one only if there is none.
            this._macRetry ||= GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
                this._macRetry = 0;
                const status = this._authPrompt?.verificationStatus;
                if (this._macLock && (status === AuthPromptStatus.NOT_VERIFYING ||
                    status === AuthPromptStatus.VERIFICATION_CANCELLED))
                    this._showPrompt();
                return GLib.SOURCE_REMOVE;
            });
        });

        // The field is always there, so an Enter meant to wake the screen would be sent as an
        // empty (wrong) password. Only the first one is dropped: some sign-in methods want it.
        const woken = new WeakSet();
        inj.overrideMethod(AuthPrompt.prototype, '_activateNext', original => function (...args) {
            if (Main.screenShield?.locked && !this._entry.text && !woken.has(this)) {
                woken.add(this);
                return;
            }
            original.call(this, ...args);
        });

        inj.overrideMethod(UnlockDialog.prototype, '_maybeDestroyAuthPrompt', original => function () {
            if (!this._macLock)
                original.call(this);
        });

        inj.overrideMethod(UnlockDialog.prototype, '_setTransitionProgress', original => function (progress) {
            original.call(this, progress);
            if (!this._macLock)
                return;

            this._clock.visible = false;
            this._promptBox.set({
                visible: true,
                opacity: 255,
                scale_x: 1,
                scale_y: 1,
                translation_y: 0,
            });
            bottomButtons(this)?.set({opacity: 255, scale_x: 1, scale_y: 1});
            this._otherUserButton.set({reactive: true, can_focus: true});
        });

        // Sharp wallpaper instead of the heavy blur
        inj.overrideMethod(UnlockDialog.prototype, '_updateBackgroundEffects', original => function () {
            original.call(this);
            if (!this._macLock)
                return;
            for (const widget of this._backgroundGroup)
                widget.get_effect('blur')?.set_enabled(false);
        });

        // --- Login screen ---
        inj.overrideMethod(LoginDialog.prototype, 'open', original => function (...args) {
            const ret = original.call(this, ...args);
            setupDialog(this);
            return ret;
        });

        inj.overrideMethod(LoginDialog.prototype, '_getCenterActorAllocation', original => function (dialogBox, actor) {
            const box = original.call(this, dialogBox, actor);
            if (!this._macLock)
                return box;

            const height = box.y2 - box.y1;
            const bottom = dialogBox.y2 -
                Math.round((dialogBox.y2 - dialogBox.y1) * PROMPT_BOTTOM);
            box.y1 = bottom - height;
            box.y2 = bottom;
            return box;
        });

        // "Not listed?" (type any username) has no macOS equivalent by default
        inj.overrideMethod(LoginDialog.prototype, '_showUserList', original => function (...args) {
            original.call(this, ...args);
            if (!this._macLock)
                return;
            this._notListedButton.hide();
            maybeSelectOnlyUser(this);
        });

        // With a single account there is no list to go back to
        inj.overrideMethod(LoginDialog.prototype, '_updateCancelButton', original => function (...args) {
            original.call(this, ...args);
            if (!this._macLock)
                return;
            const single = this._userList.numItems() <= 1;
            this._authPrompt.cancelButton.set({
                opacity: single ? 0 : 255,
                reactive: !single,
                can_focus: !single,
            });
        });

        // --- Both ---
        inj.overrideMethod(AuthPrompt.prototype, '_initInputRow', original => function (...args) {
            original.call(this, ...args);
            blinkAuthPrompt(this);
        });

        inj.overrideMethod(AuthPrompt.prototype, 'setUser', original => function (...args) {
            const ret = original.call(this, ...args);
            const dialog = Main.screenShield?._dialog;
            if (dialog?._authPrompt === this)
                frostSoon(dialog);
            return ret;
        });

        inj.overrideMethod(AuthPrompt.prototype, 'setQuestion', original => function (question) {
            original.call(this, /^password$/i.test(question) ? 'Enter Password' : question);
        });

        // The screen shield focuses the dialog itself after opening it;
        // hand focus to the always-visible password field instead.
        // Login screen: macOS has the password field live as soon as it
        // appears. GNOME's greeter calls activate() when it finishes starting
        // and focuses the (by then hidden) user list, so typing at boot went
        // nowhere until you clicked the field. Send that focus back.
        global.stage.connectObject('notify::key-focus', () => {
            const dialog = Main.screenShield?._dialog;
            if (!dialog?._macLock)
                return;
            const focus = global.stage.key_focus;
            if (dialog instanceof UnlockDialog) {
                if (focus === dialog)
                    focusPromptEntry(dialog);
            } else if (dialog instanceof LoginDialog) {
                const promptUp = dialog._authPrompt?.visible && !dialog._userSelectionBox.visible;
                const lostFocus = !focus || focus === dialog || focus === global.stage ||
                    dialog._userSelectionBox.contains(focus);
                if (promptUp && lostFocus)
                    focusPromptEntry(dialog);
            }
        }, this);

        // On the lock and login screens the big clock replaces the top-bar
        // clock. The panel shows it again by itself when the desktop returns.
        const hideBarClock = () => {
            if (Main.sessionMode.isLocked || Main.sessionMode.isGreeter)
                Main.panel.statusArea.dateMenu?.container.hide();
        };
        const syncBar = () => {
            hideBarClock();
            if (Main.sessionMode.isLocked || Main.sessionMode.isGreeter)
                setupLoginBar();
            else
                teardownLoginBar();
        };
        Main.sessionMode.connectObject('updated', () => {
            GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
                syncBar();
                return GLib.SOURCE_REMOVE;
            });
        }, this);
        syncBar();

        try {
            setupLoginWallpaper();
        } catch (e) {
            logError(e, 'mac-lockscreen: login wallpaper stays the built-in one');
        }

        const dialog = Main.screenShield?._dialog;
        if (dialog?.visible)
            setupDialog(dialog);
    }

    disable() {
        global.stage.disconnectObject(this);
        Main.sessionMode.disconnectObject(this);
        teardownLoginBar();
        teardownLoginWallpaper();

        const dialog = Main.screenShield?._dialog;
        if (dialog)
            teardownDialog(dialog);

        if (Main.sessionMode.isGreeter)
            Main.panel.statusArea.dateMenu?.container.show();

        removeCaretBlinks();
        this._injections.clear();
        this._injections = null;
    }
}
