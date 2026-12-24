// End-to-end check (v0.129.0) of vsftpd on a Server: the «Servicio FTP» box and the vsftpd package box are one apt
// install; Servicios gains FTP (its switches write vsftpd.conf), Configuración shows vsftpd.conf and Registros vsftpd.log.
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
  await page.locator('select.select').first().selectOption('samba');
  await page.waitForTimeout(300);
  const win = page.locator('.window:visible');
  const cfg = async () => { await win.locator('.win-tab:has-text("Configuración")').first().click(); await page.waitForTimeout(200); };
  const subnav = async () => { await win.locator('.win-tab:has-text("Servicios")').click(); return win.locator('.subnav-item').allInnerTexts(); };
  const pane = win.locator('.subnav-content');

  await page.dblclick('g.device:has-text("SRV")');
  assert.ok(!(await subnav()).includes('FTP'));
  await cfg();
  assert.equal(await win.locator('input[name="dev-ftp"]').isChecked(), false);
  await win.locator('input[name="dev-ftp"]').check();
  await page.waitForTimeout(300);
  await cfg();
  await win.locator('details.dev-collapse').evaluateAll((ds) => ds.forEach((d) => { d.open = true; }));
  assert.equal(await win.locator('input[name="dev-pkg-vsftpd"]').isChecked(), true, 'the service box is the package box');
  assert.ok((await subnav()).includes('FTP'), 'Servicios → FTP');

  await win.locator('.subnav-item:has-text("FTP")').click();
  assert.match(await pane.innerText(), /Servidor FTP \(vsftpd\)/);
  await pane.locator('input[name="ftp-pasv_enable"]').uncheck();
  await pane.locator('input[aria-label="Primer puerto pasivo (pasv_min_port)"]').fill('80');
  await pane.locator('button:text-is("Guardar y reiniciar")').click();
  assert.match(await pane.locator('.form-msg').first().innerText(), /entre 1024 y 65535/);
  await pane.locator('input[aria-label="Primer puerto pasivo (pasv_min_port)"]').fill('');
  await pane.locator('button:text-is("Guardar y reiniciar")').click();
  await page.waitForTimeout(300);
  assert.equal(await pane.locator('input[name="ftp-pasv_enable"]').isChecked(), false);

  await win.locator('.subnav-item:has-text("Configuración")').click();
  await pane.locator('select').first().selectOption('ftp');
  await page.waitForTimeout(200);
  assert.match(await pane.innerText(), /\/etc\/vsftpd\.conf[\s\S]*pasv_enable=NO[\s\S]*\/etc\/ftpusers/);

  await win.locator('.subnav-item:has-text("Registros")').click();
  await pane.locator('select').first().selectOption('vsftpd');
  await page.waitForTimeout(200);
  assert.match(await pane.innerText(), /vsftpd_log_file \/var\/log\/vsftpd\.log/);

  await cfg();
  await win.locator('input[name="dev-ftp"]').uncheck();
  await page.waitForTimeout(300);
  assert.ok(!(await subnav()).includes('FTP'), 'apt remove takes the panel away');
  await win.locator('.win-close').click();

  // 0.130.0: the service boxes in order (similar services together, files and logs last).
  await page.locator('select.select').first().selectOption('ftp');
  await page.waitForTimeout(400);
  await page.dblclick('g.device:has-text("SRV")');
  await cfg();
  const order = await win.locator('fieldset.dev-group').nth(1).locator('label.set-choice').allInnerTexts();
  assert.deepEqual(order.slice(-2), ['Ficheros de configuración', 'Registros'], `files and logs last: ${order}`);
  assert.ok(order.indexOf('Servicio FTP') > order.indexOf('Servicio de correo'), 'FTP after mail, with the file services');
  await win.locator('.win-close').click();

  // The ftp lab: PC1's browser opens ftp:// (passive only: refused until pasv_enable=NO goes).
  await page.dblclick('g.device:has-text("PC1")');
  await win.locator('.win-tab:has-text("Navegador")').click();
  const go = async (url) => { await page.fill('.window:visible .url-bar', url); await page.press('.window:visible .url-bar', 'Enter'); await page.waitForTimeout(300); };
  await go('ftp://172.20.0.10/pub/');
  assert.match(await win.locator('.browser-view').innerText(), /530|usuario|contraseña|Permission denied/, 'no anonymous yet');

  // The Files app: the local card selected and Upload greyed before connecting; the remote one once connected.
  await win.locator('.win-tab[data-tab="sftp"]').click();
  const card = (n) => win.locator('.ft-pane').nth(n);
  assert.equal(await card(0).getAttribute('aria-current'), 'true', 'local card selected before connecting');
  assert.equal(await win.locator('.ft-actions button:text-is("Subir →")').isDisabled(), true);
  page.once('dialog', (d) => d.accept('apuntes'));
  await win.locator('.ft-actions button:text-is("Nueva carpeta")').click();
  await page.waitForTimeout(200);
  assert.match(await card(0).innerText(), /apuntes/, 'New folder on the local card');
  await card(0).locator('tr', { hasText: 'apuntes' }).click();
  const asked = new Promise((r) => page.once('dialog', (d) => { r(d.message()); void d.accept(); }));
  await win.locator('.ft-actions button:text-is("Borrar")').click();
  assert.match(await asked, /equipo local/, 'Borrar on the local card asks about the local site');
  await page.waitForTimeout(200);
  assert.doesNotMatch(await card(0).innerText(), /apuntes/);
  await win.locator('select').first().selectOption('ftp');
  await win.locator('input[aria-label="Servidor"], input[placeholder="10.0.0.2"]').first().fill('172.20.0.10');
  await win.locator('.ft-bar input').nth(1).fill('ana');
  await win.locator('.ft-bar input[type="password"]').fill('ana1');
  await win.locator('.ft-bar button').first().click();
  await page.waitForTimeout(400);
  assert.equal(await card(1).getAttribute('aria-current'), 'true', 'the remote card once connected');
  // 0.132.0: the bar keeps what was typed; each operation has its glyph, Borrar's X in red and its text not.
  assert.equal(await win.locator('.ft-bar select').first().inputValue(), 'ftp', 'the protocol stays FTP after connecting');
  assert.equal(await win.locator('.ft-actions button.btn-icon svg').count(), 8, 'Upload, Download, Copy, Move, New folder, Rename, Delete, Refresh');
  const del = win.locator('.ft-actions button.btn-delete');
  const [ink, x] = await del.evaluate((b) => [getComputedStyle(b).color, getComputedStyle(b.querySelector('svg')).stroke]);
  assert.notEqual(ink, x, `the X red, the label not: ${ink} / ${x}`);
  assert.equal(await win.locator('.ft-actions button:text-is("Subir →")').isDisabled(), false);
  await card(0).click({ position: { x: 4, y: 4 } });
  await page.waitForTimeout(200);
  assert.equal(await card(0).getAttribute('aria-current'), 'true', 'a click on the local card selects it');
  assert.deepEqual(errors, []);
  console.log('e2e ftp OK: Servicio FTP box = vsftpd package, Servicios → FTP writes vsftpd.conf, Configuración and Registros show its files; box order; ftp:// in the browser; Files app selected card');
} finally {
  await browser.close();
  server.kill();
}
