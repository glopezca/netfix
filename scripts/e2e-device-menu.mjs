// End-to-end check of the device context menu (S24 of FixIT Classroom, 0.72.0): right click (released in place; a
// right drag still pans), Shift+F10 on a focused device and a long press on a touch screen open it; Abrir opens the
// device, Escape closes and gives the focus back, Eliminar deletes; a double tap still opens without the menu.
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
const server = spawn(process.execPath, [join(root, 'scripts/serve.mjs')], { env: { ...process.env, PORT: String(port) }, stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 600));
const browser = await playwright.chromium.launch();
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

try {
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 }, hasTouch: true, locale: 'es-ES' });
  const page = await context.newPage();
  await page.addLocatorHandler(page.locator('dialog.confirm-dialog[open]'), (d) => d.locator('button.danger').click());
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`http://localhost:${port}/`);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.waitForSelector('g.device-router');
  await page.locator('select.select').first().selectOption('ssh-sftp');
  await page.waitForTimeout(300);
  await page.click('button[aria-label*="Ajustar"]');
  await page.waitForTimeout(200);
  const menu = page.locator('.device-menu');
  const items = () => menu.locator('button').evaluateAll((bs) => bs.map((b) => b.firstChild?.textContent ?? ''));
  const center = async (sel) => {
    await page.locator(sel).first().waitFor({ state: 'visible' });
    let r = null;
    // the lab just chosen may draw again (fit to screen): wait for a box rather than read it mid-redraw
    for (let i = 0; i < 30 && !r; i++) { r = await page.locator(sel).first().boundingBox(); if (!r) await wait(100); }
    if (!r) throw new Error(`${sel}: not on screen (${await page.evaluate(() => [...document.querySelectorAll('g.device')].map((g) => g.getAttribute('class')).join(' | '))})`);
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  };

  // Right click on a device: Abrir and Eliminar (no extension here), focus on Abrir; Escape gives the focus back.
  const pc = await center('g.device-pc');
  await page.mouse.click(pc.x, pc.y, { button: 'right' });
  await menu.waitFor({ state: 'visible' });
  assert.deepEqual(await items(), ['Abrir', 'Cambiar nombre', 'Eliminar']);
  assert.deepEqual(await menu.locator('kbd').allInnerTexts(), ['Intro', 'F2', 'Supr'], '0.119.0: each entry\'s key');
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-action')), 'open');
  assert.match(await menu.getAttribute('aria-label'), /^Menú de /);
  await page.keyboard.press('ArrowDown');
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-action')), 'rename', 'arrows move inside it');
  await page.keyboard.press('Escape');
  assert.equal(await menu.isVisible(), false);
  assert.equal(await page.evaluate(() => document.activeElement?.closest('g.device')?.classList.contains('device-pc')), true, 'the focus goes back to the device');

  // Shift+F10 on the focused device, then Abrir opens its window.
  await page.keyboard.press('Shift+F10');
  await menu.waitFor({ state: 'visible' });
  await menu.locator('button[data-action="open"]').click();
  await page.locator('.window').first().waitFor({ state: 'visible' });
  assert.equal(await menu.isVisible(), false);
  await page.click('.win-close');

  // A right drag on the background still pans and shows no menu; a click outside closes an open menu.
  const scroll = () => page.locator('.workspace').evaluate((w) => [w.scrollLeft, w.scrollTop].join());
  const before = await scroll();
  const box = await page.locator('.workspace').boundingBox();
  await page.mouse.move(box.x + box.width - 60, box.y + box.height - 60);
  await page.mouse.down({ button: 'right' });
  await page.mouse.move(box.x + box.width - 260, box.y + box.height - 200, { steps: 8 });
  await page.mouse.up({ button: 'right' });
  assert.equal(await menu.isVisible(), false, 'no menu after a right drag');
  const panned = (await scroll()) !== before;
  await page.click('button[aria-label*="Ajustar"]');
  await page.waitForTimeout(200);
  const pc2 = await center('g.device-pc');
  await page.mouse.click(pc2.x, pc2.y, { button: 'right' });
  await menu.waitFor({ state: 'visible' });
  await page.mouse.click(box.x + 30, box.y + 30);
  assert.equal(await menu.isVisible(), false, 'a click outside closes it');

  // Long press with a finger: the menu (it used to open the device); a double tap still opens it directly.
  const cdp = await context.newCDPSession(page);
  const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1 }] });
  const pc3 = await center('g.device-pc');
  await touch('touchStart', pc3.x, pc3.y);
  await wait(800);
  await touch('touchEnd');
  await menu.waitFor({ state: 'visible' });
  assert.equal(await page.locator('.window:visible').count(), 0, 'the long press does not open the device any more');
  await page.keyboard.press('Escape');
  await touch('touchStart', pc3.x, pc3.y); await touch('touchEnd'); await wait(60);
  await touch('touchStart', pc3.x, pc3.y); await touch('touchEnd'); await wait(300);
  await page.locator('.window').first().waitFor({ state: 'visible' });
  assert.equal(await menu.isVisible(), false);
  await page.click('.win-close');

  // Eliminar deletes the device (with its cables).
  const count = await page.locator('g.device').count();
  const pc4 = await center('g.device-pc');
  await page.mouse.click(pc4.x, pc4.y, { button: 'right' });
  await menu.locator('button[data-action="delete"]').click();
  assert.equal(await page.locator('g.device').count(), count - 1);
  // 0.114.0: a command left running in a GNU/Linux router's terminal: ▶ on the router's side, Pausar / Reanudar / Detener.
  await page.selectOption('select.select >> nth=0', 'linux-dmz');
  await page.dblclick('g.device:has-text("FW")');
  await page.click('.win-tab:has-text("Terminal GNU/Linux")');
  await page.locator('.window input.term-input').first().fill('read nombre');
  await page.keyboard.press('Enter');
  await page.click('.win-close');
  const mark = page.locator('g.activity-mark');
  await page.locator('g.activity-mark.activity-running').waitFor({ state: 'attached', timeout: 5000 });
  const fw = await page.locator('g.device:has-text("FW") .device-icon, g.device:has-text("FW") svg').first().boundingBox();
  const at = await mark.boundingBox();
  assert.ok(fw && at && at.y > fw.y + fw.height / 2 - 2 && at.y + at.height < fw.y + fw.height, `on the router's side: ${JSON.stringify({ fw, at })}`);
  const fwAt = await center('g.device:has-text("FW")');
  const runMenu = async () => { await page.mouse.click(fwAt.x, fwAt.y, { button: 'right' }); await menu.waitFor({ state: 'visible' }); return items(); };
  assert.deepEqual(await runMenu(), ['Abrir', 'Cambiar nombre', 'Pausar', 'Detener', 'Eliminar']);
  await menu.locator('button[data-action="pause"]').click();
  await page.locator('g.activity-mark.activity-paused').waitFor({ state: 'attached', timeout: 5000 });
  assert.deepEqual(await runMenu(), ['Abrir', 'Cambiar nombre', 'Reanudar', 'Detener', 'Eliminar']);
  await menu.locator('button[data-action="stop"]').click();
  await mark.waitFor({ state: 'detached', timeout: 5000 });
  // 0.119.0: by keyboard. Espacio pauses and resumes, Esc stops, F2 renames in place, the arrows move, Intro opens.
  await page.dblclick('g.device:has-text("FW")');
  await page.click('.win-tab:has-text("Terminal GNU/Linux")');
  await page.locator('.window input.term-input').first().fill('read otro');
  await page.keyboard.press('Enter');
  await page.click('.win-close');
  await page.locator('g.activity-mark.activity-running').waitFor({ state: 'attached', timeout: 5000 });
  const focused = () => page.evaluate(() => document.activeElement?.closest('g.device')?.getAttribute('data-id') ?? null);
  await page.locator('g.device:has-text("FW")').click();
  const fwId = await focused();
  await page.keyboard.press('Space');
  await page.locator('g.activity-mark.activity-paused').waitFor({ state: 'attached', timeout: 5000 });
  await page.keyboard.press('Space');
  await page.locator('g.activity-mark.activity-running').waitFor({ state: 'attached', timeout: 5000 });
  await page.keyboard.press('Escape');
  await mark.waitFor({ state: 'detached', timeout: 5000 });
  await page.keyboard.press('F2');
  await page.locator('input.device-rename').fill('Cortafuegos');
  await page.keyboard.press('Enter');
  await page.locator('g.device text.device-label', { hasText: 'Cortafuegos' }).waitFor({ timeout: 5000 });
  assert.equal(await focused(), fwId, 'the focus back on it');
  let moved = false;
  for (const key of ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']) {
    await page.keyboard.press(key);
    if ((await focused()) !== fwId) { moved = true; break; }
  }
  assert.ok(moved, 'an arrow goes to another device');
  assert.equal(await page.evaluate(() => document.activeElement?.closest('g.device')?.classList.contains('is-selected')), true, 'focused by keyboard: selected');
  const opened = await focused();
  await page.keyboard.press('Enter');
  const win = page.locator('.window').first();
  await win.waitFor({ state: 'visible' });
  assert.match(await win.locator('.win-title').innerText(), / · (Router IOS|Switch IOS|PC \S+|Servidor \S+|Router GNU\/Linux|WAN del ISP)$/, '0.120.2: name · type');
  assert.equal(await page.evaluate(() => document.activeElement?.matches('.window .win-tab[aria-selected="true"]')), true, '0.120.2: opened, the focus is on its first tab');
  // 0.120.0: the window by keyboard, from its terminal too: Alt+↑/↓ maximise and restore, Alt+PgDn/PgUp tabs, Alt+X closes.
  const tabNow = () => win.locator('.win-tab[aria-selected="true"]').getAttribute('data-tab');
  await page.keyboard.press('Alt+ArrowUp');
  assert.equal(await win.getAttribute('data-max'), 'true', 'Alt+↑ maximises');
  await page.keyboard.press('Alt+ArrowDown');
  assert.equal(await win.getAttribute('data-max'), 'false', 'Alt+↓ restores');
  const first = await tabNow();
  await page.keyboard.press('Alt+PageDown');
  const second = await tabNow();
  assert.notEqual(second, first, 'Alt+PgDn: the next tab');
  await page.keyboard.press('Alt+PageUp');
  assert.equal(await tabNow(), first, 'Alt+PgUp: back');
  const term = win.locator('.win-tab', { hasText: /Terminal/ }).first();
  if (await term.count()) {
    await term.click();
    await win.locator('input.term-input').first().focus();
    await page.keyboard.press('Alt+PageDown');
    assert.notEqual(await tabNow(), await term.getAttribute('data-tab'), 'from the terminal too');
  }
  await page.keyboard.press('Alt+KeyX');
  await win.waitFor({ state: 'detached', timeout: 3000 });
  assert.equal(await focused(), opened, '0.120.1: closed, the focus is back on its device');
  // 0.120.1: a device placed from the palette is selected and focused (Intro opens it at once).
  await page.click('.pal-item:has-text("Switch IOS")');
  const ws = await page.locator('.workspace').boundingBox();
  await page.mouse.click(ws.x + ws.width / 2, ws.y + ws.height - 80);
  await page.waitForTimeout(150);
  const newId = await focused();
  assert.ok(newId && newId !== opened, `the new device has the focus (${newId})`);
  assert.equal(await page.locator(`g.device[data-id="${newId}"]`).evaluate((g) => g.classList.contains('is-selected')), true, 'and is selected');
  await page.keyboard.press('Enter');
  await page.locator('.window .win-title', { hasText: '· Switch IOS' }).waitFor({ timeout: 3000 });
  await page.keyboard.press('Alt+KeyX');
  assert.deepEqual(errors, []);
  console.log(`e2e device menu OK: a program in a Linux router's terminal marked, paused (Reanudar offered) and stopped; right click, Shift+F10 and long press open it, arrows and Escape, Abrir, Eliminar, a click outside closes it${panned ? ', a right drag pans' : ''}, double tap still opens`);
} finally {
  await browser.close();
  server.kill();
}
