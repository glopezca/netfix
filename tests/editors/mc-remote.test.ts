/** mc's Left/Right › FTP, SFTP and Shell links (0.127.0): a panel on the server, copies both ways, ".." comes back. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EXAMPLES } from '../../src/net/examples.ts';
import type { Server } from '../../src/devices/server.ts';
import type { Pc } from '../../src/devices/pc.ts';
import { createShell } from '../../src/shells/factory.ts';
import { hostSystem, hostUsers } from '../../src/shells/host-system.ts';
import type { ShellSession } from '../../src/shells/base.ts';
import type { KeyInput } from '../../src/editors/buffer.ts';
import { formatIp } from '../../src/core/ip.ts';

const W = 100;
const H = 24;
const screen = (sh: ShellSession): string[] => (sh.screenFrame?.(W, H)?.rows ?? []).map((r) => r.map((s) => s.text).join(''));
const press = (sh: ShellSession, ...keys: (string | KeyInput)[]): void => { for (const k of keys) sh.screenKey?.(typeof k === 'string' ? { key: k } : k); };
const type = (sh: ShellSession, text: string): void => { for (const ch of text) press(sh, ch); };
const has = (sh: ShellSession, text: string): boolean => screen(sh).some((r) => r.includes(text));
/** The active panel's menu (F9, ↓) and an item's Spanish hotkey: p FTP, h SSH (Shell link), t SFTP. */
const left = (sh: ShellSession, hotkey: string): void => press(sh, 'F9', 'ArrowDown', hotkey);
/** mc's Select (+): marks the files matching the pattern in the active panel. */
const mark = (sh: ShellSession, name: string): void => { press(sh, '+'); type(sh, name); press(sh, 'Enter'); };

function lab(): { srv: Server; pc: Pc; ip: string; sh: ShellSession } {
  const t = EXAMPLES.find((e) => e.id === 'internet')!.build();
  const srv = t.byLabel('SRV-SEDE2') as Server;
  const pc = t.byLabel('PC2') as Pc;
  srv.setServices({ ...srv.services, ssh: { enabled: true, users: [{ name: 'admin', password: 'cisco' }] } });
  createShell(srv, 'linux', 'root').run("apt install -y vsftpd && sed -i 's/^#write_enable=YES/write_enable=YES/' /etc/vsftpd.conf && systemctl restart vsftpd");
  const admin = hostUsers(srv).find((u) => u.name === 'admin')!;
  hostSystem(srv).fs.writeFile('/home/admin/remoto.txt', 'del servidor\n', { uid: admin.uid, gid: admin.gid, groups: [] });
  const sh = createShell(pc, 'linux');
  sh.run('printf "del pc" > local.txt');
  sh.run('mc .');
  return { srv, pc, ip: formatIp(srv.config.ip!), sh };
}

test('FTP link: mc\'s machine and password dialogs, the left panel on ftp://, F5 down and up, ".." back to the PC', () => {
  const { srv, pc, ip, sh } = lab();
  left(sh, 'p');
  assert.ok(has(sh, 'Conexión por FTP') && has(sh, 'Teclee el nombre de la máquina'), 'mc\'s own dialog, in its Spanish');
  type(sh, `admin@${ip}`);
  press(sh, 'Enter');
  assert.ok(has(sh, 'Contraseña:') && has(sh, 'FTP: Contraseña requerida para admin'));
  type(sh, 'cisco');
  assert.ok(has(sh, '*****') && !has(sh, 'cisco'), 'the password is not shown');
  press(sh, 'Enter');
  assert.ok(has(sh, `ftp://admin@${ip}/home/admin`), 'the panel\'s title: the link and its folder');
  assert.ok(has(sh, 'remoto.txt'));
  mark(sh, 'remoto.txt');
  press(sh, 'F5');
  assert.ok(has(sh, '/home/alumno/'), 'into the other panel, the PC\'s folder');
  press(sh, 'Enter');
  assert.equal(hostSystem(pc).fs.readFile('/home/alumno/remoto.txt'), 'del servidor\n');
  press(sh, 'Tab');
  mark(sh, 'local.txt');
  press(sh, 'F5');
  assert.ok(has(sh, `ftp://admin@${ip}/home/admin/`), 'into the FTP panel');
  press(sh, 'Enter');
  assert.equal(hostSystem(srv).fs.readFile('/home/admin/local.txt'), 'del pc');
  // The command line runs nothing on a remote panel, as mc says.
  press(sh, 'Tab');
  type(sh, 'ls');
  press(sh, 'Enter');
  assert.ok(has(sh, 'Imposible ejecutar comandos desde directorios no locales'));
  press(sh, 'Enter');
  press(sh, 'Backspace', 'Backspace'); // the line stays, as mc's: cleared by hand
  // ".." up to its /, then once more: back to the PC's folder.
  press(sh, 'Home', 'Enter', 'Home', 'Enter', 'Home', 'Enter');
  assert.ok(!has(sh, 'ftp://') && has(sh, 'local.txt'), 'the local folder again');
});

test('SFTP and Shell links: the SSH login (its password question), the panel on sftp:// or sh://', () => {
  const { ip, sh } = lab();
  left(sh, 't');
  assert.ok(has(sh, 'Conexión por SFTP'));
  type(sh, `admin@${ip}`);
  press(sh, 'Enter');
  assert.ok(has(sh, `sftp: Introduzca la contraseña para admin@${ip}`));
  type(sh, 'mala');
  press(sh, 'Enter');
  assert.ok(has(sh, 'Authentication failed') || has(sh, 'Permission denied'), 'a wrong password: mc\'s error');
  press(sh, 'Enter');
  left(sh, 't');
  type(sh, `admin:cisco@${ip}`);
  press(sh, 'Enter');
  assert.ok(has(sh, `sftp://admin@${ip}/home/admin`) && has(sh, 'remoto.txt'), 'the password in the machine name, as mc takes it');
  // The right panel active, F9 opens on the Right menu: its Shell link puts that panel on the server too.
  press(sh, 'Tab');
  left(sh, 'h');
  type(sh, `admin@${ip}`);
  press(sh, 'Enter');
  assert.ok(has(sh, `fish: Contraseña requerida para admin@${ip}`));
  type(sh, 'cisco');
  press(sh, 'Enter');
  assert.ok(has(sh, `sh://admin@${ip}/home/admin`) && has(sh, `sftp://admin@${ip}/home/admin`), 'both panels on the server');
});

test('0.129.0: the FTP link follows Options › Virtual FS › Use passive mode (pasv_enable=NO: only active lists)', () => {
  const { srv, pc, ip } = lab();
  createShell(srv, 'linux', 'root').run("echo pasv_enable=NO >> /etc/vsftpd.conf && systemctl restart vsftpd");
  const open = (passive: boolean): ShellSession => {
    const sh = createShell(pc, 'linux');
    sh.run(`mkdir -p ~/.config/mc && printf '[Midnight-Commander]\\nftpfs_use_passive_connections=${passive}\\n' > ~/.config/mc/ini`);
    sh.run('mc .');
    left(sh, 'p');
    type(sh, `admin:cisco@${ip}`);
    press(sh, 'Enter');
    return sh;
  };
  assert.ok(!has(open(true), 'remoto.txt'), 'passive refused: no listing');
  assert.ok(has(open(false), 'remoto.txt'), 'active (PORT) lists the server');
});
