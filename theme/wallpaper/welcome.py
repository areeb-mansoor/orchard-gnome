#!/usr/bin/env python3
# SPDX-FileCopyrightText: 2026 Orchard contributors
# SPDX-License-Identifier: GPL-3.0-or-later
"""Draws the wallpaper people see first: Orchard Folds, out of focus, saying how to add Apple's own.

Usage: welcome.py WIDTH HEIGHT NAME INTER.ttf      (writes NAME-light.jpg and NAME-dark.jpg)

The pictures in this folder were made with: welcome.py 5120 3200 welcome InterVariable.ttf
(the font from vendor/lock.json). Everything is measured on a 1920 wide screen.
"""
import sys
import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont
import folds

W, H = folds.W, folds.H
K = W / 1920
LINES = [('This is not the Mac wallpaper.', 54, 700, 1.0), ("Apple\u2019s own pictures can\u2019t come with Orchard.", 23, 500, .85), ('To add them, open Terminal and type', 23, 500, .85)]
COMMAND = 'orchard apple'
SMALL = 'Happy without them?  orchard wallpaper folds'


def font(size, weight):
    f = ImageFont.truetype(sys.argv[4], round(size * K))
    f.set_variation_by_axes([min(32, max(14, size)), weight])
    return f


def say(picture, y, text, size, weight, strength):
    f = font(size, weight)
    ImageDraw.Draw(picture, 'RGBA').text((W / 2, y * K), text, font=f, fill=(255, 255, 255, round(255 * strength)), anchor='mm')


for name, colours, dim in (('light', folds.light, .60), ('dark', folds.dark, .85)):
    picture = folds.make(colours).filter(ImageFilter.GaussianBlur(26 * K))
    picture = Image.blend(Image.new('RGB', picture.size, (22, 18, 34)), picture, dim)
    grain = np.random.default_rng(7).normal(0, 1.6, (H, W, 1))          # against stripes in the soft parts
    picture = Image.fromarray(np.clip(np.asarray(picture) + grain, 0, 255).astype(np.uint8))
    mid = H / K / 2 - 60
    say(picture, mid - 78, *LINES[0])
    say(picture, mid - 14, *LINES[1])
    say(picture, mid + 18, *LINES[2])
    # the command, on a plate like a terminal line
    f = font(34, 600)
    w, h = f.getlength(COMMAND) / K + 76, 74
    box = [W / 2 - w / 2 * K, (mid + 64) * K, W / 2 + w / 2 * K, (mid + 64 + h) * K]
    plate = Image.new('RGBA', picture.size)
    ImageDraw.Draw(plate).rounded_rectangle(box, radius=h / 2 * K, fill=(12, 10, 20, 150), outline=(255, 255, 255, 90), width=round(1.5 * K))
    picture = Image.alpha_composite(picture.convert('RGBA'), plate).convert('RGB')
    say(picture, mid + 64 + h / 2, COMMAND, 34, 600, 1.0)
    say(picture, mid + 176, SMALL, 16, 500, .65)
    picture.save(f'{sys.argv[3]}-{name}.jpg', quality=92, subsampling=0)
