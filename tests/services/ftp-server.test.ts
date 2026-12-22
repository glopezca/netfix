/** vsftpd (0.127.0): apt installs and starts it; /etc/vsftpd.conf decides who logs in and what they may write. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EXAMPLES } from '../../src/net/examples.ts';
import type { Server } from '../../src/devices/server.ts';
import type { Pc } from '../../src/devices/pc.ts';
import { hostSystem, hostUsers } from '../../src/shells/host-system.ts';
import { createShell } from '../../src/shells/factory.ts';
import { formatIp } from '../../src/core/ip.ts';
import { FileTransfer } from '../../src/clients/file-transfer.ts';
import { ftpServe } from '../../src/services/ftp-server.ts';
import { parseVsftpd, vsftpdStartError, DEFAULT_VSFTPD_CONF } from '../../src/services/vsftpd-conf.ts';
import { registerFtpClientSecurity, registerFtpServerSecurity } from '../../src/services/ftp-security.ts';

function lab(): { srv: Server; pc: Pc; root: (cmd: string) => string } {
  // The example with the Internet: apt reaches Ubuntu's archive; PC2 is on the server's own LAN.
  const t = EXAMPLES.find((e) => e.id === 'internet')!.build();
  const srv = t.byLabel('SRV-SEDE2') as Server;
  const pc = t.byLabel('PC2') as Pc;
  srv.setServices({ ...srv.services, ssh: { enabled: true, users: [{ name: 'admin', password: 'cisco' }] } });
  ip = formatIp(srv.config.ip!);
  const root = (cmd: string): string => createShell(srv, 'linux', 'root').run(cmd).join('\n');
  return { srv, pc, root };
}

let ip = '';
const ftp = (pc: Pc): FileTransfer => new FileTransfer(pc, hostSystem(pc).fs, hostUsers(pc).find((u) => u.name === 'alumno')!);
const ask = { hostKey: () => true, passphrase: () => null };
const go = (ft: FileTransfer, user: string, password: string): boolean => ft.connect({ host: ip, port: 21, user, password, protocol: 'ftp' }, ask);
const log = (ft: FileTransfer): string => ft.log.map((l) => l.text).join('\n');

test('the configuration: Ubuntu\'s defaults, and what stops vsftpd as it starts', () => {
  const c = parseVsftpd(DEFAULT_VSFTPD_CONF);
  assert.deepEqual([c.local, c.anonymous, c.write, c.chroot, c.ssl], [true, false, false, false, false]);
  assert.equal(vsftpdStartError(DEFAULT_VSFTPD_CONF), null);
  assert.equal(vsftpdStartError('anonymus_enable=YES'), '500 OOPS: unrecognised variable in config file: anonymus_enable');
  assert.equal(vsftpdStartError('write_enable=SI'), '500 OOPS: bad bool value in config file for: write_enable');
  assert.equal(vsftpdStartError('listen=YES\nlisten_ipv6=YES'), '500 OOPS: run two copies of vsftpd for IPv4 and IPv6');
  assert.match(vsftpdStartError('ssl_enable=YES') ?? '', /SSL support not compiled in/);
});

test('apt installs vsftpd running on TCP 21; local users read, write only with write_enable', () => {
  const { srv, pc, root } = lab();
  const ft = ftp(pc);
  assert.equal(go(ft, 'admin', 'cisco'), false, 'nothing listens before the package');
  assert.match(log(ft), /Connection refused/);
  assert.match(root('apt install -y vsftpd'), /Setting up vsftpd \(3\.0\.5/);
  assert.match(root('systemctl is-active vsftpd'), /^active/);
  assert.match(root('cat /etc/vsftpd.conf'), /^local_enable=YES$/m);
  hostSystem(srv).fs.writeFile('/home/admin/notas.txt', 'hola\n', { uid: hostUsers(srv).find((u) => u.name === 'admin')!.uid, gid: 0, groups: [] });
  assert.equal(go(ft, 'admin', 'mal'), false);
  assert.match(log(ft), /Response: 530 Login incorrect\./);
  assert.equal(go(ft, 'admin', 'cisco'), true);
  assert.match(log(ft), /Command: USER admin\nResponse: 331 Please specify the password\.\nCommand: PASS \*\*\*\*\nResponse: 230 Login successful\./);
  assert.equal(ft.session?.cwd, '/home/admin');
  assert.ok(ft.remoteList().some((e) => e.name === 'notas.txt'));
  assert.ok(ft.download('notas.txt'));
  assert.equal(hostSystem(pc).fs.readFile('/home/alumno/notas.txt'), 'hola\n');
  assert.equal(ft.upload('notas.txt'), false, 'write_enable is off');
  assert.match(log(ft), /Command: STOR \/home\/admin\/notas\.txt\nResponse: 550 Permission denied\./);
  root("sed -i 's/^#write_enable=YES/write_enable=YES/' /etc/vsftpd.conf && systemctl restart vsftpd");
  hostSystem(pc).fs.writeFile('/home/alumno/subida.txt', 'nuevo', { uid: 1000, gid: 1000 });
  assert.ok(ft.upload('subida.txt'));
  assert.equal(hostSystem(srv).fs.readFile('/home/admin/subida.txt'), 'nuevo');
  assert.equal(go(ft, 'root', 'x'), false, '/etc/ftpusers lists root');
});

test('anonymous FTP: off by default, then jailed in /srv/ftp and read-only unless anon_upload_enable', () => {
  const { srv, pc, root } = lab();
  root('apt install -y vsftpd');
  const ft = ftp(pc);
  assert.equal(go(ft, 'anonymous', 'a@b'), false);
  root("sed -i 's/^anonymous_enable=NO/anonymous_enable=YES/' /etc/vsftpd.conf && echo publico > /srv/ftp/leeme.txt && systemctl restart vsftpd");
  assert.equal(go(ft, 'anonymous', 'a@b'), true);
  assert.equal(ft.session?.cwd, '/');
  ft.remoteCd('..');
  assert.equal(ft.session?.cwd, '/', 'no way above the chroot');
  assert.deepEqual(ft.remoteList().map((e) => e.name), ['leeme.txt']);
  assert.ok(ft.download('leeme.txt'));
  assert.equal(ft.remote('mkdir', 'nueva'), false);
  assert.match(root('journalctl -u vsftpd --no-pager'), /\[ftp\] OK LOGIN: Client "::ffff:[\d.]+", anon password "a@b"/);
  assert.equal(hostSystem(srv).fs.exists('/srv/ftp/nueva'), false);
});

test('chroot_local_user: a writable home is refused (vsftpd 3), allow_writeable_chroot lets it in jailed', () => {
  const { pc, root } = lab();
  root("apt install -y vsftpd && sed -i 's/^#chroot_local_user=YES/chroot_local_user=YES/' /etc/vsftpd.conf && systemctl restart vsftpd");
  const ft = ftp(pc);
  assert.equal(go(ft, 'admin', 'cisco'), false);
  assert.match(log(ft), /500 OOPS: vsftpd: refusing to run with writable root inside chroot\(\)/);
  root("echo allow_writeable_chroot=YES >> /etc/vsftpd.conf && systemctl restart vsftpd");
  assert.equal(go(ft, 'admin', 'cisco'), true);
  assert.equal(ft.session?.cwd, '/');
});

test('ssl_enable=YES: Netfix\'s vsftpd has no SSL and fails to start, with the reason in its journal', () => {
  const { pc, root } = lab();
  root("apt install -y vsftpd && sed -i 's/^ssl_enable=NO/ssl_enable=YES/' /etc/vsftpd.conf");
  assert.notEqual(root('systemctl restart vsftpd; systemctl is-active vsftpd'), 'active');
  assert.match(root('journalctl -u vsftpd --no-pager'), /SSL support not compiled in/);
  assert.equal(go(ftp(pc), 'admin', 'cisco'), false);
});

test('chroot_local_user: a home the user cannot leave or that is missing answers vsftpd\'s OOPS, nothing crashes', () => {
  const { pc, root } = lab();
  root("apt install -y vsftpd && sed -i 's/^#chroot_local_user=YES/chroot_local_user=YES/' /etc/vsftpd.conf && systemctl restart vsftpd");
  root('chown root:root /home/admin && chmod 777 /home/admin');
  const ft = ftp(pc);
  assert.equal(go(ft, 'admin', 'cisco'), false, 'writable by others: still a writable root');
  assert.match(log(ft), /refusing to run with writable root inside chroot\(\)/);
  root('chmod 755 /home/admin');
  assert.equal(go(ft, 'admin', 'cisco'), true, 'root-owned, not writable: the jail vsftpd wants');
  root('rm -rf /home/admin');
  assert.equal(go(ft, 'admin', 'cisco'), false);
  assert.match(log(ft), /500 OOPS: vsftpd: cannot change directory:\/home\/admin/);
});

test('RFC 2228 hooks (0.128.0): a registered mechanism lets ssl_enable start, answers AUTH and the Files app uses it', () => {
  const { srv, pc, root } = lab();
  const asked: string[] = [];
  registerFtpServerSecurity({
    startError: (_h, conf) => (parseVsftpd(conf).values['rsa_cert_file'] ? null : '500 OOPS: no cert'),
    auth: (_h, _conf, mechanism) => (mechanism === 'XYZ' ? { code: 234, text: 'Proceeding with negotiation.', data: 'cert-1' } : { code: 504, text: 'Unknown AUTH type.' }),
    login: (_h, _conf, anonymous, secured) => (!anonymous && !secured ? { code: 530, text: 'Non-anonymous sessions must use encryption.' } : null),
  });
  registerFtpClientSecurity({ id: 'xyz', label: 'FTP+XYZ', mechanism: 'XYZ', accept: (_h, _s, data, confirm) => (confirm(data) ? null : 'Error: refused') });
  try {
    root("apt install -y vsftpd && sed -i 's/^ssl_enable=NO/ssl_enable=YES/' /etc/vsftpd.conf && systemctl restart vsftpd");
    assert.match(root('systemctl is-active vsftpd'), /^active/, 'the mechanism decides: the certificate is named');
    const ft = ftp(pc);
    assert.equal(go(ft, 'admin', 'cisco'), false);
    assert.match(log(ft), /530 Non-anonymous sessions must use encryption\./);
    assert.equal(ft.connect({ host: ip, port: 21, user: 'admin', password: 'cisco', protocol: 'xyz' }, { ...ask, confirm: (t) => { asked.push(t); return true; } }), true);
    assert.deepEqual(asked, ['cert-1']);
    assert.match(log(ft), /Command: AUTH XYZ\nResponse: 234 Proceeding with negotiation\.[\s\S]*230 Login successful\./);
    assert.equal(ft.session?.cwd, '/home/admin');
    const forged = ftpServe(srv, { app: 'FTP', kind: 'ftp-login', user: 'admin', password: 'cisco', secured: true }, { ip: 0x0a000063, port: 40000 });
    assert.equal(forged?.kind === 'ftp-reply' ? forged.code : 0, 530, 'secured without an accepted AUTH: refused');
    assert.equal(ft.connect({ host: ip, port: 21, user: 'admin', password: 'cisco', protocol: 'xyz' }, ask), false, 'no confirm: no');
    assert.match(log(ft), /Error: refused/);
    void srv;
  } finally {
    registerFtpServerSecurity(null);
  }
});
