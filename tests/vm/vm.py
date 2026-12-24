#!/usr/bin/env python3
# SPDX-FileCopyrightText: 2026 Orchard contributors
# SPDX-License-Identifier: GPL-3.0-or-later
"""Complete test computers (start-up, login screen, restart), which the containers cannot give.

Usage: vm.py build|start|stop|status SYSTEM      SYSTEM: ubuntu-26.04, fedora-45, arch
       vm.py run SYSTEM COMMAND                  as the user "tester", over a local connection
       vm.py copy SYSTEM FILE...                 into the tester's home folder
       vm.py shot SYSTEM PICTURE.png             what the screen shows
       vm.py keys SYSTEM KEY...                  presses keys (qemu names: ret, a, ctrl-l)
       vm.py reset SYSTEM                        back to the moment after "build"

ORCHARD_VM names the folder for the disks; images/ in it holds the systems' own cloud images,
downloaded from their official sites and checked by hand. Nothing in a machine is worth
keeping, so its disk is not protected against a power cut (cache=unsafe).
"""
import http.server, json, os, signal, socket, subprocess, sys, tempfile, threading, time
from pathlib import Path

ROOT = Path(os.environ.get('ORCHARD_VM') or sys.exit('set ORCHARD_VM to the folder for the test machines'))
RUN = Path(os.environ.get('XDG_RUNTIME_DIR', '/tmp')) / 'orchard-vm'
KEY = Path.home() / '.cache/orchard-vm/key'
PASSWORD = 'orchard'            # of the test user; the machines are reachable from this computer only
SYSTEMS = {
    'ubuntu-26.04': (2231, 'ubuntu-26.04-*.img', [
        'apt-get update', 'DEBIAN_FRONTEND=noninteractive apt-get install -y ubuntu-desktop-minimal linux-generic',
        'systemctl set-default graphical.target']),
    'fedora-45': (2232, 'Fedora-Cloud-*.qcow2', [
        'dnf -y install @workstation-product-environment --setopt=install_weak_deps=False', 'systemctl enable gdm',
        'systemctl set-default graphical.target']),
    'arch': (2233, 'Arch-*.qcow2', [
        'pacman -Syu --noconfirm --needed gnome ptyxis firefox', 'systemctl enable gdm',
        'systemctl set-default graphical.target']),
}


def seed(system):
    """The machine's first start asks for these; served on this computer only."""
    commands = SYSTEMS[system][2] + ['touch /var/lib/orchard-built', 'touch /etc/cloud/cloud-init.disabled']
    # the network may drop out for a while: each step gets more than one try
    script = 'try() { for i in $(seq 20); do bash -c "$1" && return; sleep 20; done; exit 1; }; ' + '; '.join(f"try '{c}'" for c in commands)
    user = {'users': [{'name': 'tester', 'shell': '/bin/bash', 'sudo': 'ALL=(ALL) NOPASSWD:ALL', 'lock_passwd': False,
                       'plain_text_passwd': PASSWORD, 'ssh_authorized_keys': [KEY.with_suffix('.pub').read_text().strip()]}],
            'growpart': {'mode': 'auto'}, 'runcmd': [['bash', '-c', script]],
            'power_state': {'mode': 'poweroff', 'condition': 'test -f /var/lib/orchard-built'}}
    return {'/user-data': '#cloud-config\n' + json.dumps(user), '/meta-data': json.dumps({'instance-id': system, 'local-hostname': 'orchard-test'}),
            '/vendor-data': '', '/network-config': ''}


def serve(files):
    class Handler(http.server.BaseHTTPRequestHandler):
        def do_GET(self):
            text = files.get('/' + self.path.strip('/').split('/')[-1])
            self.send_response(200 if text else 404)
            self.end_headers()
            self.wfile.write((text or '').encode())

        def log_message(self, *args):
            pass
    server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server.server_port


def disk(system):
    return ROOT / system / 'disk.qcow2'


def boot(system, extra=()):
    RUN.mkdir(mode=0o700, exist_ok=True)
    if alive(system):
        sys.exit(f'{system} is already running')
    d = disk(system)
    slow = int(os.environ.get('SLOW_DISK', 0))      # MB per second, like an old laptop's
    limit = f',throttling.bps-total={slow * 1000000},throttling.iops-total={slow * 12}' if slow else ''
    subprocess.run(['qemu-system-x86_64', '-name', f'orchard-{system}', '-machine', 'q35,accel=kvm', '-cpu', 'host',
                    '-smp', os.environ.get('CPUS', '4'), '-m', os.environ.get('MEMORY', '3072'),
                    '-drive', f'file={d},if=virtio,cache=unsafe,discard=unmap{limit}', '-vga', 'none', '-device', 'virtio-vga,xres=1920,yres=1080',
                    '-device', 'virtio-keyboard-pci', '-device', 'virtio-tablet-pci', '-device', 'virtio-rng-pci',
                    '-nic', f'user,model=virtio-net-pci,hostfwd=tcp:127.0.0.1:{SYSTEMS[system][0]}-:22',
                    '-display', 'none', '-serial', f'file:{d.parent}/console.log', '-qmp', f'unix:{RUN}/{system}.qmp,server=on,wait=off',
                    '-pidfile', f'{RUN}/{system}.pid', '-daemonize', *extra], check=True)


