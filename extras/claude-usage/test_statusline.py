#!/usr/bin/env python3
# SPDX-FileCopyrightText: 2026 Orchard contributors
# SPDX-License-Identifier: GPL-3.0-or-later
"""python3 extras/claude-usage/test_statusline.py"""
import json
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path

SCRIPT = Path(__file__).with_name('statusline.py')
NOW = int(time.time())
SOON, WEEK = NOW + 7200, NOW + 400000


def limits(five=None, week=None):
    out = {}
    if five:
        out['five_hour'] = {'used_percentage': five[0], 'resets_at': five[1]}
    if week:
        out['seven_day'] = {'used_percentage': week[0], 'resets_at': week[1]}
    return {'session_id': 'secret', 'cwd': '/private', 'rate_limits': out}


class StatusLine(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.dir.cleanup)
        self.file = Path(self.dir.name) / 'orchard' / 'claude-usage'

    def run_with(self, data):
        text = data if isinstance(data, str) else json.dumps(data)
        done = subprocess.run([sys.executable, SCRIPT], input=text, text=True, capture_output=True,
                              env={'XDG_CACHE_HOME': self.dir.name}, check=True)
        self.assertEqual(done.stderr, '')
        return done.stdout.strip()

    def saved(self):
        return dict(line.split('=') for line in self.file.read_text().split())

    def test_normal(self):
        self.assertEqual(self.run_with(limits((23.4, SOON), (41, WEEK))), '5h 23% · week 41%')
        self.assertEqual(set(self.saved()), {'five_hour_used', 'five_hour_resets', 'seven_day_used',
                                             'seven_day_resets', 'updated', 'day', 'day_start_used'})

    def test_missing_data_keeps_what_is_known(self):
        self.run_with(limits((23, SOON), (41, WEEK)))
        for data in ({}, {'rate_limits': None}, limits(week=(42, WEEK)), 'not json', '[]'):
            self.run_with(data)
        self.assertEqual((self.saved()['five_hour_used'], self.saved()['seven_day_used']), ('23', '42'))

    def test_no_limits_at_all(self):
        self.assertEqual(self.run_with({'model': {}}), '')
        self.assertFalse(self.file.exists())

    def test_idle_session_does_not_win(self):
        self.run_with(limits((60, SOON)))
        self.run_with(limits((20, SOON + 5)))           # same window, older number
        self.run_with(limits((99, SOON - 18000)))       # an earlier window
        self.assertEqual(self.saved()['five_hour_used'], '60')

    def test_new_window_wins(self):
        self.run_with(limits((90, SOON)))
        self.assertEqual(self.run_with(limits((2, SOON + 18000))), '5h 2%')

    def test_lower_number_is_believed_later(self):
        self.run_with(limits((60, SOON)))
        text = self.file.read_text()
        self.file.write_text(text.replace(self.saved()['updated'], str(NOW - 1000)))
        self.assertEqual(self.run_with(limits((5, SOON))), '5h 5%')

    def test_passed_reset_is_not_shown(self):
        self.assertEqual(self.run_with(limits((50, NOW - 10), (41, WEEK))), 'week 41%')

    def test_today(self):
        sys.path.insert(0, str(SCRIPT.parent))
        from statusline import merge
        day = 86400
        first = merge({}, limits(week=(40, WEEK))['rate_limits'], NOW)
        self.assertEqual(first['day_start_used'], 40)
        later = merge(first, limits(week=(46, WEEK))['rate_limits'], NOW + 1)
        self.assertEqual(later['day_start_used'], 40)
        next_day = merge(later, limits(week=(50, WEEK))['rate_limits'], NOW + day)
        self.assertEqual(next_day['day_start_used'], 46)
        new_week = merge(next_day, limits(week=(3, WEEK + 7 * day))['rate_limits'], NOW + day + 1)
        self.assertEqual(new_week['day_start_used'], 0)


if __name__ == '__main__':
    unittest.main()
