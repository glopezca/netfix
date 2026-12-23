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
import { hostPanels } from '../../src/net/pkg-units.ts';
import { configSources, configFiles } from '../../src/services/config-files.ts';
import { applyVsftpd, ftpView, setDirective, setFtpRunning } from '../../src/shells/vsftpd-admin.ts';
import { setAptInstalled } from '../../src/shells/apt-install.ts';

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
  assert.match(root('cat /var/log/vsftpd.log'), /\[ftp\] OK LOGIN: Client "::ffff:[\d.]+", anon password "a@b"/);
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

test('0.129.0 transfer modes in the Files app: Default is PASV with active fallback, Passive and Active only themselves', () => {
  const { srv, pc, root } = lab();
  root("apt install -y vsftpd && sed -i 's/^#write_enable=YES/write_enable=YES/' /etc/vsftpd.conf && systemctl restart vsftpd");
  const ft = ftp(pc);
  assert.equal(go(ft, 'admin', 'cisco'), true);
  ft.remoteList();
  assert.match(log(ft), new RegExp(`Command: PASV\\nResponse: 227 Entering Passive Mode \\(${ip.replace(/\./g, ',')},\\d+,\\d+\\)\\.\\nCommand: LIST`));
  root("echo pasv_enable=NO >> /etc/vsftpd.conf && echo pasv_min_port=50000 >> /etc/vsftpd.conf && systemctl restart vsftpd");
  const def = ftp(pc);
  assert.equal(go(def, 'admin', 'cisco'), true);
  def.remoteList();
  assert.match(log(def), /Command: PASV\nResponse: 550 Permission denied\.\nCommand: PORT [\d,]+\nResponse: 200 PORT command successful/);
  const passive = ftp(pc);
  passive.connect({ host: ip, port: 21, user: 'admin', password: 'cisco', protocol: 'ftp', transferMode: 'passive' }, ask);
  passive.remoteList();
  assert.doesNotMatch(log(passive), /Command: PORT/);
  assert.match(log(passive), /550 Permission denied\./);
  const active = ftp(pc);
  assert.equal(active.connect({ host: ip, port: 21, user: 'admin', password: 'cisco', protocol: 'ftp', transferMode: 'active' }, ask), true);
  active.remoteList();
  assert.match(log(active), /Command: PORT [\d,]+\nResponse: 200 /);
  assert.doesNotMatch(log(active), /Command: PASV/);
});

test('0.129.0: a listing or transfer without PASV or PORT first gets 425', () => {
  const { srv, root } = lab();
  root("apt install -y vsftpd");
  const login = ftpServe(srv, { app: 'FTP', kind: 'ftp-login', user: 'admin', password: 'cisco' }, { ip: 0x0a000063, port: 40000 });
  const session = login?.kind === 'ftp-reply' ? login.session ?? '' : '';
  const out = ftpServe(srv, { app: 'FTP', kind: 'ftp-command', session, command: 'LIST .', req: { op: 'list', path: '.' } }, { ip: 0x0a000063, port: 40000 });
  assert.equal(out?.kind === 'ftp-reply' ? `${out.code} ${out.text}` : '', '425 Use PORT or PASV first.');
});

test('0.129.0: installing vsftpd (the Settings box is apt) adds the FTP card, its files and its log', () => {
  const { srv, pc, root } = lab();
  assert.ok(!hostPanels(srv).includes('ftp'));
  setAptInstalled(srv, 'vsftpd', true);
  assert.ok(hostPanels(srv).includes('ftp'), 'Servicios → FTP');
  assert.ok(configSources(srv).some((s) => s.id === 'ftp'));
  assert.deepEqual(configFiles(hostSystem(srv).fs, 'ftp').map((f) => f.path), ['/etc/vsftpd.conf', '/etc/ftpusers']);
  assert.ok(go(ftp(pc), 'admin', 'cisco'));
  assert.match(root('cat /var/log/vsftpd.log'), /\[pid \d+\] CONNECT: Client "::ffff:[\d.]+"\n.*\[admin\] OK LOGIN/);
  setAptInstalled(srv, 'vsftpd', false);
  assert.ok(!hostPanels(srv).includes('ftp'));
});

