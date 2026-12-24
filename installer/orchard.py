#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
"""Installs and removes Orchard for the current user.

  orchard install [--dry-run]     put the look in place
  orchard uninstall               remove it and put the previous settings back
  orchard firefox                 the look for Firefox, if you first opened it after installing
  orchard prompt                  a short Mac-like prompt in the terminal (bash)
  orchard equalizer               adds the equalizer to the Sound slider in Control Center
  orchard login [off]             the look on the login screen too (asks for your password)
  orchard apple                   what is not included (Apple's wallpapers, font...) and how to add it
  orchard wallpaper folds|bridge  one of the two that come with Orchard, light and dark
  orchard wallpaper               pick your own picture(s) in a window
  orchard wallpaper LIGHT [DARK]  use your own picture(s); uninstall brings the old one back
  orchard status                  what is installed

What it touches: extension folders in ~/.local/share/gnome-shell/extensions, icons, fonts,
the window theme (~/.themes, ~/.config/gtk-3.0 and gtk-4.0), Firefox's profile folders, settings, and its own folders.
~/.bashrc only with "orchard prompt", the sound system only with "orchard equalizer", system folders
only with "orchard login" (login.py lists them).
Before the first change it writes down every setting and moves every folder it replaces to a safe place, so uninstall can put them back. If a step fails, it
undoes the steps before it. A file of ours that you change afterwards is yours: updating leaves it alone, uninstalling keeps it.
"""
import argparse
import configparser
import getpass
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import time
import uuid
from pathlib import Path
from urllib.parse import unquote
from xml.sax.saxutils import escape

HERE = Path(__file__).resolve().parent
DATA = Path(os.environ.get('XDG_DATA_HOME') or Path.home() / '.local/share')
STATE = Path(os.environ.get('XDG_STATE_HOME') or Path.home() / '.local/state') / 'orchard'
CACHE = Path(os.environ.get('XDG_CACHE_HOME') or Path.home() / '.cache') / 'orchard'
CONFIG = Path(os.environ.get('XDG_CONFIG_HOME') or Path.home() / '.config') / 'orchard'
OLD_WIDGETS = CONFIG.parent / 'autostart/io.github.toksik.DeskWidgets.desktop'
BASES = {'data': DATA, 'home': Path.home(), 'config': CONFIG.parent}
WALLPAPERS = DATA / 'backgrounds/orchard'
OWN_PICTURES = DATA / 'backgrounds/orchard-own'     # copies, so tidying Downloads does not empty the desktop
# a news article that shows Apple's pictures; link to the page, never to the files
ARTICLE = 'https://www.iclarified.com/101095/download-the-official-macos-27-golden-gate-wallpaper-for-mac'
WALLPAPER_NAMES = {'welcome': 'Orchard Welcome', 'folds': 'Orchard Folds', 'bridge': 'Golden Gate Bridge'}
UNITS = CONFIG.parent / 'systemd/user'
LOGIN = Path('/var/lib/orchard-login')      # login.py's own folder; it is there when the login screen has the look
KEEP_EXTENSIONS = UNITS / 'org.gnome.Shell@.service.d/10-orchard.conf'
FLATPAK = DATA / 'flatpak/overrides/global'
EXTENSIONS = DATA / 'gnome-shell' / 'extensions'
APP = DATA / 'orchard' / 'installer'        # a copy of the installer, so uninstall always works
COMMAND = Path.home() / '.local/bin/orchard'
RECORD = STATE / 'installed.json'
KEPT = STATE / 'replaced'                   # folders that were there before
SHELL = 'org.gnome.shell'
BLUR = 'blur-my-shell@orchard-gnome'        # the add-on that draws the glass
GNOME = ('50', '51')
MARK = ('# >>> orchard >>>', '# <<< orchard <<<')   # around our lines in somebody's own file
HOME = Path.home()
FIREFOX = [HOME / 'snap/firefox/common/.mozilla/firefox', HOME / 'snap/firefox/common/.config/mozilla/firefox',
           HOME / '.mozilla/firefox', CONFIG.parent / 'mozilla/firefox',
           HOME / '.var/app/org.mozilla.firefox/.mozilla/firefox', HOME / '.var/app/org.mozilla.firefox/config/mozilla/firefox']
FIREFOX_LOOK = ('userChrome.css', 'userContent.css')     # the two files Firefox reads by itself
FIREFOX_PREFS = {'toolkit.legacyUserProfileCustomizations.stylesheets': 'true', 'browser.tabs.drawInTitlebar': 'true',
                 'browser.uidensity': '0', 'widget.gtk.rounded-bottom-corners.enabled': 'true',
                 'svg.context-properties.content.enabled': 'true'}


# everything Settings > Appearance writes when somebody picks a picture there
BACKGROUNDS = [(f'org.gnome.desktop.{s}', k) for s in ('background', 'screensaver')
               for k in ('picture-uri', 'picture-uri-dark', 'picture-options', 'primary-color', 'secondary-color', 'color-shading-type')]


class Problem(Exception):
    pass


def settings(steps, helper=HERE):
    if not steps:
        return []
    run = subprocess.run(['gjs', '-m', str(helper / 'settings.js')], input=json.dumps(steps), capture_output=True, text=True)
    if run.returncode or not run.stdout.strip():
        raise Problem(f'could not reach the settings: {run.stderr.strip()[-400:]}')
    answers = json.loads(run.stdout.strip().splitlines()[-1])
    for answer in answers:
        if isinstance(answer, dict) and answer.get('error'):
            raise Problem(f"could not change a setting: {answer['error']}")
    return answers


def names(text):
    """A GVariant list of strings as a Python list."""
    return re.findall(r"'([^']*)'", text or '')


def as_text(items):
    return '[' + ', '.join(f"'{i}'" for i in items) + ']' if items else '@as []'


def save(record):
    STATE.mkdir(parents=True, exist_ok=True)
    temp = RECORD.with_suffix('.new')
    temp.write_text(json.dumps(record, indent=1) + '\n')
    temp.replace(RECORD)


def gnome_version():
    try:
        out = subprocess.run(['gnome-shell', '--version'], capture_output=True, text=True).stdout
    except FileNotFoundError:
        raise Problem('GNOME Shell was not found. Orchard only works on the GNOME desktop.')
    found = re.search(r'(\d+)\.', out)
    return found.group(1) if found else '?'


def check(package):
    if os.geteuid() == 0:
        raise Problem('run this as yourself, without sudo.')
    version = gnome_version()
    if version not in GNOME:
        raise Problem(f'this PC has GNOME {version}. Orchard supports GNOME {" and ".join(GNOME)}.')
    if not shutil.which('gjs'):
        raise Problem('the program "gjs" is missing. Install it with your package manager and try again.')
    if settings([{'op': 'check'}])[0] != 'DConfSettingsBackend':
        raise Problem('the settings store is not reachable. Run this in a terminal on the desktop, not over a plain remote login.')
    if not RECORD.exists():
        by_hand = [f.name for e in package['extensions'] if e['own'] for f in (EXTENSIONS / e['uuid'], *EXTENSIONS.glob(e['was'] + '*')) if f.exists()]
        if by_hand:
            raise Problem('a hand-installed copy of Orchard is already here (' + ', '.join(by_hand) + '). Nothing was changed.')
    return version


