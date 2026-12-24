// SPDX-FileCopyrightText: 2026 Orchard contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Draws every widget in every size into a picture, without a desktop:
//   gjs -m tests/widgets/render.js out.png [font] [scale] [live]
// "live" shows this computer's real numbers instead of samples.
import Cairo from 'cairo';
import GLib from 'gi://GLib';
import System from 'system';
import {KINDS, optionsFor} from '../../extensions/desktop/widgets/kinds/index.js';
import {Painter} from '../../extensions/desktop/widgets/draw.js';
import {Agenda} from '../../extensions/desktop/widgets/agenda.js';
import {Music} from '../../extensions/desktop/widgets/music.js';
import {Pictures} from '../../extensions/desktop/widgets/pictures.js';
import {sizePx, GAP} from '../../extensions/desktop/widgets/grid.js';

const [out, family = 'sans-serif', scale = '1', live] = System.programArgs;
const wait = ms => new Promise(r => GLib.timeout_add(0, ms, () => { r(); return false; }));
const s = Number(scale), kinds = [...KINDS.values()];
const surface = new Cairo.ImageSurface(Cairo.Format.ARGB32, Math.round(960 * s), Math.round((kinds.length * 372 + 16) * s));
const cr = new Cairo.Context(surface);
cr.scale(s, s);
cr.setSourceRGB(0.27, 0.30, 0.42);
cr.paint();
let failed = 0;
const agenda = live ? new Agenda() : null, music = live ? new Music() : null, pictures = new Pictures();
const all = kinds.flatMap((kind, row) => {
    let x = GAP;
    return ['small', 'medium', 'large'].filter(z => kind.sizes.includes(z)).map(size => {
        const at = [x, GAP + row * 372];
        x += sizePx(size)[0] + GAP;
        return {kind, size, at};
    });
});
// all at once, so waiting for real numbers takes a few seconds in all
await Promise.all(all.map(async item => {
    const {kind, size} = item;
    const saved = live && kind.id === 'weather' ? {city: {name: 'London', lat: 51.51, lon: -0.13}} : {};
    item.widget = new kind({options: optionsFor(kind, saved), size, demo: !live, now: GLib.DateTime.new_now_local(),
        clock: () => GLib.get_monotonic_time() / 1e6, redraw: () => {}, weekStart: 1, agenda, music, network: () => null,
        picture: (uri, side) => pictures.get(uri, side, () => {}), appIcon: () => null, favorites: () => [], openApp: () => true, spot: () => {}});
    for (let i = 0; i < (live ? 8 : 1); i++) {
        await item.widget.update?.();
        if (live)
            await wait(500);
    }
}));
if (live) {
    // pictures are asked for while drawing
    const nowhere = new Cairo.Context(new Cairo.ImageSurface(Cairo.Format.ARGB32, 8, 8));
    all.filter(i => ['photos', 'music'].includes(i.kind.id)).forEach(i => i.widget.draw(new Painter(nowhere, family, i.kind.paper), ...sizePx(i.size)));
    await wait(1500);
}
for (const {kind, size, at, widget} of all) {
    const [w, h] = sizePx(size);
    cr.save();
    cr.translate(...at);
    try {
        const p = new Painter(cr, family, kind.paper);
        if (!kind.paper) {
            p.roundRect(0, 0, w, h, 22);
            p.set([0.2, 0.2, 0.26, 0.75]);
            cr.fill();
        }
        const t = GLib.get_monotonic_time();
        widget.draw(p, w, h);
        print(`ok   ${kind.id} ${size} ${((GLib.get_monotonic_time() - t) / 1000).toFixed(1)} ms`);
        widget.destroy?.();
    } catch (e) {
        failed++;
        print(`FAIL ${kind.id} ${size}: ${e}\n${e.stack}`);
    }
    cr.restore();
}
surface.writeToPNG(out);
System.exit(failed ? 1 : 0);
