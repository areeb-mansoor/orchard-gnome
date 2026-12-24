#!/usr/bin/env python3
# SPDX-FileCopyrightText: 2026 Orchard contributors
# SPDX-License-Identifier: GPL-3.0-or-later
"""Runs the JavaScript from standard input inside GNOME Shell, through the stage add-on (test computers only)."""
import sys
from gi.repository import Gio, GLib
b=Gio.bus_get_sync(Gio.BusType.SESSION)
print(b.call_sync('orchard.Stage','/orchard/Stage','orchard.Stage','Run',GLib.Variant('(s)',(sys.stdin.read(),)),None,0,120000).unpack()[0])