def wanted(package, version):
    return [e for e in package['extensions'] if version in e['gnome']]


def merge_glass(before):
    """Our recipes next to the ones the person already has."""
    ours = json.loads((HERE / 'glass.json').read_text())
    default = ("'pipeline_default': {'name': <'Default'>, 'effects': <[<{'type': <'dual_kawase_blur'>, "
               "'id': <'effect_000000000000'>, 'params': <{'unscaled_radius': <30.0>, 'brightness': <0.6>}>}>]>}")
    text = (before or '').strip()
    body = text[1:-1].strip() if text.startswith('{') else ''
    if 'pipeline_default' not in body:
        body = default + (', ' + body if body else '')
    return '{' + body + ''.join(f", '{k}': {v}" for k, v in ours.items()) + '}'


def install(args):
    package = json.loads((HERE / 'package.json').read_text())
    version = check(package)
    plan = json.loads((HERE / 'settings.json').read_text())
    chosen = wanted(package, version)
    if RECORD.exists():
        return update(package, chosen, version, args)

    lists = settings([{'op': 'get', 'schema': SHELL, 'key': k} for k in ('enabled-extensions', 'disabled-extensions')])
    enabled, disabled = names(lists[0]['effective']), names(lists[1]['effective'])
    # somebody's own copy of an add-on we bring stays installed, but only one of the two can run
    clash = [u for u in plan['replaces'] + sorted({e['was'] for e in chosen if not e['own']}) if u in enabled or (u == 'ubuntu-dock@ubuntu.com' and Path('/usr/share/gnome-shell/extensions', u).exists())]
    print(f'Orchard {package["version"]} on GNOME {version}')
    for e in chosen:
        there = ' (replaces your copy, which is kept)' if (EXTENSIONS / e['uuid']).exists() else ''
        print(f"  add      {e.get('name') or e['uuid'].split('@')[0]}{there}")
    for u in clash:
        print(f"  turn off {u.split('@')[0]}")
    for item in plan['desktop']:
        print(f"  set      {item['why']}")
    if args.dry_run:
        print('Nothing was changed (--dry-run).')
        return

    record = {'version': package['version'], 'gnome': version, 'complete': False, 'folders': [], 'files': [], 'settings': [], 'trees': {},
              'lists_before': [enabled, disabled], 'enabled': [], 'taken_off': [], 'switched_off': [], 'login': False, 'config_was_there': CONFIG.exists(), 'cache_was_there': CACHE.exists(),
              'made_dirs': [str(d) for d in made_dirs(package)]}
    save(record)
    try:
        # 1. the installer keeps a copy of itself
        shutil.rmtree(APP, ignore_errors=True)
        APP.mkdir(parents=True)
        copy_self()
        # 2. what the add-ons' settings are now, read with the schemas we bring
        trees = settings([{'op': 'tree', 'dir': str(HERE / e['folder'] / 'schemas')} for e in chosen if (HERE / e['folder'] / 'schemas').is_dir()])
        record['trees'] = dict(zip([e['uuid'] for e in chosen if (HERE / e['folder'] / 'schemas').is_dir()], trees))
        save(record)
        # 3. folders
        EXTENSIONS.mkdir(parents=True, exist_ok=True)
        for e in chosen:
            put_folder(e, record)
        for item in package['files']:
            put_file(item, record)
        # 4. settings of the add-ons
        apply_addons(chosen, plan, record)
        # 5. settings of the desktop
        apply_desktop(plan['desktop'], record)
        spotlight_shortcut(record)
        terminal(record)
        small_things(record)
        record['backgrounds'] = settings([{'op': 'get', 'schema': s, 'key': k} for s, k in BACKGROUNDS])
        set_wallpaper(record, WALLPAPERS / 'welcome-light.jpg', WALLPAPERS / 'welcome-dark.jpg')
        firefox(record)
        old_widget_app(record)
        starter_widgets(record)
        # 6. switch over
        ours = [e['uuid'] for e in chosen]
        record['enabled'] = [u for u in ours if u not in enabled]
        record['taken_off'] = [u for u in enabled if u in clash]
        record['switched_off'] = [u for u in clash if u not in disabled]
        record['switched_on'] = [u for u in ours if u in disabled]
        save(record)
        write_lists([u for u in enabled if u not in clash and u not in ours] + ours,
                    [u for u in disabled if u not in ours] + record['switched_off'])
        COMMAND.parent.mkdir(parents=True, exist_ok=True)
        if not COMMAND.exists() and not COMMAND.is_symlink():
            COMMAND.symlink_to(APP / 'orchard.py')
            record['command'] = True
        record['complete'] = True
        save(record)
    except BaseException as problem:
        print(f'\nSomething went wrong: {problem}\nPutting everything back...')
        remove(record)
        raise Problem('Orchard was not installed. Your desktop is as it was.')
    print('\nDone. Log out and back in to see it.')
    font_note()
    print(f'To remove it again: {COMMAND if record.get("command") else APP / "orchard.py"} uninstall')


def copy_self():
    for name in ('orchard.py', 'settings.js', 'pick.js', 'login.py', 'settings.json', 'glass.json', 'package.json', 'prompt.bash', 'widgets.json', 'shell-keep-extensions.conf', 'orchard-equalizer.conf', 'apple-font.md', 'not-included.md', 'LICENSE', 'NOTICE', 'THIRD_PARTY_NOTICES.md'):
        shutil.copyfile(HERE / name, APP / name)
    shutil.rmtree(APP / 'firefox', ignore_errors=True)
    shutil.copytree(HERE / 'firefox', APP / 'firefox')
    shutil.rmtree(APP / 'LICENSES', ignore_errors=True)
    shutil.copytree(HERE / 'LICENSES', APP / 'LICENSES')
    (APP / 'orchard.py').chmod(0o755)


def made_dirs(package):
    """Folders that do not exist yet, deepest first, so uninstall can take them away again."""
    wanted_dirs = {EXTENSIONS, APP.parent, COMMAND.parent, STATE.parent} | {(BASES[i['base']] / i['to']).parent for i in package['files']}
    missing = {d for w in wanted_dirs for d in (w, *w.parents) if not d.exists()}
    return sorted(missing, key=lambda d: -len(d.parts))


def put_file(item, record):
    """One file or folder of the look. What was there before moves to KEPT."""
    target = BASES[item['base']] / item['to']
    entry = next((f for f in record['files'] if f['path'] == str(target)), None)
    if entry is None:
        entry = {'path': str(target), 'replaced': target.exists() or target.is_symlink(), 'kept': f"file-{len(record['files'])}"}
        record['files'].append(entry)
        save(record)
        if entry['replaced']:
            KEPT.mkdir(parents=True, exist_ok=True)
            shutil.move(target, KEPT / entry['kept'])
    target.parent.mkdir(parents=True, exist_ok=True)
    source = HERE / item['from']
    if item['base'] != 'config' or 'written' not in entry:
        drop(target)
    if item['base'] == 'config':        # a place where people have files of their own
        put_tree(source, target, entry, record)
        return
    shutil.copytree(source, target, symlinks=True) if source.is_dir() else shutil.copyfile(source, target)


