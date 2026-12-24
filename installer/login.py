#!/usr/bin/env python3
# SPDX-FileCopyrightText: 2026 Orchard contributors
# SPDX-License-Identifier: GPL-3.0-or-later
"""The part of "orchard login" that needs the administrator password.

  login.py on STAGE USER   the look on the login screen, from the folder orchard.py prepared
  login.py off             remove all of it
  login.py before          at every start, before the login screen (orchard-login.service)
  login.py check           at every start, after it (orchard-login-check.service)

Everything it adds is in the places listed in PLACES, and nothing that was there is changed.
The add-ons and icons are in a folder that only the login screen reads.
If the login screen does not come up with the look, the look is taken off: by "check" when
nothing has appeared after a while, or by "before" when the PC was restarted twice without one.
"""
import json
import os
import pwd
import shutil
import subprocess
import sys
import time
from pathlib import Path

GREETER = Path('/usr/share/gdm/greeter')                # first in the login screen's search path
ADDONS = GREETER / 'gnome-shell/extensions'
FONTS = Path('/usr/local/share/fonts/orchard-login')
WALL = Path('/var/lib/orchard-wallpaper')                       # the person's own: the add-on keeps the picture up to date
STATE = Path('/var/lib/orchard-login')
SELF = Path('/usr/local/lib/orchard-login/login.py')
UNITS = Path('/etc/systemd/system')
DEBIAN = Path('/usr/share/gdm/generate-config')         # Debian and Ubuntu build the settings themselves
DB = Path('/usr/share/gdm/dconf') if DEBIAN.exists() else Path('/etc/dconf/db/gdm.d')
CONF, LOCKS = DB / '95-orchard', DB / 'locks/95-orchard'
PROFILE = Path('/etc/dconf/profile/gdm')
ON, TRIES, FELL_BACK, RECORD = STATE / 'on', STATE / 'tries', STATE / 'fell-back', STATE / 'record.json'
READY = 'orchard-login: ready'                          # golden-gate's ready.js writes this in the log
SERVICES = {
    'orchard-login.service': f"""[Unit]
Description=Orchard login screen: back to the normal one if it did not come up twice
Before=display-manager.service gdm.service gdm3.service
ConditionPathExists={ON}
[Service]
Type=oneshot
ExecStart=/usr/bin/python3 {SELF} before
TimeoutStartSec=20
[Install]
WantedBy=graphical.target
""",
    'orchard-login-check.service': f"""[Unit]
Description=Orchard login screen: back to the normal one if it does not come up
After=display-manager.service
ConditionPathExists={ON}
[Service]
Type=exec
ExecStart=/usr/bin/python3 {SELF} check
[Install]
WantedBy=graphical.target
"""}


def run(*command, **kw):
    return subprocess.run(command, capture_output=True, text=True, **kw)


def compile_settings():
    done = run(str(DEBIAN)) if DEBIAN.exists() else run('dconf', 'update')
    if done.returncode:
        raise SystemExit('orchard: the login screen settings could not be built: ' + done.stderr.strip())


def own(path):
    """Belongs to root, readable by everybody."""
    for p in [path, *path.rglob('*')] if path.is_dir() else [path]:
        os.chown(p, 0, 0, follow_symlinks=False)
        if not p.is_symlink():
            p.chmod(0o755 if p.is_dir() else 0o644)


def profile_text():
    """On Arch the login screen does not read /etc/dconf/db/gdm: add it, keep the rest."""
    if DEBIAN.exists() or PROFILE.exists():
        return None
    shipped = Path('/usr/share/dconf/profile/gdm')
    lines = shipped.read_text().split('\n') if shipped.exists() else ['user-db:user', f'file-db:{GREETER}-dconf-defaults']
    if 'system-db:gdm' in lines:
        return None
    lines.insert(next((i + 1 for i, l in enumerate(lines) if l.startswith('user-db:')), 0), 'system-db:gdm')
    return '\n'.join(lines)


def settings_off():
    for f in (CONF, LOCKS):
        f.unlink(missing_ok=True)
    compile_settings()


