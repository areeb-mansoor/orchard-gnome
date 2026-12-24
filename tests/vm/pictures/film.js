// SPDX-FileCopyrightText: 2026 Orchard contributors
// SPDX-License-Identifier: GPL-3.0-or-later
// The film. Put the part above the first line of dashes in front of each part below it and run them one by one.
const T = 700, SLOW = 21;          // one frame every 700 ms with everything 21 times slower: 30 frames a second
const F = globalThis.__film ??= {n: 0, x: 1000, y: 620, holds: {}};
const frame = async () => { const t = GLib.get_monotonic_time(); await s.shot(`/tmp/film/${String(F.n++).padStart(4, '0')}.png`, true); const left = T - (GLib.get_monotonic_time() - t) / 1000; if (left > 5) await pause(left); };
const roll = async n => { for (let i = 0; i < n; i++) await frame(); };
const hold = async n => { s.slow(1); F.holds[F.n] = n; await frame(); };
const glide = async (x, y, n) => { const [x0, y0] = [F.x, F.y]; for (let i = 1; i <= n; i++) { const k = i / n, e = k * k * (3 - 2 * k); s.move(x0 + (x - x0) * e, y0 + (y - y0) * e); await pause(60); await s.shot(`/tmp/film/${String(F.n++).padStart(4, '0')}.png`, true); } F.x = x; F.y = y; };
const middle = a => { const [x, y, w, h] = s.where(a); return [x + w / 2, y + h / 2]; };
const press = async () => { s.button(true); await pause(60); s.button(false); };
// ----------------------------------------
s.slow(1); const st = St.Settings.get(); if (!st.enable_animations) st.uninhibit_animations();
new Gio.Settings({schema_id: 'org.gnome.desktop.interface'}).set_string('color-scheme', 'default');
Main.overview.hide(); Main.overview.searchLight?._visible && Main.overview.searchLight._toggle_search_light();
const m = Main.panel.statusArea.quickSettings.menu; m.close(); await pause(1500);
globalThis.__film = undefined; GLib.spawn_command_line_sync('sh -c "rm -rf /tmp/film; mkdir -p /tmp/film"');
return ['menu open', m.isOpen, 'animations', st.enable_animations];
// ----------------------------------------
const h = GLib.get_home_dir();
const open = async (cmd, x, y, w, hh) => { const before = s.windows(); Gio.Subprocess.new(cmd, 0); let win; for (let i = 0; i < 80 && !win; i++) { await pause(250); win = s.windows().find(v => !before.includes(v) && v.get_frame_rect().width > 1); } await pause(2000); win.move_resize_frame(true, x, y, w, hh); await pause(900); return win; };
for (const w of s.windows()) w.delete(global.get_current_time()); await pause(1500);
await open(['nautilus', '--new-window', h], 500, 170, 900, 540);
s.move(F.x, F.y); await pause(1500);
await hold(24);
const [ix, iy] = middle(Main.panel.statusArea.quickSettings);
await glide(ix, iy, 16);
s.slow(SLOW); await press(); await roll(16); await hold(14);
return F.n;
// ----------------------------------------
await glide(1622, 494, 16); s.slow(SLOW); await press(); await roll(34); await hold(16);
await glide(1702, 15, 14); s.slow(SLOW); await press(); await roll(8); return [F.n, new Gio.Settings({schema_id: "org.gnome.desktop.interface"}).get_string("color-scheme"), Main.panel.statusArea.quickSettings.menu.isOpen];
// ----------------------------------------
const w = s.windows()[0].get_frame_rect(); s.slow(1);
await glide(w.x + 44, w.y + 21, 16); await hold(4); s.slow(SLOW); await press(); await roll(26); await hold(8); return [F.n, w.x, w.y, s.windows()[0].minimized];
// ----------------------------------------
s.slow(1); await glide(705, 1032, 14); await hold(4); s.slow(SLOW); await press(); await roll(16); await hold(24); s.slow(SLOW); s.key(Clutter.KEY_Escape); await roll(10); await hold(4); return F.n;
// ----------------------------------------
const light = Main.overview.searchLight; s.slow(SLOW); light._toggle_search_light(); await roll(12); s.slow(1);
for (const c of 'cal') { await s.type(c); await pause(900); await hold(5); } await pause(1500); await hold(26); s.slow(SLOW); s.key(Clutter.KEY_Escape); s.slow(1); await pause(300); if (light._visible) s.key(Clutter.KEY_Escape); await roll(3); await hold(4); return [F.n, light._visible];
// ----------------------------------------
s.slow(SLOW); new Gio.Settings({schema_id: 'org.gnome.desktop.interface'}).set_string('color-scheme', 'default'); await roll(30); await hold(30); return [F.n, F.holds];
