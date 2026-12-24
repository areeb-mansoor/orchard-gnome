// SPDX-FileCopyrightText: 2026 Orchard contributors
// SPDX-License-Identifier: GPL-3.0-or-later

// What the mouse does.
//   Pointer    on a widget: click opens its app (or, while editing, its settings), holding
//              starts editing, dragging moves it, the right button opens its menu.
//   DesktopHold  holding an empty spot of the desktop starts editing.
import Clutter from 'gi://Clutter';
import GdkPixbuf from 'gi://GdkPixbuf';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Mtk from 'gi://Mtk';
import Shell from 'gi://Shell';

const HOLD_MS = 500;
const MOVE_PX = 6;          // less than this is a shaky click, not a drag

export class Pointer {
    constructor(desk) {
        this._desk = desk;
    }

    handle(card, event) {
        switch (event.type()) {
        case Clutter.EventType.BUTTON_PRESS:
            return this._press(card, event);
        case Clutter.EventType.MOTION:
            return this._move(card, event);
        case Clutter.EventType.BUTTON_RELEASE:
            return this._release(card, event);
        }
        return Clutter.EVENT_PROPAGATE;
    }

    _press(card, event) {
        const [x, y] = event.get_coords();
        if (event.get_button() === Clutter.BUTTON_SECONDARY) {
            this.cancel();
            this._desk.openMenu(card, x, y);
            return Clutter.EVENT_STOP;
        }
        if (event.get_button() !== Clutter.BUTTON_PRIMARY)
            return Clutter.EVENT_PROPAGATE;
        this.begin(card, x, y);
        if (!this._desk.editing) {
            this._holdId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, HOLD_MS, () => {
                this._holdId = 0;
                // still pressed: from here the widget can be dragged, and letting go is no click
                this._held = true;
                this._desk.startEdit();
                return GLib.SOURCE_REMOVE;
            });
        }
        return Clutter.EVENT_STOP;
    }

    /// Follows the pointer from here on; also used for a widget dragged out of the gallery
    begin(card, x, y, dragging = false) {
        this.cancel();
        this._card = card;
        this._start = [x, y];
        this._offset = [x - card.x, y - card.y];
        this._dragging = this._held = false;
        this._grab = global.stage.grab(card);
        card.connectObject('destroy', () => this.cancel(), this);
        if (dragging)
            this._startDrag();
    }

    _startDrag() {
        this._dragging = true;
        this._stopHold();
        this._desk.dragBegin(this._card);
    }

    _move(card, event) {
        if (card !== this._card)
            return Clutter.EVENT_PROPAGATE;
        const [x, y] = event.get_coords();
        if (!this._dragging && Math.hypot(x - this._start[0], y - this._start[1]) > MOVE_PX)
            this._startDrag();
        if (this._dragging) {
            card.set_position(Math.round(x - this._offset[0]), Math.round(y - this._offset[1]));
            this._desk.dragMove(card);
        }
        return Clutter.EVENT_STOP;
    }

    _release(card, event) {
        if (card !== this._card || event.get_button() !== Clutter.BUTTON_PRIMARY)
            return Clutter.EVENT_PROPAGATE;
        const {_dragging: dragging, _held: held} = this;
        this.cancel(false);
        if (dragging)
            this._desk.dragEnd(card);
        else if (!held)
            this._desk.clicked(card, ...event.get_coords());
        return Clutter.EVENT_STOP;
    }

    _stopHold() {
        if (this._holdId)
            GLib.source_remove(this._holdId);
        this._holdId = 0;
    }

    /// Lets go. A drag that is cut short puts the widget back where it was.
    cancel(back = true) {
        this._stopHold();
        const card = this._card;
        if (!card)
            return;
        this._card = null;
        card.disconnectObject(this);
        this._grab?.dismiss();
        this._grab = null;
        if (back && this._dragging && !card._gone)
            this._desk.dragCancel(card);
        this._dragging = false;
    }
}

const POLL_MS = 60;
const IDLE_MS = 1500;
const LOOK_PX = 24;         // the square around the pointer that has to be empty

const isDesktop = window => window?.window_type === Meta.WindowType.DESKTOP;