def prints(path):
    """What is in a file or folder: the name of every file and a fingerprint of its contents."""
    if path.is_file():
        return {'': hashlib.sha256(path.read_bytes()).hexdigest()}
    return {f.relative_to(path).as_posix(): hashlib.sha256(f.read_bytes()).hexdigest() for f in sorted(path.rglob('*')) if f.is_file()}


def put_tree(source, target, entry, record):
    """Our files, next to whatever else is there. What the person changed in them stays as it is."""
    old, new, now = entry.get('written') or {}, prints(source), prints(target)
    theirs = {f for f in now if now[f] != old.get(f) and now[f] != new.get(f)}
    entry['written'] = {**{f: h for f, h in new.items() if f not in theirs}, **{f: old[f] for f in theirs if f in old}}
    save(record)
    for f in new.keys() - theirs:
        (target / f).parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(source / f, target / f)
    for f in (old.keys() & now.keys()) - new.keys() - theirs:
        (target / f).unlink()
    for f in sorted(theirs & new.keys()):
        print(f'  note: you changed {target / f}; it is left as it is')


def take_away(target, entry, in_place=()):
    """Our files go; what the person added stays, and what they changed is kept under another name."""
    if 'written' not in entry:      # from before 1.0.0
        drop(target)
        return []
    notes, now = [], prints(target)
    for f, was in entry['written'].items():
        path = target / f
        if now.get(f) == was:
            path.unlink()
        elif f in now and f not in in_place:
            notes.append(f'you had changed {path}; your version is now {aside(path).name}')
    if target.is_dir() and not target.is_symlink():
        for d in sorted((d for d in target.rglob('*') if d.is_dir() and not d.is_symlink()), reverse=True):
            if not any(d.iterdir()):
                d.rmdir()
        if not any(target.iterdir()):
            target.rmdir()
    return notes


def aside(path):
    name, n = f'{path.name}.your-changes', 1
    while (path.with_name(name)).exists():
        n += 1
        name = f'{path.name}.your-changes-{n}'
    return path.rename(path.with_name(name))


def drop(path):
    if path.is_dir() and not path.is_symlink():
        shutil.rmtree(path)
    else:
        path.unlink(missing_ok=True)


def put_folder(e, record):
    target = EXTENSIONS / e['uuid']
    entry = next((f for f in record['folders'] if f['uuid'] == e['uuid']), None)
    if entry is None:
        entry = {'uuid': e['uuid'], 'replaced': target.exists() or target.is_symlink()}
        record['folders'].append(entry)
        save(record)
        if entry['replaced']:
            KEPT.mkdir(parents=True, exist_ok=True)
            shutil.move(target, KEPT / e['uuid'])
    fresh = EXTENSIONS / f".{e['uuid']}.new"
    shutil.rmtree(fresh, ignore_errors=True)
    shutil.copytree(HERE / e['folder'], fresh)
    if target.exists():
        shutil.rmtree(target)
    fresh.rename(target)


def apply_addons(chosen, plan, record):
    steps = []
    for e in chosen:
        folder = str(EXTENSIONS / e['uuid'] / 'schemas')
        for schema, values in plan['extensions'].get(e['uuid'], {}).items():
            steps += [{'op': 'set', 'schema': schema, 'key': k, 'value': v, 'dir': folder} for k, v in values.items()]
    blur = str(EXTENSIONS / BLUR / 'schemas')
    current = settings([{'op': 'get', 'schema': 'org.gnome.shell.extensions.blur-my-shell', 'key': 'pipelines', 'dir': blur}])[0]
    steps.append({'op': 'set', 'schema': 'org.gnome.shell.extensions.blur-my-shell', 'key': 'pipelines',
                  'value': merge_glass(current['value']), 'dir': blur})
    for step, answer in zip(steps, settings(steps)):
        if answer.get('missing'):
            print(f"  note: {step['schema']} has no \"{step['key']}\" setting; skipped")


def font_families():
    try:
        out = subprocess.run(['fc-list', ':', 'family'], capture_output=True, text=True).stdout
    except FileNotFoundError:
        return set()
    return {name.strip() for line in out.splitlines() for name in line.split(',')}


def apply_desktop(items, record):
    """Sets what the plan says. After an update it also moves settings we wrote before to
    the new value, and leaves alone what the person has changed since."""
    dark = settings([{'op': 'get', 'schema': 'org.gnome.desktop.interface', 'key': 'color-scheme'}])[0]['effective'] == "'prefer-dark'"
    families = font_families()
    for item in items:
        value = item.get('dark', item['value']) if dark else item['value']
        # Apple's own font is not ours to give away, but if it is on this PC it is used
        family, better = item.get('better', (None, None))
        if family in families:
            value = better
        old = next((s for s in record['settings'] if (s['schema'], s['key']) == (item['schema'], item['key'])), None)
        if value is None:
            if old:                 # Apple's font was here and is gone: back to what it was before
                now = settings([{'op': 'get', 'schema': item['schema'], 'key': item['key']}])[0]
                if now.get('value') == old['wrote']:
                    settings([{'op': 'set', 'schema': item['schema'], 'key': item['key'], 'value': old['before']}])
                    record['settings'].remove(old)
                    save(record)
            continue
        if not old:
            change(record, item['schema'], item['key'], value, item.get('ours'))
        elif not item.get('ours') and old['wrote'] != value:
            now = settings([{'op': 'get', 'schema': item['schema'], 'key': item['key']}])[0]
            if now.get('value') == old['wrote']:
                old['wrote'] = settings([{'op': 'set', 'schema': item['schema'], 'key': item['key'], 'value': value}])[0]['value']
                save(record)


def font_note():
    if 'SF Pro Text' not in font_families():
        print("Apple's own wallpapers and font are not included. To add them, type: orchard apple")


def change(record, schema, key, value, ours=None, path=None):
    at = {'schema': schema, 'key': key, 'path': path}
    before = settings([{'op': 'get', **at}])[0]
    if before.get('missing') or before['effective'] == value:
        return
    entry = {**at, 'before': before['value'], 'wrote': value, 'ours': ours}
    record['settings'].append(entry)
    save(record)
    entry['wrote'] = settings([{'op': 'set', **at, 'value': value}])[0]['value']
    save(record)


def own_file(record, path, source=None, link=None, text=None):
    """A small file of ours where nothing is yet. Uninstalling takes it away, with its folders."""
    if path.exists() or path.is_symlink():
        return False
    record['made_dirs'] = [str(d) for d in (path.parent, *path.parent.parents) if not d.exists()] + record['made_dirs']
    record.setdefault('own_files', []).append(str(path))
    save(record)
    path.parent.mkdir(parents=True, exist_ok=True)
    if text is not None:
        path.write_text(text)
    else:
        path.symlink_to(link) if link else shutil.copyfile(source, path)
    return True


