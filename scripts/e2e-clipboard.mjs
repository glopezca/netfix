// End-to-end check (0.105.0) of the clipboard in the terminals' editors: nano (mc's F4 too) and vim paste with Ctrl+Shift+V
// and Shift+Insert (Ctrl+V stays nano's ^V), copy with the text selected and Ctrl+Shift+C; Microsoft Edit pastes with
// Ctrl+V. Embedded with the restriction clipboard: false (an exam), paste does nothing and the hint says why.
import { readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
let playwright;
try { playwright = require('playwright'); } catch { playwright = require(join(process.env.PLAYWRIGHT_PATH ?? '/home/claude/.npm-global/lib/node_modules', 'playwright')); }

const port = 8121;
const shots = process.env.SHOTS;
const server = spawn(process.execPath, [join(root, 'scripts/serve.mjs')], { env: { ...process.env, PORT: String(port) }, stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 600));
const browser = await playwright.chromium.launch();
const errors = [];

const editor = (page) => page.locator('.term-editor:visible');
const clip = (page, text) => page.evaluate((t) => navigator.clipboard.writeText(t), text);
const run = async (page, line) => {
  await page.locator('.terminal:visible input.term-input').fill(line);
  await page.keyboard.press('Enter');
};

try {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 950 }, locale: 'es-ES', permissions: ['clipboard-read', 'clipboard-write'] });
  const page = await ctx.newPage();
  await page.addLocatorHandler(page.locator('dialog.confirm-dialog[open]'), (d) => d.locator('button.danger').click());
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`http://localhost:${port}/`);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.waitForSelector('g.device');
  await page.locator('select.select').first().selectOption('nombres-resolved');
  await page.waitForTimeout(300);
  const win = page.locator('.window:visible');

  // 1. nano: the terminal's paste keys type the clipboard; Ctrl+V is still nano's «next page».
  await page.dblclick('g.device:has-text("LNX-A")');
  await win.locator('.win-tab:has-text("Terminal GNU/Linux")').click();
  await run(page, 'nano /tmp/clip.txt');
  await page.waitForSelector('.term-editor:visible');
  await clip(page, 'uno\ndos');
  await page.keyboard.press('Control+Shift+v');
  await clip(page, '[ins]');
  await page.keyboard.press('Shift+Insert');
  assert.match(await editor(page).innerText(), /uno *\ndos\[ins\]/, 'pasted with Ctrl+Shift+V (its newline too) and Shift+Insert');
  // Copy: the text selected on the screen, with Ctrl+Shift+C.
  await page.evaluate(() => {
    const row = [...document.querySelectorAll('.term-editor .ed-row, .term-editor > div')].find((r) => r.textContent?.startsWith('uno'));
    const range = document.createRange();
    range.selectNodeContents(row);
    getSelection()?.removeAllRanges();
    getSelection()?.addRange(range);
  });
  await page.keyboard.press('Control+Shift+c');
  assert.match(await page.evaluate(() => navigator.clipboard.readText()), /^uno/, 'copied from nano');
  if (shots) await page.screenshot({ path: `${shots}/clipboard-nano.png` });
  await page.evaluate(() => getSelection()?.removeAllRanges());
  await clip(page, '[ctrl-v]');
  await page.keyboard.press('Control+v'); // nano's «next page», not a paste
  await page.keyboard.press('Control+y');
  assert.ok(!(await editor(page).innerText()).includes('[ctrl-v]'), 'Ctrl+V is nano\'s');
  await page.keyboard.press('Control+x');
  await page.keyboard.press('n');
  await page.waitForSelector('.term-input:visible');

  // 2. vim (insert mode): the same keys.
  await run(page, 'vim /tmp/v.txt');
  await page.waitForSelector('.term-editor:visible');
  await page.keyboard.press('i');
  await clip(page, 'desde vim');
  await page.keyboard.press('Control+Shift+v');
  assert.match(await editor(page).innerText(), /desde vim/, 'pasted in vim');
  await page.keyboard.press('Escape');
  await page.keyboard.type(':q!');
  await page.keyboard.press('Enter');
  await page.waitForSelector('.term-input:visible');
  await page.click('.win-close');

  // 3. Microsoft Edit: Ctrl+V is its paste.
  await page.dblclick('g.device:has-text("WIN-B")');
  await win.locator('.win-tab:has-text("Terminal Windows")').click();
  await run(page, 'edit notas.txt');
  await page.waitForSelector('.term-editor:visible');
  await clip(page, 'desde Edit');
  await page.keyboard.press('Control+v');
  assert.match(await editor(page).innerText(), /desde Edit/, 'Ctrl+V pastes in Microsoft Edit');
  await page.keyboard.press('Control+q');
  await page.click('.win-close');
  assert.deepEqual(errors, []);

  // 4. Embedded with clipboard: false (an exam): nothing is pasted, and the hint says why.
  const html = readFileSync(join(root, 'dist/netfix.html'), 'utf8').replace('<div id="app">', '<div id="app" data-embed>');
  await page.route('https://aula.test/**', (r) => r.fulfill({ contentType: 'text/html', body: html }));
  await page.goto('https://aula.test/examen');
  await page.evaluate(() => { globalThis.handle = netfix.embed(document.getElementById('app'), { restrictions: { clipboard: false } }); });
  await page.waitForSelector('.topbar');
  await page.locator('select.select').first().selectOption('nombres-resolved');
  await page.waitForTimeout(300);
  await page.dblclick('g.device:has-text("LNX-A")');
  await win.locator('.win-tab:has-text("Terminal GNU/Linux")').click();
  await clip(page, 'ls /secreto');
  await page.locator('.terminal:visible input.term-input').click();
  await page.keyboard.press('Control+v');
  assert.equal(await page.locator('.terminal:visible input.term-input').inputValue(), '', 'nothing pasted on the command line');
  await run(page, 'nano /tmp/e.txt');
  await page.waitForSelector('.term-editor:visible');
  await page.keyboard.press('Control+Shift+v');
  assert.ok(!(await editor(page).innerText()).includes('secreto'), 'nothing pasted in nano');
  // Netfix's message line (hosted, as in FixIT, the note over the workspace) says why.
  assert.match(await page.locator('p.hint').first().textContent(), /Copiar y pegar están desactivados/);
  if (shots) await page.screenshot({ path: `${shots}/clipboard-locked.png` });
  assert.deepEqual(errors, []);
  console.log('e2e clipboard OK: nano, vim, Microsoft Edit; locked by the restriction');
} finally {
  await browser.close();
  server.kill();
}
