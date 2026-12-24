#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
"""Build the installable package: dist-package/orchard-<version>/ and a .tar.gz.

Takes dist/ (run `make build` first), adds the add-ons from vendor/lock.json after
checking their checksums, applies vendor/patches/, and puts the installer next to them.
Downloads are kept in .cache/vendor/. Nothing is downloaded on the user's machine.
"""
import hashlib
import json
import re
import base64
import shutil
import subprocess
import sys
import tarfile
import urllib.request
import zipfile
from pathlib import Path, PurePosixPath

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
CACHE = ROOT / '.cache' / 'vendor'
OUT = ROOT / 'dist-package'
LOCK = json.loads((ROOT / 'vendor' / 'lock.json').read_text())
# what our own add-ons were called in the test versions, before the @; an update replaces them
FORMERLY = {'orchard-desktop': 'golden-gate@', 'orchard-control-center': 'mac-control-center@', 'orchard-lock-screen': 'mac-lockscreen@'}
VERSION = (ROOT / 'VERSION').read_text().strip()

sys.path.insert(0, str(ROOT / 'theme' / 'glass'))
import presets  # noqa: E402
sys.path[:0] = [str(ROOT / 'theme' / 'gtk'), str(ROOT / 'theme' / 'icons')]
import dark_apps  # noqa: E402
import finish as gtk_finish  # noqa: E402


def fetch(addon):
    path = CACHE / addon['sha256']
    if not path.exists():
        CACHE.mkdir(parents=True, exist_ok=True)
        print(f"downloading {addon['name']}")
        with urllib.request.urlopen(urllib.request.Request(addon['url'], headers={'User-Agent': 'orchard-build/1.0'}), timeout=60) as r:
            data = r.read()
        if hashlib.sha256(data).hexdigest() != addon['sha256']:
            sys.exit(f"{addon['name']}: checksum differs from vendor/lock.json, not using it")
        path.write_bytes(data)
    if hashlib.sha256(path.read_bytes()).hexdigest() != addon['sha256']:
        sys.exit(f'{path}: damaged, delete it and run again')
    return path


def unpack(archive, dest, strip):
    """Regular files only, never outside dest."""
    def put(name, data):
        parts = PurePosixPath(name).parts[strip:]
        if not parts:
            return
        if '..' in parts or PurePosixPath(name).is_absolute():
            sys.exit(f'{archive}: unsafe path {name}')
        target = dest.joinpath(*parts)
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)
    if zipfile.is_zipfile(archive):
        with zipfile.ZipFile(archive) as z:
            for info in z.infolist():
                if not info.is_dir():
                    put(info.filename, z.read(info))
    else:
        with tarfile.open(archive) as t:
            for member in t:
                if member.isfile():
                    put(member.name, t.extractfile(member).read())


def finish(folder, patches, gnome):
    for name in patches:
        with open(ROOT / 'vendor' / 'patches' / name) as f:
            subprocess.run(['patch', '-p1', '--fuzz=0', '--no-backup-if-mismatch', '-s', '-d', str(folder)], stdin=f, check=True)
    meta_path = folder / 'metadata.json'
    meta = json.loads(meta_path.read_text())
    meta['shell-version'] = gnome
    meta_path.write_text(json.dumps(meta, indent=2) + '\n')
    if (folder / 'schemas').is_dir():
        subprocess.run(['glib-compile-schemas', str(folder / 'schemas')], check=True)


def rename(folder, ours):
    """Our copy gets our id, also where the add-ons look for each other, and says so in its name."""
    for f in [*folder.rglob('*.js'), folder / 'metadata.json']:
        text = new = f.read_text()
        for theirs, mine in ours.items():
            new = new.replace(theirs, mine)
        if new != text:
            f.write_text(new)
    path = folder / 'metadata.json'
    meta = json.loads(path.read_text())
    if not meta['uuid'].endswith('@orchard-gnome'):
        sys.exit(f'{folder}: still has the id of the original')
    meta['name'] += ' (copy for Orchard)'
    path.write_text(json.dumps(meta, indent=2) + '\n')


