#!/bin/sh
# SPDX-FileCopyrightText: 2026 Orchard contributors
# SPDX-License-Identifier: GPL-3.0-or-later
# Installs Orchard for the current user. No administrator rights needed.
command -v python3 >/dev/null || { echo "Orchard needs python3. Install it with your package manager and try again."; exit 1; }
exec python3 "$(dirname "$0")/orchard.py" install "$@"