def wallpaper_list(record):
    """Our wallpapers in Settings > Appearance."""
    entries = ''.join(f'''  <wallpaper deleted="false">
    <name>{name}</name>
    <filename>{escape(str(WALLPAPERS / f'{key}-light.jpg'))}</filename>
    <filename-dark>{escape(str(WALLPAPERS / f'{key}-dark.jpg'))}</filename-dark>
    <options>zoom</options>
  </wallpaper>
''' for key, name in WALLPAPER_NAMES.items())
    own_file(record, DATA / 'gnome-background-properties/orchard.xml',
             text=f'<?xml version="1.0"?>\n<!DOCTYPE wallpapers SYSTEM "gnome-wp-list.dtd">\n<wallpapers>\n{entries}</wallpapers>\n')


def session_services(*args):
    """Tell the person's own service manager; without one it reads the files at the next login."""
    if shutil.which('systemctl'):
        subprocess.run(['systemctl', '--user', *args], capture_output=True)


def flatpak_apps(record):
    """Flatpak apps cannot see the window theme's files unless they are allowed to read them."""
    if 'flatpak' in record or not shutil.which('flatpak'):
        return
    try:
        before = FLATPAK.read_text() if FLATPAK.exists() else None
    except UnicodeDecodeError:
        return
    keys = configparser.ConfigParser(interpolation=None, strict=False)
    keys.optionxform = str
    try:
        keys.read_string(before or '')
    except configparser.Error:
        return
    seen = [f for f in keys.get('Context', 'filesystems', fallback='').split(';') if f]
    ours = [f'xdg-config/{g}:ro' for g in ('gtk-3.0', 'gtk-4.0') if not any(f.lstrip('!').split(':')[0] == f'xdg-config/{g}' for f in seen)]
    if not ours:
        return
    if not keys.has_section('Context'):
        keys.add_section('Context')
    keys.set('Context', 'filesystems', ';'.join(seen + ours) + ';')
    record['flatpak'] = {'before': before, 'ours': ours}
    record['made_dirs'] = [str(d) for d in (FLATPAK.parent, *FLATPAK.parent.parents) if not d.exists()] + record['made_dirs']
    save(record)
    FLATPAK.parent.mkdir(parents=True, exist_ok=True)
    with FLATPAK.open('w') as f:
        keys.write(f, space_around_delimiters=False)
    record['flatpak']['after'] = FLATPAK.read_text()
    save(record)


def remove_flatpak(record):
    mine = record.get('flatpak')
    if not mine or not FLATPAK.exists():
        return
    now = FLATPAK.read_text()
    if now == mine.get('after', now) and mine['before'] is None:
        FLATPAK.unlink()
    elif now == mine.get('after'):
        FLATPAK.write_text(mine['before'])
    else:                           # changed since: take out only what we added
        for f in mine['ours']:
            now = re.sub(rf'(?m)^(filesystems=(?:.*;)?){re.escape(f)};?', r'\1', now)
        FLATPAK.write_text(now)


def terminal(record):
    """The colours of a Mac's Terminal in Ptyxis, the terminal of Ubuntu and Fedora."""
    app = 'org.gnome.Ptyxis'
    now = settings([{'op': 'get', 'schema': app, 'key': 'default-profile-uuid'}])[0]
    if now.get('missing') or any(s['schema'] == 'org.gnome.Ptyxis.Profile' for s in record['settings']):
        return
    profile = (now['effective'] or '').strip("'")
    if not profile:             # never opened: make the profile it would make itself
        profile = uuid.uuid4().hex
        change(record, app, 'default-profile-uuid', f"'{profile}'")
        change(record, app, 'profile-uuids', f"['{profile}']")
    change(record, 'org.gnome.Ptyxis.Profile', 'palette', "'macos-terminal'", path=f'/org/gnome/Ptyxis/Profiles/{profile}/')


def small_things(record):
    """Settings and files outside the desktop's own folders."""
    if not any(s['key'] == 'interface-style' for s in record['settings']):
        change(record, 'org.gnome.Ptyxis', 'interface-style', "'system'")   # light and dark with the desktop
    if own_file(record, KEEP_EXTENSIONS, HERE / 'shell-keep-extensions.conf'):
        session_services('daemon-reload')
    flatpak_apps(record)
    wallpaper_list(record)


def add_block(path, lines, comment='#'):
    marks = [m.replace('#', comment, 1) for m in MARK]
    old = path.read_text(errors='surrogateescape') if path.exists() else ''
    if marks[0] in old:
        return False
    path.write_text(old + ('' if not old or old.endswith('\n') else '\n') + '\n'.join([marks[0], *lines, marks[1]]) + '\n', errors='surrogateescape')
    return True


def drop_block(path, existed, comment='#'):
    if not path.exists():
        return
    marks = [re.escape(m.replace('#', comment, 1)) for m in MARK]
    text = re.sub(marks[0] + '.*?' + marks[1] + '\n?', '', path.read_text(errors='surrogateescape'), flags=re.S)
    path.unlink() if not existed and not text.strip() else path.write_text(text, errors='surrogateescape')


def remove_prompt(record):
    if 'bashrc' in record:
        drop_block(HOME / '.bashrc', record['bashrc'])


def firefox_profiles():
    for root in FIREFOX:
        if (root / 'profiles.ini').is_file():
            ini = configparser.ConfigParser(interpolation=None, strict=False)
            try:
                ini.read(root / 'profiles.ini')
            except (configparser.Error, UnicodeDecodeError):
                continue
            for name in ini.sections():
                if name.startswith('Profile') and ini.get(name, 'Path', fallback=''):
                    folder = Path(ini[name]['Path']) if ini[name].get('IsRelative') == '0' else root / ini[name]['Path']
                    if folder.is_dir():
                        yield folder


def firefox(record):
    """The Safari-like look in every Firefox profile that has no look of its own."""
    done = record.setdefault('firefox', [])
    found = False
    for folder in firefox_profiles():
        found = True
        chrome, prefs, user = folder / 'chrome', folder / 'prefs.js', folder / 'user.js'
        entry = next((f for f in done if f['profile'] == str(folder)), None)
        if entry is None:
            if chrome.exists() or chrome.is_symlink():
                print('  note: Firefox already has a look of its own; it is left as it is')
                continue
            text = prefs.read_text(errors='replace') if prefs.exists() else ''
            entry = {'profile': str(folder), 'user_js': user.exists(), 'had': [k for k in FIREFOX_PREFS if f'"{k}"' in text]}
            done.append(entry)
            save(record)
        if 'written' not in entry:
            drop(chrome)
        put_tree(HERE / 'firefox', chrome, entry, record)
        add_block(user, [f'user_pref("{k}", {v});' for k, v in FIREFOX_PREFS.items()], '//')
    return found


def firefox_runs():
    for program in Path('/proc').glob('[0-9]*'):
        try:
            if program.stat().st_uid == os.getuid() and (program / 'comm').read_text().startswith('firefox'):
                return True
        except OSError:
            pass
    return False


