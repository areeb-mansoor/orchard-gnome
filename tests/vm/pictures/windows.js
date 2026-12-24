// SPDX-FileCopyrightText: 2026 Orchard contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Windows, Control Center next to them, and Firefox. MODE = light or dark.
const iface = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
iface.set_string('color-scheme', 'MODE' === 'dark' ? 'prefer-dark' : 'default');
for (const w of s.windows()) w.delete(global.get_current_time());
await pause(2500);
const open = async (cmd, x, y, w, h) => { const before = s.windows(); Gio.Subprocess.new(cmd, 0); let win; for (let i = 0; i < 80 && !win; i++) { await pause(250); win = s.windows().find(v => !before.includes(v) && v.get_frame_rect().width > 1); } await pause(2500); win?.unmaximize?.(); await pause(500); win?.move_resize_frame(true, x, y, w, h); await pause(900); return win; };
const h = GLib.get_home_dir();
const fi = await open(['nautilus', '--new-window', h], 450, 110, 860, 500);
const ed = await open(['gnome-text-editor', '-n', h + '/Documents/Weekend.txt'], 960, 470, 560, 400);
s.move(1300, 800); await pause(1200);
await s.shot('/tmp/shots/MODE-windows.png');
const qs = Main.panel.statusArea.quickSettings.menu; qs.open(); await pause(1700); await s.shot('/tmp/shots/MODE-hero.png'); qs.close(); await pause(600);
const ff = await open(['firefox', h + '/Documents/orchard.html'], 470, 90, 1100, 760);
await pause(6000); await s.shot('/tmp/shots/MODE-firefox.png');
return [ff?.title];
