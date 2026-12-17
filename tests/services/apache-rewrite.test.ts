/** Apache2: mod_rewrite (server, virtual host, .htaccess), RedirectMatch/AliasMatch, Redirect gone, <Files>, <DirectoryMatch>, Require ip, IP-based vhosts. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Topology } from '../../src/net/topology.ts';
import type { Server } from '../../src/devices/server.ts';
import type { Pc } from '../../src/devices/pc.ts';
import { createShell } from '../../src/shells/factory.ts';
import type { ShellSession } from '../../src/shells/base.ts';
import { parseIp } from '../../src/core/ip.ts';
import { words } from '../../src/services/apache/conf.ts';
import { ipMatches } from '../../src/services/apache/authz.ts';

function lab(): { root: ShellSession; client: ShellSession } {
  const t = new Topology();
  const srv = t.add('server', 0, 0).device as Server;
  const pc = t.add('pc', 0, 0).device as Pc;
  t.connect({ device: srv.id, port: 'FastEthernet0' }, { device: pc.id, port: 'FastEthernet0' });
  srv.setStatic({ ip: parseIp('10.0.0.2')!, prefix: 24 });
  pc.setStatic({ ip: parseIp('10.0.0.10')!, prefix: 24 });
  t.settle();
  const root = createShell(srv, 'linux', 'root');
  root.run('set +H'); // no history expansion of «!-f» in the heredocs, as in an interactive bash
  return { root, client: createShell(pc, 'linux') };
}

const code = (s: ShellSession, url: string): string => s.run(`curl -s -o /dev/null -w "%{http_code} %{redirect_url}" "${url}"`).join('').trim();
const body = (s: ShellSession, url: string): string => s.run(`curl -s "${url}"`).join('\n');

/** /srv/app served at /app, with AllowOverride All, and its files. */
function app(root: ShellSession, conf = ''): void {
  root.run('mkdir -p /srv/app/css /srv/app/priv && echo inicio > /srv/app/index.html && echo estilo > /srv/app/css/a.css && echo secreto > /srv/app/priv/x.txt && echo copia > /srv/app/datos.bak');
  root.run(`cat > /etc/apache2/conf-available/app.conf <<'EOF'\nAlias /app /srv/app\n<Directory /srv/app>\n    AllowOverride All\n    Require all granted\n</Directory>\n${conf}\nEOF`);
  root.run('a2enconf app >/dev/null && systemctl reload apache2');
}

const htaccess = (root: ShellSession, text: string): void => { root.run(`cat > /srv/app/.htaccess <<'EOF'\n${text}\nEOF`); };

test('quoted arguments keep their backslashes (only \\" is an escape), as ap_getword_conf', () => {
  assert.deepEqual(words('FilesMatch "^\\.ht"'), ['FilesMatch', '^\\.ht']);
  assert.deepEqual(words('LogFormat "%h \\"%r\\"" x'), ['LogFormat', '%h "%r"', 'x']);
});

test('Require ip: full, partial, CIDR and netmask', () => {
  assert.ok(ipMatches('10.0.0.10', '10.0.0.10'));
  assert.ok(ipMatches('10.0.0', '10.0.0.10'));
  assert.ok(ipMatches('10.0.0.0/24', '10.0.0.10'));
  assert.ok(ipMatches('10.0.0.0/255.255.255.0', '10.0.0.10'));
  assert.ok(!ipMatches('192.168.1', '10.0.0.10'));
  assert.ok(!ipMatches('10.0.1.0/24', '10.0.0.10'));
});

test('IP-based virtual hosts win over *: for the address the request came to', () => {
  const { root, client } = lab();
  root.run('mkdir -p /srv/ip /srv/nombre && echo ip > /srv/ip/index.html && echo nombre > /srv/nombre/index.html');
  root.run(`cat > /etc/apache2/sites-available/v.conf <<'EOF'\n<VirtualHost 10.0.0.2:80>\n    ServerName por-ip\n    DocumentRoot /srv/ip\n    <Directory /srv/ip>\n        Require all granted\n    </Directory>\n</VirtualHost>\n<VirtualHost *:80>\n    ServerName por-nombre\n    DocumentRoot /srv/nombre\n    <Directory /srv/nombre>\n        Require all granted\n    </Directory>\n</VirtualHost>\nEOF`);
  root.run('a2dissite 000-default >/dev/null; a2ensite v >/dev/null && systemctl reload apache2');
  assert.equal(client.run('curl -s -H "Host: por-nombre" http://10.0.0.2/').join(''), 'ip');
});