def remove_firefox(record):
    notes = []
    for entry in record.get('firefox', []):
        folder = Path(entry['profile'])
        if not folder.is_dir():
            continue
        notes += take_away(folder / 'chrome', entry, in_place=FIREFOX_LOOK)
        if any((folder / 'chrome' / f).exists() for f in FIREFOX_LOOK):
            notes.append(f'your own Firefox look is still in {folder / "chrome"}. If Firefox no longer shows it, set '
                         'toolkit.legacyUserProfileCustomizations.stylesheets to true in about:config')
        drop_block(folder / 'user.js', entry['user_js'], '//')
        prefs = folder / 'prefs.js'     # Firefox copies user.js into this file
        if prefs.exists():
            ours = [f'user_pref("{k}", {v});' for k, v in FIREFOX_PREFS.items() if k not in entry['had']]
            lines = prefs.read_text(errors='surrogateescape').splitlines(True)
            kept = [l for l in lines if l.strip() not in ours]
            if kept != lines:
                prefs.write_text(''.join(kept), errors='surrogateescape')
    return notes


def old_widget_app(record):
    """DeskWidgets starts at login and puts its widgets on top of ours. It stays installed, but
    no longer starts by itself; uninstalling Orchard puts that back."""
    target = KEPT / OLD_WIDGETS.name
    if 'old_widgets' in record or not OLD_WIDGETS.is_file():
        return                      # done before: if it starts again now, the person wants it
    record['old_widgets'] = True
    save(record)
    KEPT.mkdir(parents=True, exist_ok=True)
    shutil.move(OLD_WIDGETS, target)
    print('  the DeskWidgets app no longer starts at login: Orchard has its own widgets')


def starter_widgets(record):
    """A few widgets to begin with, for somebody who has none. After that they are theirs."""
    target = CONFIG / 'widgets.json'
    if target.exists() or record.get('starter'):
        return
    CONFIG.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(HERE / 'widgets.json', target)
    record['starter'] = True
    save(record)


def spotlight_shortcut(record):
    """Super+Space, as on a Mac. GNOME uses it to change keyboard language, so somebody with
    several languages keeps that, and Spotlight gets Ctrl+Super+Space."""
    keys = 'org.gnome.desktop.wm.keybindings'
    sources, switch = settings([{'op': 'get', 'schema': 'org.gnome.desktop.input-sources', 'key': 'sources'},
                                {'op': 'get', 'schema': keys, 'key': 'switch-input-source'}])
    several = len(re.findall(r'\(', sources.get('effective') or '')) > 1
    taken = '<Super>space' in names(switch.get('effective'))
    if taken and not several:
        change(record, keys, 'switch-input-source', as_text([k for k in names(switch['effective']) if k != '<Super>space']))
    shortcut = '<Control><Super>space' if taken and several else '<Super>space'
    settings([{'op': 'set', 'schema': 'org.gnome.shell.extensions.search-light', 'key': 'shortcut-search', 'value': as_text([shortcut]),
               'dir': str(EXTENSIONS / 'search-light@orchard-gnome' / 'schemas')}])
    print(f"  Spotlight opens with {'Ctrl+Super+Space' if 'Control' in shortcut else 'Super+Space'}")


def write_lists(enabled, disabled):
    settings([{'op': 'set', 'schema': SHELL, 'key': 'disabled-extensions', 'value': as_text(disabled)},
              {'op': 'set', 'schema': SHELL, 'key': 'enabled-extensions', 'value': as_text(enabled)}])


def update(package, chosen, version, args):
    """A newer package over an existing install: new files, the person's own choices stay."""
    record = json.loads(RECORD.read_text())
    if not record.get('complete'):
        raise Problem('an earlier install did not finish. Run "orchard uninstall" first.')
    if record['gnome'] != version:
        raise Problem('GNOME was upgraded since Orchard was installed. Run "orchard uninstall", then install again.')
    print(f'Orchard {record["version"]} is installed; updating to {package["version"]}. Your settings stay.')
    if args.dry_run:
        return
    if HERE != APP.resolve():
        # 0.1.0-test1 had no look files, and set fewer settings
        record.setdefault('files', [])
        record.setdefault('login', LOGIN.exists())      # not written down before 1.0.0
        record['made_dirs'] = [str(d) for d in made_dirs(package)] + record['made_dirs']
        save(record)
        copy_self()
        for e in chosen:
            put_folder(e, record)
        new_ids(chosen, record)
        for item in package['files']:
            put_file(item, record)
    apply_desktop(json.loads((HERE / 'settings.json').read_text())['desktop'], record)
    terminal(record)
    small_things(record)
    firefox(record)
    old_widget_app(record)
    starter_widgets(record)
    record['version'] = package['version']
    save(record)
    print('Done. Log out and back in to see it.')
    if LOGIN.exists():
        print('The login screen still has the older look. To update that too: orchard login')


def new_ids(chosen, record):
    """Before 1.0.0 our copies of other people's add-ons had the ids of the originals, and ours
    had other names. The settings stay where they are; only folders and the two lists change."""
    moved = {f['uuid']: e['uuid'] for f in record['folders'] for e in chosen if f['uuid'] != e['uuid'] and f['uuid'].startswith(e['was'])}
    if not moved:
        return
    lists = settings([{'op': 'get', 'schema': SHELL, 'key': k} for k in ('enabled-extensions', 'disabled-extensions')])
    first_on, first_off = record['lists_before']
    on, off = ([moved.get(u, u) for u in names(l['effective'])] for l in lists)
    off += [u for u in moved if (u in first_on or u in first_off) and u not in off]       # their own copy, not running next to ours
    record['taken_off'] += [u for u in moved if u in first_on]
    record['switched_off'] += [u for u in moved if u in first_on and u not in first_off]
    record['switched_on'] = [u for u in record.get('switched_on', []) if u not in moved]
    record['enabled'] = [u for u in record['enabled'] if u not in moved] + list(moved.values())
    record['trees'] = {moved.get(u, u): tree for u, tree in record['trees'].items()}
    save(record)
    write_lists(on, off)
    wait_until_off(list(moved))
    for f in [f for f in record['folders'] if f['uuid'] in moved]:
        drop(EXTENSIONS / f['uuid'])
        if f['replaced'] and (KEPT / f['uuid']).exists():
            shutil.move(KEPT / f['uuid'], EXTENSIONS / f['uuid'])
        record['folders'].remove(f)
        save(record)


def wait_until_off(uuids):
    """A running desktop takes add-ons down one by one, and some write settings while they stop.
    On a slow computer that takes much longer than a few seconds, so ask instead of guessing."""
    ask = ['gdbus', 'call', '--session', '--timeout', '5', '-d', 'org.gnome.Shell', '-o', '/org/gnome/Shell',
           '-m', 'org.gnome.Shell.Extensions.GetExtensionInfo']
    if not shutil.which('gdbus') or subprocess.run([*ask, 'none'], capture_output=True, text=True).stderr.count('ServiceUnknown'):
        time.sleep(3)
        return
    quiet, end = 0, time.monotonic() + 60
    while quiet < 3 and time.monotonic() < end:     # three quiet looks in a row
        time.sleep(1)
        states = [subprocess.run([*ask, u], capture_output=True, text=True) for u in uuids]
        # 1 on, 7 going off, 8 coming on; no answer means the desktop is too busy to say
        busy = any(s.returncode or re.search(r"'state': <(1|7|8)(\.0)?>", s.stdout) for s in states)
        quiet = 0 if busy else quiet + 1


