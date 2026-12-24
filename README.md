<h1 align="center">Orchard</h1>

<p align="center"><b>A macOS-style desktop for GNOME, in one install.</b><br>
Glass, Control Center, app launcher, widgets, menu bar, Dock, and lock and login screens that match.</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/pictures/hero-dark.webp">
    <img src="docs/pictures/hero-light.webp" alt="A GNOME desktop with Orchard: menu bar on top, widgets on the left, two windows in the middle, Control Center open on the right, the Dock below" width="100%">
  </picture>
</p>

<p align="center">
  <a href="#install">Install</a> ·
  <a href="#pictures">Pictures</a> ·
  <a href="#update-and-remove">Update and remove</a> ·
  <a href="#known-limits">Known limits</a> ·
  <a href="#credits">Credits</a>
</p>

- **One command to install, one to remove.** Everything stays in your home folder and it does not
  ask for a password. Removing it puts your old settings, extensions and files back.
- **Glass that was measured.** Control Center, the Dock and the app launcher were compared with
  screenshots of a real Mac. A slider makes the glass clearer or more frosted.
- **Light and dark**, everywhere, and it follows GNOME's own setting.
- **Nothing made by Apple is inside.** Every icon, picture and font comes from an open project or was drawn for Orchard, with
  [everyone credited](THIRD_PARTY_NOTICES.md).

![Opening Control Center, switching to dark, minimising a window into the Dock, the app launcher and Spotlight](docs/pictures/orchard.webp)

## Install

You need **GNOME 50 or 51**. Orchard was tested from start to finish on clean installs of:

| System | GNOME |
|---|---|
| Ubuntu 26.04 | 50 |
| Fedora 45 Workstation | 51 |
| Arch Linux | 51 |

Other systems with the same GNOME may work, but nobody has checked. To see your version, type
`gnome-shell --version`.

Open a terminal and paste this:

```bash
cd ~/Downloads
curl -LO https://github.com/areeb-mansoor/orchard-gnome/releases/download/v1.0.0/orchard-1.0.0.tar.gz
tar xzf orchard-1.0.0.tar.gz
./orchard-1.0.0/install.sh
```

Then **log out and back in**. That's it. You can delete the download afterwards.

<details>
<summary>Check the download first (optional)</summary>

```bash
curl -LO https://github.com/areeb-mansoor/orchard-gnome/releases/download/v1.0.0/orchard-1.0.0.tar.gz.sha256
sha256sum -c orchard-1.0.0.tar.gz.sha256
```

It should answer `orchard-1.0.0.tar.gz: OK`.
</details>

<details>
<summary>What the installer does</summary>

- Adds nine GNOME extensions to your home folder: three of our own, and our copies of six by other people.
- Adds icons, a pointer, a window theme, the Inter font and a wallpaper to your home folder.
- Changes GNOME settings such as the font and the side of the window buttons. The old values are saved first.
- Switches off extensions that would clash, such as another dock. Removing Orchard switches them on again.
- Gives Firefox a matching look, if you have opened Firefox before.

It never uses `sudo`. The one part that needs your password, the login screen, is a separate command
that you run yourself.
</details>

### First things to try

- **Super+Space** opens Spotlight. (**Ctrl+Super+Space** if you use more than one keyboard language.)
- **Click the icons at the top right** for Control Center. Drag *Glass* to change how frosted everything is.
- **Right-click a widget** to change it. The weather widget asks for a city there.
- **Hold the mouse button on an empty part of the desktop** to add and move widgets.

## Commands

If your terminal does not know `orchard`, type `~/.local/bin/orchard` instead.