/// Desktop icons (Ubuntu's DING) cover the whole desktop with a window of their own, and a
/// press on it never reaches the shell. That window gets the focus with the press, so while
/// it has the focus this looks at the pointer itself. Whether there is an icon under the
/// pointer shows in the window's own pixels: they are transparent everywhere else.
export class DesktopHold {
    constructor(onHold) {
        this._onHold = onHold;
    }

    enable() {
        this._idle = global.backend.get_core_idle_monitor();
        global.display.connectObject('notify::focus-window', () => this._follow(), this);
        this._follow();
    }

    disable() {
        global.display.disconnectObject(this);
        this._window?.disconnectObject(this);
        this._window = null;
        if (this._pollId)
            GLib.source_remove(this._pollId);
        this._pollId = 0;
        if (this._watchId)
            this._idle.remove_watch(this._watchId);
        this._watchId = 0;
        this._onHold = null;
    }

    _follow() {
        this._window?.disconnectObject(this);
        this._window = global.display.focus_window;
        // the icons' window can have the focus before it is marked as a desktop window
        this._window?.connectObject('notify::window-type', () => this._start(), this);
        this._start();
    }

    _start() {
        if (!this._pollId && !this._watchId && this._onHold && isDesktop(global.display.focus_window))
            this._pollId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, POLL_MS, () => this._poll());
    }

    _poll() {
        const [x, y, state] = global.get_pointer();
        const pressed = !!(state & Clutter.ModifierType.BUTTON1_MASK), now = GLib.get_monotonic_time() / 1000;
        if (!isDesktop(global.display.focus_window)) {
            this._down = null;
            this._pollId = 0;
            return GLib.SOURCE_REMOVE;
        }
        if (!pressed) {
            this._down = null;
            // nobody at the mouse: sleep until there is
            if (this._idle.get_idletime() > IDLE_MS) {
                this._pollId = 0;
                this._watchId ||= this._idle.add_user_active_watch(() => {
                    this._watchId = 0;
                    this._start();
                });
                return GLib.SOURCE_REMOVE;
            }
        } else if (!this._down) {
            this._down = {x, y, since: now};
        } else if (this._down.since && Math.hypot(x - this._down.x, y - this._down.y) > MOVE_PX) {
            this._down.since = 0;       // a selection, or an icon being dragged
        } else if (this._down.since && now - this._down.since > HOLD_MS) {
            this._down.since = 0;
            this._check(x, y).catch(e => logError(e, 'orchard: could not look under the pointer'));
        }
        return GLib.SOURCE_CONTINUE;
    }

    async _check(x, y) {
        if (await isEmptyDesktop(x, y))
            this._onHold?.();
    }
}

async function isEmptyDesktop(x, y) {
    // something of the shell or an app is in the way
    const hit = global.stage.get_actor_at_pos(Clutter.PickMode.REACTIVE, x, y);
    const actor = global.window_group.get_children().find(a => isDesktop(a.meta_window) && a.contains(hit));
    if (!actor)
        return false;
    const rect = actor.meta_window.get_buffer_rect(), half = LOOK_PX / 2;
    const left = Math.max(0, x - rect.x - half), top = Math.max(0, y - rect.y - half);
    const clip = new Mtk.Rectangle({x: left, y: top,
        width: Math.min(LOOK_PX, rect.width - left), height: Math.min(LOOK_PX, rect.height - top)});
    const content = actor.paint_to_content(clip);
    const stream = Gio.MemoryOutputStream.new_resizable();
    await new Promise((resolve, reject) => {
        Shell.Screenshot.composite_to_stream(content.get_texture(), 0, 0, -1, -1, 1, null, 0, 0, 1, stream, (_o, result) => {
            try {
                resolve(Shell.Screenshot.composite_to_stream_finish(result));
            } catch (e) {
                reject(e);
            }
        });
    });
    stream.close(null);
    const image = GdkPixbuf.Pixbuf.new_from_stream(Gio.MemoryInputStream.new_from_bytes(stream.steal_as_bytes()), null);
    if (!image.get_has_alpha())
        return false;
    const pixels = image.get_pixels(), stride = image.get_rowstride();
    for (let j = 0; j < image.get_height(); j++) {
        for (let i = 0; i < image.get_width(); i++) {
            if (pixels[j * stride + i * 4 + 3] > 8)
                return false;
        }
    }
    return true;
}