def picked_in_settings(record, helper):
    """Where one of our wallpapers was picked in GNOME's Settings. The picture goes away with us, so
    everything Settings wrote for it goes back too: for the desktop, and for the lock screen."""
    wrote = {(s['schema'], s['key']): s['wrote'] for s in record['settings']}
    uris = [(s, k) for s, k in BACKGROUNDS if k.startswith('picture-uri')]
    now = settings([{'op': 'get', 'schema': s, 'key': k} for s, k in uris], helper)
    return {at[0] for at, n in zip(uris, now) if f'{WALLPAPERS.as_uri()}/' in (n.get('value') or '') and n['value'] != wrote.get(at)}


def remove(record):
    """Undo, in reverse. Works on a half-finished install too."""
    notes = []
    helper = HERE
    # 1. extensions off, only our own changes to the two lists
    try:
        lists = settings([{'op': 'get', 'schema': SHELL, 'key': k} for k in ('enabled-extensions', 'disabled-extensions')], helper)
        enabled, disabled = names(lists[0]['effective']), names(lists[1]['effective'])
        on = [u for u in enabled if u not in record['enabled']] + [u for u in record['taken_off'] if u not in enabled]
        off = [u for u in disabled if u not in record['switched_off']] + [u for u in record.get('switched_on', []) if u not in disabled]
        # nothing else changed since: the lists go back in their old order too
        first_on, first_off = record['lists_before']
        on = first_on if sorted(on) == sorted(first_on) else on
        off = first_off if sorted(off) == sorted(first_off) else off
        if on != enabled or off != disabled:
            write_lists(on, off)
            wait_until_off([f['uuid'] for f in record['folders']])
    except Problem as p:
        notes.append(str(p))
    picked = picked_in_settings(record, helper)
    # 2. desktop settings, unless the person changed them since
    for s in reversed(record['settings']):
        at = {'schema': s['schema'], 'key': s['key'], 'path': s.get('path')}
        now = settings([{'op': 'get', **at}], helper)[0]
        # the shell extension swaps the light and dark theme names itself: still ours
        swapped = s.get('ours') and re.match(f"'({s['ours']})", now.get('value') or '')
        # GNOME's own safety switch, not the person's choice
        tripped = s['key'] == 'disable-user-extensions'
        if now.get('value') == s['wrote'] or swapped or tripped or s['schema'] in picked:
            settings([{'op': 'set', **at, 'value': s['before']}], helper)
        elif now.get('value') != s['before']:
            notes.append(f"kept your own value for {s['key']}")
    settings([{'op': 'set', 'schema': schema, 'key': key, 'value': was['value']}
              for (schema, key), was in zip(BACKGROUNDS, record.get('backgrounds', [])) if schema in picked and not was.get('missing')], helper)
    # our copies of the person's pictures, unless the desktop still shows one
    showing = settings([{'op': 'get', 'schema': 'org.gnome.desktop.background', 'key': k} for k in ('picture-uri', 'picture-uri-dark')], helper)
    if not any(OWN_PICTURES.as_uri() in (s.get('effective') or '') for s in showing):
        shutil.rmtree(OWN_PICTURES, ignore_errors=True)
    # 3. the add-ons' settings, exactly as they were
    for uuid, tree in record['trees'].items():
        folder = EXTENSIONS / uuid / 'schemas'
        if not folder.is_dir():
            continue
        settings([{'op': 'clear', 'dir': str(folder)}] +
                 [{'op': 'set', 'schema': v['schema'], 'key': v['key'], 'value': v['value'], 'dir': str(folder)} for v in tree], helper)
    # 4. folders
    for f in record['folders']:
        target = EXTENSIONS / f['uuid']
        kept = KEPT / f['uuid']
        if f['replaced'] and not kept.exists():
            continue                # it was never moved away
        shutil.rmtree(target, ignore_errors=True)
        shutil.rmtree(EXTENSIONS / f".{f['uuid']}.new", ignore_errors=True)
        if f['replaced']:
            shutil.move(kept, target)
    for f in record.get('files', []):
        target, kept = Path(f['path']), KEPT / f['kept']
        if f['replaced'] and not kept.exists() and not kept.is_symlink():
            continue
        notes += take_away(target, f)
        if f['replaced']:
            if target.exists() or target.is_symlink():
                notes.append(f'files you added to {target} are now in {aside(target).name}')
            shutil.move(kept, target)
    for part in (remove_firefox, remove_flatpak, remove_prompt):
        try:
            notes += part(record) or []
        except (OSError, ValueError, configparser.Error) as problem:
            notes.append(f'one step did not work ({part.__name__}: {problem})')
    for path in record.get('own_files', []):
        Path(path).unlink(missing_ok=True)
    if record.get('own_files'):
        session_services('daemon-reload')
    if record.get('equalizer'):
        session_services('stop' if not record['equalizer']['was_running'] else 'restart', 'filter-chain.service')
    if record.get('old_widgets') and (KEPT / OLD_WIDGETS.name).exists() and not OLD_WIDGETS.exists():
        OLD_WIDGETS.parent.mkdir(parents=True, exist_ok=True)
        shutil.move(KEPT / OLD_WIDGETS.name, OLD_WIDGETS)
    mine = CONFIG / 'widgets.json'
    if record.get('starter') and mine.exists() and mine.read_bytes() == (HERE / 'widgets.json').read_bytes():
        mine.unlink()               # never touched
        if not record['config_was_there'] and not any(CONFIG.iterdir()):
            CONFIG.rmdir()
    if record.get('command') and COMMAND.is_symlink():
        COMMAND.unlink()
    if not record.get('cache_was_there', True):
        shutil.rmtree(CACHE, ignore_errors=True)
    shutil.rmtree(APP, ignore_errors=True)
    shutil.rmtree(STATE, ignore_errors=True)
    for d in record['made_dirs']:
        try:
            Path(d).rmdir()         # only if empty
        except OSError:
            pass
    if CONFIG.exists() and not record['config_was_there']:
        notes.append(f'your desktop widgets are still in {CONFIG}; delete that folder if you do not want them back')
    return notes


def uninstall(args):
    if os.geteuid() == 0:
        raise Problem('run this as yourself, without sudo.')
    if not RECORD.exists():
        raise Problem('Orchard is not installed for this user.')
    if settings([{'op': 'check'}])[0] != 'DConfSettingsBackend':
        raise Problem('the settings store is not reachable. Run this in a terminal on the desktop.')
    record = json.loads(RECORD.read_text())
    if record.get('firefox') and firefox_runs():
        raise Problem('Firefox is open, and it would write its Orchard settings back when it closes. Close it and try again. Nothing was changed.')
    if LOGIN.exists() and record.get('login'):      # on a shared PC it can be somebody else's
        login(argparse.Namespace(off='off'))
        record = json.loads(RECORD.read_text())
    notes = remove(record)
    print('Orchard is removed and your previous settings are back.')
    for note in notes:
        print(f'  note: {note}')
    print('Log out and back in to finish.')


