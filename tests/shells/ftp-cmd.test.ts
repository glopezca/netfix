/** The ftp clients (0.128.0): tnftp on GNU/Linux (package tnftp) and Windows' ftp.exe, against vsftpd. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EXAMPLES } from '../../src/net/examples.ts';
import type { Server } from '../../src/devices/server.ts';
import type { Pc } from '../../src/devices/pc.ts';
import { createShell } from '../../src/shells/factory.ts';
import { hostSystem, hostUsers } from '../../src/shells/host-system.ts';
import { formatIp } from '../../src/core/ip.ts';
import { TOOL_PACKAGES } from '../../src/net/lab-packages.ts';

const all = (lines: readonly string[]): string => lines.join('\n');

function lab(): { srv: Server; pc: Pc; ip: string } {
  const t = EXAMPLES.find((e) => e.id === 'internet')!.build();
  const srv = t.byLabel('SRV-SEDE2') as Server;
  const pc = t.byLabel('PC2') as Pc;
  srv.setServices({ ...srv.services, ssh: { enabled: true, users: [{ name: 'admin', password: 'cisco' }] } });
  createShell(srv, 'linux', 'root').run("apt install -y vsftpd && sed -i 's/^#write_enable=YES/write_enable=YES/' /etc/vsftpd.conf && systemctl restart vsftpd");
  const admin = hostUsers(srv).find((u) => u.name === 'admin')!;
  hostSystem(srv).fs.writeFile('/home/admin/notas.txt', 'hola\n', { uid: admin.uid, gid: admin.gid, groups: [] });
  return { srv, pc, ip: formatIp(srv.config.ip!) };
}

test('tnftp: not there until apt installs it (or its box in the settings), then the login dialogue as Ubuntu\'s', () => {
  const { pc, ip } = lab();
  assert.ok((TOOL_PACKAGES as readonly string[]).includes('tnftp'), 'a box in the device settings');
  const sh = createShell(pc, 'linux');
  assert.match(all(sh.run(`ftp ${ip}`)), /Command 'ftp' not found, but can be installed with:\nsudo apt install tnftp/);
  assert.match(all(sh.run('sudo apt install -y ftp')), /Setting up tnftp \(20230507/);
  assert.deepEqual(sh.run(`ftp ${ip}`), [`Connected to ${ip}.`, '220 (vsFTPd 3.0.5)']);
  assert.equal(sh.prompt(), `Name (${ip}:alumno): `);
  assert.deepEqual(sh.run('admin'), ['331 Please specify the password.']);
  assert.equal(sh.prompt(), 'Password:');
  assert.deepEqual(sh.run('mal'), ['530 Login incorrect.', 'ftp: Login failed.']);
  assert.deepEqual(sh.run('ls'), ['530 Please login with USER and PASS.']);
  assert.deepEqual(sh.run('user admin cisco'), ['331 Please specify the password.', '230 Login successful.', 'Remote system type is UNIX.', 'Using binary mode to transfer files.']);
  assert.deepEqual(sh.run('pwd'), ['257 "/home/admin" is the current directory', 'Remote directory: /home/admin']);
  sh.run('bye');
  assert.notEqual(sh.prompt(), 'ftp> ');
});

test('tnftp: ls, get, put, mkdir, cd, rename, delete; write_enable refused; its input from a pipe with -n', () => {
  const { srv, pc, ip } = lab();
  const sh = createShell(pc, 'linux');
  sh.run('sudo apt install -y tnftp');
  sh.run('printf "informe" > informe.txt');
  sh.run(`ftp admin@${ip}`);
  assert.deepEqual(sh.run('cisco'), ['230 Login successful.', 'Remote system type is UNIX.', 'Using binary mode to transfer files.']);
  assert.match(all(sh.run('ls')), /^229 Entering Extended Passive Mode \(\|\|\|\d+\|\)\n150 Here comes the directory listing\.\n-rw-[-rw]{6} .* notas\.txt\n226 Directory send OK\.$/);
  assert.match(all(sh.run('get notas.txt')), /^local: notas\.txt remote: notas\.txt\n229 .*\n150 Opening BINARY mode data connection for notas\.txt \(5 bytes\)\.\n226 Transfer complete\.\n5 bytes received in 00:00/);
  assert.equal(hostSystem(pc).fs.readFile('/home/alumno/notas.txt'), 'hola\n');
  assert.match(all(sh.run('put informe.txt')), /150 Ok to send data\.\n226 Transfer complete\.\n7 bytes sent/);
  assert.equal(hostSystem(srv).fs.readFile('/home/admin/informe.txt'), 'informe');
  assert.deepEqual(sh.run('mkdir docs'), ['257 "/home/admin/docs" created']);
  assert.deepEqual(sh.run('cd docs'), ['250 Directory successfully changed.']);
  assert.deepEqual(sh.run('cd nada'), ['550 Failed to change directory.']);
  sh.run('cdup');
  assert.deepEqual(sh.run('rename informe.txt docs/i.txt'), ['350 Ready for RNTO.', '250 Rename successful.']);
  assert.deepEqual(sh.run('delete docs/i.txt'), ['250 Delete operation successful.']);
  assert.deepEqual(sh.run('frob'), ['?Invalid command.']);
  assert.deepEqual(sh.run('lcd /tmp'), ['Local directory now: /tmp']);
  sh.run('quit');
  createShell(srv, 'linux', 'root').run("sed -i 's/^write_enable=YES/#write_enable=YES/' /etc/vsftpd.conf && systemctl restart vsftpd");
  const out = all(sh.run(`printf 'user admin cisco\\nput informe.txt\\nbye\\n' | ftp -n ${ip}`));
  assert.match(out, /230 Login successful\.[\s\S]*550 Permission denied\.\n221 Goodbye\./);
});

test('tnftp: no server, no name; mget asks for each file unless prompting is off', () => {
  const { srv, pc, ip } = lab();
  const sh = createShell(pc, 'linux');
  sh.run('sudo apt install -y tnftp');
  assert.deepEqual(sh.run('ftp nadie.invalid'), ["ftp: Can't lookup `nadie.invalid:ftp': Temporary failure in name resolution"]);
  assert.deepEqual(sh.run('close'), ['Not connected.']);
  sh.run('bye');
  createShell(srv, 'linux', 'root').run('systemctl stop vsftpd; echo b > /home/admin/b.txt; chown admin /home/admin/b.txt');
  assert.deepEqual(sh.run(`ftp ${ip}`), [`ftp: Can't connect to \`${ip}:21': Connection refused`, `ftp: Can't connect to \`${ip}:ftp'`]);
  sh.run('bye');
  createShell(srv, 'linux', 'root').run('systemctl start vsftpd');
  sh.run(`ftp admin@${ip}`);
  sh.run('cisco');
  sh.run('mget *.txt');
  assert.equal(sh.prompt(), 'mget b.txt [anpqy?]? ');
  assert.match(all(sh.run('y')), /local: b\.txt remote: b\.txt/);
  assert.equal(sh.prompt(), 'mget notas.txt [anpqy?]? ');
  sh.run('n');
  assert.equal(sh.prompt(), 'ftp> ');
  assert.deepEqual(sh.run('prompt'), ['Interactive mode off.']);
  assert.match(all(sh.run('mget *.txt')), /remote: b\.txt[\s\S]*remote: notas\.txt/);
});

test('Windows ftp.exe: built in, its own prompts, ASCII by default, ls names, dir long, -s: scripts', () => {
  const { srv, pc, ip } = lab();
  const win = createShell(pc, 'windows');
  assert.deepEqual(win.run(`ftp ${ip}`), [`Connected to ${ip}.`, '220 (vsFTPd 3.0.5)', '200 Always in UTF8 mode.']);
  assert.equal(win.prompt(), `User (${ip}:(none)): `);
  win.run('admin');
  assert.deepEqual(win.run('cisco'), ['230 Login successful.']);
  assert.equal(win.prompt(), 'ftp> ');
  assert.match(all(win.run('ls')), /^200 PORT command successful\. Consider using PASV\.\n150 Here comes the directory listing\.\nnotas\.txt\n226 Directory send OK\.\nftp: \d+ bytes received/);
  assert.match(all(win.run('dir')), /-rw-[-rw]{6} .* notas\.txt/);
  assert.match(all(win.run('get notas.txt')), /150 Opening ASCII mode data connection for notas\.txt \(5 bytes\)\.\n226 Transfer complete\.\nftp: 5 bytes received in 0\.00Seconds/);
  assert.deepEqual(win.run('binary'), ['200 Switching to Binary mode.']);
  assert.deepEqual(win.run('frob'), ['Invalid command.']);
  assert.deepEqual(win.run('bye'), ['221 Goodbye.']);
  assert.doesNotMatch(win.prompt(), /ftp>/);
  win.run('echo hola> subir.txt');
  win.run('echo admin> s.txt');
  win.run('echo cisco>> s.txt');
  win.run('echo put subir.txt>> s.txt');
  win.run('echo quit>> s.txt');
  const out = all(win.run(`ftp -s:s.txt ${ip}`));
  assert.match(out, /User \([\d.]+:\(none\)\): admin\n331 Please specify the password\.\nPassword:\n230 Login successful\.\nftp> put subir\.txt\n200 PORT[\s\S]*226 Transfer complete\.[\s\S]*ftp> quit\n221 Goodbye\./);
  assert.match(hostSystem(srv).fs.readFile('/home/admin/subir.txt'), /^hola/);
  assert.doesNotMatch(win.prompt(), /ftp>/);
});

test('0.129.0 modes: tnftp passive (EPSV), refused passive falls back to PORT, passive off; pasv_enable and port_enable', () => {
  const { srv, pc, ip } = lab();
  const root = createShell(srv, 'linux', 'root');
  const sh = createShell(pc, 'linux');
  sh.run('sudo apt install -y tnftp');
  sh.run(`ftp ${ip}`);
  sh.run('admin');
  sh.run('cisco');
  assert.match(all(sh.run('ls')), /^229 Entering Extended Passive Mode \(\|\|\|\d+\|\)\n150 Here comes the directory listing\./);
  root.run("echo pasv_enable=NO >> /etc/vsftpd.conf && systemctl restart vsftpd");
  sh.run('user admin cisco');
  assert.match(all(sh.run('ls')), /^550 Permission denied\.\nPassive mode refused\.\n200 PORT command successful\. Consider using PASV\.\n150 /);
  assert.deepEqual(sh.run('passive'), ['Passive mode: off; fallback to active mode: off.']);
  assert.match(all(sh.run('get notas.txt')), /^local: notas\.txt remote: notas\.txt\n200 PORT command successful/);
  root.run("echo port_enable=NO >> /etc/vsftpd.conf && systemctl restart vsftpd");
  sh.run('user admin cisco');
  assert.deepEqual(sh.run('put notas.txt otra.txt'), ['local: notas.txt remote: otra.txt', '550 Permission denied.']);
  assert.equal(all(root.run('ls /home/admin')), 'notas.txt', 'no transfer without a data connection');
  assert.deepEqual(sh.run('passive'), ['Passive mode: on; fallback to active mode: on.']);
  assert.match(all(sh.run('ls')), /^550 Permission denied\.\nPassive mode refused\.\n550 Permission denied\.$/);
});

test('0.129.0 modes: ftp.exe only knows active mode, so port_enable=NO leaves it without transfers', () => {
  const { srv, pc, ip } = lab();
  createShell(srv, 'linux', 'root').run("echo port_enable=NO >> /etc/vsftpd.conf && systemctl restart vsftpd");
  const win = createShell(pc, 'windows');
  win.run(`ftp ${ip}`);
  win.run('admin');
  win.run('cisco');
  assert.deepEqual(win.run('ls'), ['550 Permission denied.']);
  assert.deepEqual(win.run('passive'), ['Invalid command.']);
});