def alive(system):
    try:
        pid = int((RUN / f'{system}.pid').read_text())
        return pid if f'orchard-{system}'.encode() in Path(f'/proc/{pid}/cmdline').read_bytes() else 0
    except (OSError, ValueError):
        return 0


def qmp(system, *commands):
    with socket.socket(socket.AF_UNIX) as s:
        s.connect(str(RUN / f'{system}.qmp'))
        f = s.makefile('rw')
        f.readline()
        for name, args in [('qmp_capabilities', {}), *commands]:
            f.write(json.dumps({'execute': name, 'arguments': args}) + '\n')
            f.flush()
            while 'event' in (answer := json.loads(f.readline())):
                pass
            if 'error' in answer:
                sys.exit(f"{name}: {answer['error']['desc']}")


def ssh(system):
    return ['-i', str(KEY), '-o', 'StrictHostKeyChecking=no', '-o', 'UserKnownHostsFile=/dev/null', '-o', 'LogLevel=ERROR',
            '-o', 'User=tester', '-o', 'ConnectTimeout=5', '-o', 'IdentitiesOnly=yes']


def run(system, command, **more):
    return subprocess.run(['ssh', *ssh(system), '-p', str(SYSTEMS[system][0]), '127.0.0.1', command], **more)


def wait(system, seconds=240):
    end = time.time() + seconds
    while time.time() < end:
        if run(system, 'true', capture_output=True).returncode == 0:
            return
        time.sleep(2)
    sys.exit(f'{system} does not answer')


def stop(system):
    if not alive(system):
        return
    run(system, 'sudo systemctl poweroff', capture_output=True)
    for _ in range(45):
        if not alive(system):
            return
        time.sleep(1)
    os.kill(alive(system), signal.SIGTERM)      # only ever our own machine: alive() checks its name


def build(system):
    if not KEY.exists():
        KEY.parent.mkdir(parents=True, exist_ok=True)
        subprocess.run(['ssh-keygen', '-q', '-t', 'ed25519', '-N', '', '-C', 'orchard-test', '-f', str(KEY)], check=True)
    base, = (ROOT / 'images').glob(SYSTEMS[system][1])
    d = disk(system)
    if d.exists():
        sys.exit(f'{d} exists already; remove it to build again')
    d.parent.mkdir(exist_ok=True)
    subprocess.run(['qemu-img', 'create', '-q', '-f', 'qcow2', '-b', str(base), '-F', 'qcow2', str(d), '30G'], check=True)
    port = serve(seed(system))
    boot(system, ['-smbios', f'type=1,serial=ds=nocloud;s=http://10.0.2.2:{port}/'])
    start = time.time()
    while alive(system):            # it switches itself off when everything is installed
        if time.time() - start > 3600:
            sys.exit('not finished after an hour; still running')
        time.sleep(3)
    subprocess.run(['qemu-img', 'snapshot', '-c', 'built', str(d)], check=True)
    print(f'{system} built in {round((time.time() - start) / 60)} minutes')


def main():
    if len(sys.argv) < 3 or sys.argv[2] not in SYSTEMS:
        sys.exit(__doc__)
    what, system, rest = sys.argv[1], sys.argv[2], sys.argv[3:]
    if what == 'build':
        build(system)
    elif what == 'start':
        boot(system)
        wait(system)
    elif what == 'stop':
        stop(system)
    elif what == 'status':
        print(f'{system}:', 'running' if alive(system) else 'off')
    elif what == 'run':
        sys.exit(run(system, ' '.join(rest)).returncode)
    elif what == 'copy':
        sys.exit(subprocess.run(['scp', '-q', '-r', *ssh(system), '-P', str(SYSTEMS[system][0]), *rest, '127.0.0.1:']).returncode)
    elif what == 'shot':
        with tempfile.TemporaryDirectory(dir=RUN) as t:
            qmp(system, ('screendump', {'filename': f'{t}/s.png', 'format': 'png'}))
            Path(rest[0]).write_bytes(Path(f'{t}/s.png').read_bytes())
    elif what == 'keys':
        for key in rest:
            qmp(system, ('send-key', {'keys': [{'type': 'qcode', 'data': k} for k in key.split('-')]}))
            time.sleep(.15)
    elif what == 'reset':
        if alive(system):
            sys.exit('stop it first')
        subprocess.run(['qemu-img', 'snapshot', '-a', 'built', str(disk(system))], check=True)
    else:
        sys.exit(__doc__)


main()
