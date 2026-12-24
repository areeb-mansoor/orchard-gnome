#!/bin/sh
# SPDX-FileCopyrightText: 2026 Orchard contributors
# SPDX-License-Identifier: GPL-3.0-or-later
# Runs in the container as root: a system bus, then the shell as an ordinary user.
# /src/extensions holds the extensions to test (read-only), /out receives the results.
mkdir -p /run/dbus /run/user/1000 && chown tester: /run/user/1000 && chmod 700 /run/user/1000
[ -z "${HARDWARE:-}" ] || mkdir -p /etc/dbus-1/system.d && [ -z "${HARDWARE:-}" ] || cat >/etc/dbus-1/system.d/orchard-test.conf <<'P'
<!DOCTYPE busconfig PUBLIC "-//freedesktop//DTD D-BUS Bus Configuration 1.0//EN" "http://www.freedesktop.org/standards/dbus/1.0/busconfig.dtd">
<busconfig><policy context="default"><allow own="org.freedesktop.NetworkManager"/><allow own="org.bluez"/>
<allow send_destination="org.freedesktop.NetworkManager"/><allow send_destination="org.bluez"/></policy></busconfig>
P
dbus-uuidgen --ensure; dbus-daemon --system --fork
# a pretend login service with one active session for the test user
python3 -m dbusmock --system --template logind >/out/logind.log 2>&1 &
gdbus wait --system --timeout 10 org.freedesktop.login1 || echo "probe: FAILED no login service"
gdbus call --system -d org.freedesktop.login1 -o /org/freedesktop/login1 \
    -m org.freedesktop.DBus.Mock.AddSession c1 seat0 "$(id -u tester)" tester true >/dev/null
# HARDWARE=1: pretend Wi-Fi and Bluetooth, so Control Center shows those buttons
if [ -n "${HARDWARE:-}" ]; then
    python3 -m dbusmock --system --template networkmanager >/out/network.log 2>&1 &
    python3 -m dbusmock --system --template bluez5 >/out/bluetooth.log 2>&1 &
    gdbus wait --system --timeout 10 org.freedesktop.NetworkManager; gdbus wait --system --timeout 10 org.bluez
    nm() { m=$1; shift; gdbus call --system -d org.freedesktop.NetworkManager -o /org/freedesktop/NetworkManager -m org.freedesktop.DBus.Mock.$m -- "$@"; }
    nm AddWiFiDevice wifi0 wlan0 100; w=/org/freedesktop/NetworkManager/Devices/wifi0
    nm AddAccessPoint $w ap0 Home 00:23:F8:7E:12:BB 2 2425 5400 82 0
    nm AddWiFiConnection $w home Home wpa-psk
    nm AddActiveConnection "['$w']" /org/freedesktop/NetworkManager/Settings/home /org/freedesktop/NetworkManager/AccessPoint/ap0 active0 2
    gdbus call --system -d org.bluez -o / -m org.bluez.Mock.AddAdapter hci0 test
fi
d=/srv/tester/.local/share/gnome-shell/extensions
[ -n "${INSTALL:-}" ] || { mkdir -p "$d"; cp -r /src/probe@orchard "$d/"; }; [ -d /src/extensions ] && cp -r /src/extensions/. "$d/"
chown -R tester: /srv/tester; chmod 777 /out
export LIST=$(ls "$d" 2>/dev/null | sed "s/.*/'&'/" | paste -sd,)
exec setpriv --reuid=tester --regid=tester --init-groups env HOME=/srv/tester XDG_RUNTIME_DIR=/run/user/1000 \
    LIBGL_ALWAYS_SOFTWARE=1 XDG_SESSION_ID=c1 PROBE_OUT=/out PROBE_STEPS="${PROBE_STEPS:-}" PROBE_WAIT="${PROBE_WAIT:-6}" LIST="$LIST" SIZE="${SIZE:-1920x1080}" \
    HARDWARE="${HARDWARE:-}" DARK="${DARK:-}" dbus-run-session -- sh -c '
        [ -z "$HARDWARE" ] || python3 -m dbusmock --session --template gsd_rfkill >/dev/null 2>&1 &
        [ -f /src/install-inside.sh ] && exec sh /src/install-inside.sh
        gsettings set org.gnome.shell disable-extension-version-validation true
        gsettings set org.gnome.shell welcome-dialog-last-shown-version 999
        [ -f /src/settings.ini ] && dconf load /org/gnome/shell/extensions/ </src/settings.ini
        for k in picture-uri picture-uri-dark; do gsettings set org.gnome.desktop.background $k file:///src/wallpaper.png; done
        gsettings set org.gnome.shell enabled-extensions "[$LIST]"
        timeout -k 5 40 gnome-shell --headless --virtual-monitor "$SIZE" --no-x11
        echo "exit code: $?"'