test('0.129.0: the FTP card writes vsftpd.conf and restarts vsftpd; a bad port is refused, a bad start is shown', () => {
  const { srv, pc, root } = lab();
  root('apt install -y vsftpd');
  assert.equal(setDirective('#write_enable=YES\nx=1', 'write_enable', 'YES'), 'write_enable=YES\nx=1', "Ubuntu's commented line");
  assert.equal(setDirective('a=YES\nx=1\na=YES\n', 'a', 'NO'), 'a=NO\nx=1\n', 'a later duplicate (the one vsftpd reads) goes');
  assert.equal(setDirective('a=1\na=2', 'a', ''), '');
  assert.equal(applyVsftpd(srv, {}, { pasv_min_port: '80' }), 'ftp.badPort');
  assert.equal(applyVsftpd(srv, { anonymous_enable: true, pasv_enable: false }, { pasv_min_port: '40000', pasv_max_port: '40010' }), null);
  const conf = root('cat /etc/vsftpd.conf');
  assert.match(conf, /^anonymous_enable=YES$/m);
  assert.match(conf, /^pasv_enable=NO$/m);
  assert.match(conf, /^pasv_max_port=40010$/m);
  assert.equal(ftpView(srv).running, true);
  const ft = ftp(pc);
  assert.ok(go(ft, 'anonymous', 'a@b'), 'anonymous now logs in');
  assert.equal(applyVsftpd(srv, { ssl_enable: true }, {}), null);
  assert.match(ftpView(srv).error ?? '', /OOPS/, 'without a TLS mechanism vsftpd does not start');
  assert.equal(ftpView(srv).running, false);
  setFtpRunning(srv, false);
  assert.match(root('systemctl is-enabled vsftpd'), /disabled/);
});

test('0.130.0: the browser as an FTP client: anonymous index, a login at 530, a file, passive mode only', async () => {
  const { BrowserEngine } = await import('../../src/clients/browser.ts');
  const { pc, root } = lab();
  root("apt install -y vsftpd && sed -i 's/^anonymous_enable=NO/anonymous_enable=YES/' /etc/vsftpd.conf && mkdir -p /srv/ftp/pub && echo hola > /srv/ftp/pub/leeme.txt && systemctl restart vsftpd");
  const b = new BrowserEngine(pc);
  const index = b.open(`ftp://${ip}/`);
  assert.equal(index.kind, 'page');
  assert.match(index.kind === 'page' ? index.response.body : '', /Índice de \/[\s\S]*href="ftp:\/\/[\d.]+\/pub\/"/);
  const file = b.open(`ftp://${ip}/pub/leeme.txt`);
  assert.equal(file.kind === 'page' ? file.response.body : '', 'hola\n');
  assert.match(root('cat /var/log/vsftpd.log'), /\[ftp\] OK LOGIN: Client "[^"]+", anon password "mozilla@example.com"[\s\S]*OK DOWNLOAD/);
  root("sed -i 's/^anonymous_enable=YES/anonymous_enable=NO/' /etc/vsftpd.conf && systemctl restart vsftpd");
  const ask = b.open(`ftp://${ip}/`);
  assert.equal(ask.kind, 'auth', 'no anonymous: the browser asks for a user');
  b.remember(`ftp://${ip}/`, 'admin', 'cisco');
  const home = b.open(`ftp://${ip}/`);
  assert.match(home.kind === 'page' ? home.response.body : '', /Índice de \/home\/admin/);
  const typed = b.open(`ftp://admin:cisco@${ip}/`);
  assert.equal(typed.url, `ftp://admin@${ip}/`, 'the password is not kept in the address');
  assert.equal(b.open(`ftp://admin@${ip}/`).kind, 'page', 'its links log in with the saved password');
  assert.equal(b.open(`ftp://admin:mal@${ip}/`).kind, 'auth', 'a wrong password in the URL');
  root('echo pasv_enable=NO >> /etc/vsftpd.conf && systemctl restart vsftpd');
  const refused = b.open(`ftp://admin:cisco@${ip}/`);
  assert.equal(refused.kind, 'error');
  assert.match(refused.kind === 'error' ? refused.message : '', /^550 Permission denied\. .*modo pasivo/);
});

test('0.131.1: an FTP index draws only valid sizes and dates, and its //host links stay FTP (review LOWs)', async () => {
  const { indexPage, parseFtpUrl } = await import('../../src/clients/browser-ftp.ts');
  const { resolveLink } = await import('../../src/web/url.ts');
  const u = parseFtpUrl('ftp://172.20.0.10/pub/');
  assert.ok(u);
  const odd = [
    { name: 'raro.txt', kind: 'file', size: Number('x'), mtime: 1e20, mode: 0o644, uid: 0, gid: 0 },
    { name: 'bien.txt', kind: 'file', size: 2048, mtime: Date.UTC(2026, 11, 23, 10, 0), mode: 0o644, uid: 0, gid: 0 },
  ] as unknown as Parameters<typeof indexPage>[3];
  const body = indexPage(u, 'anonymous', '/pub/', odd, '220 (vsFTPd 3.0.5)').body;
  assert.match(body, /bien\.txt<\/a><\/td><td>2\.0 KB<\/td><td>2026-12-23 10:00<\/td>/);
  assert.match(body, /raro\.txt<\/a><\/td><td><\/td><td><\/td>/, 'no NaN size, no throw on a bad date');
  assert.equal(resolveLink('ftp://172.20.0.10/pub/', '//172.20.0.11/x'), 'ftp://172.20.0.11/x');
  assert.equal(resolveLink('http://srv/a', '//cdn/x'), 'http://cdn/x');
});
