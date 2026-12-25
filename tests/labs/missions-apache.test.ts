/**
 * The Apache chapter (0.135.0): each mission solved the way a student does it, with the commands of the hints, scores
 * full marks; each lab starts where the one before ends (its rubric still passes); the classic traps show up on the way
 * (the default site answering the IP address, the white 403, the closed home folder).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { missionStart, missionRubric } from '../../src/labs/mission-build.ts';
import { missionById } from '../../src/labs/missions.ts';
import { evaluate } from '../../src/classroom/evaluate.ts';
import { createShell } from '../../src/shells/factory.ts';
import { zonesFromLegacy } from '../../src/services/dns-zones.ts';
import { PIT_LAB_IDS } from '../../src/net/labs-pit.ts';
import type { Topology } from '../../src/net/topology.ts';
import type { Server } from '../../src/devices/server.ts';
import type { Host } from '../../src/devices/host.ts';

function admin(t: Topology, script: string): string[] {
  const s = createShell(t.byLabel('SRV') as Server, 'linux', 'root');
  s.run('set +H; export SYSTEMD_COLORS=0');
  return s.run(script);
}

const client = (t: Topology, label = 'PC1') => createShell(t.byLabel(label) as Host, 'linux');

function failing(id: string, t: Topology): string[] {
  const r = evaluate(t.toJSON(), missionRubric(missionById(id)!, 'es-ES'));
  return r.items.filter((i) => !i.passed).map((i) => `${i.id}: ${i.detail}`);
}

const conf = (path: string, text: string): string => `cat > ${path} <<'E'\n${text}\nE`;

test('apache-sitio: the default page first, then pit.conf, www as an alias and 000-default off', () => {
  const t = missionStart('apache-sitio');
  const pc = client(t);
  assert.match(pc.run('curl -s http://pit.dwf/').join('\n'), /Apache2 Ubuntu/);
  admin(t, `cp -r /home/admin/web-pit/sitio /var/www/pit
${conf('/etc/apache2/sites-available/pit.conf', '<VirtualHost *:80>\n    ServerName pit.dwf\n    DocumentRoot /var/www/pit\n</VirtualHost>')}
a2ensite pit; systemctl reload apache2`);
  assert.match(pc.run('curl -s http://pit.dwf/').join('\n'), /Compañía Minera Hondaroca/);
  assert.match(pc.run('curl -s http://192.168.70.10/').join('\n'), /Apache2 Ubuntu/, 'the default site is still first for the IP address');
  assert.deepEqual(failing('apache-sitio', t).map((f) => f.split(':')[0]), ['www', 'default']);
  admin(t, "sed -i 's/ServerName pit.dwf/ServerName pit.dwf\\n    ServerAlias www.pit.dwf/' /etc/apache2/sites-available/pit.conf; a2dissite 000-default; apache2ctl configtest 2>&1; systemctl reload apache2");
  assert.deepEqual(failing('apache-sitio', t), []);
});

test('apache-errores: reservas.txt is a white 403 until the Alias, the CSS and ErrorDocument are in place', () => {
  const t = missionStart('apache-errores');
  const pc = client(t);
  assert.deepEqual(pc.run('curl -s -o /dev/null -w "%{http_code}" http://pit.dwf/reservas.txt'), ['403']);
  assert.match(pc.run('curl -s http://pit.dwf/no-existe.html').join('\n'), /Not Found/);
  admin(t, `cp -r /home/admin/web-pit/error /var/www/error && cp /var/www/pit/css/pit.css /var/www/error/pit.css
${conf('/etc/apache2/conf-available/errores-pit.conf', 'Alias /error /var/www/error\n<Directory /var/www/error>\n    Require all granted\n</Directory>\nErrorDocument 404 /error/404.html\nErrorDocument 403 /error/403.html')}
a2enconf errores-pit; systemctl reload apache2`);
  assert.deepEqual(failing('apache-errores', t), []);
  assert.match(pc.run('curl -s http://pit.dwf/reservas.txt').join('\n'), /Paso cerrado \(403\)/);
});

test('apache-admin: Listen 8080, its VirtualHost, htpasswd; 401 without the password or with a wrong one', () => {
  const t = missionStart('apache-admin');
  const pc = client(t);
  assert.match(pc.run('curl -s http://pit.dwf:8080/; echo $?').join('\n'), /^7$/m, 'nothing on 8080 yet');
  admin(t, `cp -r /home/admin/web-pit/admin /var/www/admin
echo 'Listen 8080' >> /etc/apache2/ports.conf
${conf('/etc/apache2/sites-available/admin-pit.conf', '<VirtualHost *:8080>\n    ServerName pit.dwf\n    DocumentRoot /var/www/admin\n    <Directory /var/www/admin>\n        AuthType Basic\n        AuthName "Administracion de la mina"\n        AuthUserFile /etc/apache2/.htpasswd-pit\n        Require valid-user\n    </Directory>\n</VirtualHost>')}
htpasswd -cb /etc/apache2/.htpasswd-pit balin pico-y-pala; a2ensite admin-pit; systemctl reload apache2`);
  assert.deepEqual(failing('apache-admin', t), []);
  assert.deepEqual(pc.run('curl -s -o /dev/null -w "%{http_code}" -u balin:mala http://pit.dwf:8080/'), ['401']);
  assert.match(pc.run('curl -s -u balin:pico-y-pala http://pit.dwf:8080/').join('\n'), /Libro de cuentas/);
});

test('apache-wiki: the site alone is not enough until the name is in the DNS; its own access log', () => {
  const t = missionStart('apache-wiki');
  admin(t, `cp -r /home/admin/web-pit/wiki /var/www/wiki
${conf('/etc/apache2/sites-available/wiki-pit.conf', '<VirtualHost *:80>\n    ServerName wiki.pit.dwf\n    DocumentRoot /var/www/wiki\n    ErrorLog ${APACHE_LOG_DIR}/wiki-error.log\n    CustomLog ${APACHE_LOG_DIR}/wiki-access.log combined\n</VirtualHost>')}
a2ensite wiki-pit; systemctl reload apache2`);
  const pc = client(t);
  assert.match(pc.run('curl -s http://wiki.pit.dwf/; echo $?').join('\n'), /^6$/m, 'Could not resolve host');
  const srv = t.byLabel('SRV') as Server;
  srv.setServices({ ...srv.services, dns: { ...srv.services.dns, zones: zonesFromLegacy('pit.dwf', [
    { name: '@', type: 'A', value: '192.168.70.10', ttl: 3600 }, { name: 'ns', type: 'A', value: '192.168.70.10', ttl: 3600 }, { name: 'www', type: 'CNAME', value: 'pit.dwf.', ttl: 3600 },
    { name: 'wiki', type: 'A', value: '192.168.70.10', ttl: 3600 },
  ]) } });
  t.settle();
  assert.match(pc.run('curl -s http://wiki.pit.dwf/').join('\n'), /Wiki de la mina/);
  assert.deepEqual(failing('apache-wiki', t), []);
});

test('apache-userdir: the mine’s 403 page while /home/thorin is 750; 711 lets Apache through and keeps it unlistable', () => {
  const t = missionStart('apache-userdir');
  admin(t, 'a2enmod userdir; systemctl restart apache2; sudo -u thorin mkdir /home/thorin/public_html; sudo -u thorin cp /home/thorin/biografia.html /home/thorin/public_html/index.html');
  const pc = client(t);
  assert.match(pc.run('curl -s -w "%{http_code}" http://pit.dwf/~thorin/').join('\n'), /Paso cerrado[\s\S]*403$/);
  assert.deepEqual(failing('apache-userdir', t).map((f) => f.split(':')[0]), ['public']);
  admin(t, 'chmod 711 /home/thorin');
  assert.deepEqual(failing('apache-userdir', t), []);
  assert.match(admin(t, 'ls -l /home/thorin/public_html/index.html').join(''), /thorin thorin/);
});

test('each lab of the chapter starts where the one before ends: the previous rubric still passes', () => {
  for (let k = 1; k < PIT_LAB_IDS.length; k += 1) {
    const t = missionStart(PIT_LAB_IDS[k]!);
    assert.deepEqual(failing(PIT_LAB_IDS[k - 1]!, t), [], `${PIT_LAB_IDS[k]} keeps ${PIT_LAB_IDS[k - 1]}`);
  }
});

test('review H1: the http check sends Basic credentials (user, password); a wrong password fails apache-admin', async () => {
  const { parseChecklist } = await import('../../src/classroom/checklist.ts');
  const check = { type: 'http', from: 'PC1', url: 'http://pit.dwf:8080/', user: 'balin', password: 'pico-y-pala', contains: 'Libro de cuentas' } as const;
  assert.doesNotThrow(() => parseChecklist([{ id: 'a', weight: 1, check }]));
  assert.throws(() => parseChecklist([{ id: 'a', weight: 1, check: { ...check, user: 'ba:lin' } }]), /user/);
  const t = missionStart('apache-admin');
  admin(t, `cp -r /home/admin/web-pit/admin /var/www/admin
echo 'Listen 8080' >> /etc/apache2/ports.conf
${conf('/etc/apache2/sites-available/admin-pit.conf', '<VirtualHost *:8080>\n    DocumentRoot /var/www/admin\n    <Directory /var/www/admin>\n        AuthType Basic\n        AuthName "Mina"\n        AuthUserFile /etc/apache2/.htpasswd-pit\n        Require valid-user\n    </Directory>\n</VirtualHost>')}
htpasswd -cb /etc/apache2/.htpasswd-pit balin otra-clave; a2ensite admin-pit; systemctl reload apache2`);
  client(t).run('curl -s -u balin:mala http://pit.dwf:8080/');
  assert.deepEqual(failing('apache-admin', t).map((f) => f.split(':')[0]), ['login']);
  admin(t, 'htpasswd -b /etc/apache2/.htpasswd-pit balin pico-y-pala');
  assert.deepEqual(failing('apache-admin', t), []);
});
