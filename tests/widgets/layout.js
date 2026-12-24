// SPDX-FileCopyrightText: 2026 Orchard contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Run: gjs -m tests/widgets/layout.js
import GLib from 'gi://GLib';
import System from 'system';
import {Grid, sizePx} from '../../extensions/desktop/widgets/grid.js';
import {Store, parse, serialize, freeId} from '../../extensions/desktop/widgets/store.js';

let failed = 0;
const same = (what, got, want) => {
    const ok = JSON.stringify(got) === JSON.stringify(want);
    failed += ok ? 0 : 1;
    print(`${ok ? 'ok  ' : 'FAIL'} ${what}${ok ? '' : `: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`}`);
};
const w = (id, size, col, row) => ({id, kind: 'clock', size, col, row, options: {}});

const g = new Grid({x: 0, y: 30, width: 1920, height: 962});
same('grid on 1920x1080', [g.cols, g.rows, g.x0, g.y0], [10, 5, 38, 60]);
same('sizes', [sizePx('small'), sizePx('medium'), sizePx('large')], [[170, 170], [356, 170], [356, 356]]);
same('place', g.xy(4, 1), [782, 246]);
same('nearest stays on the grid', [g.nearest(-500, -500, 'large'), g.nearest(9999, 9999, 'large')], [[0, 0], [8, 3]]);
same('first free fills the left column', g.firstFree('small', new Set(['0,0'])), [0, 1]);
const leftFull = new Set([0, 1, 2, 3, 4].flatMap(r => [`0,${r}`, `1,${r}`]));
same('then the columns beside it', g.firstFree('medium', leftFull), [2, 0]);
const a = w('a', 'medium', 0, 0), b = w('b', 'small', 1, 0), c = w('c', 'large', 20, 20);
same('overlap and off-screen move', [...g.arrange([a, b, c]).values()], [[0, 0], [2, 0], [8, 3]]);
same('saved places are untouched', [b.col, c.col], [1, 20]);
const tiny = new Grid({x: 0, y: 0, width: 420, height: 230});
same('tiny screen', [tiny.cols, tiny.rows, [...tiny.arrange([a, b]).values()]], [2, 1, [[0, 0], null]]);
same('nothing fits', new Grid({x: 0, y: 0, width: 50, height: 50}).firstFree('small', new Set()), null);
const all = new Set();
for (let i = 0; i < 10; i++) {
    for (let j = 0; j < 5; j++)
        all.add(`${i},${j}`);
}
same('full grid', g.freeNear(0, 0, 'small', all), null);

same('round trip', parse(serialize([a, b])), [a, b]);
same('bad entries are dropped or repaired', parse(JSON.stringify({widgets: [null, 3, {kind: 'x', size: 'huge'},
    {kind: 'clock', size: 'small', col: -4, row: 'q', options: [1]}, {kind: 'clock', id: 'clock', size: 'small'}]})),
[{id: 'clock', kind: 'clock', size: 'small', col: 0, row: 0, options: {}},
    {id: 'clock-2', kind: 'clock', size: 'small', col: 0, row: 0, options: {}}]);
same('new name', freeId('clock', [{id: 'clock'}, {id: 'clock-2'}]), 'clock-3');

const dir = GLib.dir_make_tmp('orchard-XXXXXX'), path = `${dir}/sub/widgets.json`;
const read = p => new TextDecoder().decode(GLib.file_get_contents(p)[1]);
let store = new Store(path);
await store.load();
same('no file: empty', store.widgets, []);
store.widgets.push(a);
store.save();
store.flush();
store = new Store(path);
await store.load();
same('saved and read back', store.widgets, [a]);
GLib.file_set_contents(path, '{"widgets": [');
store = new Store(path);
await store.load();
same('damaged file: empty, original kept', [store.widgets, read(`${path}.broken`)], [[], '{"widgets": [']);
for (const f of [`${path}.broken`, `${dir}/sub`, dir])
    (GLib.file_test(f, GLib.FileTest.IS_DIR) ? GLib.rmdir : GLib.unlink)(f);
print(failed ? `${failed} FAILED` : 'all passed');
System.exit(failed ? 1 : 0);
