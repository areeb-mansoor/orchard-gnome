#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 Orchard contributors
# SPDX-License-Identifier: GPL-3.0-or-later
# Pretend Wi-Fi and Bluetooth in a test computer (Ubuntu), so Control Center has all its buttons:
# the kernel's own simulated radio with an access point called "Home", and a stand-in for bluetoothd.
set -e
sudo apt-get install -y -q hostapd iw python3-dbusmock >/dev/null
[ -d /sys/module/mac80211_hwsim ] || sudo modprobe mac80211_hwsim radios=2
sudo ip netns add ap 2>/dev/null || true
printf 'interface=wlan1\nssid=Home\nhw_mode=g\nchannel=6\nwpa=2\nwpa_passphrase=orchard-home\nwpa_key_mgmt=WPA-PSK\nrsn_pairwise=CCMP\n' >/tmp/ap.conf
sudo ip netns exec ap ip link show wlan1 >/dev/null 2>&1 || sudo iw phy phy1 set netns name ap
sudo systemd-run -q --unit=orchard-ap ip netns exec ap hostapd /tmp/ap.conf
sleep 3; sudo nmcli dev wifi rescan 2>/dev/null || true; sleep 4
sudo nmcli dev wifi connect Home password orchard-home ifname wlan0 || sudo nmcli con add type wifi ifname wlan0 con-name Home ssid Home wifi-sec.key-mgmt wpa-psk wifi-sec.psk orchard-home ipv4.method manual ipv4.addresses 10.9.9.2/24 ipv6.method disabled
sudo nmcli con mod Home ipv4.method manual ipv4.addresses 10.9.9.2/24 ipv4.never-default yes ipv6.method disabled; sudo nmcli con up Home || true
sudo tee /etc/dbus-1/system.d/orchard-test.conf >/dev/null <<'P'
<!DOCTYPE busconfig PUBLIC "-//freedesktop//DTD D-BUS Bus Configuration 1.0//EN" "http://www.freedesktop.org/standards/dbus/1.0/busconfig.dtd">
<busconfig><policy context="default"><allow own="org.bluez"/><allow send_destination="org.bluez"/></policy></busconfig>
P
sudo systemctl reload dbus; sudo systemctl mask --now bluetooth 2>/dev/null
sudo systemd-run -q --unit=orchard-bluez python3 -m dbusmock --system --template bluez5; sleep 2
gdbus call --system -d org.bluez -o / -m org.bluez.Mock.AddAdapter hci0 laptop
gdbus call --system -d org.bluez -o / -m org.bluez.Mock.AddDevice hci0 11:22:33:44:55:66 'Headphones'
gdbus call --system -d org.bluez -o / -m org.bluez.Mock.ConnectDevice hci0 11:22:33:44:55:66 || true
nmcli -t dev
