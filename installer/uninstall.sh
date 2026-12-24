#!/bin/sh
# SPDX-FileCopyrightText: 2026 Orchard contributors
# SPDX-License-Identifier: GPL-3.0-or-later
# Removes Orchard and puts the previous settings back.
exec python3 "$(dirname "$0")/orchard.py" uninstall "$@"