test('Redirect keeps the query string; Redirect gone is 410; RedirectMatch and AliasMatch with $1; a 3xx needs a URL', () => {
  const { root, client } = lab();
  app(root, 'Redirect /viejo http://10.0.0.2/app\nRedirect gone /borrado\nRedirectMatch 301 "^/img/(.*)\\.gif$" "http://10.0.0.2/app/css/$1.css"\nAliasMatch "^/estilos/(.*)$" "/srv/app/css/$1"');
  assert.equal(code(client, 'http://10.0.0.2/viejo/x?a=1'), '302 http://10.0.0.2/app/x?a=1');
  assert.equal(code(client, 'http://10.0.0.2/borrado'), '410');
  assert.match(body(client, 'http://10.0.0.2/borrado'), /<h1>Gone<\/h1>/);
  assert.equal(code(client, 'http://10.0.0.2/img/a.gif'), '301 http://10.0.0.2/app/css/a.css');
  assert.equal(body(client, 'http://10.0.0.2/estilos/a.css'), 'estilo');
  root.run(`echo 'Redirect 301 /x' >> /etc/apache2/conf-available/app.conf`);
  assert.match(root.run('apache2ctl configtest 2>&1').join('\n'), /AH00526: Syntax error on line \d+ of \/etc\/apache2\/conf-enabled\/app\.conf:\nRedirect to non-URL/);
});

test('mod_rewrite in the server: only with a2enmod rewrite; internal rewrites, R=301, conditions, QSA, F and G', () => {
  const { root, client } = lab();
  root.run('mkdir -p /srv/app && echo nuevo > /srv/app/nuevo.html');
  // Rules of the main server do not reach a <VirtualHost> (000-default): they go in it.
  root.run(`cat > /etc/apache2/sites-available/rw.conf <<'EOF'\n<VirtualHost *:80>\nDocumentRoot /var/www/html\nAlias /app /srv/app\n<Directory /srv/app>\n    Require all granted\n</Directory>\nRewriteEngine On\nRewriteRule "^/viejo\\.html$" "/app/nuevo.html" [L]\nRewriteRule ^/mover/(.*)$ /app/$1 [R=301,L]\nRewriteCond %{HTTP_HOST} ^www\\. [NC]\nRewriteRule ^/(.*)$ http://10.0.0.2/$1 [R,L]\nRewriteRule ^/buscar$ /app/nuevo.html?q=1 [QSA,L]\nRewriteRule ^/prohibido - [F]\nRewriteRule ^/fuera - [G]\n</VirtualHost>\nEOF`);
  root.run('a2dissite 000-default >/dev/null; a2ensite rw >/dev/null');
  assert.match(root.run('apache2ctl configtest 2>&1').join('\n'), /Invalid command 'RewriteEngine', perhaps misspelled or defined by a module not included in the server configuration/);
  root.run('a2enmod rewrite >/dev/null && systemctl restart apache2');
  assert.equal(body(client, 'http://10.0.0.2/viejo.html'), 'nuevo');
  assert.equal(code(client, 'http://10.0.0.2/mover/nuevo.html?x=2'), '301 http://10.0.0.2/app/nuevo.html?x=2');
  assert.equal(client.run('curl -s -o /dev/null -w "%{http_code} %{redirect_url}" -H "Host: WWW.aula.lab" http://10.0.0.2/a').join(''), '302 http://10.0.0.2/a');
  assert.equal(body(client, 'http://10.0.0.2/buscar?r=2'), 'nuevo');
  assert.equal(code(client, 'http://10.0.0.2/prohibido'), '403');
  assert.equal(code(client, 'http://10.0.0.2/fuera'), '410');
  root.run(`sed -i 's|^</VirtualHost>|RewriteRule ^/(var/.*)$ /$1 [L]\\n</VirtualHost>|' /etc/apache2/sites-available/rw.conf && systemctl reload apache2`);
  assert.notEqual(body(client, 'http://10.0.0.2/var/www/html/../../../etc/passwd').split('\n')[0]?.startsWith('root:'), true, 'a file path from a rewrite cannot climb out with ..');
  root.run(`sed -i 's|^</VirtualHost>|RewriteRule ^/a /b [X]\\n</VirtualHost>|' /etc/apache2/sites-available/rw.conf`);
  assert.match(root.run('apache2ctl configtest 2>&1').join('\n'), /RewriteRule: unknown flag 'X'/);
});

