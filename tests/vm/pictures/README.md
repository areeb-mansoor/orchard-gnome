# How the pictures are taken

On a virtual Ubuntu 26.04 from `tests/vm/vm.py`, never on somebody's own desktop. Start it with
`MEMORY=6144` so there is room for a few apps, install the package and put `stage@orchard` into the
extensions folder: it lets a script open menus and move the pointer. It is never part of the package.

- `hardware.sh` gives the computer pretend Wi-Fi and Bluetooth, and `player.py` a made-up song.
- `ask.py < scenes.js` opens everything once and saves a picture of each; `windows.js` does the same with windows.
- `film.js` slows every animation down 21 times and saves a frame each 0.7 seconds, which played at 30
  frames a second gives the real speed.