def apple(args):
    """What does not come with Orchard, whether it is here already, and how to get it."""
    if not RECORD.exists():
        raise Problem('install Orchard first.')
    now = settings([{'op': 'get', 'schema': 'org.gnome.desktop.background', 'key': 'picture-uri'}])[0]['effective']
    families = font_families()
    firefox_done = any((p / 'chrome').is_dir() for p in firefox_profiles())
    rows = [
        ("Apple's own files, which we may not pass on", [
            (f'{WALLPAPERS.as_uri()}/' not in now, 'Mac wallpapers', 'save the light and dark picture from the page below, then: orchard wallpaper'),
            ('SF Pro Text' in families, 'SF Pro, the font', 'download from developer.apple.com/fonts, steps in the font guide'),
            ('SF Mono' in families, "SF Mono, the terminal's font", 'the same page and steps')]),
        ('Extras you can switch on', [
            ((CONFIG.parent / 'pipewire/filter-chain.conf.d/orchard-equalizer.conf').exists(), 'Equalizer', 'orchard equalizer'),
            (MARK[0] in ((HOME / '.bashrc').read_text(errors='replace') if (HOME / '.bashrc').exists() else ''), 'Mac-like terminal prompt', 'orchard prompt'),
            (firefox_done, 'Safari look in Firefox', 'open Firefox once, close it, then: orchard firefox'),
            (bool(shutil.which('ddcutil')), 'Brightness of a separate monitor', 'install ddcutil')])]
    for title, items in rows:
        print(f'\n{title}')
        for there, what, how in items:
            print(f"  {'[x]' if there else '[ ]'} {what:34}{'' if there else how}".rstrip())
    print(f'\nMac wallpapers, in a news article: {ARTICLE}')
    print(f"\nGuide:      {APP / 'not-included.md'}\nFont guide: {APP / 'apple-font.md'}")
    print('A wallpaper without the message: orchard wallpaper folds   (or: bridge)')


def wallpaper(args):
    if not RECORD.exists():
        raise Problem('install Orchard first.')
    if not args.light:
        args.light, args.dark = pick_pictures()
    if args.light in WALLPAPER_NAMES and not args.dark:
        pictures = [WALLPAPERS / f'{args.light}-{mode}.jpg' for mode in ('light', 'dark')]
    else:
        pictures = [Path(p).expanduser().resolve() for p in (args.light, args.dark or args.light)]
    for p in pictures:
        if not p.is_file():
            raise Problem(f'there is no picture at {p}')
    if WALLPAPERS not in pictures[0].parents:
        pictures = own_copies(pictures)
    set_wallpaper(json.loads(RECORD.read_text()), *pictures)
    print('The wallpaper is set.')


def pick_pictures():
    print('Pick the picture for light mode, then the one for dark mode.')
    run = subprocess.run(['gjs', '-m', str(HERE / 'pick.js')], capture_output=True, text=True)
    if run.returncode or not run.stdout.strip():
        raise Problem('could not open a window to pick in. Name the files instead: orchard wallpaper LIGHT.jpg DARK.jpg')
    chosen = json.loads(run.stdout.strip().splitlines()[-1])
    if not chosen:
        raise Problem('nothing was picked, so the wallpaper stays as it is.')
    return chosen[0], chosen[-1]


def own_copies(pictures):
    new = OWN_PICTURES.with_name('orchard-own.new')
    shutil.rmtree(new, ignore_errors=True)
    for mode, picture in zip(('light', 'dark'), pictures):
        (new / mode).mkdir(parents=True)
        shutil.copyfile(picture, new / mode / picture.name)
    shutil.rmtree(OWN_PICTURES, ignore_errors=True)
    new.rename(OWN_PICTURES)
    return [OWN_PICTURES / mode / picture.name for mode, picture in zip(('light', 'dark'), pictures)]


def set_wallpaper(record, *pictures):
    schema = 'org.gnome.desktop.background'
    for key, value in (('picture-uri', pictures[0].as_uri()), ('picture-uri-dark', pictures[1].as_uri()), ('picture-options', 'zoom')):
        text = "'" + value.replace('\\', '\\\\').replace("'", "\\'") + "'"
        old = next((s for s in record['settings'] if (s['schema'], s['key']) == (schema, key)), None)
        if old:         # a second choice: the picture from before Orchard is still the one to restore
            old['wrote'] = settings([{'op': 'set', 'schema': schema, 'key': key, 'value': text}])[0]['value']
            save(record)
        else:
            change(record, schema, key, text)


def equalizer(args):
    """Ten bands behind the Sound slider. Its own command because it sits in everybody's sound."""
    if not RECORD.exists():
        raise Problem('install Orchard first.')
    unit = next((d / 'filter-chain.service' for d in map(Path, ('/usr/lib/systemd/user', '/lib/systemd/user')) if (d / 'filter-chain.service').exists()), None)
    if not unit or not shutil.which('pw-cli') or not shutil.which('wireplumber'):
        raise Problem('this needs PipeWire with its filter-chain service, WirePlumber and pw-cli.')
    record = json.loads(RECORD.read_text())
    if 'equalizer' not in record:
        running = subprocess.run(['systemctl', '--user', 'is-active', '-q', 'filter-chain.service']).returncode == 0 if shutil.which('systemctl') else False
        record['equalizer'] = {'was_running': running}
        save(record)
    own_file(record, CONFIG.parent / 'pipewire/filter-chain.conf.d/orchard-equalizer.conf', HERE / 'orchard-equalizer.conf')
    own_file(record, UNITS / 'pipewire.service.wants/filter-chain.service', link=unit)
    session_services('daemon-reload')
    session_services('restart', 'filter-chain.service')
    print('Done. Log out and back in, then open the Sound slider in Control Center.')


def login_settings(stage, addons):
    """The settings of the login screen, as a file: it has no person whose settings it could use."""
    plan = json.loads((HERE / 'settings.json').read_text())
    blur, folder = 'org.gnome.shell.extensions.blur-my-shell', EXTENSIONS / BLUR
    now = lambda key: settings([{'op': 'get', 'schema': 'org.gnome.desktop.interface', 'key': key}])[0]['effective']
    groups = {schema: dict(values) for schema, values in plan['extensions'][folder.name].items()}
    # Blur my Shell refuses to start there with settings of another version, or without its own recipes
    version = re.search(r'CURRENT_SETTINGS_VERSION = (\d+)', (folder / 'settings/settings_updater.js').read_text()).group(1)
    groups[blur].update({'settings-version': version, 'pipelines': merge_glass(settings([{'op': 'default', 'schema': blur, 'key': 'pipelines', 'dir': str(folder / 'schemas')}])[0])})
    groups[blur + '.applications'] = {'blur': 'false'}
    groups['org.gnome.shell'] = {'enabled-extensions': str(addons)}
    groups['org.gnome.desktop.interface'] = {
        'color-scheme': "'prefer-dark'", 'icon-theme': "'GoldenGate-dark'", 'cursor-theme': "'MacTahoe-dark-cursors'",
        **{key: now(key) for key in ('font-name', 'font-antialiasing', 'font-hinting', 'clock-format')}}
    (stage / 'conf').write_text('# made by "orchard login"; "orchard login off" removes it\n' + '\n'.join(
        f"[{schema.replace('.', '/')}]\n" + ''.join(f'{k}={v}\n' for k, v in values.items()) for schema, values in groups.items()))
    # an older value that the login screen saved for itself must not win
    base = '/' + blur.replace('.', '/')
    (stage / 'locks').write_text(f'{base}/settings-version\n{base}/pipelines\n{base}/popup/pipeline\n')
    return groups['org.gnome.desktop.interface']['font-name'].strip("'").rsplit(' ', 1)[0]


