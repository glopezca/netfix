/**
 * 0.107.0: the system's own accounts — /etc/passwd, /etc/group and /etc/shadow as root (or an extension's program)
 * leaves them are the users and passwords of su, sudo and the SSH server; laid out again, the files keep them.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Topology } from '../../src/net/topology.ts';
import type { Server } from '../../src/devices/server.ts';
import type { Pc } from '../../src/devices/pc.ts';
import type { Switch } from '../../src/devices/switch.ts';
import { createShell } from '../../src/shells/factory.ts';
import { hostSystem, hostUsers } from '../../src/shells/host-system.ts';
import { hashPassword, shadowCheck } from '../../src/shells/system-accounts.ts';
import { userFiles } from '../../src/shells/programs.ts';
import { parseIp } from '../../src/core/ip.ts';

const plain = (text: string): string => text.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '');
const ip = (s: string): number => parseIp(s) ?? 0;

function lab(): { t: Topology; srv: Server; pc: Pc } {
  const t = new Topology();
  const srv = t.add('server', 0, 0).device as Server;
  const sw = t.add('switch', 0, 0).device as Switch;
  const pc = t.add('pc', 0, 0).device as Pc;
  t.connect({ device: srv.id, port: 'FastEthernet0' }, { device: sw.id, port: 'FastEthernet0/24' });
  t.connect({ device: pc.id, port: 'FastEthernet0' }, { device: sw.id, port: 'FastEthernet0/1' });
  srv.setStatic({ ip: ip('10.0.0.2'), prefix: 24 });
  pc.setStatic({ ip: ip('10.0.0.10'), prefix: 24 });
  srv.setServices({ ...srv.services, ssh: { enabled: true, users: [{ name: 'admin', password: 'cisco' }] } });
  return { t, srv, pc };
}

/** What useradd and passwd write, as root. */
function addAccount(host: Pc | Server, name: string, uid: number, password: string, groups: Record<string, string> = {}): void {
  const { fs } = hostSystem(host);
  fs.writeFile('/etc/passwd', `${fs.readFile('/etc/passwd')}${name}:x:${uid}:${uid}:${name}:/home/${name}:/bin/bash\n`);
  let group = `${fs.readFile('/etc/group')}${name}:x:${uid}:\n`;
  for (const [g, line] of Object.entries(groups)) group = group.replace(new RegExp(`^${g}:.*$`, 'm'), line);
  fs.writeFile('/etc/group', group);
  fs.writeFile('/etc/shadow', `${fs.readFile('/etc/shadow')}${name}:${hashPassword(password)}:20372:0:99999:7:::\n`);
  fs.mkdir(`/home/${name}`);
  fs.chown(`/home/${name}`, uid, uid);
}

test('hashes: yescrypt\'s shape, the same password with the same salt, the seeded placeholder and locked ones', () => {
  const h = hashPassword('S3creta', 'abcdefgh');
  assert.match(h, /^\$y\$j9T\$abcdefgh\$[./0-9A-Za-z]{43}$/);
  assert.equal(hashPassword('S3creta', 'abcdefgh'), h);
  assert.notEqual(hashPassword('otra', 'abcdefgh'), h);
  assert.notEqual(hashPassword('S3creta'), hashPassword('S3creta'), 'a new salt each time');
  const { pc } = lab();
  const { fs } = hostSystem(pc);
  assert.equal(shadowCheck(fs, 'alumno', 'x'), undefined, 'the placeholder: the console account decides');
  fs.writeFile('/etc/shadow', fs.readFile('/etc/shadow').replace(/^alumno:[^:]*:/m, `alumno:!${h}:`));
  assert.equal(shadowCheck(fs, 'alumno', 'S3creta'), false, 'locked');
});

test('an account root adds is a user: id, su with its password, its groups (sudo)', () => {
  const { pc } = lab();
  addAccount(pc, 'ana', 1001, 'Ana.2026', { sudo: 'sudo:x:27:alumno,ana' });
  assert.ok(hostUsers(pc).some((u) => u.name === 'ana' && u.uid === 1001 && u.groups.includes(27)));
  const sh = createShell(pc, 'linux');
  assert.match(sh.run('id ana').join('\n'), /uid=1001\(ana\) gid=1001\(ana\) groups=1001\(ana\),27\(sudo\)/);
  sh.run('su - ana');
  assert.equal(sh.prompt(), 'Password: ');
  assert.match(sh.run('mal').join('\n'), /Authentication failure/);
  sh.run('su - ana');
  sh.run('Ana.2026');
  assert.deepEqual(sh.run('whoami; pwd'), ['ana', '/home/ana']);
  sh.run('sudo -v');
  assert.equal(sh.prompt(), '[sudo] password for ana: ', 'its hash makes sudo ask');
  assert.deepEqual(sh.run('Ana.2026'), []);
});

