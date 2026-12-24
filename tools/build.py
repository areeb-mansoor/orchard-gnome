#!/usr/bin/env python3
# SPDX-FileCopyrightText: 2026 Orchard contributors
# SPDX-License-Identifier: GPL-3.0-or-later
"""Build our own extensions into dist/, one folder per extension id.

Copies extensions/, runs the theme build into the desktop extension, and compiles the
settings schemas. dist/ is disposable.
"""
import json
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / 'extensions'
DIST = ROOT / 'dist'

sys.path.insert(0, str(ROOT / 'theme' / 'shell'))
import build as theme_build  # noqa: E402


def main():
    shutil.rmtree(DIST, ignore_errors=True)
    DIST.mkdir()
    for ext in sorted(p for p in SRC.iterdir() if p.is_dir()):
        dest = DIST / json.loads((ext / 'metadata.json').read_text())['uuid']
        shutil.copytree(ext, dest)
        if (dest / 'schemas').is_dir():
            subprocess.run(['glib-compile-schemas', '--strict', str(dest / 'schemas')], check=True)
        if ext.name == 'desktop':       # it carries the theme of the whole shell
            theme_build.build(dest)
        print(f'built {dest.name}')


if __name__ == '__main__':
    main()