test('.htaccess front controller: RewriteCond -f/-d, RewriteBase, a loop is a 500, FollowSymLinks off is a 403', () => {
  const { root, client } = lab();
  root.run('a2enmod rewrite >/dev/null');
  app(root);
  htaccess(root, 'RewriteEngine On\nRewriteCond %{REQUEST_FILENAME} !-f\nRewriteCond %{REQUEST_FILENAME} !-d\nRewriteRule ^(.*)$ index.html?ruta=$1 [L,QSA]');
  assert.equal(body(client, 'http://10.0.0.2/app/productos/7'), 'inicio');
  assert.equal(body(client, 'http://10.0.0.2/app/css/a.css'), 'estilo', 'a file that exists is served as is');
  htaccess(root, 'RewriteEngine On\nRewriteBase /app/\nRewriteRule ^antiguo$ css/a.css [L]');
  assert.equal(body(client, 'http://10.0.0.2/app/antiguo'), 'estilo');
  htaccess(root, 'RewriteEngine On\nRewriteRule ^(.*)$ x/$1');
  assert.equal(code(client, 'http://10.0.0.2/app/a'), '500');
  assert.match(root.run('tail -1 /var/log/apache2/error.log').join(''), /\[core:error\] .* AH00124: Request exceeded the limit of 10 internal redirects due to probable configuration error/);
  htaccess(root, 'Options -FollowSymLinks\nRewriteEngine On\nRewriteRule ^a$ index.html');
  assert.equal(code(client, 'http://10.0.0.2/app/a'), '403');
  assert.match(root.run('tail -1 /var/log/apache2/error.log').join(''), /\[rewrite:error\] .* AH00670: Options FollowSymLinks and SymLinksIfOwnerMatch are both off/);
  htaccess(root, 'RewriteEngine On\nRewriteRule ^a$ index.html L');
  assert.equal(code(client, 'http://10.0.0.2/app/a'), '500');
  assert.match(root.run('tail -1 /var/log/apache2/error.log').join(''), /\/srv\/app\/\.htaccess: RewriteRule: bad flag delimiters$/);
});

test('.htaccess <Files> and <FilesMatch> with Require; <DirectoryMatch> in the configuration; Require ip', () => {
  const { root, client } = lab();
  app(root, '<DirectoryMatch "^/srv/app/pri">\n    Require all denied\n</DirectoryMatch>');
  htaccess(root, '<Files "index.html">\n    Require ip 192.168.1\n</Files>\n<FilesMatch "\\.(bak|log)$">\n    Require all denied\n</FilesMatch>');
  assert.equal(code(client, 'http://10.0.0.2/app/index.html'), '403');
  assert.equal(code(client, 'http://10.0.0.2/app/datos.bak'), '403');
  assert.equal(code(client, 'http://10.0.0.2/app/css/a.css'), '200');
  assert.equal(code(client, 'http://10.0.0.2/app/priv/x.txt'), '403', '<DirectoryMatch> applies');
  htaccess(root, 'Require ip 10.0.0.0/24');
  assert.equal(code(client, 'http://10.0.0.2/app/index.html'), '200');
  htaccess(root, 'Require ip 10.0.1.0/24');
  assert.equal(code(client, 'http://10.0.0.2/app/index.html'), '403');
});

