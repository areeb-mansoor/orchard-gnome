#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 Orchard contributors
# SPDX-License-Identifier: GPL-3.0-or-later
# "orchard login" on a complete computer: it looks right, people can log in, and when it is
# broken on purpose the normal login screen comes back by itself. Then off, and nothing is left.
# Usage: ORCHARD_VM=<folder> tests/vm/login.sh ubuntu-26.04|fedora-45|arch
# Pictures and the log go to dist-tests/login-SYSTEM/.
kind=login
. "$(dirname "$0")/steps.sh"
places() { vm run "sudo find /usr/share/gdm /etc/dconf /usr/local /etc/systemd/system /var/lib/orchard-wallpaper /var/lib/orchard-login -printf '%p %M %u %l\n' 2>/dev/null | sort >~/$1.places"; }
ready() { vm run 'for i in $(seq 60); do sudo journalctl -b -o cat --no-pager _COMM=gnome-shell | grep -q "orchard-login: ready" && exit 0; sleep 2; done; exit 1'; }
fallen() { vm run 'for i in $(seq 90); do [ -e /var/lib/orchard-login/fell-back ] && ! systemctl is-active -q orchard-login-check.service && { sleep 25; exit 0; }; sleep 2; done; exit 1'; }     # +25 s: the frozen picture stays until the login service is back
on() { in_session '~/.local/bin/orchard login' >>"$out/on.txt" 2>&1; check $? "$1"; }

login first; places before
vm copy "$pkg"; in_session 'tar xf orchard-*.tar.gz && ./orchard-*/install.sh' >"$out/install.txt" 2>&1; check $? "install"
on "orchard login"
restart; ready; check $? "the login screen says it is up"
vm run 'sudo journalctl -b -o short-precise --no-pager _COMM=gnome-shell + _SYSTEMD_UNIT=orchard-login-check.service + _SYSTEMD_UNIT=orchard-login.service; ls -la /var/lib/orchard-login; cat /etc/dconf/profile/gdm 2>/dev/null; p=$(pgrep -x gnome-shell | head -1); sudo cat /proc/$p/environ | tr "\\0" "\\n" | grep -E "XDG_DATA|DCONF"' >"$out/look.log" 2>&1
login look
[ "$(vm run 'cat /var/lib/orchard-login/tries')" = 0 ]; check $? "counted as a good start"
in_session '~/.local/bin/orchard status' | grep -q 'ok      login screen'; check $? "status knows"
grep -E "JS ERROR|had error|is undefined|is null" "$out/look.log" >"$out/errors.txt"; grep -q "gnome-shell" "$out/look.log"; check $? "there is a log to read"; [ ! -s "$out/errors.txt" ]; check $? "no errors from the login screen"
vm run 'sudo loginctl terminate-session $(loginctl show-seat seat0 -p ActiveSession --value)'; sleep 6; login logout

# 1: an add-on that never lets go. The PC must notice by itself, without a restart
E=/usr/share/gdm/greeter/gnome-shell/extensions
vm run "sudo sed -i 's/^    enable() {/    enable() {\n        while (true);/' $E/orchard-desktop@*/extension.js"
restart; fallen; check $? "frozen: it noticed"; login frozen
in_session '~/.local/bin/orchard status' | grep -q 'did not come up'; check $? "frozen: status says so"
# 2: the same, but somebody switches the PC off and on before it could notice
on "orchard login, once more"
vm run "echo 2 | sudo tee /var/lib/orchard-login/tries >/dev/null; sudo sed -i 's/^    enable() {/    enable() {\n        while (true);/' $E/orchard-desktop@*/extension.js"
restart; login impatient; vm run '[ -e /var/lib/orchard-login/fell-back ]'; check $? "impatient: normal at the third start"

in_session '~/.local/bin/orchard login off' >"$out/off.txt" 2>&1; check $? "orchard login off"; places after
vm run 'diff before.places after.places' >"$out/left.txt"; [ ! -s "$out/left.txt" ]; check $? "nothing left behind"; cat "$out/left.txt"
on "orchard login, for the uninstall"
in_session '~/.local/bin/orchard uninstall' >"$out/uninstall.txt" 2>&1; check $? "uninstall"; places end
vm run 'diff before.places end.places' >"$out/left-uninstall.txt"; [ ! -s "$out/left-uninstall.txt" ]; check $? "uninstall takes the login screen along"
restart; login end
vm stop
echo "$fails failed"; [ $fails = 0 ]