def on(stage, user):
    stage, person = Path(stage), pwd.getpwnam(user)
    if not GREETER.parent.is_dir():
        raise SystemExit('orchard: this PC does not use GNOME\'s login screen (GDM). Nothing was changed.')
    if RECORD.exists():
        off(quiet=True)
    record = {'made': [], 'folders': []}
    STATE.mkdir(parents=True, exist_ok=True)

    def made(path):             # written down before it exists, so "off" always finds it
        record['made'].append(str(path))
        RECORD.write_text(json.dumps(record))

    def folder(path):           # the ones that were not there go again if they are empty
        if not path.is_dir():
            folder(path.parent)
            record['folders'].append(str(path))
            RECORD.write_text(json.dumps(record))
            path.mkdir(mode=0o755)

    try:
        for source, target in ((stage / 'extensions', ADDONS), (stage / 'icons', GREETER / 'icons')):
            for item in sorted(source.iterdir()):
                if (target / item.name).exists():
                    raise SystemExit(f'orchard: {target / item.name} is already there. Nothing was changed.')
                folder(target)
                made(target / item.name)
                shutil.copytree(item, target / item.name, symlinks=True)
                own(target / item.name)
        if any((stage / 'fonts').iterdir()):
            folder(FONTS.parent)
            made(FONTS)
            shutil.copytree(stage / 'fonts', FONTS)
            own(FONTS)
        if not WALL.exists():
            made(WALL)
            WALL.mkdir(mode=0o755)
            if (stage / 'background').exists():
                shutil.copyfile(stage / 'background', WALL / 'background')
                (WALL / 'background').chmod(0o644)
            for p in (WALL, *WALL.iterdir()):
                os.chown(p, person.pw_uid, person.pw_gid)
        folder(SELF.parent)
        made(SELF)
        shutil.copyfile(__file__, SELF)
        own(SELF.parent)
        profile = profile_text()
        if profile:
            folder(PROFILE.parent)
            made(PROFILE)
            PROFILE.write_text(profile)
        for name, text in SERVICES.items():
            made(UNITS / name)
            (UNITS / name).write_text(text)
        run('systemctl', 'daemon-reload')
        TRIES.write_text('0')
        FELL_BACK.unlink(missing_ok=True)
        ON.touch()
        run('systemctl', 'enable', *SERVICES, check=True)
        # last: this is what switches it on
        for f, source in ((LOCKS, 'locks'), (CONF, 'conf')):
            folder(f.parent)
            made(f)
            shutil.copyfile(stage / source, f)
            own(f)
        compile_settings()
    except BaseException:
        off(quiet=True)
        raise
    print('Done. You will see it the next time you log out or restart.')


def off(quiet=False):
    settings_off()              # first: from here on the login screen is the normal one
    run('systemctl', 'disable', *SERVICES)
    record = json.loads(RECORD.read_text()) if RECORD.exists() else {'made': []}
    for path in reversed([Path(p) for p in record['made']]):
        if path.is_dir() and not path.is_symlink():
            shutil.rmtree(path)
        else:
            path.unlink(missing_ok=True)
    if str(PROFILE) in record['made']:
        (DB.parent / 'gdm').unlink(missing_ok=True)         # built from our settings only
    for path in reversed([Path(p) for p in record.get('folders', [])]):
        if path.is_dir() and not any(path.iterdir()):
            path.rmdir()
    shutil.rmtree(STATE, ignore_errors=True)
    run('systemctl', 'daemon-reload')
    if not quiet:
        print('The login screen is the normal one again, from the next time you log out.')


def fall_back(why):
    print(f'orchard-login: {why}; back to the normal login screen', flush=True)
    ON.unlink(missing_ok=True)
    FELL_BACK.write_text(why)
    settings_off()


def before():
    tries = int(TRIES.read_text() or 0) if TRIES.exists() else 0
    if tries >= 2:
        fall_back('it did not come up the last two times')
    else:
        TRIES.write_text(str(tries + 1))


def sessions():
    out = {}
    for line in run('loginctl', 'list-sessions', '--no-legend').stdout.splitlines():
        show = run('loginctl', 'show-session', line.split()[0], '-p', 'Class', '-p', 'Seat', '-p', 'Name').stdout
        values = dict(l.split('=', 1) for l in show.splitlines() if '=' in l)
        if values.get('Seat'):
            out[values.get('Class')] = values.get('Name')
    return out


def loaded():
    """How many bytes the login screen's program has read from the disk; None when it does not run."""
    total = None
    for pid in run('pgrep', '-x', 'gnome-shell').stdout.split():
        try:
            fields = dict(l.split(': ') for l in Path(f'/proc/{pid}/io').read_text().splitlines())
            total = (total or 0) + int(fields['read_bytes'])
        except (OSError, KeyError, ValueError):
            pass
    return total


def check():
    began = shown = time.monotonic()
    before_ = None
    while True:
        there = sessions()
        if 'user' in there or READY in run('journalctl', '-b', '_COMM=gnome-shell', '-o', 'cat', '--no-pager', '-g', READY).stdout:
            TRIES.write_text('0')
            print('orchard-login: the login screen is up', flush=True)
            return
        now = time.monotonic()
        read = loaded()
        # A slow disk is not a fault: count only while the program runs and loads nothing more.
        # (On a disk of 8 MB/s it takes 48 seconds from its start to a login screen.)
        if 'greeter' not in there or read is None or before_ is None or read - before_ > 100_000:
            shown = now
        before_ = read
        if now - shown > 60 or now - began > 600:
            break
        time.sleep(3)
    fall_back('nothing appeared on the screen')
    if 'user' not in sessions():
        run('systemctl', 'restart', 'display-manager.service')


if __name__ == '__main__':
    if os.geteuid():
        sys.exit('orchard: this part needs the administrator password; use "orchard login".')
    os.umask(0o022)
    {'on': on, 'off': off, 'before': before, 'check': check}[sys.argv[1]](*sys.argv[2:])
