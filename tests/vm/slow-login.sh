#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 Orchard contributors
# SPDX-License-Identifier: GPL-3.0-or-later
# "orchard login" on a computer with a slow disk: the look must still come up, not be given up on.
# Usage: ORCHARD_VM=<folder> [SLOW=8] [TURNS=2] [PACKAGE=version] tests/vm/slow-login.sh SYSTEM     (SLOW is MB per second)
kind=slow
. "$(dirname "$0")/steps.sh"
login first
vm copy "$pkg"; in_session 'tar xf orchard-*.tar.gz && ./orchard-*/install.sh && ~/.local/bin/orchard login' >"$out/install.txt" 2>&1; check $? "install and orchard login"
for turn in $(seq ${TURNS:-2}); do
    vm run 'sudo systemctl poweroff' >/dev/null 2>&1; sleep 8; vm stop; SLOW_DISK=${SLOW:-8} vm start
    vm run 'for i in $(seq 220); do [ -e /var/lib/orchard-login/fell-back ] || [ "$(cat /var/lib/orchard-login/tries)" = 0 ] && exit 0; sleep 3; done; exit 1'; check $? "start $turn: decided"
    vm run '[ ! -e /var/lib/orchard-login/fell-back ]'; check $? "start $turn: the look stayed"
    vm shot "$out/start-$turn.png"
    vm run 'sudo journalctl -b -o short-precise --no-pager; cat /var/lib/orchard-login/fell-back 2>/dev/null' >"$out/start-$turn.log" 2>&1
done
vm stop
echo "$fails failed"; [ $fails = 0 ]
