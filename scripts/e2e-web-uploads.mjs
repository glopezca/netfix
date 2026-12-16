// End-to-end check (v0.115) of web files uploaded to a server and their images in a PC's browser: Servicios → HTTP →
// Subir archivos… takes HTML, CSS and pictures of web size (a picture too large or a file of an unknown type is refused,
// with why), shows an image instead of the editor; PC0's browser draws the page's <img> fetched from Apache and an image
// opened by its URL; Servicios → Registros with apache2 shows, under the journal, its ErrorLog and CustomLog files.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
let playwright;
try { playwright = require('playwright'); } catch { playwright = require(join(process.env.PLAYWRIGHT_PATH ?? '/home/claude/.npm-global/lib/node_modules', 'playwright')); }

const port = 8131;
const shots = process.env.SHOTS;
const server = spawn(process.execPath, [join(root, 'scripts/serve.mjs')], { env: { ...process.env, PORT: String(port) }, stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 600));
const browser = await playwright.chromium.launch();

try {
  const page = await browser.newPage({ viewport: { width: 1400, height: 950 }, locale: 'es-ES' });
  await page.addLocatorHandler(page.locator('dialog.confirm-dialog[open]'), (d) => d.locator('button.danger').click());
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`http://localhost:${port}/`);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.waitForSelector('g.device');
  await page.locator('select.select').first().selectOption('servidores');
  await page.waitForTimeout(300);
  /** A PNG drawn by the real browser: a red square with a blue stripe, `w`×`h` pixels. */
  const png = (w, h) => page.evaluate(([w, h]) => { const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'); g.fillStyle = '#d22'; g.fillRect(0, 0, w, h); g.fillStyle = '#22d'; g.fillRect(0, 0, w, h / 4); return c.toDataURL('image/png').split(',')[1]; }, [w, h]).then((b) => Buffer.from(b, 'base64'));

  // Servicios → HTTP: upload a page, its style sheet and its logo; a 2400-pixel photo and an .exe are refused.
  await page.dblclick('g.device-server');
  const win = page.locator('.window:visible');
  await win.locator('.win-tab:has-text("Servicios")').click();
  await win.locator('.subnav-item:has-text("HTTP")').click();
  const html = '<!doctype html><html><head><title>Con logo</title><link rel="stylesheet" href="estilo.css"></head><body><h1>Tienda</h1><img src="img-logo.png" alt="Logo de la tienda" width="80"><p><img src="falta.png" alt="No está"></p></body></html>';
  await win.locator('.web-upload input[type="file"]').setInputFiles([
    { name: 'tienda.html', mimeType: 'text/html', buffer: Buffer.from(html) },
    { name: 'estilo.css', mimeType: 'text/css', buffer: Buffer.from('h1 { color: teal; }') },
    { name: 'img-logo.png', mimeType: 'image/png', buffer: await png(160, 120) },
    { name: 'foto.png', mimeType: 'image/png', buffer: await png(2400, 1600) },
    { name: 'setup.exe', mimeType: 'application/octet-stream', buffer: Buffer.from('MZ') },
  ]);
  const msg = win.locator('.form-msg', { hasText: 'Subidos' });
  await msg.waitFor();
  const said = await msg.innerText();
  assert.match(said, /Subidos: tienda\.html, estilo\.css, img-logo\.png\./);
  assert.match(said, /foto\.png: mide 2400×1600 píxeles; el máximo es 1920/);
  assert.match(said, /setup\.exe: no es un tipo de archivo web conocido/);
  const files = await win.locator('.file-list td.mono').allInnerTexts();
  assert.ok(['tienda.html', 'estilo.css', 'img-logo.png'].every((f) => files.includes(f)) && !files.includes('foto.png') && !files.includes('setup.exe'), files.join(' '));
  // The logo, the last one up, is shown, not edited.
  const preview = win.locator('img.web-upload-preview');
  await preview.waitFor();
  assert.equal(await preview.evaluate((i) => i.complete && i.naturalWidth), 160);
  assert.match(await win.locator('.file-edit').innerText(), /Imagen PNG de 160×120 píxeles/);
  assert.equal(await win.locator('.file-edit textarea').count(), 0);
  if (shots) await win.screenshot({ path: join(shots, 'web-uploads-panel.png') });
  await win.locator('.win-close').click();

  // PC0's browser: the page with its logo drawn (fetched from Apache), the missing one shows its alt text.
  await page.dblclick('g.device:has-text("PC0")');
  await page.locator('.window:visible .win-tab:has-text("Navegador")').click();
  const go = async (url) => { await page.fill('.window:visible .url-bar', url); await page.press('.window:visible .url-bar', 'Enter'); await page.waitForTimeout(200); };
  await go('http://192.168.10.2/tienda.html');
  const logo = page.locator('.browser-view img[alt="Logo de la tienda"]');
  await page.waitForFunction(() => { const i = document.querySelector('.browser-view img[alt="Logo de la tienda"]'); return i?.complete && i.naturalWidth > 0; });
  assert.deepEqual(await logo.evaluate((i) => [i.naturalWidth, i.width, i.src.slice(0, 22)]), [160, 80, 'data:image/png;base64,']);
  assert.equal(await page.locator('.browser-view img[alt="No está"]').evaluate((i) => i.naturalWidth), 0, 'a 404 image keeps its alt text');
  assert.match(await page.locator('.window:visible .browser-status').innerText(), /200 OK .* Con logo/);
  if (shots) await page.locator('.window:visible').screenshot({ path: join(shots, 'web-uploads-browser.png') });
  await go('http://192.168.10.2/img-logo.png');
  await page.waitForFunction(() => document.querySelector('.browser-view img.browser-image')?.naturalWidth === 160);
  await page.locator('.window:visible .win-close').click();

  // Servicios → Registros, apache2: the journal, then its ErrorLog and CustomLog files with the images' requests.
  await page.dblclick('g.device-server');
  await win.locator('.win-tab:has-text("Servicios")').click();
  await win.locator('.subnav-item:has-text("Registros")').click();
  await win.locator('.subnav-content select').selectOption('apache2');
  const heads = await win.locator('.log-files h4').allInnerTexts();
  assert.deepEqual(heads, ['ErrorLog /var/log/apache2/error.log', 'CustomLog /var/log/apache2/other_vhosts_access.log', 'CustomLog /var/log/apache2/access.log']);
  const access = await win.locator('.log-files pre').nth(2).innerText();
  assert.match(access, /"GET \/tienda\.html HTTP\/1\.1" 200 /);
  assert.match(access, /"GET \/img-logo\.png HTTP\/1\.1" 200 \d+ "http:\/\/192\.168\.10\.2\/tienda\.html"|"GET \/img-logo\.png HTTP\/1\.1" 200 /);
  assert.match(access, /"GET \/falta\.png HTTP\/1\.1" 404 /);
  assert.match(await win.locator('.log-files pre').nth(1).innerText(), /vacío/, 'a log nobody wrote yet says so');
  if (shots) await win.screenshot({ path: join(shots, 'web-uploads-logs.png'), fullPage: true });
  assert.deepEqual(errors, []);
  console.log('e2e web uploads OK: HTML, CSS and a web-size image uploaded (a large photo and an .exe refused), the image previewed, drawn in PC0\'s browser from Apache, and Apache\'s ErrorLog and CustomLog in Registros');
} finally {
  await browser.close();
  server.kill();
}
