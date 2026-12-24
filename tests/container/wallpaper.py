#!/usr/bin/env python3
# SPDX-FileCopyrightText: 2026 Orchard contributors
# SPDX-License-Identifier: GPL-3.0-or-later
"""Writes a test wallpaper: soft colour fields with sharp stripes, so blur, tint and
edges of the glass can be seen and measured. Usage: wallpaper.py OUT.png [W H]"""
import struct
import sys
import zlib

out, (w, h) = sys.argv[1], map(int, sys.argv[2:4] or (1920, 1080))
rows = bytearray()
for y in range(h):
    rows.append(0)
    for x in range(w):
        if (x // 60 + y // 60) % 4 == 0:
            rows += bytes((235, 235, 225))
        else:
            rows += bytes((40 + 200 * x // w, 60 + 120 * y // h, 220 - 150 * x // w))


def chunk(kind, data):
    return struct.pack('>I', len(data)) + kind + data + struct.pack('>I', zlib.crc32(kind + data))


with open(out, 'wb') as f:
    f.write(b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0))
            + chunk(b'IDAT', zlib.compress(bytes(rows), 6)) + chunk(b'IEND', b''))
