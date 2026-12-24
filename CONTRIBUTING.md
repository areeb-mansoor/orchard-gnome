# Helping with Orchard

Bug reports are the most useful thing. Please say which system and GNOME version you have, and paste what
`orchard status` says. A picture helps.

## Build it

You need Python 3 with Pillow, `gjs`, `glib-compile-schemas`, `git`, `patch`, `zstd` and an internet
connection the first time.

```bash
git config core.hooksPath .githooks   # refuses files that must not be published
make package                          # the installable package, in dist-package/
make verify                           # the quick checks, and the package
```

## Where things are

| Folder | What is in it |
|---|---|
| `extensions/` | our three GNOME extensions: desktop, Control Center, lock screen |
| `theme/` | sizes and colours (`tokens.json`), and what builds the stylesheets and wallpapers from them |
| `installer/` | the installer and the settings it changes |
| `vendor/` | the exact versions of other people's work we use (`lock.json`), and our changes to it |
| `extras/` | optional parts |
| `tests/container/` | installs, uses and removes the package in containers |
| `tests/vm/` | the same on complete virtual computers, with the real login and lock screens |
| `tests/vm/pictures/` | how the pictures in the README are taken |
| `tools/` | the build, and the guard that keeps out files we may not publish |

## Test a change

```bash
make package
tests/container/install.sh ubuntu-26.04      # or fedora-45, arch; needs podman
```

It installs the package, opens everything once, removes it, and compares every setting and file with what was
there before. Pictures and logs land in `dist-tests/`.

## Rules

- **Nothing made by Apple:** no fonts, wallpapers, sounds, icons or logo files, and no screenshots of a Mac.
- **Credit everything.** Work by others goes into `THIRD_PARTY_NOTICES.md` with its source, licence and changes.
- **Say why.** When a number comes from a measurement, write that next to it.
- **It must come off again.** Whatever the installer changes, the uninstaller puts back.
- **Plain words** in everything a person reads.

Your contribution is published under the project's licence, GPL-3.0-or-later.
