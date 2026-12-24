// SPDX-FileCopyrightText: 2026 Orchard contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// The widgets' arithmetic: gjs -m tests/widgets/logic.js
import GLib from 'gi://GLib';
import System from 'system';
import {limitOf, pace} from '../../extensions/desktop/widgets/kinds/claude.js';
import {dayName, upcoming} from '../../extensions/desktop/widgets/kinds/events.js';
import {choose} from '../../extensions/desktop/widgets/kinds/photos.js';
import {perDay} from '../../extensions/desktop/widgets/kinds/screentime.js';
import {colorOf} from '../../extensions/desktop/widgets/draw.js';

let failed = 0;
function same(what, got, want) {
    const ok = JSON.stringify(got) === JSON.stringify(want);
    failed += !ok;
    print(`${ok ? 'ok  ' : 'FAIL'} ${what}${ok ? '' : `: ${JSON.stringify(got)}, not ${JSON.stringify(want)}`}`);
}
const at = (d, h, m = 0) => GLib.DateTime.new_local(2026, 12, d, h, m, 0);
const event = (title, start, end) => ({title, start: start.to_unix(), end: end.to_unix()});

// screen time: two days that start at 0 and 100, and the end at 200
const on = wallTimeSecs => ({newState: 1, wallTimeSecs}), off = wallTimeSecs => ({newState: 0, wallTimeSecs});
same('a session is split at midnight', perDay([on(90), off(120)], [0, 100, 200], 150), [10, 20]);
same('a session that goes on counts until now', perDay([on(110)], [0, 100, 200], 150), [0, 40]);
same('before the first day does not count', perDay([on(-50), off(-20), on(-10), off(5)], [0, 100, 200], 150), [5, 0]);

const now = at(23, 12), events = [event('over', at(23, 9), at(23, 10)), event('now', at(23, 11), at(23, 13)),
    event('since Monday', at(21, 0), at(24, 0)), event('later', at(23, 15), at(23, 16)), event('tomorrow', at(24, 9), at(24, 10))];
const days = upcoming(events.sort((a, b) => a.start - b.start), now);
same('what is over is left out, what goes on is today', days.map(d => d.events.map(e => e.title)), [['since Monday', 'now', 'later'], ['tomorrow']]);
same('names of days', [at(23, 0), at(24, 0), at(26, 0)].map(d => dayName(d, now)).slice(0, 2), ['Today', 'Tomorrow']);

const names = ['a.jpg', 'b.jpg', 'c.jpg', 'd.jpg'];
same('one picture for the whole hour', choose(names, 7, 'small'), choose([...names].reverse(), 7, 'small'));
same('all pictures get their turn', new Set(Array.from({length: 60}, (_, h) => choose(names, h, 'small'))).size, 4);
same('an empty folder', choose([], 7, 'small'), null);

same('colours', [colorOf('#ff0000'), colorOf('rgb(0,255,0)'), colorOf('red'), colorOf(null)], [[1, 0, 0, 1], [0, 1, 0, 1], null, null]);

const claude = {seven_day_used: '50', seven_day_resets: String(now.to_unix() + 3.5 * 86400)};
same('half used at half time', pace(limitOf(claude, 'seven_day', now.to_unix()), now.to_unix()), 'At this pace the week ends at 100%');
same('a limit that was reset', limitOf(claude, 'seven_day', now.to_unix() + 4 * 86400), {reset: true});

print(failed ? `${failed} failed` : 'all passed');
System.exit(failed ? 1 : 0);
