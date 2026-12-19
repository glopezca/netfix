/**
 * 0.121.0: mod_proxy_fcgi (SetHandler in <FilesMatch>, ProxyPassMatch, ProxyPass) with an extension's FastCGI server,
 * and the extension points a package that brings one uses: its maintainer scripts and its systemd unit.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Topology } from '../../src/net/topology.ts';
import type { Server } from '../../src/devices/server.ts';
import type { Pc } from '../../src/devices/pc.ts';
import { createShell } from '../../src/shells/factory.ts';
import type { ShellSession } from '../../src/shells/base.ts';
import { parseIp } from '../../src/core/ip.ts';
import { registerFastCgi } from '../../src/devices/server-web.ts';
import type { FastCgiRequest } from '../../src/services/apache/fcgi.ts';
import { registerPackageScript } from '../../src/shells/apt-scripts.ts';
import { registerPkgUnit } from '../../src/net/pkg-units.ts';
import { setAptInstalled } from '../../src/shells/apt-install.ts';

const SOCK = 'unix:/run/app/app.sock';
let listening = true;
const seen: FastCgiRequest[] = [];
registerFastCgi((_host, r) => {
  if (!listening || (r.address !== SOCK && r.address !== '127.0.0.1:9000')) return null;
  seen.push(r);
  const p = r.params;
  if (p['SCRIPT_FILENAME']?.endsWith('missing.app')) return { stdout: 'Status: 404 Not Found\r\nContent-type: text/html; charset=UTF-8\r\n\r\nFile not found.\n', stderr: 'Primary script unknown' };
  if (p['SCRIPT_FILENAME']?.endsWith('go.app')) return { stdout: 'Location: /other\r\n\r\n' };
  return { stdout: `Content-type: text/plain\r\nX-Powered-By: test\r\n\r\n${p['REQUEST_METHOD']} ${p['SCRIPT_FILENAME']} ${p['SCRIPT_NAME']} q=${p['QUERY_STRING']} body=${r.body}` };
});

function lab(): { srv: Server; root: ShellSession; client: ShellSession } {
  const t = new Topology();
  const srv = t.add('server', 0, 0).device as Server;
  const pc = t.add('pc', 0, 0).device as Pc;
  t.connect({ device: srv.id, port: 'FastEthernet0' }, { device: pc.id, port: 'FastEthernet0' });
  srv.setStatic({ ip: parseIp('10.0.0.2')!, prefix: 24 });
  pc.setStatic({ ip: parseIp('10.0.0.10')!, prefix: 24 });
  t.settle();
  const root = createShell(srv, 'linux', 'root');
  root.run('echo "index source" > /var/www/html/index.cgi && echo "source" > /var/www/html/a.app && echo "source" > /var/www/html/go.app && rm /var/www/html/index.html');
  return { srv, root, client: createShell(pc, 'linux') };
}

const APP_CONF = `<IfModule proxy_fcgi_module>\n<FilesMatch "\\.(app|cgi)$">\n    SetHandler "proxy:${SOCK}|fcgi://localhost"\n</FilesMatch>\n</IfModule>`;
const writeConf = (root: ShellSession): void => { root.run(`cat > /etc/apache2/conf-available/app.conf <<'EOF'\n${APP_CONF}\nEOF`); };

test('proxy_fcgi is a stock module: a2enmod brings proxy with it', () => {
  const { root } = lab();
  assert.deepEqual(root.run('ls /etc/apache2/mods-available | grep --color=never fcgi'), ['proxy_fcgi.load']);
  assert.equal(root.run('a2enmod proxy_fcgi')[0], 'Considering dependency proxy for proxy_fcgi:');
  assert.deepEqual(root.run('ls /etc/apache2/mods-enabled | grep --color=never proxy'), ['proxy.load', 'proxy_fcgi.load']);
});

test('SetHandler "proxy:unix:…|fcgi://" in a <FilesMatch>: those files go to the FastCGI server, the rest is served', () => {
  const { root, client } = lab();
  writeConf(root);
  root.run('a2enconf app && systemctl reload apache2');
  assert.deepEqual(client.run('curl -s http://10.0.0.2/a.app'), ['source'], 'without proxy_fcgi the <IfModule> is skipped: the source');
  root.run('a2enmod proxy_fcgi && systemctl restart apache2');
  assert.deepEqual(client.run('curl -s "http://10.0.0.2/a.app?x=1"'), ['GET /var/www/html/a.app /a.app q=x=1 body=']);
  assert.match(client.run('curl -s -d "n=2" http://10.0.0.2/a.app').join(''), /^POST .* body=n=2$/);
  assert.match(client.run('curl -s http://10.0.0.2/').join(''), /\/var\/www\/html\/index\.cgi \/index\.cgi/, 'DirectoryIndex index.cgi goes too');
  assert.match(client.run('curl -si http://10.0.0.2/a.app').join('\n'), /x-powered-by: test/i);
  assert.match(client.run('curl -si http://10.0.0.2/go.app').join('\n'), /302 Found[\s\S]*location: \/other/i);
  assert.equal(seen.at(-1)?.params['REMOTE_ADDR'], '10.0.0.10');
});

test('a FastCGI 404 and its stderr in error.log; nothing listening is a 503 with AH01079', () => {
  const { root, client } = lab();
  writeConf(root);
  root.run('a2enconf app && a2enmod proxy_fcgi && systemctl restart apache2 && echo "source" > /var/www/html/missing.app');
  assert.match(client.run('curl -si http://10.0.0.2/missing.app').join('\n'), /404 Not Found[\s\S]*File not found\./);
  assert.match(root.run('tail -1 /var/log/apache2/error.log')[0] ?? '', /\[proxy_fcgi:error\].*AH01071: Got error 'Primary script unknown'/);
  listening = false;
  try {
    assert.match(client.run('curl -si http://10.0.0.2/a.app').join('\n'), /503 Service Unavailable/);
    const log = root.run('tail -2 /var/log/apache2/error.log').join('\n');
    assert.match(log, /\[proxy:error\].*AH02454: FCGI: attempt to connect to Unix domain socket \/run\/app\/app\.sock/);
    assert.match(log, /\[proxy_fcgi:error\].*AH01079: failed to make connection to backend: httpd-UDS:0/);
  } finally {
    listening = true;
  }
});

test('ProxyPassMatch to fcgi://127.0.0.1:9000; without proxy_fcgi it is a 500 with AH01144', () => {
  const { root, client } = lab();
  root.run(`cat > /etc/apache2/conf-enabled/pass.conf <<'EOF'\nProxyPassMatch "^/(.*\\.app)$" "fcgi://127.0.0.1:9000/var/www/html/$1"\nEOF`);
  root.run('a2enmod proxy && systemctl restart apache2');
  assert.match(client.run('curl -si http://10.0.0.2/a.app').join('\n'), /500 Internal Server Error/);
  assert.match(root.run('tail -1 /var/log/apache2/error.log')[0] ?? '', /AH01144: No protocol handler was valid for the URL fcgi:\/\/127\.0\.0\.1:9000\/var\/www\/html\/a\.app/);
  root.run('a2enmod proxy_fcgi && systemctl restart apache2');
  assert.deepEqual(client.run('curl -s http://10.0.0.2/a.app'), ['GET /var/www/html/a.app /a.app q= body=']);
  assert.equal(seen.at(-1)?.address, '127.0.0.1:9000');
});

test('a package of an extension: its scripts lay out files, its unit starts with its own lines or fails', () => {
  const { srv, root } = lab();
  let broken = false;
  registerPackageScript('smbclient', (fs, _host, on) => {
    if (on) { fs.mkdir('/etc/test-app', undefined, true, 0o755); fs.writeFile('/etc/test-app/pool.conf', 'listen = x\n'); }
  });
  registerPkgUnit({
    name: 'test-app', pkg: 'smbclient', process: 'test-app', description: 'A test FastCGI server', pid: 4321, oneshot: false, startOnInstall: true, pcOnly: false,
    startLines: () => ['NOTICE: ready to handle connections'], startError: () => (broken ? 'ERROR: bad pool' : null),
  });
  assert.equal(setAptInstalled(srv, 'smbclient', true), true);
  assert.deepEqual(root.run('cat /etc/test-app/pool.conf'), ['listen = x']);
  assert.deepEqual(root.run('systemctl is-active test-app'), ['active']);
  assert.match(root.run('journalctl -u test-app --no-pager').join('\n'), /test-app\[4321\]: NOTICE: ready to handle connections/);
  broken = true;
  assert.match(root.run('systemctl restart test-app').join('\n'), /Job for test-app\.service failed/);
  assert.match(root.run('journalctl -u test-app --no-pager').join('\n'), /ERROR: bad pool/);
});

test('chown and id know the system accounts of /etc/passwd (www-data, nobody), as web folders need', () => {
  const { root } = lab();
  root.run('mkdir /var/www/datos && chown www-data:www-data /var/www/datos && touch /var/www/n.txt && chown nobody /var/www/n.txt');
  assert.deepEqual(root.run('stat -c "%U %G" /var/www/datos /var/www/n.txt'), ['www-data www-data', 'nobody root']);
  assert.deepEqual(root.run('id www-data'), ['uid=33(www-data) gid=33(www-data) groups=33(www-data)']);
  assert.match(root.run('chown nadie /var/www/datos').join(''), /invalid user: 'nadie'/);
});
