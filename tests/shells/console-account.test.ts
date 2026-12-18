/** 0.103.0: a PC's console account (Codefix's standalone PC) and the shells' folder hooks (a host page follows them). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Topology } from '../../src/net/topology.ts';
import type { Pc } from '../../src/devices/pc.ts';
import type { Server } from '../../src/devices/server.ts';
import { choosePcSystem } from '../../src/net/device-apps.ts';
import { createShell } from '../../src/shells/factory.ts';
import { consoleAccountError, setConsoleAccount } from '../../src/shells/console-account.ts';

/** The prompt without its colours. */
const plain = (s: string): string => s.replace(/\x1B\[[0-9;]*m/g, '');

const pc = (system: 'linux' | 'windows' | 'both', label = 'codefix'): { t: Topology; p: Pc } => {
  const t = new Topology();
  const p = t.add('pc', 0, 0, { label }).device as Pc;
  choosePcSystem(p, system);
  return { t, p };
};

test('a PC\'s console account: its user on both systems, sudo asks its password, ~/Windows leads to its folder', () => {
  const { p } = pc('both');
  setConsoleAccount(p, { user: 'developer', password: 'codefix' });
  const bash = createShell(p, 'linux');
  assert.deepEqual(bash.run('whoami; pwd'), ['developer', '/home/developer']);
  assert.match(plain(bash.prompt()), /^developer@codefix:~\$ $/);
  assert.equal(bash.run('cd ~/Windows && pwd -P').join('\n').trim(), '/mnt/c/Users/developer');
  bash.run('cd ~');
  assert.deepEqual(bash.run('sudo -v'), []);
  assert.equal(bash.prompt(), '[sudo] password for developer: ');
  assert.deepEqual(bash.run('mal'), ['Sorry, try again.']);
  assert.deepEqual(bash.run('codefix'), []);
  const cmd = createShell(p, 'windows');
  assert.match(cmd.prompt(), /^C:\\Users\\developer>/);
});

test('without one, alumno and user as before (no password: sudo does not ask); 0.107.0: a server takes one for GNU/Linux', () => {
  const { p } = pc('linux');
  const bash = createShell(p, 'linux');
  assert.deepEqual(bash.run('whoami; sudo -v; echo $?'), ['alumno', '0']);
  const srv = new Topology().add('server', 0, 0).device as Server;
  setConsoleAccount(srv, { user: 'tecnico', password: 'S3rver!' });
  assert.deepEqual(createShell(srv, 'linux').run('whoami'), ['tecnico']);
});

test('names and passwords both systems take; saved with the network, and a bad one in a file is dropped', () => {
  for (const user of ['Developer', 'root', 'admin', 'sudo', 'www-data', '1dev', 'a b', 'x'.repeat(33)]) assert.ok(consoleAccountError({ user }), user);
  for (const password of ['', 'x'.repeat(65), 'tab\there']) assert.ok(consoleAccountError({ user: 'dev', password }), JSON.stringify(password));
  assert.equal(consoleAccountError({ user: 'dev_1', password: 'C0defix!' }), null);
  const { t, p } = pc('linux');
  setConsoleAccount(p, { user: 'developer', password: 'codefix' });
  const json = t.toJSON();
  const back = Topology.fromJSON(json).byLabel('codefix') as Pc;
  assert.deepEqual(back.console, { user: 'developer', password: 'codefix' });
  assert.deepEqual(createShell(back, 'linux').run('whoami'), ['developer']);
  const file = JSON.parse(JSON.stringify(json)) as { devices: { pc?: { console?: unknown } }[] };
  for (const d of file.devices) if (d.pc) d.pc.console = { user: 'root' };
  assert.equal((Topology.fromJSON(file).byLabel('codefix') as Pc).console, undefined);
});

test('folder hooks: the shell\'s folder read and set without typing (bash and cmd.exe), and mc\'s panel', () => {
  const { p } = pc('both');
  const bash = createShell(p, 'linux');
  bash.run('mkdir -p ~/proyecto/src');
  assert.equal(bash.workingDirectory?.(), '/home/alumno');
  assert.equal(bash.changeDirectory?.('proyecto/src'), true);
  assert.deepEqual(bash.run('pwd'), ['/home/alumno/proyecto/src']);
  assert.match(plain(bash.prompt()), /~\/proyecto\/src\$ $/);
  assert.equal(bash.changeDirectory?.('/no/existe'), false);
  assert.equal(bash.changeDirectory?.('/root'), false, 'not this user\'s to enter');
  assert.equal(bash.screenDirectory?.(), null, 'no mc on screen');
  bash.run('cd ~ && mc');
  assert.equal(bash.screenDirectory?.(), '/home/alumno');
  assert.equal(bash.setScreenDirectory?.('/home/alumno/proyecto'), true);
  assert.equal(bash.screenDirectory?.(), '/home/alumno/proyecto');
  assert.equal(bash.setScreenDirectory?.('/no/existe'), false);
  const cmd = createShell(p, 'windows');
  cmd.run('mkdir trabajo');
  assert.equal(cmd.workingDirectory?.(), 'C:\\Users\\user');
  assert.equal(cmd.changeDirectory?.('trabajo'), true);
  assert.equal(cmd.workingDirectory?.(), 'C:\\Users\\user\\trabajo');
  assert.match(cmd.prompt(), /^C:\\Users\\user\\trabajo>/);
  cmd.run('mc');
  assert.equal(cmd.screenDirectory?.(), 'C:\\Users\\user\\trabajo');
  assert.equal(cmd.setScreenDirectory?.('C:\\Users'), true);
  assert.equal(cmd.screenDirectory?.(), 'C:\\Users');
});

test('mc follows the shell into the web root (/var/www, a folder the server lays out): Codefix\'s cd www stays there', () => {
  const t = new Topology();
  const srv = t.add('server', 0, 0).device as Server;
  const bash = createShell(srv, 'linux');
  bash.run('cd /var && mc');
  assert.equal(bash.changeDirectory?.('www'), true);
  assert.equal(bash.setScreenDirectory?.('/var/www'), true, 'mc enters it');
  assert.equal(bash.screenDirectory?.(), '/var/www');
  assert.equal(bash.setScreenDirectory?.('/var/www/html'), true);
  assert.equal(bash.screenDirectory?.(), '/var/www/html');
});