test('the SSH server lets a system account in with its own password', () => {
  const { t, srv, pc } = lab();
  addAccount(srv, 'tecnico', 1500, 'Tec-2026');
  t.settle();
  const sh = createShell(pc, 'linux');
  sh.run('ssh tecnico@10.0.0.2');
  sh.run('yes');
  assert.match(sh.run('mala').join('\n'), /Permission denied, please try again/);
  assert.match(sh.run('Tec-2026').join('\n'), /Welcome to Ubuntu/);
  assert.deepEqual(sh.run('whoami; pwd'), ['tecnico', '/home/tecnico'], 'no .bashrc copied here: bash\'s own prompt');
  assert.equal(plain(sh.prompt()), 'bash-5.3$ ');
});

test('laid out again (an SSH account added), the files keep the accounts and memberships root added', () => {
  const { srv } = lab();
  addAccount(srv, 'tecnico', 1500, 'x', { sudo: 'sudo:x:27:admin,tecnico' });
  srv.setServices({ ...srv.services, ssh: { enabled: true, users: [{ name: 'admin', password: 'cisco' }, { name: 'bea', password: 'b' }] } });
  const passwd = hostSystem(srv).fs.readFile('/etc/passwd');
  assert.match(passwd, /^bea:x:/m);
  assert.match(passwd, /^tecnico:x:1500:1500:/m);
  assert.match(hostSystem(srv).fs.readFile('/etc/group'), /^sudo:x:27:admin,tecnico$/m);
  assert.match(hostSystem(srv).fs.readFile('/etc/group'), /^tecnico:x:1500:$/m);
});

test('a program\'s files: mkdir, chown, chmod and remove as root; refused as a user', () => {
  const { pc } = lab();
  const root = userFiles(hostSystem(pc).fs, { uid: 0, gid: 0, groups: [0] }, 'linux', '/root', '/');
  root.mkdir('/home/eva/docs');
  root.write('/home/eva/docs/a.txt', 'hola');
  root.chown('/home/eva', 1002, 1002);
  root.chmod('/home/eva', 0o750);
  assert.equal(hostSystem(pc).fs.stat('/home/eva').uid, 1002);
  const user = userFiles(hostSystem(pc).fs, { uid: 1000, gid: 1000, groups: [1000] }, 'linux', '/home/alumno', '/home/alumno');
  assert.throws(() => user.remove('/home/eva'));
  assert.equal(root.kind('/home/eva/docs/a.txt'), 'file', 'a user cannot remove another\'s home');
  assert.throws(() => user.chown('/home/alumno', 0, 0), /EPERM|not permitted/i);
  root.remove('/home/eva');
  assert.equal(root.kind('/home/eva'), null);
});

test('review: root with its own password still obeys PermitRootLogin; a removed SSH account goes on the next layout', () => {
  const { t, srv, pc } = lab();
  const { fs } = hostSystem(srv);
  fs.writeFile('/etc/shadow', fs.readFile('/etc/shadow').replace(/^root:[^:]*:/m, `root:${hashPassword('Root.1')}:`));
  t.settle();
  const sh = createShell(pc, 'linux');
  sh.run('ssh root@10.0.0.2');
  sh.run('yes');
  assert.doesNotMatch(sh.run('Root.1').join('\n'), /Welcome to Ubuntu/, 'prohibit-password by default');
  srv.setServices({ ...srv.services, ssh: { enabled: true, users: [{ name: 'admin', password: 'cisco' }, { name: 'bea', password: 'b' }] } });
  assert.ok(hostUsers(srv).some((u) => u.name === 'bea'));
  srv.setServices({ ...srv.services, ssh: { enabled: true, users: [{ name: 'admin', password: 'cisco' }] } });
  assert.ok(!hostUsers(srv).some((u) => u.name === 'bea'), 'not kept as a hand-added account');
});
