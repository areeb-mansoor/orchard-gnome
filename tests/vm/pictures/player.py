#!/usr/bin/env python3
# SPDX-FileCopyrightText: 2026 Orchard contributors
# SPDX-License-Identifier: GPL-3.0-or-later
"""A music player that plays nothing: a made-up song for the pictures. player.py COVER.jpg"""
import sys
import time
from gi.repository import Gio, GLib

BASE, PLAYER, PATH = 'org.mpris.MediaPlayer2', 'org.mpris.MediaPlayer2.Player', '/org/mpris/MediaPlayer2'
XML = f'''<node><interface name="{BASE}"><method name="Raise"/><method name="Quit"/>
<property name="Identity" type="s" access="read"/><property name="DesktopEntry" type="s" access="read"/>
<property name="CanQuit" type="b" access="read"/><property name="CanRaise" type="b" access="read"/><property name="HasTrackList" type="b" access="read"/>
<property name="SupportedUriSchemes" type="as" access="read"/><property name="SupportedMimeTypes" type="as" access="read"/></interface>
<interface name="{PLAYER}"><method name="Next"/><method name="Previous"/><method name="Pause"/><method name="PlayPause"/><method name="Stop"/><method name="Play"/>
<method name="Seek"><arg type="x" direction="in"/></method><method name="SetPosition"><arg type="o" direction="in"/><arg type="x" direction="in"/></method>
<property name="PlaybackStatus" type="s" access="read"/><property name="Metadata" type="a{{sv}}" access="read"/><property name="Position" type="x" access="read"/>
<property name="Volume" type="d" access="read"/><property name="Rate" type="d" access="read"/>
''' + ''.join(f'<property name="{n}" type="b" access="read"/>' for n in ('CanGoNext', 'CanGoPrevious', 'CanPlay', 'CanPause', 'CanSeek', 'CanControl')) + '</interface></node>'
start, V = time.time() - 74, GLib.Variant
song = V('a{sv}', {'mpris:trackid': V('o', '/orchard/song'), 'mpris:length': V('x', 218_000_000), 'mpris:artUrl': V('s', Gio.File.new_for_path(sys.argv[1]).get_uri()),
                   'xesam:title': V('s', 'Fog Over the Bay'), 'xesam:artist': V('as', ['The Orchard Tapes']), 'xesam:album': V('s', 'West of Here')})
values = {'Identity': V('s', 'Music'), 'DesktopEntry': V('s', 'org.gnome.Rhythmbox3'), 'CanQuit': V('b', False), 'CanRaise': V('b', False), 'HasTrackList': V('b', False),
          'SupportedUriSchemes': V('as', []), 'SupportedMimeTypes': V('as', []), 'PlaybackStatus': V('s', 'Playing'), 'Metadata': song, 'Volume': V('d', 1), 'Rate': V('d', 1)}


def get(_bus, _who, _path, _iface, name):
    return V('x', int((time.time() - start) * 1e6) % 218_000_000) if name == 'Position' else values.get(name, V('b', True))


bus = Gio.bus_get_sync(Gio.BusType.SESSION)
for interface in Gio.DBusNodeInfo.new_for_xml(XML).interfaces:
    bus.register_object(PATH, interface, lambda *a: a[-1].return_value(None), get, None)
Gio.bus_own_name_on_connection(bus, BASE + '.orchard', 0, None, None)
GLib.MainLoop().run()
