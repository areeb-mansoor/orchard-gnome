// SPDX-FileCopyrightText: 2026 Orchard contributors
// SPDX-License-Identifier: GPL-3.0-or-later

// Says in the log that the login screen really is on the screen, with a name or a password
// field to use. If that line never comes, installer/login.py brings the normal one back.
import GLib from 'gi://GLib';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const visible = actor => actor?.mapped && actor.has_allocation() && actor.width > 0 && actor.height > 0;

export class LoginReady {
    enable() {
        this._timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 500, () => {
            const dialog = Main.screenShield?._dialog;
            if (!visible(dialog) || !(visible(dialog._userSelectionBox) || visible(dialog._authPrompt)))
                return GLib.SOURCE_CONTINUE;
            this._timer = 0;
            console.log('orchard-login: ready');
            return GLib.SOURCE_REMOVE;
        });
    }

    disable() {
        if (this._timer)
            GLib.source_remove(this._timer);
        this._timer = 0;
    }
}
