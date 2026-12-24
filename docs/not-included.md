# What does not come with Orchard, and how to add it

`orchard apple` shows this list in the terminal, with what is already there.

## Apple's own files

We have no permission to pass these on. Read Apple's terms and decide for yourself. Everything
works without them.

| What | What you see instead | How to add it |
|---|---|---|
| **Mac wallpapers** | a wallpaper that says so | save them from the page below, then `orchard wallpaper` |
| **SF Pro**, the Mac's font | Inter, a free font that looks a lot like it | [apple-font.md](apple-font.md) |
| **SF Mono**, the terminal's font | your system's own | [apple-font.md](apple-font.md) |
| **System sounds** | your system's own | no simple way yet |

### Wallpapers

You do not need a Mac.

1. Open [this iClarified article](https://www.iclarified.com/101095/download-the-official-macos-27-golden-gate-wallpaper-for-mac)
   about the macOS 27 wallpapers and save the light and the dark picture. It is a news site, not
   Apple and not ours; the pictures are Apple's.
2. Type `orchard wallpaper`. A window opens: pick the light picture, then the dark one.

Any other picture works too, and one is enough: press Cancel in the second window.

If you have a Mac, the originals are on it. Open Finder, choose Go > Go to Folder and type
`/System/Library/Desktop Pictures`. A picture that is not there yet can be downloaded in System
Settings > Wallpaper. Open the picture in Preview, export it as JPEG (one for light, one for
dark) and copy the files to this computer.

With file names instead of the window: `orchard wallpaper light.jpg dark.jpg`. `orchard wallpaper folds` and
`orchard wallpaper bridge` are the two that come with Orchard.

## Things you switch on yourself

| What | Why it is not on | How |
|---|---|---|
| **Equalizer** in the Sound slider | it changes how sound reaches your speakers | `orchard equalizer` |
| **The login screen** | it belongs to the whole computer, so it needs your password | `orchard login` |
| **Short Mac-like prompt** in the terminal | it adds a line to your `~/.bashrc` | `orchard prompt` |
| **Safari look in Firefox** | on by itself, unless Firefox was never opened | open Firefox once, close it, `orchard firefox` |
| **Weather** | we do not know where you are | right-click the widget, Edit, pick a city |

## Things that need another program

| What | Needs |
|---|---|
| **Brightness slider** for a separate monitor | `ddcutil`, and permission to use `/dev/i2c-*` (its own guide explains this) |
| **Headset button** in Control Center | a headset that [HeadsetControl](https://github.com/Sapd/HeadsetControl) supports, and that program |
| **Claude usage** widget | Claude Code, and a small script from `extras/claude-usage`; no simple way yet |

## Not in Orchard

- **The screen while the computer starts**: you keep your system's own.
- A few **camera icons** and one **full bin** drawing look too much like Apple's own artwork, so
  your system's icon or another drawing is shown.
