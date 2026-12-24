#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 Orchard contributors
# SPDX-License-Identifier: GPL-3.0-or-later
# Runs GNOME Shell without a screen in a container and reports what happened.
# Usage: tests/container/run.sh ubuntu-26.04|fedora-45|arch [bare]
#   bare: the shell with only the probe, without Orchard's extensions
# EXTENSIONS=<folder> tests that folder instead of dist/
# PROBE_STEPS=spotlight,controls,calendar,off opens those one by one and takes pictures
# SETTINGS=<file> loads a dconf dump of /org/gnome/shell/extensions/ first
# Output: dist-tests/<system>[-bare]/desktop.png and log.txt
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd); root=$(cd "$here/../.." && pwd)
sys=${1:?which system}; out="$root/dist-tests/$sys${2:+-$2}"
rm -rf "$out"; mkdir -p "$out"
podman build -q -t "orchard-test:$sys" -f "$here/Containerfile.$sys" "$here" >/dev/null
mounts=(-v "$here/inside.sh:/src/inside.sh:ro" -v "$here/probe@orchard:/src/probe@orchard:ro" -v "$out:/out")
[ "${2:-}" = bare ] || mounts+=(-v "${EXTENSIONS:-$root/dist}:/src/extensions:ro")
wall="$root/dist-tests/wallpaper.png"; [ -f "$wall" ] || { t=$(mktemp "$wall.XXXX"); python3 "$here/wallpaper.py" "$t"; chmod 644 "$t"; mv "$t" "$wall"; }
mounts+=(-v "$wall:/src/wallpaper.png:ro")
[ -z "${SETTINGS:-}" ] || mounts+=(-v "$SETTINGS:/src/settings.ini:ro")
podman run --rm --network=none --shm-size=512m -e SIZE -e PROBE_WAIT -e PROBE_STEPS -e HARDWARE -e DARK "${mounts[@]}" \
    "orchard-test:$sys" sh /src/inside.sh >"$out/log.txt" 2>&1 || true
grep -E '^probe:|exit code|JS ERROR' "$out/log.txt" || tail -20 "$out/log.txt"
