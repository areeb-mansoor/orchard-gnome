# Using Apple's own font

Orchard comes with **Inter**, a free font that looks a lot like the one on a Mac. Apple's own
font is called San Francisco: **SF Pro** for the desktop and **SF Mono** for the terminal. If it
is on your computer, Orchard uses it.

We cannot include it. Apple's licence does not allow passing the font on or putting it in other
software. The same licence only allows using it to design apps for Apple's systems, and only for
registered Apple developers. Read it on [Apple's font page](https://developer.apple.com/fonts/)
and decide for yourself. Everything in Orchard works without it.

## Add it

1. Download **SF Pro** and **SF Mono** from <https://developer.apple.com/fonts/>. You get
   `SF-Pro.dmg` and `SF-Mono.dmg`.
2. Install 7-Zip, which unpacks them:

   | System | Command |
   |---|---|
   | Ubuntu | `sudo apt install 7zip` |
   | Fedora | `sudo dnf install 7zip` |
   | Arch | `sudo pacman -S 7zip` |

3. Open a terminal in the folder with the two downloads and paste this:

   ```bash
   for font in SF-Pro SF-Mono; do
     work=$(mktemp -d)
     7z x -o"$work/1" "$font.dmg"                                   # the disk image
     find "$work/1" -name '*.pkg' -exec 7z x -o"$work/2" {} \;      # the installer in it
     7z x -o"$work/3" "$work"/2/*.pkg/Payload                       # the packed files in that
     7z x -o"$work/4" "$work/3/Payload~"
     mkdir -p ~/.local/share/fonts/"$font"
     cp "$work"/4/Library/Fonts/* ~/.local/share/fonts/"$font"/
     rm -r "$work"
   done
   fc-cache -f
   ```

4. Tell Orchard to look again, then log out and back in:

   ```bash
   ~/.local/bin/orchard install
   ```

The steps were tried on Ubuntu 26.04, Fedora 45 and Arch on 2026-12-23. If Apple changes how the
downloads are packed, step 3 can fail; nothing else is affected.

## Take it away again

```bash
rm -r ~/.local/share/fonts/SF-Pro ~/.local/share/fonts/SF-Mono
fc-cache -f
~/.local/bin/orchard install
```

Orchard then goes back to Inter.
