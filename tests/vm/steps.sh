# SPDX-FileCopyrightText: 2026 Orchard contributors
# SPDX-License-Identifier: GPL-3.0-or-later
# What the tests on complete computers share: real.sh and login.sh read this file.
# $1 is the system; `out` may be set before.
set -uo pipefail
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd); root=$(cd "$here/../.." && pwd)
sys=${1:?which system}; out="$root/dist-tests/${kind:-vm}-$sys"; pkg="$root/dist-package/orchard-${PACKAGE:-$(cat "$root/VERSION")}.tar.gz"
rm -rf "$out"; mkdir -p "$out"; fails=0
[ "$(awk '/MemAvailable/ {print int($2/1024)}' /proc/meminfo)" -gt 5000 ] || { echo "not enough free memory for a test computer (one at a time!)"; exit 1; }
vm() { local what=$1; shift; python3 "$here/vm.py" "$what" "$sys" "$@"; }
in_session() { vm run "export XDG_RUNTIME_DIR=/run/user/\$(id -u) DBUS_SESSION_BUS_ADDRESS=unix:path=/run/user/\$(id -u)/bus; $1"; }
check() { if [ "$1" = 0 ]; then echo "PASS $2"; else echo "FAIL $2"; fails=$((fails + 1)); fi; }
# the tester's own desktop is the one on the screen, and it answers
session_up() { in_session 'for i in $(seq '${1:-200}'); do n=$(loginctl show-seat seat0 -p ActiveSession --value); [ "$(loginctl show-session "$n" -p Name --value 2>/dev/null)" = tester ] && gdbus call --session -d org.gnome.Shell -o /org/gnome/Shell -m org.freedesktop.DBus.Peer.Ping >/dev/null 2>&1 && exit 0; sleep 1; done; exit 1'; }
drawn() {       # the screen shows something and has stopped changing (but for the widgets on the left)
    local now="$out/now.png" old="$out/old.png" ok=1; rm -f "$old"
    for _ in $(seq 100); do
        vm shot "$now" 2>/dev/null; sleep 1.5
        if [ "$(magick "$now" -crop 1800x900+60+60 -format '%[fx:mean>0.05]' info: 2>/dev/null)" = 1 ]; then
            [ -f "$old" ] && magick compare -metric RMSE "$old[1200x900+700+60]" "$now[1200x900+700+60]" null: 2>&1 | awk -F'[()]' '{exit !($2 != "" && $2 < 0.008)}' && { ok=0; break; }
            mv "$now" "$old"
        else rm -f "$old"; fi
    done; rm -f "$now" "$old"; return $ok; }
login() {       # at the login screen, with the keyboard, like a person
    drawn; r=$?; check $r "$1: login screen is up"; vm shot "$out/$1-login.png"; vm keys ret; sleep 4; vm keys o r c h a r d ret
    session_up 45; r=$?     # a slow computer can miss the first letters; a person would type again
    [ $r = 0 ] || { echo "$1: typed the password a second time"; vm shot "$out/$1-second.png"; vm keys esc; sleep 5; vm keys ret; sleep 8; vm keys o r c h a r d ret; session_up; r=$?; }
    check $r "$1: logged in"; drawn; check $? "$1: desktop is drawn"; vm shot "$out/$1-desktop.png"
    [ $r = 0 ] || { echo "stopped here: without a login the rest says nothing"; vm stop; exit 1; }
}
restart() { vm run 'sudo systemctl reboot' >/dev/null 2>&1; sleep 12; for _ in $(seq 40); do vm run true >/dev/null 2>&1 && return; sleep 2; done; }

trap 'vm stop' EXIT     # never leave one running: it holds 3 GB
vm stop; vm reset; vm start; vm run 'mkdir -p ~/.config; echo yes >~/.config/gnome-initial-setup-done; mkdir -p ~/.config/autostart; for f in /etc/xdg/autostart/*initial-setup* /etc/xdg/autostart/*welcome*; do [ -e "$f" ] && printf "[Desktop Entry]\nType=Application\nName=off\nHidden=true\n" >~/.config/autostart/$(basename "$f"); done; true'
# Ubuntu's animated "what's new" window never holds still for a picture
vm run 'sudo chmod 0 /usr/libexec/gnome-initial-setup 2>/dev/null; true'
