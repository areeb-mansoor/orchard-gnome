// SPDX-FileCopyrightText: 2026 Orchard contributors
// SPDX-License-Identifier: GPL-3.0-or-later

// A Mac opens on the desktop after login; GNOME opens the overview. Two ways, because add-ons
// load beside GNOME's own start and either can be first:
//  - it has not opened yet: GNOME asks "does this session have an overview?" and the answer is
//    no until it has started;
//  - it is open already (usual on GNOME 51): close it.
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

let done = false;       // once per login: later the overview is open because somebody opened it

export class OpenOnDesktop {
    enable() {
        if (done || Main.sessionMode.isGreeter)
            return;
        done = true;
        const layout = Main.layoutManager;
        if (Main.overview.visible) {
            Main.overview.hide();
            return;
        }
        if (!layout._startingUp)
            return;
        // Ubuntu's GNOME has read its own setting for this by now
        if (layout._startInOverview)
            layout._startInOverview = false;
        if (!Main.sessionMode.hasOverview)
            return;
        Main.sessionMode.hasOverview = false;
        this._waiting = true;
        layout.connectObject('startup-complete', () => {
            this._giveBack();
            if (Main.overview.visible)
                Main.overview.hide();
        }, this);
    }

    _giveBack() {
        if (!this._waiting)
            return;
        this._waiting = false;
        Main.sessionMode.hasOverview = true;
        Main.layoutManager.disconnectObject(this);
    }

    disable() {
        this._giveBack();
    }
}
