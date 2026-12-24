// SPDX-FileCopyrightText: 2026 Orchard contributors
// SPDX-License-Identifier: GPL-3.0-or-later

// macOS-style Log Out / Restart / Shut Down dialogs for orchard-desktop@orchard-gnome.
//
// GNOME's EndSessionDialog keeps all its behaviour (countdown, inhibitors,
// D-Bus). This only changes how it reads and looks: a round icon at the top
// left, the macOS question and explanation, left-aligned, and "Cancel" plus
// one accent-coloured action as two equal capsules. The shape and colours are
// in the stylesheet (.end-session-dialog). Every hook is wrapped: if anything
// here fails, the stock dialog still opens and works.
//
// Glass: Blur my Shell puts a dialog's glass in modalDialogGroup,
// right BELOW the whole dialog. But the dialog itself holds Blur my Shell's
// full-screen blurred backdrop and GNOME's dimming (Lightbox) under its card,
// so they covered the glass: the card showed only its flat CSS tint, without
// the glass rim (dark outer line + light inner line) that menus and Spotlight
// have. Glass for anything inside a ModalDialog now goes INSIDE that dialog,
// just below the card's container (_backgroundBin), above the dimming.
import Clutter from 'gi://Clutter';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {InjectionManager} from 'resource:///org/gnome/shell/extensions/extension.js';
import {EndSessionDialog} from 'resource:///org/gnome/shell/ui/endSessionDialog.js';
import {ModalDialog} from 'resource:///org/gnome/shell/ui/modalDialog.js';

// DialogType in endSessionDialog.js: 0 log out, 1 shut down, 2 restart
const TEXT = {
    0: {
        icon: 'avatar-default-symbolic',
        title: 'Are you sure you want to quit all applications and log out now?',
        body: s => `If you do nothing, you will be logged out automatically in ${s}.`,
        action: 'Log Out',
    },
    1: {
        icon: 'system-shutdown-symbolic',
        title: 'Are you sure you want to shut down your computer now?',
        body: s => `If you do nothing, the computer will shut down automatically in ${s}.`,
        action: 'Shut Down',
    },
    2: {
        icon: 'system-reboot-symbolic',
        title: 'Are you sure you want to restart your computer now?',
        body: s => `If you do nothing, the computer will restart automatically in ${s}.`,
        action: 'Restart',
    },
};

const seconds = n => `${n} second${n === 1 ? '' : 's'}`;

function dress(dialog) {
    const text = TEXT[dialog._type];
    const content = dialog._messageDialogContent;
    if (!content)
        return;
    // round icon, top left
    if (!dialog._macIcon) {
        dialog._macIcon = new St.Bin({style_class: 'mac-gg-dialog-icon', x_align: Clutter.ActorAlign.START,
            child: new St.Icon()});
        content.insert_child_at_index(dialog._macIcon, 0);
    }
    dialog._macIcon.visible = !!text;
    // Login screen: GNOME lists other signed-in users under the text; the
    // desktop card never shows that, so neither does this one.
    if (Main.sessionMode.isGreeter)
        dialog._sessionSection?.hide();
    for (const label of [content._title, content._description]) {
        if (!label)
            continue;
        label.x_align = Clutter.ActorAlign.START;
        label.clutter_text.line_alignment = 0;      // Pango.Alignment.LEFT
    }
    if (!text)
        return;                                    // update / upgrade variants keep GNOME's words
    dialog._macIcon.child.icon_name = text.icon;
    content.title = text.title;
    content.description = text.body(seconds(Math.max(Math.ceil(dialog._secondsLeft ?? 0), 0)));
}

function dressButtons(dialog) {
    const text = TEXT[dialog._type];
    const buttons = dialog.buttonLayout?.get_children().filter(b => b.visible) ?? [];
    buttons.forEach((b, i) => {
        b.remove_style_class_name('mac-gg-primary');
        if (i === buttons.length - 1 && buttons.length > 1) {
            b.add_style_class_name('mac-gg-primary');
            if (text)
                b.label = text.action;
        }
    });
}

function bmsPopup() {
    return Main.extensionManager.lookup('blur-my-shell@orchard-gnome')?.stateObj?._popup ?? null;
}

function hostDialog(target) {
    for (let a = target; a; a = a.get_parent()) {
        if (a instanceof ModalDialog)
            return a;
    }
    return null;
}

// Instance override of Blur my Shell's popup.get_overlay_parent (BMS can be
// re-enabled with a new popup object, so this is re-checked on every open).
function glassAboveDimming(state) {
    const popup = bmsPopup();
    if (!popup?.get_overlay_parent || popup === state.popup)
        return;
    unglass(state);
    const own = Object.prototype.hasOwnProperty.call(popup, 'get_overlay_parent');
    const original = popup.get_overlay_parent;
    popup.get_overlay_parent = function (target) {
        const dialog = hostDialog(target);
        const bin = dialog?._backgroundBin;
        if (bin && bin.get_parent() === dialog)
            return {parent: dialog, sibling: bin};
        return original.call(this, target);
    };
    Object.assign(state, {popup, original, own});
}

