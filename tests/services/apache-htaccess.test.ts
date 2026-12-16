/** Apache2: .htaccess with AllowOverride, Basic authentication with htpasswd, ErrorLog, CustomLog, ErrorDocument and mod_userdir. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Topology } from '../../src/net/topology.ts';
import type { Server } from '../../src/devices/server.ts';
import type { Pc } from '../../src/devices/pc.ts';
import { createShell } from '../../src/shells/factory.ts';
import type { ShellSession } from '../../src/shells/base.ts';
import { parseIp } from '../../src/core/ip.ts';
import { apr1, hashFor, verifyHash } from '../../src/services/apache/htpasswd-hash.ts';

function lab(): { root: ShellSession; client: ShellSession } {
  const t = new Topology();
  const srv = t.add('server', 0, 0).device as Server;
  const pc = t.add('pc', 0, 0).device as Pc;
  t.connect({ device: srv.id, port: 'FastEthernet0' }, { device: pc.id, port: 'FastEthernet0' });
  srv.setStatic({ ip: parseIp('10.0.0.2')!, prefix: 24 });
  pc.setStatic({ ip: parseIp('10.0.0.10')!, prefix: 24 });
  t.settle();
  return { root: createShell(srv, 'linux', 'root'), client: createShell(pc, 'linux') };
}

const code = (s: ShellSession, args: string): string => s.run(`curl -s -o /dev/null -w "%{http_code}" ${args}`).join('');
const dir = (override: string): string => `Alias /privado /srv/privado
<Directory /srv/privado>
    AllowOverride ${override}
    Require all granted
</Directory>`;

function withPrivate(root: ShellSession, htaccess: string, conf = dir('AuthConfig')): void {
  root.run('mkdir -p /srv/privado && echo secreto > /srv/privado/index.html');
  root.run(`cat > /etc/apache2/conf-available/privado.conf <<'EOF'\n${conf}\nEOF`);
  root.run(`cat > /srv/privado/.htaccess <<'EOF'\n${htaccess}\nEOF`);
  root.run('a2enconf privado && systemctl reload apache2');
}

test('htpasswd hashes: $apr1$ as openssl, {SHA}, and plain text never verifies', () => {
  assert.equal(apr1('secreto 123', 'saltsalt'), '$apr1$saltsalt$5wtnHWTdSrWJWSeRS8CHR/');
  for (const kind of ['md5', 'sha', 'bcrypt', 'sha256', 'sha512'] as const) {
    const h = hashFor(kind, 'abc');
    assert.ok(verifyHash(h, 'abc'), kind);
    assert.ok(!verifyHash(h, 'abd'), kind);
  }
  assert.equal(hashFor('sha', 'abc'), '{SHA}qZk+NkcGgWq6PiVxeFDCbJzQ2J0=');
  assert.equal(hashFor('bcrypt', 'abc').length, 60);
  assert.ok(!verifyHash('abc', 'abc'));
});

test('htpasswd: create, add, update, verify and delete, with Apache messages and exit codes', () => {
  const { root } = lab();
  assert.deepEqual(root.run('htpasswd -b /etc/apache2/.htpasswd ana x; echo $?'), ["htpasswd: cannot modify file /etc/apache2/.htpasswd; use '-c' to create it", '1']);
  assert.deepEqual(root.run('htpasswd -cb /etc/apache2/.htpasswd ana uno'), ['Adding password for user ana']);
  assert.deepEqual(root.run('htpasswd -b /etc/apache2/.htpasswd luis dos'), ['Adding password for user luis']);
  assert.deepEqual(root.run('htpasswd -b /etc/apache2/.htpasswd ana tres'), ['Updating password for user ana']);
  assert.match(root.run('cat /etc/apache2/.htpasswd').join('\n'), /^ana:\$apr1\$.{8}\$.{22}\nluis:\$apr1\$/);
  assert.deepEqual(root.run('htpasswd -vb /etc/apache2/.htpasswd ana tres; echo $?'), ['Password for user ana correct.', '0']);
  assert.deepEqual(root.run('htpasswd -vb /etc/apache2/.htpasswd ana uno; echo $?'), ['password verification failed', '3']);
  assert.deepEqual(root.run('htpasswd -D /etc/apache2/.htpasswd luis'), ['Deleting password for user luis']);
  assert.deepEqual(root.run('htpasswd -vb /etc/apache2/.htpasswd luis dos; echo $?'), ['User luis not found', '6']);
  assert.match(root.run('htpasswd -nbB eva clave').join('\n'), /^eva:\$2y\$05\$.{53}\n$/);
  assert.equal(root.run('htpasswd -cD f u; echo $?').at(-1), '2');
  assert.match(root.run('htpasswd 2>&1 | head -1').join(''), /^Usage:/);
});

test('AllowOverride None ignores .htaccess; AuthConfig asks for a password', () => {
  const { root, client } = lab();
  root.run('htpasswd -cb /etc/apache2/.htpasswd ana clave');
  const ht = 'AuthType Basic\nAuthName "Zona privada"\nAuthUserFile /etc/apache2/.htpasswd\nRequire valid-user';
  withPrivate(root, ht, dir('None'));
  assert.equal(code(client, 'http://10.0.0.2/privado/'), '200', 'AllowOverride None: not read');
  withPrivate(root, ht);
  assert.equal(code(client, 'http://10.0.0.2/privado/'), '401');
  assert.match(client.run('curl -sI http://10.0.0.2/privado/').join('\n'), /WWW-Authenticate: Basic realm="Zona privada"/i);
  assert.deepEqual(client.run('curl -s -u ana:clave http://10.0.0.2/privado/'), ['secreto']);
  assert.equal(code(client, '-u ana:mala http://10.0.0.2/privado/'), '401');
  assert.equal(code(client, '-u pepe:x http://10.0.0.2/privado/'), '401');
  assert.equal(code(client, 'http://10.0.0.2/privado/.htaccess'), '403', 'FilesMatch ^\\.ht');
  const log = root.run('cat /var/log/apache2/error.log').join('\n');
  assert.match(log, /\[auth_basic:error\] \[pid \d+:tid \d+\] \[client 10\.0\.0\.10:\d+\] AH01617: user ana: authentication failure for "\/privado\/": Password Mismatch/);
  assert.match(log, /AH01618: user pepe not found: \/privado\//);
  assert.match(log, /^\[\w{3} \w{3} \d\d \d\d:\d\d:\d\d\.\d{6} \d{4}\]/m);
  client.run('curl -s -o /dev/null "http://10.0.0.2/privado/%0A[core:alert]%20falsa" -u ana:mala');
  assert.match(root.run('tail -1 /var/log/apache2/error.log').join(''), /\\x0a\[core:alert\] falsa/, 'control characters are escaped');
});

test('a directive of a class AllowOverride does not grant is a 500, logged as core:alert', () => {
  const { root, client } = lab();
  withPrivate(root, 'Options +Indexes');
  assert.equal(code(client, 'http://10.0.0.2/privado/'), '500');
  assert.match(client.run('curl -s http://10.0.0.2/privado/').join(''), /Internal Server Error.*webmaster@localhost/s);
  assert.match(root.run('tail -1 /var/log/apache2/error.log').join(''), /\[core:alert\] .* \/srv\/privado\/\.htaccess: Options not allowed here$/);
  withPrivate(root, 'Requiere all denied');
  assert.equal(code(client, 'http://10.0.0.2/privado/'), '500');
  assert.match(root.run('tail -1 /var/log/apache2/error.log').join(''), /Invalid command 'Requiere', perhaps misspelled/);
});

test('Require all denied, and ErrorDocument as a local page, text or another URL', () => {
  const { root, client } = lab();
  root.run('echo "<h1>No existe</h1>" > /var/www/html/404.html');
  withPrivate(root, 'Require all denied\nErrorDocument 403 "Prohibido"', dir('All'));
  assert.deepEqual(client.run('curl -s http://10.0.0.2/privado/'), ['Prohibido']);
  assert.match(root.run('tail -1 /var/log/apache2/error.log').join(''), /\[authz_core:error\] .* AH01630: client denied by server configuration: \/srv\/privado/);
  root.run(`echo 'ErrorDocument 404 /404.html' > /srv/privado/.htaccess`);
  assert.deepEqual(client.run('curl -s http://10.0.0.2/privado/nada'), ['<h1>No existe</h1>']);
  assert.equal(code(client, 'http://10.0.0.2/privado/nada'), '404');
  root.run(`echo 'ErrorDocument 404 http://10.0.0.2/' > /srv/privado/.htaccess`);
  assert.equal(code(client, 'http://10.0.0.2/privado/nada'), '302');
  root.run(`printf 'ErrorDocument 404 /privado/.htpasswd\\n' > /srv/privado/.htaccess && echo 'ana:hash' > /srv/privado/.htpasswd`);
  assert.doesNotMatch(client.run('curl -s http://10.0.0.2/privado/nada').join(''), /ana:hash/, 'the ErrorDocument goes through the access rules');
});

test('ErrorLog of a virtual host, and LogLevel info adds AH00128', () => {
  const { root, client } = lab();
  root.run(`sed -i 's#ErrorLog .*#ErrorLog /var/log/apache2/sitio.log#' /etc/apache2/sites-available/000-default.conf && sed -i 's/^LogLevel warn/LogLevel info/' /etc/apache2/apache2.conf && systemctl reload apache2`);
  client.run('curl -s http://10.0.0.2/nada');
  assert.match(root.run('cat /var/log/apache2/sitio.log').join(''), /\[core:info\] .* AH00128: File does not exist: \/var\/www\/html\/nada/);
});

test('mod_userdir: /~user serves public_html once enabled and the home can be crossed; root is disabled', () => {
  const { root, client } = lab();
  assert.equal(code(client, 'http://10.0.0.2/~admin/'), '404', 'mod_userdir is not enabled by default');
  root.run('a2enmod userdir && systemctl restart apache2 && chmod 711 /home/admin');
  assert.equal(code(client, 'http://10.0.0.2/~admin/'), '404', 'no public_html yet');
  assert.deepEqual(root.run('su - admin -c "pwd; mkdir public_html && echo \\"web de admin\\" > public_html/index.html"; chmod 750 /home/admin'), ['/home/admin'], 'su - starts in the home');
  assert.equal(code(client, 'http://10.0.0.2/~admin/'), '403', 'home 750: www-data cannot cross it');
  root.run('chmod 711 /home/admin');
  assert.deepEqual(client.run('curl -s http://10.0.0.2/~admin/'), ['web de admin']);
  assert.equal(code(client, 'http://10.0.0.2/~root/'), '404', 'UserDir disabled root');
});

test('CustomLog: the default site logs every request in combined format; a vhost may have its own log and format', () => {
  const { root, client } = lab();
  client.run('curl -s http://10.0.0.2/ >/dev/null; curl -s -A "Mozilla/5.0" -e http://a.lab/ "http://10.0.0.2/nada?x=1" >/dev/null');
  const lines = root.run('cat /var/log/apache2/access.log');
  assert.equal(lines.length, 2);
  assert.match(lines[0] ?? '', /^10\.0\.0\.10 - - \[\d\d\/\w{3}\/\d{4}:\d\d:\d\d:\d\d [+-]\d{4}\] "GET \/ HTTP\/1\.1" 200 \d+ "-" "curl\/[^"]+"$/);
  assert.match(lines[1] ?? '', /"GET \/nada\?x=1 HTTP\/1\.1" 404 \d+ "http:\/\/a\.lab\/" "Mozilla\/5\.0"$/);
  root.run('htpasswd -cb /etc/apache2/.htpasswd ana clave');
  withPrivate(root, 'AuthType Basic\nAuthName x\nAuthUserFile /etc/apache2/.htpasswd\nRequire valid-user', `${dir('AuthConfig')}\nLogFormat "%u %>s %U" mio\nCustomLog \${APACHE_LOG_DIR}/mio.log mio`);
  client.run('curl -s -u ana:mala http://10.0.0.2/privado/ >/dev/null; curl -s -u ana:clave http://10.0.0.2/privado/ >/dev/null');
  assert.deepEqual(root.run('ls /var/log/apache2/mio.log 2>/dev/null'), [], 'the main server\'s CustomLog is not used by a vhost with its own');
  root.run(`sed -i 's#CustomLog .*#CustomLog /var/log/apache2/sitio.log "%h %u %>s \\\\"%r\\\\""#' /etc/apache2/sites-available/000-default.conf && systemctl reload apache2`);
  client.run('curl -s -u ana:clave http://10.0.0.2/privado/ >/dev/null; curl -s "http://10.0.0.2/a%22b" >/dev/null');
  assert.deepEqual(root.run('cat /var/log/apache2/sitio.log'), ['10.0.0.10 ana 200 "GET /privado/ HTTP/1.1"', '10.0.0.10 - 404 "GET /a%22b HTTP/1.1"']);
});