test('RewriteRule ^error-([0-9]{3})$: matches only per directory (no leading slash); in a VirtualHost it needs ^/', () => {
  const { root, client } = lab();
  root.run('a2enmod rewrite >/dev/null; mkdir -p /var/www/html/error && echo "<h1>Error 500 a medida</h1>" > /var/www/html/error/500.html');
  const site = (inside: string): void => {
    root.run(`cat > /etc/apache2/sites-available/000-default.conf <<'EOF'\n<VirtualHost *:80>\nDocumentRoot /var/www/html\nErrorDocument 500 /error/500.html\n${inside}\n</VirtualHost>\nEOF`);
    root.run('systemctl reload apache2');
  };
  // In the virtual host the rules see the URL path with its slash, /error-500: ^error- never matches
  site('RewriteEngine On\nRewriteRule ^error-([0-9]{3})$ /error/$1.html [R=302,L]');
  assert.equal(code(client, 'http://10.0.0.2/error-500'), '404');
  site('RewriteEngine On\nRewriteRule ^/error-([0-9]{3})$ /error/$1.html [R=302,L]');
  assert.equal(code(client, 'http://10.0.0.2/error-500'), '302 http://10.0.0.2/error/500.html');
  // Per directory (<Directory> or .htaccess) the directory's prefix is taken off: error-500, the rule as written works
  site('<Directory /var/www/html>\n    RewriteEngine On\n    RewriteRule ^error-([0-9]{3})$ /error/$1.html [R=302,L]\n</Directory>');
  assert.equal(code(client, 'http://10.0.0.2/error-500'), '302 http://10.0.0.2/error/500.html');
  assert.match(client.run('curl -sL http://10.0.0.2/error-500').join(''), /Error 500 a medida/);
  // .htaccess counts only where AllowOverride lets it (Ubuntu: None for /var/www)
  site('');
  root.run(`printf 'RewriteEngine On\\nRewriteRule ^error-([0-9]{3})$ /error/$1.html [R=302,L]\\n' > /var/www/html/.htaccess`);
  assert.equal(code(client, 'http://10.0.0.2/error-500'), '404', 'AllowOverride None: .htaccess ignored');
  site('<Directory /var/www/html>\n    AllowOverride All\n</Directory>');
  assert.equal(code(client, 'http://10.0.0.2/error-500'), '302 http://10.0.0.2/error/500.html');
});

test('rules in the main server (apache2.conf, conf-enabled) reach the virtual hosts only with RewriteOptions Inherit or InheritDown', () => {
  const { root, client } = lab();
  root.run('a2enmod rewrite >/dev/null; mkdir -p /var/www/html/error && echo "<h1>500 propio</h1>" > /var/www/html/error/500.html');
  const conf = (text: string): void => { root.run(`cat > /etc/apache2/conf-available/errores.conf <<'EOF'\n${text}\nEOF`); root.run('a2enconf errores >/dev/null; systemctl reload apache2'); };
  const vhost = (inside: string): void => {
    root.run(`cat > /etc/apache2/sites-available/000-default.conf <<'EOF'\n<VirtualHost *:80>\nDocumentRoot /var/www/html\n${inside}\n</VirtualHost>\nEOF`);
    root.run('systemctl reload apache2');
  };
  const RULE = 'RewriteEngine On\nRewriteRule ^/error-([0-9]{3})$ /error/$1.html [R=302,L]';
  conf(RULE);
  assert.equal(code(client, 'http://10.0.0.2/error-500'), '404', 'the request is 000-default\'s, which does not inherit them');
  vhost('RewriteOptions Inherit');
  assert.equal(code(client, 'http://10.0.0.2/error-500'), '302 http://10.0.0.2/error/500.html', 'Inherit in the virtual host (the engine comes with them)');
  assert.match(client.run('curl -sL http://10.0.0.2/error-500').join(''), /500 propio/);
  vhost('');
  conf(`RewriteOptions InheritDown\n${RULE}`);
  assert.equal(code(client, 'http://10.0.0.2/error-500'), '302 http://10.0.0.2/error/500.html', 'InheritDown in the server');
  vhost('RewriteOptions IgnoreInherit');
  assert.equal(code(client, 'http://10.0.0.2/error-500'), '404', 'IgnoreInherit refuses it');
  // the host's own rules first (Inherit), or the server's first (InheritBefore)
  vhost('RewriteEngine On\nRewriteRule ^/error-500$ /propia.html [R=302,L]');
  assert.equal(code(client, 'http://10.0.0.2/error-500'), '302 http://10.0.0.2/propia.html');
  conf(`RewriteOptions InheritDownBefore\n${RULE}`);
  assert.equal(code(client, 'http://10.0.0.2/error-500'), '302 http://10.0.0.2/error/500.html');
  conf('RewriteOptions Heredar');
  assert.match(root.run('apache2ctl configtest 2>&1').join('\n'), /RewriteOptions: unknown option 'Heredar'/);
});