// Blur my Shell gives a dialog its glass when GNOME builds it (at start-up,
// still hidden), possibly before the override above was in place: rebuild
// any of this dialog's glass that is still outside it.
function relocateGlass(dialog) {
    const popup = bmsPopup();
    if (!popup?.surfaces || !popup.blur_actor)
        return;
    for (const [target, surface] of [...popup.surfaces]) {
        if (hostDialog(target) !== dialog || surface.parent === dialog)
            continue;
        popup.destroy_blur(target);
        popup.blur_actor(target, dialog);
    }
}

// At the login screen Blur my Shell does not watch for popups (its popup
// component is idle there; the lock screen's password field is given its
// glass by hand too), so nothing would give the card its glass: ask for it.
// On the desktop and the lock screen Blur my Shell does this itself.
function ensureGlass(dialog) {
    const popup = bmsPopup();
    const card = dialog.dialogLayout?._dialog;
    if (!card || !popup?.blur_actor || !popup.surfaces || popup.enabled || popup.surfaces.has(card))
        return;
    popup.blur_actor(card, dialog);
}

// Blur my Shell blurs the whole screen behind a dialog with the popup
// pipeline. That pipeline now carries the style 2 tint, which
// would wash the whole screen grey; the backdrop gets its own untinted one.
const BACKDROP_PIPELINE = 'pipeline_gg_backdrop';

function plainBackdrop(dialog) {
    const popup = bmsPopup();
    const backdrop = popup?.dialog_backdrops?.backdrops?.get(dialog);
    const known = popup?.settings?.PIPELINES ?? {};
    if (!backdrop?.pipeline?.change_pipeline_to || !known[BACKDROP_PIPELINE] ||
        (backdrop.pipeline.pipelineId ?? backdrop.pipeline.pipeline_id) === BACKDROP_PIPELINE)
        return;
    backdrop.pipeline.change_pipeline_to(BACKDROP_PIPELINE);
}

// GNOME's dimming (Lightbox) raises itself above every child added to the
// dialog, so it ends up over the glass and the card. Put it back right under
// the dialog's lowest glass: backdrop, dimming, glass, card.
function dimBelowGlass(dialog) {
    const lightbox = dialog._lightbox;
    const popup = bmsPopup();
    if (!lightbox || lightbox.get_parent() !== dialog || !popup?.surfaces)
        return;
    const children = dialog.get_children();
    let lowest = null;
    for (const [target, surface] of popup.surfaces) {
        const actor = surface.actor;
        if (hostDialog(target) !== dialog || actor?.get_parent() !== dialog)
            continue;
        if (!lowest || children.indexOf(actor) < children.indexOf(lowest))
            lowest = actor;
    }
    if (lowest && children.indexOf(lightbox) > children.indexOf(lowest))
        dialog.set_child_below_sibling(lightbox, lowest);
}

function unglass(state) {
    const {popup, original, own} = state;
    if (popup) {
        if (own)
            popup.get_overlay_parent = original;
        else
            delete popup.get_overlay_parent;
    }
    state.popup = state.original = null;
}

export class Dialogs {
    enable() {
        this._glass = {popup: null};
        try {
            glassAboveDimming(this._glass);
        } catch (e) {
            logError(e, 'golden-gate: dialog glass stays where Blur my Shell puts it');
        }
        this._injections = new InjectionManager();
        const safe = (fn, dialog) => {
            try {
                fn(dialog);
            } catch (e) {
                logError(e, 'golden-gate: end-session dialog keeps its stock look');
            }
        };
        // before any dialog is shown (Blur my Shell may enable after us)
        const glass = this._glass;
        this._injections.overrideMethod(ModalDialog.prototype, 'open', original => function (...args) {
            safe(() => glassAboveDimming(glass), this);
            safe(relocateGlass, this);
            safe(ensureGlass, this);
            safe(dimBelowGlass, this);
            const ret = original.call(this, ...args);
            // once more now that the dialog is on screen (a card that could
            // not be given glass while hidden)
            safe(ensureGlass, this);
            safe(dimBelowGlass, this);
            safe(plainBackdrop, this);
            return ret;
        });
        this._injections.overrideMethod(EndSessionDialog.prototype, '_sync', original => function (...args) {
            const ret = original.call(this, ...args);
            safe(dress, this);
            return ret;
        });
        this._injections.overrideMethod(EndSessionDialog.prototype, '_updateButtons', original => function (...args) {
            const ret = original.call(this, ...args);
            safe(dressButtons, this);
            return ret;
        });
    }

    disable() {
        this._injections?.clear();
        this._injections = null;
        if (this._glass)
            unglass(this._glass);
        this._glass = null;
    }
}
