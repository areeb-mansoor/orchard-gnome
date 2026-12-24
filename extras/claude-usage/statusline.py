#!/usr/bin/env python3
# SPDX-FileCopyrightText: 2026 Orchard contributors
# SPDX-License-Identifier: GPL-3.0-or-later
"""Status line for Claude Code that also feeds the Claude usage desktop widget.

Claude Code runs this after each reply and passes a JSON description of the
session on standard input. On Pro, Max and Ultra plans that includes how much of
the 5-hour and weekly limits is used and when they reset. Those four numbers,
the time, and where the week stood this morning are saved for the widget; nothing else in the JSON is stored, and
nothing is sent anywhere.

Documented at https://code.claude.com/docs/en/statusline
"""
import fcntl
import json
import os
import sys
import time

WINDOWS = {'five_hour': '5h', 'seven_day': 'week'}
STALE_AFTER = 15 * 60     # seconds
CACHE = os.path.join(os.environ.get('XDG_CACHE_HOME') or os.path.expanduser('~/.cache'),
                     'orchard', 'claude-usage')


def load(path):
    """The saved key=value lines, numbers only."""
    values = {}
    try:
        with open(path) as f:
            for line in f:
                key, _, value = line.strip().partition('=')
                try:
                    values[key] = float(value)
                except ValueError:
                    pass
    except OSError:
        pass
    return values


def merge(saved, limits, now):
    """The newest known numbers.

    Several sessions can be open, and an idle one repeats what it last heard. Use
    within a window normally only grows, so a later reset time wins, then a higher
    number. A lower one is believed once the saved one is a while old: Anthropic
    sometimes hands back usage early.
    """
    result = dict(saved)
    for name in WINDOWS:
        window = limits.get(name)
        if not isinstance(window, dict):
            continue
        used, resets = window.get('used_percentage'), window.get('resets_at')
        if not isinstance(used, (int, float)) or not isinstance(resets, (int, float)):
            continue
        old = (saved.get(f'{name}_resets', 0), saved.get(f'{name}_used', -1))
        # reset times can differ by a few seconds between replies
        same_window = abs(resets - old[0]) <= 60
        stale = now - saved.get('updated', 0) > STALE_AFTER
        newer = resets > old[0] + 60 or (same_window and (used >= old[1] or stale))
        if newer:
            result[f'{name}_used'] = used
            result[f'{name}_resets'] = resets
            result['updated'] = now
    return with_today(saved, result, now)


def with_today(saved, result, now):
    """Remember where the week stood when today began, so the widget can say what today cost."""
    if 'seven_day_used' not in result:
        return result
    day = int(time.strftime('%Y%m%d', time.localtime(now)))
    if saved.get('day') != day:
        # the last number of an earlier day, or on the very first day the first one seen
        result['day'], result['day_start_used'] = day, saved.get('seven_day_used', result['seven_day_used'])
    if result.get('seven_day_resets', 0) > saved.get('seven_day_resets', result['seven_day_resets']) + 60:
        result['day_start_used'] = 0        # a new week began
    result['day_start_used'] = min(result['day_start_used'], result['seven_day_used'])
    return result


def save(path, values):
    tmp = f'{path}.{os.getpid()}.tmp'
    with open(tmp, 'w') as f:
        f.writelines(f'{k}={v:g}\n' if k.endswith('_used') else f'{k}={int(v)}\n'
                     for k, v in sorted(values.items()))
    os.replace(tmp, path)


def summary(values, now):
    return ' · '.join(f"{label} {round(values[f'{name}_used'])}%" for name, label in WINDOWS.items()
                      if values.get(f'{name}_resets', 0) > now and f'{name}_used' in values)


def main():
    try:
        data = json.load(sys.stdin)
    except ValueError:
        return
    limits = data.get('rate_limits') if isinstance(data, dict) else None
    now = time.time()
    try:
        os.makedirs(os.path.dirname(CACHE), exist_ok=True)
        with open(CACHE + '.lock', 'w') as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            saved = load(CACHE)
            values = merge(saved, limits if isinstance(limits, dict) else {}, now)
            if values != saved:
                save(CACHE, values)
    except OSError:
        return              # a full or read-only disk must not break the status line
    print(summary(values, now))


if __name__ == '__main__':
    main()