def checkout(look):
    """Only the folders we need, at the pinned commit (git checks the content itself)."""
    paths = hashlib.sha1(' '.join(look['paths']).encode()).hexdigest()[:8]
    folder = CACHE / f"look-{look['commit'][:12]}-{paths}"
    if not (folder / '.complete').exists():
        shutil.rmtree(folder, ignore_errors=True)
        folder.mkdir(parents=True)
        print(f"downloading {look['name']}")
        for args in (['init', '-q'], ['remote', 'add', 'origin', look['git']], ['sparse-checkout', 'set', '--no-cone', *look['paths']],
                     ['fetch', '-q', '--depth', '1', '--filter=blob:none', 'origin', look['commit']], ['checkout', '-q', 'FETCH_HEAD']):
            subprocess.run(['git', '-C', str(folder), *args], check=True)
        (folder / '.complete').touch()
    return folder


def leave_out(icons, pictures):
    """Removes icons that carry one of these pictures. A full bin becomes the drawn empty one."""
    count = 0
    for f in [f for f in icons.rglob('*.svg') if not f.is_symlink()]:
        inside = {hashlib.sha1(base64.b64decode(re.sub(r'\s|&#1[03];', '', b) + '==')).hexdigest()
                  for b in re.findall(r'base64,([^"\')]+)', f.read_text(errors='replace'))}
        if inside & set(pictures):
            f.unlink()
            count += 1
            if f.name == 'user-trash-full.svg':
                f.symlink_to('user-trash.svg')
    if not count:
        sys.exit('none of the pictures to leave out was found: look at the icon set again')
    while dead := [l for l in icons.rglob('*') if l.is_symlink() and not l.exists()]:
        for l in dead:
            l.unlink()


