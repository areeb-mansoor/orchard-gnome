// SPDX-FileCopyrightText: 2026 Orchard contributors
// SPDX-License-Identifier: GPL-3.0-or-later

// GNOME Shell 50 ends when an actor goes away while an event is being delivered to it, so
// whatever a click removes is removed a little later.
import GLib from 'gi://GLib';

/// before() runs right before the actor goes
export function destroyLater(actor, ms = 0, before = null) {
    let gone = false;
    actor.connect('destroy', () => (gone = true));
    GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
        if (!gone) {
            before?.();
            actor.destroy();
        }
        return GLib.SOURCE_REMOVE;
    });
}
