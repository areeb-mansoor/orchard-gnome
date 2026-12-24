// SPDX-FileCopyrightText: 2026 Orchard contributors
// SPDX-License-Identifier: GPL-3.0-or-later

// Menu bar: an open menu stays put while the pointer moves over other
// menu-bar items; only a click switches to another menu.
//
// GNOME switches menus on hover: while a top-bar menu is open,
// PopupMenuManager._onCapturedEvent reacts to the pointer entering another
// button. This wraps that method on the top bar's own manager only (other
// menu managers are untouched):
//   - pointer entering another button: ignored
//   - a press on another button: that menu opens, the current one closes
//   - everything else (Esc, arrow keys, click outside, the open menu's own
//     button): GNOME's behaviour
import Clutter from 'gi://Clutter';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {InjectionManager} from 'resource:///org/gnome/shell/extensions/extension.js';

function clickOnly(original) {
    return function (actor, event) {
        const type = event.type();
        if (type === Clutter.EventType.ENTER)
            return Clutter.EVENT_PROPAGATE;
        if (type === Clutter.EventType.BUTTON_PRESS || type === Clutter.EventType.TOUCH_BEGIN) {
            try {
                const target = global.stage.get_event_actor(event);
                if (target && !actor.contains(target)) {
                    const other = this._findMenuForSource(target);
                    if (other && other !== this.activeMenu) {
                        this._changeMenu(other);
                        return Clutter.EVENT_STOP;
                    }
                }
            } catch (e) {
                logError(e, 'golden-gate: menu-bar click switching');
            }
        }
        return original.call(this, actor, event);
    };
}

// The manager binds its handler when a menu is added, so menus that are
// already there have to be connected again to pick up (or drop) the wrapper.
function rewire(manager) {
    for (const menu of manager._menus ?? []) {
        if (!menu?.actor)
            continue;
        menu.actor.disconnectObject(manager);
        menu.actor.connectObject('captured-event', manager._onCapturedEvent.bind(manager), manager);
    }
}

export class MenuClick {
    enable() {
        const manager = Main.panel.menuManager;
        if (!manager?._onCapturedEvent || !manager._findMenuForSource || !manager._changeMenu)
            return;                 // the shell changed: keep its own behaviour
        this._manager = manager;
        this._injections = new InjectionManager();
        this._injections.overrideMethod(manager, '_onCapturedEvent', clickOnly);
        rewire(manager);
    }

    disable() {
        this._injections?.clear();
        this._injections = null;
        if (this._manager)
            rewire(this._manager);
        this._manager = null;
    }
}