def login(args):
    """The login screen belongs to the whole PC: login.py does that part, with the administrator password."""
    if args.off:
        if not LOGIN.exists():
            raise Problem('the login screen is already the normal one.')
        if subprocess.run(['sudo', sys.executable, str(HERE / 'login.py'), 'off']).returncode:
            raise Problem('that did not work; the login screen was not changed back.')
        if RECORD.exists():
            save({**json.loads(RECORD.read_text()), 'login': False})
        return
    if not RECORD.exists():
        raise Problem('install Orchard first.')
    stage = CACHE / 'login'
    shutil.rmtree(stage, ignore_errors=True)
    (stage / 'fonts').mkdir(parents=True)
    try:
        own = [e['uuid'] for e in json.loads((HERE / 'package.json').read_text())['extensions'] if e['own']]
        addons = [BLUR, *own]
        for name in addons:
            shutil.copytree(EXTENSIONS / name, stage / 'extensions' / name)
        meta = stage / 'extensions' / BLUR / 'metadata.json'
        text = json.loads(meta.read_text())
        text['session-modes'] = sorted({*text.get('session-modes', ['user']), 'gdm'})
        meta.write_text(json.dumps(text, indent=2))
        for theme in ('GoldenGate-dark', 'MacTahoeLiquidKde-Icons-dark', 'MacTahoeLiquidKde-Icons', 'MacTahoe-dark-cursors'):
            shutil.copytree(DATA / 'icons' / theme, stage / 'icons' / theme, symlinks=True)
        family = login_settings(stage, addons)
        # the login screen cannot read fonts in somebody's home folder
        found = subprocess.run(['fc-list', family.removesuffix(' Variable'), 'file'], capture_output=True, text=True).stdout.splitlines()
        found += subprocess.run(['fc-list', family, 'file'], capture_output=True, text=True).stdout.splitlines()
        for file in {Path(line.rstrip(': ')) for line in found}:
            if HOME in file.parents:
                shutil.copy(file, stage / 'fonts')
        dark = settings([{'op': 'get', 'schema': 'org.gnome.desktop.interface', 'key': 'color-scheme'}])[0]['effective'] == "'prefer-dark'"
        uri = settings([{'op': 'get', 'schema': 'org.gnome.desktop.background', 'key': 'picture-uri-dark' if dark else 'picture-uri'}])[0]['effective'].strip("'")
        picture = Path(unquote(uri.removeprefix('file://')))
        if picture.is_file():
            shutil.copyfile(picture, stage / 'background')
        print('The login screen belongs to the whole PC, so this needs your password.\nIf it ever fails to appear, the normal one comes back by itself.', flush=True)
        if subprocess.run(['sudo', sys.executable, str(HERE / 'login.py'), 'on', str(stage), getpass.getuser()]).returncode:
            raise Problem('the login screen was not changed.')
        save({**json.loads(RECORD.read_text()), 'login': True})
    finally:
        shutil.rmtree(stage, ignore_errors=True)


def prompt(args):
    if not RECORD.exists():
        raise Problem('install Orchard first.')
    record = json.loads(RECORD.read_text())
    target = HOME / '.bashrc'
    record.setdefault('bashrc', target.exists())
    save(record)
    script = str(APP / 'prompt.bash').replace("'", "'\\''")
    added = add_block(target, [f"[ ! -f '{script}' ] || . '{script}'"])
    print('Open a new terminal window to see it. "orchard uninstall" takes it away again.' if added else 'It is already there.')


def firefox_later(args):
    if not RECORD.exists():
        raise Problem('install Orchard first.')
    if not firefox(json.loads(RECORD.read_text())):
        raise Problem('Firefox has no profile yet. Open it once, close it, and run this again.')
    print('Done. Close Firefox completely and open it again to see it.')


def status(args):
    if not RECORD.exists():
        print('Orchard is not installed for this user.')
        return
    record = json.loads(RECORD.read_text())
    print(f"Orchard {record['version']}, installed on GNOME {record['gnome']}" + ('' if record['complete'] else ' (not finished)'))
    on, all_off = (a['effective'] for a in settings([{'op': 'get', 'schema': SHELL, 'key': k} for k in ('enabled-extensions', 'disable-user-extensions')]))
    on = names(on)
    if all_off == 'true':
        print('  GNOME has switched ALL extensions off (it does that after a crash), so nothing shows.\n  To switch them on again: gsettings set org.gnome.shell disable-user-extensions false')
    if (LOGIN / 'fell-back').exists():
        print('  The login screen did not come up with the look, so it is the normal one again (orchard login: try once more).')
    elif (LOGIN / 'on').exists():
        print('  ok      login screen')
    for f in record['folders']:
        there = (EXTENSIONS / f['uuid']).is_dir()
        print(f"  {'ok     ' if there and f['uuid'] in on else 'off    ' if there else 'MISSING'} {f['uuid'].split('@')[0]}")


def main():
    parser = argparse.ArgumentParser(prog='orchard', description='A macOS-like look for GNOME.')
    commands = parser.add_subparsers(dest='command', required=True)
    commands.add_parser('install').add_argument('--dry-run', action='store_true', help='only say what would happen')
    commands.add_parser('uninstall')
    commands.add_parser('status')
    commands.add_parser('firefox', help='the look for Firefox')
    commands.add_parser('prompt', help='a short Mac-like prompt in the terminal')
    commands.add_parser('login', help='the look on the login screen').add_argument('off', nargs='?', choices=['off'], help='back to the normal login screen')
    commands.add_parser('apple', help='what is not included, and how to add it')
    commands.add_parser('equalizer', help='an equalizer behind the Sound slider')
    picture = commands.add_parser('wallpaper', help='use your own picture(s)')
    picture.add_argument('light', nargs='?', help='a picture, or: folds, bridge; without it a window opens')
    picture.add_argument('dark', nargs='?', help='for dark mode; the same picture if left out')
    args = parser.parse_args()
    try:
        {'install': install, 'uninstall': uninstall, 'wallpaper': wallpaper, 'firefox': firefox_later, 'prompt': prompt, 'equalizer': equalizer, 'login': login, 'apple': apple, 'status': status}[args.command](args)
    except Problem as problem:
        sys.exit(f'orchard: {problem}')


if __name__ == '__main__':
    main()
