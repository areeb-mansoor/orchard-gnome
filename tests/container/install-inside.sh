#!/bin/sh
# SPDX-FileCopyrightText: 2026 Orchard contributors
# SPDX-License-Identifier: GPL-3.0-or-later
# Runs in the container as the test user, inside a session bus: installs and removes the
# package in several situations and compares every setting and file with the start.
P=/src/package; X=$HOME/.local/share/gnome-shell/extensions; T=/tmp/t; mkdir -p $T
say() { echo "probe: $*"; }
command -v diff >/dev/null || { say "FAIL no diff command, nothing can be compared"; exit 1; }
# everything a person would notice: all settings, and all files outside caches
snap() { dconf dump / >"$T/$1.settings"; (cd "$HOME" && find . -path ./.cache -prune -o -path ./.config/dconf -prune -o \( -type f -exec sha256sum {} + \) -o -printf '%y %p -> %l\n' | sort -k2) >"$T/$1.files"; }
same() { ok=yes; for k in settings files; do diff "$T/$1.$k" "$T/$2.$k" >"$T/diff.$k" || { ok=no; echo "--- $k differ ($3)"; head -40 "$T/diff.$k"; }; done; [ $ok = yes ] && say "PASS $3" || say "FAIL $3"; }

# a person with things of their own
mkdir -p "$X"; cp -r /src/probe@orchard "$X/"
mkdir -p "$X/search-light@icedman.github.com"; echo '{"uuid":"search-light@icedman.github.com","shell-version":["40"],"name":"mine"}' >"$X/search-light@icedman.github.com/metadata.json"
gsettings set org.gnome.shell enabled-extensions "['probe@orchard', 'dash-to-dock@micxgx.gmail.com', 'something@else']"
gsettings set org.gnome.shell disabled-extensions "['blur-my-shell@aunetx', 'other@one']"
gsettings set org.gnome.shell welcome-dialog-last-shown-version 999
dconf write /org/gnome/shell/extensions/search-light/border-radius 2.5
dconf write /org/gnome/shell/extensions/blur-my-shell/pipelines "{'pipeline_default': {'name': <'Default'>, 'effects': <@av []>}, 'pipeline_mine': {'name': <'Mine'>, 'effects': <@av []>}}"
dconf write /org/gnome/shell/extensions/dash2dock-lite/icon-size 0.7
for k in picture-uri picture-uri-dark; do gsettings set org.gnome.desktop.background $k file:///src/wallpaper.png; done
mkdir -p $HOME/.config/gtk-4.0 $HOME/.local/share/icons/GoldenGate-dark; echo '/* mine */' >$HOME/.config/gtk-4.0/gtk.css; echo mine >$HOME/.config/gtk-4.0/settings.ini; echo mine >$HOME/.local/share/icons/GoldenGate-dark/x
[ -z "$DARK" ] || gsettings set org.gnome.desktop.interface color-scheme prefer-dark
# the old widget app, starting at login
O=$HOME/.config/autostart/io.github.toksik.DeskWidgets.desktop; mkdir -p ${O%/*}; printf '[Desktop Entry]\nType=Application\nName=DeskWidgets\nExec=true\n' >$O
# a Flatpak rule of their own (the program itself is not needed)
L=$HOME/.local/share/flatpak/overrides/global; mkdir -p ${L%/*} $T/bin; printf '[Context]\nfilesystems=xdg-music;\n' >$L
for c in flatpak pw-cli wireplumber; do printf '#!/bin/sh\n' >$T/bin/$c; chmod +x $T/bin/$c; done; PATH=$T/bin:$PATH
# Firefox: one profile without a look, one with
F=$HOME/.mozilla/firefox; mkdir -p $F/aa.default $F/bb.mine/chrome; echo mine >$F/bb.mine/chrome/userChrome.css
printf '[Profile0]\nName=default\nIsRelative=1\nPath=aa.default\n\n[Profile1]\nName=mine\nIsRelative=1\nPath=bb.mine\n' >$F/profiles.ini
printf 'user_pref("a.b", 1);\nuser_pref("browser.uidensity", 0);\n' >$F/aa.default/prefs.js; echo '# mine' >$HOME/.bashrc
[ -z "$(ls /usr/local/share/fonts/mine 2>/dev/null)" ] || fc-cache -f >/dev/null 2>&1
snap start

# PART: files = install, update, remove; broken = failures and later choices; use = with the desktop running
case $PART in
state)
# what a new user has after installing
$P/install.sh >$T/log 2>&1 || cat $T/log
dconf dump / >/out/settings.ini
say "PASS state written"
;;
files)
$P/install.sh --dry-run >$T/log 2>&1; snap dry; same start dry "dry run changes nothing"

$P/install.sh >$T/log 2>&1; r=$?; cat $T/log; [ $r = 0 ] && say "PASS install" || say "FAIL install ($r)"
dconf read /org/gnome/shell/extensions/blur-my-shell/pipelines | grep -q pipeline_mine && dconf read /org/gnome/shell/extensions/blur-my-shell/pipelines | grep -q pipeline_gg_control && say "PASS own glass recipe kept next to ours" || say "FAIL glass recipes"
[ ! -e $O ] && [ -s $HOME/.config/orchard/widgets.json ] && say "PASS old widget app off, new widgets there" || say "FAIL widgets"
$HOME/.local/bin/orchard status
grep -q '^filesystems=xdg-music;xdg-config/gtk-3.0:ro;xdg-config/gtk-4.0:ro;$' $L && say "PASS Flatpak apps may read the theme" || { cat $L; say "FAIL Flatpak"; }
U=$HOME/.config/systemd/user; [ -s $U/org.gnome.Shell@.service.d/10-orchard.conf ] && [ "$(gsettings get org.gnome.Ptyxis interface-style 2>/dev/null || echo "'system'")" = "'system'" ] && say "PASS extensions survive a slow logout, terminal follows light and dark" || say "FAIL small things"
w() { for k in picture-uri picture-uri-dark; do f=$(gsettings get org.gnome.desktop.background $k | sed "s#^'file://##;s#'\$##"); [ -s "$f" ] || return 1; echo "$f"; done | grep -c "$1-\(light\|dark\).jpg"; }
$HOME/.local/bin/orchard apple | tee $T/apple; [ "$(grep -c '\[ \] Mac wallpapers' $T/apple)" = 1 ] && [ "$(w welcome)" = 2 ] && $HOME/.local/bin/orchard wallpaper /src/wallpaper.png >/dev/null && $HOME/.local/bin/orchard apple | grep -q '\[x\] Mac wallpapers' && say "PASS orchard apple" || say "FAIL orchard apple"
$HOME/.local/bin/orchard wallpaper folds; [ "$(w folds)" = 2 ] && $HOME/.local/bin/orchard wallpaper bridge && [ "$(w bridge)" = 2 ] && [ "$(grep -c '<filename' $HOME/.local/share/gnome-background-properties/orchard.xml)" = 6 ] && say "PASS wallpapers that come with it" || say "FAIL wallpapers"
$HOME/.local/bin/orchard equalizer; [ -s $HOME/.config/pipewire/filter-chain.conf.d/orchard-equalizer.conf ] && [ -e $U/pipewire.service.wants/filter-chain.service ] && say "PASS equalizer" || say "FAIL equalizer"
[ -f $F/aa.default/chrome/MacTahoe/theme.css ] && grep -q legacyUser $F/aa.default/user.js && [ "$(cat $F/bb.mine/chrome/userChrome.css)" = mine ] && [ ! -f $F/bb.mine/user.js ] && say "PASS Firefox look, own look kept" || say "FAIL Firefox look"
$HOME/.local/bin/orchard prompt; $HOME/.local/bin/orchard prompt; [ "$(grep -c prompt.bash $HOME/.bashrc)" = 1 ] && bash --rcfile $HOME/.bashrc -ic 'eval "${PROMPT_COMMAND}"; [ -n "$__orchard_dir" ]' 2>/dev/null && say "PASS prompt" || say "FAIL prompt"
echo 'user_pref("svg.context-properties.content.enabled", true);' >>$F/aa.default/prefs.js     # as Firefox does
[ "$(gsettings get org.gnome.desktop.interface font-antialiasing)" = "'grayscale'" ] && say "PASS text smoothing" || say "FAIL text smoothing"
$P/install.sh >$T/log 2>&1; r=$?; [ $r = 0 ] && grep -q updating $T/log && say "PASS second install updates" || { cat $T/log; say "FAIL second install ($r)"; }
if [ -d /usr/share/fonts ] && [ -z "$(ls /usr/local/share/fonts/mine 2>/dev/null)" ]; then
    # Apple's font comes and goes: a stand-in fc-list says it is there
    m() { gsettings get org.gnome.desktop.interface font-name; gsettings get org.gnome.desktop.interface monospace-font-name; }
    m >$T/f1; printf '#!/bin/sh\necho "SF Pro Text"; echo "SF Pro Display"; echo "SF Mono"\n' >$T/bin/fc-list; chmod +x $T/bin/fc-list
    $HOME/.local/bin/orchard install >$T/log 2>&1; m >$T/f2; rm $T/bin/fc-list; $HOME/.local/bin/orchard install >$T/log 2>&1; m >$T/f3
    grep -q "SF Pro Text" $T/f2 && grep -q "SF Mono" $T/f2 && cmp -s $T/f1 $T/f3 && say "PASS Apple's font is used when there, and let go when gone" || { cat $T/f1 $T/f2 $T/f3; say "FAIL Apple's font"; }
fi
$HOME/.local/bin/orchard uninstall; snap gone; same start gone "uninstall puts everything back"

if [ -d /src/old ]; then
    /src/old/install.sh >$T/log 2>&1; $P/install.sh >$T/log 2>&1; r=$?; cat $T/log
    [ $r = 0 ] && gsettings get org.gnome.desktop.interface icon-theme | grep -qE "MacTahoe|GoldenGate" && [ ! -e $O ] && [ -s $HOME/.config/orchard/widgets.json ] && say "PASS update from an older version" || say "FAIL update from an older version ($r)"
    $HOME/.local/bin/orchard uninstall; snap old; same start old "uninstall after an update puts everything back"
fi
$P/install.sh >$T/log 2>&1; B=$HOME/.local/bin/orchard; cp /src/wallpaper.png "$T/it's mine.png"
$B wallpaper "$T/it's mine.png"; $B wallpaper /src/wallpaper.png "$T/it's mine.png"
gsettings get org.gnome.desktop.background picture-uri-dark | grep -q "it.*s%20mine" && say "PASS own wallpaper" || say "FAIL own wallpaper"
rm "$T/it's mine.png"; o=$HOME/.local/share/backgrounds/orchard-own; [ -f "$o/dark/it's mine.png" ] && say "PASS own wallpaper is a copy" || say "FAIL own wallpaper is a copy"
$B uninstall >/dev/null; [ ! -e $o ] || say "FAIL copies left behind"; snap wall; same start wall "uninstall brings the old wallpaper back"

;;
broken)
# a package that fails half way must leave nothing behind
cp -r $P $T/broken; chmod -R u+w $T/broken; echo '{"pipeline_x": "not a value"}' >$T/broken/glass.json
$T/broken/install.sh >$T/log 2>&1; r=$?; tail -3 $T/log; [ $r != 0 ] && say "PASS broken package reports failure" || say "FAIL broken package said ok"
snap broken; same start broken "broken install is undone"

# the person changes something after installing: that stays
$P/install.sh >$T/log 2>&1; gsettings set org.gnome.desktop.wm.preferences button-layout "'icon:close'"
$HOME/.local/bin/orchard uninstall >$T/log 2>&1; [ "$(gsettings get org.gnome.desktop.wm.preferences button-layout)" = "'icon:close'" ] && say "PASS a later choice of the person's is kept" || say "FAIL later choice lost"
gsettings reset org.gnome.desktop.wm.preferences button-layout

# the person changes and adds files after installing, and picks our bridge in Settings (which also
# writes it for the lock screen); some of their files are not UTF-8
C=$HOME/.config; G=$F/aa.default; B=$HOME/.local/bin/orchard; printf '# caf\351\n' >>$HOME/.bashrc; printf '// caf\351\n' >$G/user.js; snap start2
$P/install.sh >$T/log 2>&1 && say "PASS install with files that are not UTF-8" || { tail -5 $T/log; say "FAIL install with files that are not UTF-8"; }
$B prompt
echo '/* my edit */' >>$C/gtk-4.0/gtk.css; echo '/* my edit */' >>$C/gtk-3.0/gtk.css; echo mine >$G/chrome/userContent.css; echo '/* my edit */' >>$G/chrome/userChrome.css; echo mine >$C/gtk-4.0/assets/mine.svg
u=file://$HOME/.local/share/backgrounds/orchard/bridge
gsettings set org.gnome.desktop.background picture-uri-dark $u-dark.jpg
for s in background screensaver; do gsettings set org.gnome.desktop.$s picture-uri $u-light.jpg; gsettings set org.gnome.desktop.$s primary-color '#123456'; done
theirs() { grep -q 'my edit' "$1" && grep -q 'my edit' "$2" && grep -q 'my edit' $G/chrome/userChrome.css && [ "$(cat $G/chrome/userContent.css)" = mine ] && [ "$(cat $C/gtk-4.0/assets/mine.svg)" = mine ]; }
$P/install.sh >$T/log 2>&1; grep note $T/log; theirs $C/gtk-4.0/gtk.css $C/gtk-3.0/gtk.css && say "PASS an update leaves the person's files alone" || say "FAIL an update changed the person's files"
$B uninstall; theirs $C/gtk-4.0/gtk.css.your-changes $C/gtk-3.0/gtk.css.your-changes && say "PASS uninstall keeps the person's files" || say "FAIL uninstall lost the person's files"
rm -r $C/gtk-4.0/gtk.css.your-changes $C/gtk-4.0/assets $C/gtk-3.0 $G/chrome; snap gone2; same start2 gone2 "a wallpaper picked in Settings goes back, and nothing else is left"

# a home folder reached through a link
ln -s $HOME $T/link; (HOME=$T/link; $P/install.sh && $T/link/.local/bin/orchard install && $T/link/.local/bin/orchard uninstall) >$T/log 2>&1 && say "PASS home folder behind a link" || { tail -5 $T/log; say "FAIL home folder behind a link"; }
snap gone3; same start2 gone3 "home folder behind a link: everything back"


;;
use)
# real use: install, run the desktop, then remove it while the desktop is running
$P/install.sh >$T/log 2>&1; r=$?; [ $r = 0 ] && say "PASS install before real use" || { cat $T/log; say "FAIL install before real use ($r)"; exit 1; }
gnome_run() { timeout -k 5 110 gnome-shell --headless --virtual-monitor "${SIZE:-1920x1080}" --no-x11; echo "exit code: $?"; }
PROBE_STEPS="${PROBE_STEPS:-spotlight,controls,calendar},uninstall" gnome_run
snap used
# GNOME itself writes some settings and files the first time it runs; everything else counts
diff $T/start.settings $T/used.settings >$T/d; echo "--- settings after real use, against the start:"; cat $T/d
grep '^[<>]' $T/d | grep -E 'orchard|pipeline|extensions|shortcut|radius|button-layout|switch-input|theme' && say "FAIL settings left after real use" || say "PASS no settings left after real use"
diff $T/start.files $T/used.files | grep '^[<>]' >$T/d; echo "--- files after real use, against the start:"; cut -c1-170 $T/d | head -30
grep -E 'orchard|gnome-shell/extensions|gtk-|/bin' $T/d && say "FAIL files left after real use" || say "PASS no files left after real use"
;;
esac
