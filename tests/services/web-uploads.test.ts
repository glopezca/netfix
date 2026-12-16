/** Web files uploaded to a server (HTML, CSS, JS, images), served with their type, and Apache's own log files. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Topology } from '../../src/net/topology.ts';
import type { Server } from '../../src/devices/server.ts';
import type { Pc } from '../../src/devices/pc.ts';
import { createShell } from '../../src/shells/factory.ts';
import { parseIp } from '../../src/core/ip.ts';
import { BrowserEngine } from '../../src/clients/browser.ts';
import { imageDataUrl, isBinaryType, mimeOf } from '../../src/web/mime.ts';
import { byteLength } from '../../src/web/http.ts';
import { checkPixels, checkUpload, uploadContent } from '../../src/services/web-upload.ts';

/** A 1×1 PNG, as its bytes. */
const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));

function lab(): { srv: Server; pc: Pc } {
  const t = new Topology();
  const srv = t.add('server', 0, 0).device as Server;
  const pc = t.add('pc', 0, 0).device as Pc;
  t.connect({ device: srv.id, port: 'FastEthernet0' }, { device: pc.id, port: 'FastEthernet0' });
  srv.setStatic({ ip: parseIp('10.0.0.2')!, prefix: 24 });
  pc.setStatic({ ip: parseIp('10.0.0.10')!, prefix: 24 });
  t.settle();
  return { srv, pc };
}

test('mime: web types by extension; raster images are bytes, SVG is text', () => {
  assert.equal(mimeOf('a/LOGO.PNG'), 'image/png');
  assert.equal(mimeOf('foto.jpeg'), 'image/jpeg');
  assert.equal(mimeOf('app.js'), 'text/javascript');
  assert.equal(mimeOf('x.unknown'), 'text/plain; charset=UTF-8');
  assert.ok(isBinaryType('image/webp') && !isBinaryType('image/svg+xml') && !isBinaryType('text/html'));
  assert.equal(byteLength('\xff\xfe', 'image/png'), 2, 'a byte string counts its characters');
  assert.equal(byteLength('ñ', 'text/html'), 2, 'text counts UTF-8');
  assert.equal(imageDataUrl('<svg/>', 'image/svg+xml'), 'data:image/svg+xml;charset=utf-8,%3Csvg%2F%3E');
  assert.equal(imageDataUrl('x', 'text/html'), null);
  assert.equal(imageDataUrl('€', 'image/png'), null, 'not bytes: never an image');
  assert.equal(imageDataUrl('x'.repeat(600 * 1024), 'image/png'), null, 'too large to draw');
});

test('upload: known web types only, small files, pictures of web size; images kept byte for byte', () => {
  assert.equal(checkUpload('index.html', 1000), null);
  assert.match(checkUpload('virus.exe', 10) ?? '', /virus\.exe/);
  assert.match(checkUpload('big.png', 300 * 1024) ?? '', /256 KiB/);
  assert.equal(checkPixels('a.png', { width: 1920, height: 1080 }), null);
  assert.match(checkPixels('a.png', { width: 4000, height: 3000 }) ?? '', /4000×3000/);
  assert.match(checkPixels('roto.png', undefined) ?? '', /roto\.png/);
  const png = uploadContent('logo.png', PNG);
  assert.equal(png.length, PNG.length);
  assert.deepEqual(Uint8Array.from(png, (c) => c.charCodeAt(0)), PNG);
  assert.equal(uploadContent('a.html', new TextEncoder().encode('<p>ñ</p>')), '<p>ñ</p>');
});

test('an uploaded image is served as image/png with its byte length, logged, and the browser gets it as a picture', () => {
  const { srv, pc } = lab();
  srv.setServices({ ...srv.services, http: { ...srv.services.http, files: [...srv.services.http.files, { name: 'logo.png', content: uploadContent('logo.png', PNG) }] } });
  const r = new BrowserEngine(pc).open('http://10.0.0.2/logo.png');
  assert.equal(r.kind, 'page');
  if (r.kind !== 'page') return;
  assert.equal(r.response.contentType, 'image/png');
  assert.match(imageDataUrl(r.response.body, r.response.contentType) ?? '', /^data:image\/png;base64,iVBORw0KGgo/);
  const root = createShell(srv, 'linux', 'root');
  assert.match(root.run('tail -1 /var/log/apache2/access.log').join(''), new RegExp(`"GET /logo.png HTTP/1.1" 200 ${PNG.length} `));
  assert.deepEqual(createShell(pc, 'linux').run('curl -sI http://10.0.0.2/logo.png').filter((l) => /^Content-(Length|Type)/.test(l)), [`Content-Length: ${PNG.length}`, 'Content-Type: image/png']);
});

test('Apache\'s log files: the main ErrorLog and the CustomLogs of the running configuration, a vhost\'s own too', () => {
  const { srv } = lab();
  assert.deepEqual(srv.web.logFiles(), [
    { directive: 'ErrorLog', file: '/var/log/apache2/error.log' },
    { directive: 'CustomLog', file: '/var/log/apache2/other_vhosts_access.log' },
    { directive: 'CustomLog', file: '/var/log/apache2/access.log' },
  ]);
  const root = createShell(srv, 'linux', 'root');
  root.run(`cat > /etc/apache2/sites-available/tienda.conf <<'EOF'\n<VirtualHost *:80>\n  ServerName tienda.lab\n  DocumentRoot /var/www/html\n  ErrorLog \${APACHE_LOG_DIR}/tienda-error.log\n  CustomLog "|/usr/bin/rotatelogs x" common\n</VirtualHost>\nEOF`);
  root.run('a2ensite tienda && systemctl reload apache2');
  assert.ok(srv.web.logFiles().some((f) => f.file === '/var/log/apache2/tienda-error.log' && f.directive === 'ErrorLog'));
  assert.ok(!srv.web.logFiles().some((f) => f.file.startsWith('|')), 'a piped log is not a file');
});