def look_files(dest):
    """Icons, pointer, window theme and font. Returns what goes where in the home folder."""
    source = checkout(LOCK['look']) / 'src' / 'offline'
    look = dest / 'look'
    icons, themes = look / 'icons', look / 'themes'
    icons.mkdir(parents=True)
    subprocess.run(['tar', '--zstd', '-xf', str(source / 'icons/MacTahoeLiquidKde-Icons.tar.zst'), '-C', str(icons)], check=True)
    dark_apps.build(source, icons / 'MacTahoeLiquidKde-Icons', icons / 'GoldenGate-dark')
    subprocess.run(['tar', '--zstd', '-xf', str(source / 'cursors/MacTahoeLiquidKde-Cursors.tar.zst'), '-C', str(icons)], check=True)
    for old, new in (('MacTahoeLiquidKde', 'MacTahoe-cursors'), ('MacTahoeLiquidKde-Dark', 'MacTahoe-dark-cursors')):
        (icons / old).rename(icons / new)
    leave_out(icons, LOCK['look']['left_out'])
    for link in look.rglob('*'):
        if link.is_symlink() and not link.resolve().is_relative_to(look.resolve()):
            sys.exit(f'{link}: points outside the package')
    for mode in ('Dark', 'Light'):
        theme = themes / f'MacTahoeLiquidKde-{mode}'
        theme.mkdir(parents=True)
        for part in ('gtk-3.0', 'gtk-4.0', 'index.theme'):   # the rest is for other desktops
            src = source / 'gtk' / theme.name / part
            shutil.copytree(src, theme / part, symlinks=True) if src.is_dir() else shutil.copy(src, theme / part)
        gtk_finish.finish(theme)
    menu_logo(icons)
    firefox = dest / 'firefox'          # copied into Firefox's profiles by the installer
    shutil.copytree(source / 'firefox/MacTahoeLiquidKde', firefox)
    shutil.copy(source / 'firefox/LICENSE.MacTahoe', firefox)
    gtk_finish.firefox_controls(firefox)
    gtk4 = look / 'gtk-4.0'
    gtk4.mkdir()
    for part in ('assets', 'windows-assets', 'gtk-Dark.css', 'gtk-Light.css'):
        src = themes / 'MacTahoeLiquidKde-Dark' / 'gtk-4.0' / part
        shutil.copytree(src, gtk4 / part, symlinks=True) if src.is_dir() else shutil.copy(src, gtk4 / part)
    shutil.copy(ROOT / 'theme/gtk/gtk4-overlay.css', gtk4 / 'golden-gate-gnome.css')
    (gtk4 / 'gtk.css').write_text(GTK4)
    (look / 'gtk-3.0').mkdir()
    shutil.copy(ROOT / 'theme/gtk/gtk3.css', look / 'gtk-3.0' / 'gtk.css')
    font = LOCK['font']
    (look / 'fonts/orchard-inter').mkdir(parents=True)
    with zipfile.ZipFile(fetch(font)) as z:
        for name in font['files']:
            (look / 'fonts/orchard-inter' / name).write_bytes(z.read(name))
    (look / 'backgrounds/orchard').mkdir(parents=True)
    for p in sorted((ROOT / 'theme/wallpaper').glob('*.jpg')):
        wallpaper(p, look / 'backgrounds/orchard' / p.name)
    for picture in LOCK['wallpapers']:
        wallpaper(fetch(picture), look / 'backgrounds/orchard' / picture['file'])
    (look / 'terminal').mkdir()
    shutil.copy(ROOT / 'theme/terminal/macos-terminal.palette', look / 'terminal')
    for name in ('LICENSE', 'NOTICE', 'THIRD_PARTY_NOTICES.md'):
        shutil.copy(source.parent.parent / name, look / f'macos-tahoe-liquid-kde-{name}')
    items = [{'from': f'look/{kind}/{p.name}', 'base': base, 'to': f'{to}/{p.name}'}
             for kind, base, to in (('icons', 'data', 'icons'), ('themes', 'home', '.themes'), ('fonts', 'data', 'fonts'), ('backgrounds', 'data', 'backgrounds'), ('terminal', 'data', 'org.gnome.Ptyxis/palettes'),
                                    ('gtk-4.0', 'config', 'gtk-4.0'), ('gtk-3.0', 'config', 'gtk-3.0'))
             for p in sorted((look / kind).iterdir())]
    return items


def wallpaper(source, target, width=3840):
    """As wide as a 4K screen, no more: on a computer with 3 GB of memory GNOME refused a larger one."""
    with Image.open(source) as picture:
        picture.resize((width, round(picture.height * width / picture.width)), Image.LANCZOS).save(target, quality=92, optimize=True)


def menu_logo(icons):
    """The menu bar's logo as large as on the original PC: its drawing without the wide margins."""
    for theme in ('MacTahoeLiquidKde-Icons', 'MacTahoeLiquidKde-Icons-dark'):
        text = (icons / theme / 'places/scalable/start-here-symbolic.svg').read_text()
        if 'width="16" height="16"' not in text:
            sys.exit('the menu logo was drawn anew: measure it again')
        text = text.replace('width="16" height="16"', f'width="16" height="16" viewBox="{LOGO_BOX}"', 1)
        for f in (icons / theme).rglob('start-here-symbolic.svg'):
            f.unlink()
            f.write_text(text)


# the same text the shell extension writes, so it has nothing to change
# the original PC's logo is 0.75 of its box high, in the middle; this drawing is 14.0 of 16
LOGO_BOX = '-1.33 -1.33 18.68 18.68'
GTK4 = '''/* golden-gate: follows light / dark */
@media (prefers-color-scheme: light) {
  @import url("gtk-Light.css");
  @import url("golden-gate-gnome.css");
}
@media (prefers-color-scheme: dark) {
  @import url("gtk-Dark.css");
  @import url("golden-gate-gnome.css");
}
'''


