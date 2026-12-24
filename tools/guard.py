#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
"""Keep material that must never be published out of the repository.

Checks every tracked or about-to-be-tracked file for:

  name      file names of fonts, audio, wallpapers, logos, reference screenshots
  hash      sha256 listed in tools/denied-hashes.txt (hashes only, no content)
  binary    any non-text file not listed in tools/assets.allow with its provenance
  email     any e-mail address outside the licence texts and the allow list
  shortcut  a keyboard shortcut that is not Spotlight's: those are up to each person
  private   a word from ../private/words.txt, if there is such a file: a maintainer's own list,
            never published
  personal  home-directory paths and the maintainer's account name outside links and credits

Usage: guard.py [--staged]
"""
import hashlib
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TOOLS = ROOT / 'tools'

NAME_RULES = [
    (r'\.(otf|ttf|ttc|woff2?|dmg|pkg)$', 'font or installer image'),
    (r'\.(aiff?|caf|oga|ogg|wav|mp3|m4a|flac)$', 'audio file'),
    (r'(^|/)activities[^/]*\.svg$', 'vendor logo from the upstream theme'),
    (r'(^|/)theme/.*/background\.[a-z]+$', 'baked lock-screen wallpaper'),
    (r'(^|/)(mac|apple)[-_][^/]*\.(png|jpe?g|webp|heic)$', 'reference screenshot or photo'),
    (r'(^|/)apple[^/]*\.(svg|png)$', 'vendor logo'),
    (r'(^|/)private(/|$)', 'the private folder belongs outside the repository'),
]
EMAIL = re.compile(r'[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+')
EMAIL_OK = re.compile(r'(@users\.noreply\.github\.com|^noreply@anthropic\.com)$', re.I)
EMAIL_SKIP_FILES = re.compile(r'^(LICENSE|LICENSES/.*)$')
# extension ids look like e-mail addresses; these are the third-party ones we name
EXTENSION_IDS = {
    'user-theme@gnome-shell-extensions.gcampax.github.com',
    'CoverflowAltTab@palatis.blogspot.com',
    'dash2dock-lite@icedman.github.com',
    'search-light@icedman.github.com',
    'compiz-alike-magic-lamp-effect@hermes83.github.com',
    'deskwidgets@toksik.github.io',
    'ding@rastersoft.com',
    'tiling-assistant@ubuntu.com',
    'ubuntu-dock@ubuntu.com',
    'dash-to-dock@micxgx.gmail.com',
    'dash-to-panel@jderose9.github.com',
    'ubuntu-appindicators@ubuntu.com',
}
HOME_PATH = re.compile(r'/home/[A-Za-z0-9_.-]+')
ACCOUNT = re.compile(r'areeb', re.I)
# attribution forms of the maintainer's name that are meant to be public
ACCOUNT_OK = re.compile(r'Areeb Mansoor|areeb-mansoor', re.I)
SHORTCUT = re.compile(r"(?:<(?:Super|Ctrl|Control|Primary|Alt|Shift)>)+\w+", re.I)
SHORTCUT_OK = {'<Super>space', '<Control><Super>space'}     # Spotlight
PRIVATE = ROOT.parent / 'private'        # outside the project, may not exist
SELF = {'tools/guard.py'}


def git(*args):
    return subprocess.run(['git', '-C', str(ROOT), *args], check=True,
                          capture_output=True, text=True).stdout


def candidates(staged):
    if staged:
        out = git('diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z')
    else:
        out = git('ls-files', '-co', '--exclude-standard', '-z')
    return [p for p in out.split('\0') if p and (ROOT / p).is_file()]


def read_list(path):
    if not path.exists():
        return []
    return [l.split('#')[0].strip() for l in path.read_text().splitlines() if l.split('#')[0].strip()]


def main():
    staged = '--staged' in sys.argv
    denied = {l.split()[0] for l in read_list(TOOLS / 'denied-hashes.txt') + read_list(PRIVATE / 'denied-hashes.txt')}
    allowed_bin = {tuple(l.split()[:2]) for l in read_list(TOOLS / 'assets.allow')}
    words = read_list(PRIVATE / 'words.txt')
    private = re.compile(r'\b(' + '|'.join(map(re.escape, words)) + r')\b', re.I) if words else None
    errors = []

    for rel in candidates(staged):
        data = (ROOT / rel).read_bytes()
        digest = hashlib.sha256(data).hexdigest()
        for pattern, why in NAME_RULES:
            if re.search(pattern, rel, re.I):
                errors.append(f'name      {rel}: {why}')
        if digest in denied:
            errors.append(f'hash      {rel}: content is on the denied list')
        try:
            if b'\0' in data:
                raise UnicodeDecodeError('utf-8', b'', 0, 1, 'NUL byte')
            text = data.decode('utf-8')
        except UnicodeDecodeError:
            if (digest, rel) not in allowed_bin:
                errors.append(f'binary    {rel}: not in tools/assets.allow (sha256 {digest[:12]}…)')
            continue
        if not EMAIL_SKIP_FILES.match(rel):
            for addr in set(EMAIL.findall(text)):
                if EMAIL_OK.search(addr) or addr in EXTENSION_IDS:
                    continue
                if hashlib.sha256(addr.lower().encode()).hexdigest() in denied:
                    errors.append(f'email     {rel}: a denied e-mail address')
                elif not ACCOUNT.search(addr):          # "name@account" identifiers are counted below
                    errors.append(f'email     {rel}: {addr}')
        if rel in SELF:
            continue
        for keys in sorted(set(SHORTCUT.findall(text)) - SHORTCUT_OK):
            errors.append(f'shortcut  {rel}: {keys}')
        if private and private.search(rel + '\n' + text):
            errors.append(f'private   {rel}: a word from the private list')
        hits = len(HOME_PATH.findall(text)) + len(ACCOUNT.findall(ACCOUNT_OK.sub('', text)))
        hits += len(ACCOUNT.findall(ACCOUNT_OK.sub('', rel)))
        if hits:
            errors.append(f'personal  {rel}: {hits} home path / account reference(s)')

    if errors:
        print('\n'.join(sorted(errors)))
        sys.exit(f'guard: {len(errors)} problem(s)')
    print('guard: ok')


if __name__ == '__main__':
    main()
