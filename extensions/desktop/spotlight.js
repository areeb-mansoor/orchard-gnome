// SPDX-FileCopyrightText: 2026 Orchard contributors
// SPDX-License-Identifier: GPL-3.0-or-later

// Spotlight (Search Light) closes on a click outside it, as on a Mac.
//
// Search Light only hides on Esc or when key focus leaves it; a click on the
// window that already has focus changes nothing, so it stays up. While it is
// open, this puts an invisible full-screen layer directly behind it; a click
// on that layer closes Search Light. Search Light itself is not modified; its
// show() and hide() are wrapped.
//
// IMPORTANT: Search Light must never be hidden while a click is being
// delivered. It borrows the overview's search entry, and while that entry is
// on screen the shell keeps a click gesture on the stage. Hiding Search Light
// unmaps the entry, which removes that gesture; doing so from inside the
// gesture's own callback (the shell's "clicked outside an empty search"
// reset) or in the middle of the press aborts the shell with
// "clutter-gesture.c: set_state: assertion failed" (seen 2026-11-11 and
// 2026-11-14). So every dismissal here happens later, from the main loop,
// after the click has ended.
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {InjectionManager} from 'resource:///org/gnome/shell/extensions/extension.js';

const UUID = 'search-light@orchard-gnome';

export class SpotlightDismiss {
    enable() {
        this._injections = new InjectionManager();
        this._hook();
        // Search Light may be enabled after us, or re-enabled later
        Main.extensionManager.connectObject('extension-state-changed', (_m, ext) => {
            if (ext?.uuid === UUID)
                this._hook();
        }, this);
    }

    _hook() {
        const sl = Main.extensionManager.lookup(UUID)?.stateObj;
        if (!sl) {
            this._injections.clear();
            this._sl = null;
            this._hideScrim();
            return;
        }
        if (sl === this._sl)
            return;
        this._injections.clear();
        this._sl = sl;
        const self = this;
        this._injections.overrideMethod(sl, 'show', original => function (...args) {
            const ret = original.call(this, ...args);
            try {
                // show() does nothing in the overview; _entry is set once it is up
                if (this._entry && this.mainContainer)
                    self._showScrim(this);
            } catch (e) {
                logError(e, 'golden-gate: Spotlight click-outside');
            }
            return ret;
        });
        this._injections.overrideMethod(sl, 'hide', original => function (...args) {
            const ret = original.call(this, ...args);
            // hide() can refuse (a result is being dragged): only then keep the layer
            if (!this._entry)
                self._hideScrim();
            return ret;
        });
        // The shell's "clicked outside an empty search" reset runs inside its
        // click gesture; with Search Light up that hides it mid-gesture and
        // aborts the shell. Close it a moment later instead.
        const controller = Main.overview.searchController;
        if (controller?._maybeCancelSearch) {
            this._injections.overrideMethod(controller, '_maybeCancelSearch', original => function (...args) {
                if (!self._sl?._entry)
                    return original.call(this, ...args);
                try {
                    const event = this._clickGesture.get_point_event(0);
                    const target = global.stage.get_event_actor(event);
                    const inside = target && (self._sl.mainContainer?.contains(target) ||
                        Main.layoutManager.keyboardBox.contains(target));
                    // any press outside it closes it, typed text or not, also
                    // on the Dock or the menu bar (which still get the click)
                    if (!inside)
                        self._dismissLater(250);
                } catch (e) {
                    // the gesture has no point: nothing was clicked
                }
                return false;
            });
        }
    }

    _showScrim(sl) {
        if (!this._scrim) {
            this._scrim = new St.Widget({name: 'ggSpotlightScrim', reactive: true, visible: false});
            // Closes when the click ends (button released), and then from
            // the main loop: see the note at the top of this file. Nothing is
            // stopped here; the layer is shell chrome, so the click cannot
            // reach a window underneath anyway.
            this._scrim.connect('captured-event', (_a, event) => {
                switch (event.type()) {
                case Clutter.EventType.BUTTON_RELEASE:
                case Clutter.EventType.TOUCH_END:
                case Clutter.EventType.TOUCH_CANCEL:
                    this._dismissLater(0);
                    break;
                }
                return Clutter.EVENT_PROPAGATE;
            });
            Main.layoutManager.addChrome(this._scrim, {affectsStruts: false, trackFullscreen: false});
        }
        this._scrim.set_position(0, 0);
        this._scrim.set_size(global.stage.width, global.stage.height);
        const parent = sl.mainContainer.get_parent();
        if (parent && parent === this._scrim.get_parent())
            parent.set_child_below_sibling(this._scrim, sl.mainContainer);
        this._scrim.show();
    }

    _dismissLater(ms) {
        if (this._dismissId)
            return;
        this._dismissId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
            this._dismissId = 0;
            try {
                this._dismiss();
            } catch (e) {
                logError(e, 'golden-gate: Spotlight click-outside');
            }
            return GLib.SOURCE_REMOVE;
        });
    }

    // Close it the way Search Light closes itself: drop the key focus and its
    // own focus handler hides it. Calling hide() while the search field still
    // has the focus re-enters hide() from inside itself and crashes the shell.
    _dismiss() {
        const sl = this._sl;
        if (!sl?._entry)
            return;
        if (global.stage.get_key_focus())
            global.stage.set_key_focus(null);
        if (sl._entry)                  // the focus was already elsewhere
            sl.hide();
    }

    _hideScrim() {
        this._scrim?.hide();
    }

    disable() {
        if (this._dismissId)
            GLib.source_remove(this._dismissId);
        this._dismissId = 0;
        Main.extensionManager.disconnectObject(this);
        this._injections?.clear();
        this._injections = null;
        this._sl = null;
        if (this._scrim) {
            Main.layoutManager.removeChrome(this._scrim);
            this._scrim.destroy();
            this._scrim = null;
        }
    }
}