test('a .htaccess below another merges with it as mod_rewrite: Inherit[Before] takes the parent\'s rules, the engine carries on', () => {
  const { root, client } = lab();
  root.run('a2enmod rewrite >/dev/null');
  app(root);
  root.run('mkdir -p /srv/app/sub && echo hoja > /srv/app/sub/hoja.html && echo padre > /srv/app/padre.html && echo hija > /srv/app/sub/hija.html');
  htaccess(root, 'RewriteEngine On\nRewriteRule ^viejo$ /app/padre.html [R=302,L]\nRewriteRule ^sub/antiguo$ /app/padre.html [R=302,L]');
  const sub = (text: string): void => { root.run(`cat > /srv/app/sub/.htaccess <<'EOF'\n${text}\nEOF`); };
  // no .htaccess below, or one without rewrite lines: the parent's rules, matched against the path below /app
  assert.equal(code(client, 'http://10.0.0.2/app/sub/antiguo'), '302 http://10.0.0.2/app/padre.html');
  sub('DirectoryIndex hoja.html');
  assert.equal(code(client, 'http://10.0.0.2/app/sub/antiguo'), '302 http://10.0.0.2/app/padre.html');
  // a rewrite line below replaces the parent's rules; RewriteEngine On carries on from the parent
  sub('RewriteRule ^nuevo$ /app/sub/hija.html [R=302,L]');
  assert.equal(code(client, 'http://10.0.0.2/app/sub/nuevo'), '302 http://10.0.0.2/app/sub/hija.html', 'the engine is the parent\'s');
  assert.equal(code(client, 'http://10.0.0.2/app/sub/antiguo'), '404', 'the parent\'s rules are gone');
  // Inherit: the parent's rules after the child's, matched against the path below the child (here: viejo)
  sub('RewriteOptions Inherit\nRewriteRule ^nuevo$ /app/sub/hija.html [R=302,L]');
  assert.equal(code(client, 'http://10.0.0.2/app/sub/viejo'), '302 http://10.0.0.2/app/padre.html', 'the parent\'s rule, seeing viejo');
  assert.equal(code(client, 'http://10.0.0.2/app/sub/antiguo'), '404', 'sub/antiguo is not what it sees');
  // InheritBefore: the parent's first
  sub('RewriteOptions Inherit\nRewriteRule ^viejo$ /app/sub/hija.html [R=302,L]');
  assert.equal(code(client, 'http://10.0.0.2/app/sub/viejo'), '302 http://10.0.0.2/app/sub/hija.html', 'Inherit: the child\'s first');
  sub('RewriteOptions InheritBefore\nRewriteRule ^viejo$ /app/sub/hija.html [R=302,L]');
  assert.equal(code(client, 'http://10.0.0.2/app/sub/viejo'), '302 http://10.0.0.2/app/padre.html', 'InheritBefore: the parent\'s first');
  // RewriteEngine Off below turns everything off, inherited rules too
  sub('RewriteEngine Off\nRewriteOptions Inherit');
  assert.equal(code(client, 'http://10.0.0.2/app/sub/viejo'), '404');
});
