#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 Orchard contributors
# SPDX-License-Identifier: GPL-3.0-or-later
# A person's whole time with Orchard on a complete computer: log in, install, restart, lock,
# unlock, uninstall, restart, and everything is as it was. Needs `vm.py build SYSTEM` first.
# Usage: ORCHARD_VM=<folder> tests/vm/real.sh ubuntu-26.04|fedora-45|arch
# Pictures and the log go to dist-tests/vm-SYSTEM/.
#   README=1               install with the commands in README.md, from the public download
#   OLD_PACKAGE=<tar.gz>   install that version first, use it, then update
[ -z "${README:-}" ] || kind=readme
[ -z "${OLD_PACKAGE:-}" ] || kind=update
. "$(dirname "$0")/steps.sh"
snap() { in_session "dconf dump / >~/$1.settings; cd; find . -path ./.cache -prune -o \( -type f -o -type l \) -printf '%p %l %s\n' | grep -vE '\.(settings|files)|^\./(Downloads/)?orchard-|tracker|localsearch|gvfs|recently-used|keyrings|/pulse/|wireplumber|dconf/user|\.journal|session-active|\.local/state|evolution|goa-|ibus|\.ssh|gtk-3\.0/bookmarks' | sort >~/$1.files"; }

in_session 'true'; login first
in_session 'gsettings set org.gnome.shell welcome-dialog-last-shown-version 999; gsettings set org.gnome.desktop.session idle-delay 0'
snap before
if [ -n "${OLD_PACKAGE:-}" ]; then
    vm copy "$OLD_PACKAGE"; in_session 'mkdir orchard-old && tar xf orchard-*.tar.gz -C orchard-old && ./orchard-old/*/install.sh && rm -r orchard-old orchard-*.tar.gz' >"$out/install-old.txt" 2>&1; check $? "install the old version"
    restart; login old
fi
if [ -n "${README:-}" ]; then       # the first two command blocks under "## Install", as they stand there
    awk '/^## Install/ {on=1} on && /^```$/ {inside=0} inside; on && /^```bash/ && n++ < 2 {inside=1}' "$root/README.md" >"$out/readme.sh"; cat "$out/readme.sh"
    vm copy "$out/readme.sh"; in_session 'bash -e readme.sh; r=$?; rm readme.sh; exit $r' >"$out/install.txt" 2>&1; check $? "install, following the README"; grep ": OK" "$out/install.txt"; check $? "the checksum is right"
else
    vm copy "$pkg"; in_session 'tar xf orchard-*.tar.gz && ./orchard-*/install.sh' >"$out/install.txt" 2>&1; check $? "install"
fi
# GNOME switches all extensions off when the shell crashes soon after a login. That must stay...
switch() { in_session 'gsettings get org.gnome.shell disable-user-extensions'; }
flag='touch $XDG_RUNTIME_DIR/gnome-shell-disable-extensions; p=$(systemctl --user show "org.gnome.Shell@*" -p MainPID --value | grep -m1 "[1-9]")'
in_session "$flag; kill -KILL \$p"; sleep 6
# (GNOME starts its switch; on Arch the switch itself can lose a race with the session ending)
vm run 'sudo journalctl -b --no-pager -o cat | grep -q "Started.*[Dd]isable GNOME Shell extensions"'; check $? "a crash still switches the add-ons off"
in_session 'gsettings set org.gnome.shell disable-user-extensions false'; login again
# ...but a shell that is slow to stop at a logout is not a crash: freeze it, then restart
in_session "$flag; kill -STOP \$p"
restart; [ "$(switch)" = false ]; check $? "a slow logout does not"
login orchard
in_session '~/.local/bin/orchard status' >"$out/status.txt" 2>&1; check $? "status"; grep -vE "^  ok" "$out/status.txt"
in_session 'for i in $(seq 40); do n=$(gnome-extensions list --user --active | wc -l); [ $n -ge 9 ] && break; sleep 1; done; echo "$n add-ons run"; [ $n -ge 9 ]'; check $? "the add-ons really run"; sleep 5; in_session 'gdbus call --session -d org.gnome.Shell -o /org/gnome/Shell -m org.freedesktop.DBus.Properties.Get org.gnome.Shell OverviewActive | grep -q false'; check $? "opens on the desktop, like a Mac"; vm shot "$out/orchard-desktop.png"
in_session 'journalctl --user -b --no-pager -o cat | grep -E "JS ERROR|Extension .* had error"' >"$out/errors.txt"; [ ! -s "$out/errors.txt" ]; check $? "no errors from the desktop"
locked() { in_session 'gdbus call --session -d org.gnome.ScreenSaver -o /org/gnome/ScreenSaver -m org.gnome.ScreenSaver.GetActive'; }
lock() { vm run 'sudo loginctl lock-sessions'; sleep 6; vm keys shift; sleep 2; }
unlocks() { vm keys o r c h a r d ret; sleep 5; [ "$(locked)" = "(false,)" ]; check $? "unlocks: $1"; }
lock; [ "$(locked)" = "(true,)" ]; check $? "locks"; vm shot "$out/lock.png"; unlocks "just typing"; vm shot "$out/unlocked.png"
lock; vm keys ret; sleep 1; unlocks "Enter to wake it first"
lock; vm keys w r o n g ret; sleep 5; vm shot "$out/lock-wrong.png"; unlocks "after a wrong password"
lock; vm keys w r o n g esc; sleep 2; unlocks "after Escape"
n=$(vm run 'sudo journalctl -b --no-pager -o cat | grep -c "Too many open files"; true'); echo "\"too many open files\": ${n:-no answer}"; [ "$n" = 0 ]; check $? "no runaway password checks"
in_session 'journalctl --user -b --no-pager -o cat | grep -E "JS ERROR" | grep -v gnome-shell-disable-extensions' >"$out/errors-lock.txt"; [ ! -s "$out/errors-lock.txt" ]; check $? "no errors from the lock screen"
in_session '~/.local/bin/orchard uninstall' >"$out/uninstall.txt" 2>&1; check $? "uninstall"
restart; login after; snap after
vm run 'diff before.settings after.settings; diff before.files after.files' >"$out/left.txt"
! grep '^[<>]' "$out/left.txt" | grep -qiE 'orchard|golden-gate|mac-control|mac-lockscreen|MacTahoe|GoldenGate|pipeline|button-layout|gnome-shell/extensions|\.themes|gtk-[34]'; check $? "nothing left behind"
vm stop
echo "$fails failed"; [ $fails = 0 ]
