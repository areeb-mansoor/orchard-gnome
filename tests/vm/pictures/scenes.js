// SPDX-FileCopyrightText: 2026 Orchard contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// Everything one at a time, once with MODE = light and once with dark.
const dir = '/tmp/shots/MODE-';
const iface = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
iface.set_string('color-scheme', 'MODE' === 'dark' ? 'prefer-dark' : 'default');
await pause(3500);
for (const w of s.windows()) w.minimize();
await pause(1500); s.move(1200, 700); await pause(400);
await s.shot(dir + 'desktop.png');
const qs = Main.panel.statusArea.quickSettings.menu;
qs.open(); await pause(1500); await s.shot(dir + 'control.png'); qs.close(); await pause(800);
Main.panel.statusArea.LogoMenu.menu.open(); await pause(1200); await s.shot(dir + 'menu.png'); Main.panel.statusArea.LogoMenu.menu.close(); await pause(700);
Main.overview.showApps(); await pause(1800); await s.shot(dir + 'launcher.png'); s.key(Clutter.KEY_Escape); await pause(1200);
const light = Main.overview.searchLight; light._toggle_search_light(); await pause(1200); await s.type('cal'); await pause(2000); await s.shot(dir + 'spotlight.png');
for (let i = 0; i < 3 && light._visible; i++) { s.key(Clutter.KEY_Escape); await pause(700); }
Main.panel.statusArea.dateMenu.menu.open(); await pause(1200); await s.shot(dir + 'calendar.png'); Main.panel.statusArea.dateMenu.menu.close(); await pause(500);
return 'ok';
