// End-to-end check (v0.133.0) of the PCs' File explorer with SMB: on PC1 (GNU/Linux) smb://srv/publico mounts the share
// under /run/user/1000/gvfs as Ubuntu's Files does; on PC0 (Windows) \\srv\publico takes a drive letter that net use lists.
// 0.134.0: the PC's tab order, the Services panels behind their boxes, New file, Copy/Paste and a double click in nano.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
let playwright;
try { playwright = require('playwright'); } catch { playwright = require(join(process.env.PLAYWRIGHT_PATH ?? '/home/claude/.npm-global/lib/node_modules', 'playwright')); }

const port = 8133;
const server = spawn(process.execPath, [join(root, 'scripts/serve.mjs')], { env: { ...process.env, PORT: String(port) }, stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 600));
const browser = await playwright.chromium.launch();

try {
  const page = await browser.newPage({ viewport: { width: 1400, height: 950 }, locale: 'es-ES' });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  let answer = 'docs';
  page.on('dialog', (d) => (d.type() === 'prompt' ? d.accept(answer) : d.accept()));
  await page.goto(`http://localhost:${port}/`);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.waitForSelector('g.device');
  await page.locator('select.select').first().selectOption('samba');
  await page.waitForTimeout(300);
  const win = page.locator('.window:visible');
  const tab = async () => { await win.locator('.win-tab:has-text("Explorador de archivos")').click(); await page.waitForTimeout(200); };
  const address = win.locator('input.exp-address');
  const go = async (text) => { await address.fill(text); await address.press('Enter'); await page.waitForTimeout(300); };

  // PC1, GNU/Linux: the home, a Windows address is refused with the right form, then smb:// mounts the share.
  await page.dblclick('g.device:has-text("PC1")');
  const tabs = await win.locator('.win-tab').allInnerTexts();
  const at = (name) => tabs.indexOf(name);
  assert.ok(at('Equipo') === 0 && at('Interfaces') === 1 && at('TCP/IP') === 2, `the device and its network first: ${tabs}`);
  assert.ok(at('Explorador de archivos') === 3 && at('Navegador') > 3 && at('Terminal GNU/Linux') > at('Navegador') && at('Configuración') === tabs.length - 1, `${tabs}`);
  assert.ok(at('Cliente SSH') < 0 && at('Transferencia de archivos') < 0, `SSH and File transfer hidden until ticked: ${tabs}`);
  // The configuration files panel shows once its box is ticked.
  await win.locator('.win-tab:has-text("Configuración")').click();
  await win.locator('input[name="dev-files"]').check();
  await page.waitForTimeout(400);
  await win.locator('.win-tab:has-text("Servicios")').click();
  await page.waitForTimeout(200);
  assert.match(await win.innerText(), /Configuración/);
  await tab();
  assert.equal(await address.inputValue(), '/home/alumno');
  await go('\\\\srv\\publico');
  assert.match(await win.locator('.exp-msg').innerText(), /smb:\/\/servidor\/recurso/);
  await go('smb://srv/publico');
  await win.locator('.exp-connect button:text-is("Conectar")').click();
  await page.waitForTimeout(400);
  assert.equal(await address.inputValue(), 'smb://srv/publico/');
  assert.match(await win.locator('.exp-msg').innerText(), /Montado en \/run\/user\/1000\/gvfs\/smb-share:server=srv,share=publico/);
  assert.match(await win.locator('.exp-places').innerText(), /publico en srv/);
  await win.locator('.ft-actions button:has-text("Nueva carpeta")').click();
  await page.waitForTimeout(300);
  assert.match(await win.locator('.ft-list').innerText(), /docs/);
  // New file on the share, copied to the home; a double click opens it in nano in the terminal.
  answer = 'nota.txt';
  await win.locator('.ft-actions button:has-text("Nuevo archivo")').click();
  await page.waitForTimeout(300);
  await win.locator('.ft-list tr:has-text("nota.txt")').click();
  await win.locator('.ft-actions button:text-is("Copiar")').click();
  await win.locator('.exp-places button:text-is("Carpeta personal")').click();
  await page.waitForTimeout(200);
  await win.locator('.ft-actions button:text-is("Pegar")').click();
  await page.waitForTimeout(300);
  assert.equal(await address.inputValue(), '/home/alumno');
  await win.locator('.ft-list tr:has-text("nota.txt")').dblclick();
  await page.waitForTimeout(500);
  assert.equal(await win.locator('.win-tab[data-tab="linux"]').getAttribute('aria-selected'), 'true');
  assert.match(await win.innerText(), /GNU nano[\s\S]*nota\.txt/);
  await page.keyboard.press('Control+x');
  await page.waitForTimeout(200);
  await win.locator('.win-close').click();

  // PC0, Windows: \\srv\publico on Y:, the folder made from PC1 is there and net use lists the drive.
  await page.dblclick('g.device:has-text("PC0")');
  await tab();
  assert.match(await address.inputValue(), /^C:\\Users\\user$/);
  await go('\\\\srv\\publico');
  await win.locator('.exp-connect select').selectOption('Y:');
  await win.locator('.exp-connect button:text-is("Conectar")').click();
  await page.waitForTimeout(400);
  assert.equal(await address.inputValue(), 'Y:\\');
  assert.match(await win.locator('.ft-list').innerText(), /docs/);
  assert.match(await win.locator('.exp-places').innerText(), /publico \(\\\\srv\) \(Y:\)/);
  await win.locator('.win-tab:has-text("Terminal Windows")').click();
  await page.keyboard.type('net use\n');
  await page.waitForTimeout(400);
  assert.match(await win.innerText(), /Y:\s+\\\\srv\\publico/);
  await tab();
  await win.locator('.exp-share button:text-is("Desconectar")').click();
  await page.waitForTimeout(200);
  assert.match(await win.locator('.exp-places').innerText(), /Ningún recurso compartido montado/);
  assert.deepEqual(errors, []);
  console.log('e2e explorer OK: smb:// on GNU/Linux mounts under /run/user/1000/gvfs; \\\\srv\\share on Windows takes a drive letter that net use lists');
} finally {
  await browser.close();
  server.kill();
}
