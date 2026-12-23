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
  assert.deepEqual(errors, []);
  console.log('e2e ftp OK: Servicio FTP box = vsftpd package, Servicios → FTP writes vsftpd.conf, Configuración and Registros show its files');
} finally {
  await browser.close();
  server.kill();
}