| Type | And you get |
|---|---|
| `orchard wallpaper` | your own picture, or one for light and one for dark. `orchard wallpaper bridge` is the one shown here |
| `orchard login` | the look on the **login screen** too. Asks for your password, because that screen belongs to the whole computer. If it ever fails to start, the normal one comes back by itself. `orchard login off` removes it |
| `orchard equalizer` | a ten-band **equalizer** behind the Sound slider |
| `orchard firefox` | the look in Firefox, if you had not opened Firefox before installing |
| `orchard prompt` | a short Mac-like prompt in the terminal (for bash) |
| `orchard apple` | what we may not include (Apple's wallpapers and font), and how to add it yourself |
| `orchard status` | what is installed and whether it runs |

## Update and remove

**Update:** download the new version and install it the same way. Your own settings stay, and so do files
you changed yourself.

**Remove:**

```bash
~/.local/bin/orchard login off     # only if you used "orchard login"
~/.local/bin/orchard uninstall
```

Log out and back in, and your desktop is as it was before. We test this by comparing every setting
and file before and after.

**Before a big system upgrade** (one that brings a new GNOME), remove Orchard first and install it again
once it supports the new version.

## Pictures

| Light | Dark |
|---|---|
| ![App launcher, light](docs/pictures/launcher-light.webp) | ![App launcher, dark](docs/pictures/launcher-dark.webp) |
| ![Spotlight, light](docs/pictures/spotlight-light.webp) | ![Spotlight, dark](docs/pictures/spotlight-dark.webp) |
| ![Firefox, light](docs/pictures/firefox-light.webp) | ![Firefox, dark](docs/pictures/firefox-dark.webp) |
| ![System menu, light](docs/pictures/menu-light.webp) | ![System menu, dark](docs/pictures/menu-dark.webp) |
| ![Widget gallery, light](docs/pictures/widgets-light.webp) | ![Widget gallery, dark](docs/pictures/widgets-dark.webp) |
| ![Lock screen, light](docs/pictures/lock-light.webp) | ![Lock screen, dark](docs/pictures/lock-dark.webp) |

And the login screen, after `orchard login`:

![Login screen](docs/pictures/login.webp)

<sub>All pictures were taken in Ubuntu 26.04 on a test computer. The person, the song and the band are made up.</sub>

## Known limits

- **GNOME only**, versions 50 and 51. The login screen part needs GDM, GNOME's own login screen.
- **Tested on standard screens and at 200 %.** Sizes in between (125 %, 150 %), several screens with different
  sizes, and languages written from right to left are untested.
- **Brightness of a separate monitor** needs the program `ddcutil` and permission to use it. A laptop's own
  screen works by itself.
- **On GNOME 51 the overview may show for a moment** right after you log in.
- **Not every surface was measured.** Control Center, the Dock and the launcher were, and menus in dark
  mode. Notifications, Spotlight, dialogs and the calendar are matched by eye.
- **The menus in the menu bar** (File, Edit, View, Window) are the same for every app: a few useful actions, not the app's own menus.
- Orchard changes parts of GNOME that GNOME does not promise to keep the same, so a new GNOME version needs
  a new Orchard version.

Something wrong? [Open an issue](https://github.com/areeb-mansoor/orchard-gnome/issues/new/choose) and
include what `orchard status` says.

## Credits

Orchard stands on other people's work. Thank you to:

- **[Vince Liuice](https://github.com/vinceliuice)** for the MacTahoe and WhiteSur themes: the shell and window themes, the icons, the pointer and the Firefox look start there.
- **[Lester Cordero Murillo](https://github.com/lestercorderomurillo)** for macos-tahoe-liquid-kde and macos-golden-gate-liquid-kde: our glass is a port of theirs.
- **[aunetx](https://github.com/aunetx/blur-my-shell)** for Blur my Shell, **[icedman](https://github.com/icedman)** for Dash2Dock Animated and Search Light, **[Aryan Kaushik](https://github.com/Aryan20/Logomenu)** for Logo Menu, **[flexagoon](https://github.com/flexagoon/rounded-window-corners)** and **yilozt** for Rounded Window Corners, and **[hermes83](https://github.com/hermes83/compiz-alike-magic-lamp-effect)** for the magic lamp effect.
- **HackerShohag** and **juanresendiz813**, whose fixes make Search Light work on GNOME 51.
- **[DeskWidgets](https://github.com/T0ks1k24/DeskWidgets)**, where our widgets' layout comes from, and **[Rasmus Andersson](https://rsms.me/inter/)** for the font Inter.
- **Umer Sayyam** and **Jan Senderek** for the two photos of the bridge.

Every part, with its source, licence and our changes, is in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
None of these people made or approved Orchard; if something is broken here, please tell us and not them.

Orchard was put together by [Areeb Mansoor](https://github.com/areeb-mansoor), with a lot of help from an AI
assistant (Claude Code). Every release is installed, used and removed on clean test computers before it goes out.

Want to help? See [CONTRIBUTING.md](CONTRIBUTING.md).

## Licence

[GNU General Public License, version 3](LICENSE). See also [NOTICE](NOTICE).

Orchard is not made, approved or supported by Apple. macOS, Mac, Finder, Spotlight and the Apple logo are
trademarks of Apple Inc.