def main():
    dest = OUT / f'orchard-{VERSION}'
    shutil.rmtree(dest, ignore_errors=True)
    dest.mkdir(parents=True)
    extensions = []
    for src in sorted((ROOT / 'dist').iterdir()):
        folder = dest / 'extensions' / src.name
        shutil.copytree(src, folder)
        finish(folder, [], ['50', '51'])
        for sheet in folder.glob('stylesheet.css'):       # the free font's name since Inter 4
            sheet.write_text(sheet.read_text().replace(', Inter,', ', Inter Variable, Inter,'))
        extensions.append({'uuid': src.name, 'was': FORMERLY[src.name.split('@')[0]], 'own': True, 'gnome': ['50', '51'], 'folder': f'extensions/{src.name}', 'name': json.loads((folder / 'metadata.json').read_text())['name']})
    seen = set()
    ours = {a['uuid']: a['ours'] for a in LOCK['addons']}
    for addon in LOCK['addons']:
        name = addon['ours'] if addon['ours'] not in seen else f"{addon['ours']}-{addon['gnome'][0]}"
        seen.add(addon['ours'])
        folder = dest / 'extensions' / name
        archive = fetch(addon)
        unpack(archive, folder, 0 if zipfile.is_zipfile(archive) else 1)
        finish(folder, addon.get('patches', []), addon['gnome'])
        for extra in addon.get('leave_out', []):
            path = folder / extra
            shutil.rmtree(path) if path.is_dir() else path.unlink(missing_ok=True)
        rename(folder, ours)
        if addon.get('licence_file'):       # some releases leave their licence out
            shutil.copy(ROOT / addon['licence_file'], folder / 'LICENSE')
        if not (folder / 'LICENSE').exists():
            sys.exit(f'{name}: no licence text in the package')
        extensions.append({'uuid': addon['ours'], 'was': addon['uuid'], 'own': False, 'gnome': addon['gnome'], 'folder': f'extensions/{name}',
                           'name': addon['name'], 'licence': addon['licence'], 'source': addon['url']})
    (dest / 'package.json').write_text(json.dumps({'version': VERSION, 'extensions': extensions, 'files': look_files(dest)}, indent=1) + '\n')
    (dest / 'glass.json').write_text(json.dumps(presets.presets('light'), indent=1) + '\n')
    for name in ('orchard.py', 'settings.js', 'pick.js', 'login.py', 'settings.json'):
        shutil.copy(ROOT / 'installer' / name, dest / name)
    shutil.copy(ROOT / 'theme/terminal/prompt.bash', dest / 'prompt.bash')
    shutil.copy(ROOT / 'installer/shell-keep-extensions.conf', dest)
    shutil.copy(ROOT / 'docs/apple-font.md', dest)
    shutil.copy(ROOT / 'docs/not-included.md', dest)
    shutil.copy(ROOT / 'extras/equalizer/orchard-equalizer.conf', dest)
    shutil.copy(ROOT / 'installer/starter/widgets.json', dest / 'widgets.json')
    for name in ('install.sh', 'uninstall.sh'):
        shutil.copy(ROOT / 'installer' / name, dest / name)
        (dest / name).chmod(0o755)
    for name in ('LICENSE', 'NOTICE', 'THIRD_PARTY_NOTICES.md'):
        shutil.copy(ROOT / name, dest / name)
    shutil.copytree(ROOT / 'LICENSES', dest / 'LICENSES')
    archive = OUT / f'orchard-{VERSION}.tar.gz'
    with tarfile.open(archive, 'w:gz', compresslevel=6) as t:
        t.add(dest, dest.name, filter=lambda i: (setattr(i, 'uid', 0), setattr(i, 'gid', 0), setattr(i, 'uname', ''), setattr(i, 'gname', ''), i)[-1])
    print(f'{archive.relative_to(ROOT)}: {archive.stat().st_size / 1e6:.1f} MB')


if __name__ == '__main__':
    main()
