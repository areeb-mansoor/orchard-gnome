#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 Orchard contributors
# SPDX-License-Identifier: GPL-3.0-or-later
# Installs the package in a container, uses it, removes it, and compares with the start.
# Usage: tests/container/install.sh ubuntu-26.04|fedora-45|arch     (needs `make package`)
# HARDWARE=1 adds pretend Wi-Fi and Bluetooth, DARK=1 is dark mode, OLD_PACKAGE=<folder> also
# tests updating from that version, FONTS=<folder> puts more fonts on the system.
# The three parts (see install-inside.sh) do not depend on each other and run side by side.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd); root=$(cd "$here/../.." && pwd)
sys=${1:?which system}; out="$root/dist-tests/install-$sys"; pkg="$root/dist-package/orchard-$(cat "$root/VERSION")"
[ -d "$pkg" ] || { echo "no package, run: make package"; exit 1; }
rm -rf "$out"; mkdir -p "$out"
podman build -q -t "orchard-test:$sys" -f "$here/Containerfile.$sys" "$here" >/dev/null
wall="$root/dist-tests/wallpaper.png"; [ -f "$wall" ] || { t=$(mktemp "$wall.XXXX"); python3 "$here/wallpaper.py" "$t"; chmod 644 "$t"; mv "$t" "$wall"; }
part() {
    mkdir -p "$out/$1"
    podman run --rm --network=none --shm-size=512m -e INSTALL=1 -e PART="$1" -e SIZE -e PROBE_STEPS -e HARDWARE -e DARK \
        -v "$here/inside.sh:/src/inside.sh:ro" -v "$here/install-inside.sh:/src/install-inside.sh:ro" \
        -v "$here/probe@orchard:/src/probe@orchard:ro" -v "$pkg:/src/package:ro" -v "$wall:/src/wallpaper.png:ro" -v "$out/$1:/out" ${FONTS:+-v "$FONTS:/usr/local/share/fonts/mine:ro"} ${OLD_PACKAGE:+-v "$OLD_PACKAGE:/src/old:ro"} \
        "orchard-test:$sys" sh /src/inside.sh >"$out/$1/log.txt" 2>&1 || true
}
for p in files broken use; do part $p & done; wait
cat "$out"/{files,broken,use}/log.txt >"$out/log.txt"
grep -E '^probe: (PASS|FAIL|step.*FAILED|left)|exit code' "$out/log.txt" || tail -20 "$out/log.txt"
! grep -qE '^probe: (FAIL|step.*FAILED)' "$out/log.txt" && [ "$(grep -c '^probe: PASS' "$out/log.txt")" -ge 16 ]
