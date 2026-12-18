/** The device context menu (extension SDK): Abrir, the extensions' entries for that device, then Eliminar. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Topology } from '../../src/net/topology.ts';
import { controlRuns, keysLabel, menuEntries, registerDeviceAction, shortcutAction } from '../../src/ui/device-menu.ts';
import { windowKey } from '../../src/ui/windows.ts';
import { keyCombo, nearestInDirection } from '../../src/ui/device-keys.ts';

test('entries: Abrir first, an extension\'s only on the devices it applies to, Eliminar last and only when editable', () => {
  const t = new Topology();
  const pc = t.add('pc', 0, 0);
  const sw = t.add('switch', 100, 0);
  const runs: string[] = [];
  registerDeviceAction({ id: 'xsample-open', label: { es: 'Abrir en Ejemplo', en: 'Open in Sample' }, applies: (p) => p.device.kind === 'pc', run: (p) => { runs.push(p.label); } });
  const labels = (p: typeof pc, editable: boolean): string[] => menuEntries(p, editable, 'es-ES').map((e) => e.label);
  assert.deepEqual(labels(pc, true), ['Abrir', 'Abrir en Ejemplo', 'Cambiar nombre', 'Eliminar']);
  assert.deepEqual(labels(pc, false), ['Abrir', 'Abrir en Ejemplo', 'Cambiar nombre'], 'a locked lab deletes nothing');
  assert.deepEqual(labels(sw, true), ['Abrir', 'Cambiar nombre', 'Eliminar']);
  assert.deepEqual(menuEntries(pc, true, 'en-GB').map((e) => e.label), ['Open', 'Open in Sample', 'Rename', 'Delete']);
  const ext = menuEntries(pc, true, 'es-ES').find((e) => e.id === 'xsample-open');
  ext?.run?.(pc);
  assert.deepEqual(runs, [pc.label]);
});

test('registerDeviceAction: one id each, a valid id, both languages', () => {
  registerDeviceAction({ id: 'xsample-twice', label: { es: 'A', en: 'A' }, applies: () => true, run: () => undefined });
  assert.throws(() => registerDeviceAction({ id: 'xsample-twice', label: { es: 'B', en: 'B' }, applies: () => true, run: () => undefined }), /ya existe/);
  assert.throws(() => registerDeviceAction({ id: 'open', label: { es: 'B', en: 'B' }, applies: () => true, run: () => undefined }), /ya existe/, 'not over a core entry');
  assert.throws(() => registerDeviceAction({ id: 'Mal Id', label: { es: 'B', en: 'B' }, applies: () => true, run: () => undefined }), /no válido/);
  assert.throws(() => registerDeviceAction({ id: 'xsample-nolabel', label: { es: '', en: 'B' }, applies: () => true, run: () => undefined }), /texto/);
});

test('0.114.0: a device\'s programs — Pausar while one runs (if it can be), Reanudar while paused, Detener while any is', async () => {
  const { registerDeviceRuns } = await import('../../src/ui/device-activity.ts');
  const t = new Topology();
  const srv = t.add('server', 0, 0);
  const calls: string[] = [];
  let state: 'running' | 'paused' | null = 'running';
  registerDeviceRuns((d) => (d === srv.device ? [
    { state: () => state, setPaused: (on) => { calls.push(on ? 'pause' : 'resume'); state = on ? 'paused' : 'running'; }, stop: () => { calls.push('stop'); state = null; } },
    { state: () => 'running', stop: () => calls.push('stop-cmd') }, // cmd.exe's: not pausable
    { state: () => 'running', setPaused: () => calls.push('never'), canPause: () => false, stop: () => calls.push('stop-ping') }, // a live ping
  ] : []));
  // Without the earlier tests' extension entries (xsample-*), registered for every device.
  const core = (l: ReturnType<typeof menuEntries>): typeof l => l.filter((e) => !e.id.startsWith('xsample'));
  const entries = (): ReturnType<typeof menuEntries> => core(menuEntries(srv, true, 'es-ES'));
  assert.deepEqual(entries().map((e) => e.label), ['Abrir', 'Cambiar nombre', 'Pausar', 'Detener', 'Eliminar']);
  entries().find((e) => e.id === 'pause')?.run?.(srv);
  assert.deepEqual(entries().map((e) => e.label), ['Abrir', 'Cambiar nombre', 'Reanudar', 'Detener', 'Eliminar'], 'the cmd.exe one still runs, but cannot be paused');
  assert.deepEqual(core(menuEntries(srv, true, 'en-GB')).map((e) => e.label), ['Open', 'Rename', 'Resume', 'Stop', 'Delete']);
  entries().find((e) => e.id === 'stop')?.run?.(srv);
  assert.deepEqual(calls, ['pause', 'stop', 'stop-cmd', 'stop-ping'], 'a live ping is stopped, never paused');
  assert.deepEqual(core(menuEntries(t.add('pc', 50, 0), true, 'es-ES')).map((e) => e.label), ['Abrir', 'Cambiar nombre', 'Eliminar'], 'nothing running: no entries');
  // Chosen after the program ended (the menu was open meanwhile): no Ctrl+C on an idle shell.
  state = 'running';
  const stop = entries().find((e) => e.id === 'stop');
  state = null;
  calls.length = 0;
  stop?.run?.(srv);
  assert.deepEqual(calls, ['stop-cmd', 'stop-ping'], 'only those still running');
});

test('0.119.0: an action\'s key — a free combination, shown in the menu; the keys of the core\'s entries too', () => {
  const t = new Topology();
  const pc = t.add('pc', 0, 0);
  const ran: string[] = [];
  registerDeviceAction({ id: 'xsample-keyed', label: { es: 'Con tecla', en: 'Keyed' }, shortcut: 'Shift+Enter', applies: (p) => p.device.kind === 'pc', run: () => { ran.push('keyed'); } });
  const action = (shortcut: string): void => registerDeviceAction({ id: `xsample-k${ran.length}${shortcut.length}`, label: { es: 'X', en: 'X' }, shortcut, applies: () => true, run: () => undefined });
  for (const bad of ['Shift+Enter', 'Enter', 'F2', 'Ctrl+C', 'Shift+F10', 'K', 'Hyper+Enter']) assert.throws(() => action(bad), /no está libre/, bad);
  const keyed = menuEntries(pc, true, 'es-ES').find((e) => e.id === 'xsample-keyed');
  assert.equal(keyed?.keys, 'Mayús+Intro');
  assert.deepEqual(menuEntries(pc, true, 'es-ES').filter((e) => !e.id.startsWith('xsample')).map((e) => e.keys), ['Intro', 'F2', 'Supr']);
  assert.equal(keysLabel('Alt+Enter', 'en-GB'), 'Alt+Enter');
  shortcutAction(pc, 'Shift+Enter')?.run(pc);
  assert.deepEqual(ran, ['keyed']);
  assert.equal(shortcutAction(t.add('switch', 9, 9), 'Shift+Enter'), undefined, 'only where it applies');
  assert.equal(controlRuns(pc, 'stop'), false, 'nothing running: Esc is not the device\'s');
});

test('0.119.0: the keys as combinations, and the arrows to the nearest device that way', () => {
  const k = (key: string, mods: Partial<Record<'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey', boolean>> = {}): string => keyCombo({ key, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...mods });
  assert.deepEqual([k('Enter', { shiftKey: true }), k('Enter', { altKey: true }), k(' '), k('k', { metaKey: true }), k('F2')], ['Shift+Enter', 'Alt+Enter', 'Space', 'Ctrl+K', 'F2']);
  const at = [{ id: 'a', x: 0, y: 0 }, { id: 'right', x: 200, y: 30 }, { id: 'far', x: 500, y: 0 }, { id: 'below', x: 10, y: 150 }, { id: 'diag', x: 100, y: 120 }];
  const a = at[0] ?? { id: '', x: 0, y: 0 };
  assert.equal(nearestInDirection(a, at, 'ArrowRight'), 'right');
  assert.equal(nearestInDirection(a, at, 'ArrowDown'), 'below', 'straight below beats the diagonal');
  assert.equal(nearestInDirection(a, at, 'ArrowLeft'), null);
  assert.equal(nearestInDirection(a, at, 'ArrowUp'), null);
});

test('0.120.0: a window\'s keys — Alt+↑/↓ maximise and restore, Alt+PgDn/PgUp its tabs, Alt+X closes; Alt alone only', () => {
  const k = (code: string, mods: Partial<Record<'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey', boolean>> = { altKey: true }): string | null =>
    windowKey({ code, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, ...mods });
  assert.deepEqual(['ArrowUp', 'ArrowDown', 'PageDown', 'PageUp', 'KeyX'].map((c) => k(c)), ['max', 'restore', 'next', 'previous', 'close']);
  assert.equal(k('KeyX', {}), null, 'X alone is typed');
  assert.equal(k('PageDown', { altKey: true, ctrlKey: true }), null);
  assert.equal(k('KeyQ'), null);
});

test('0.120.1: a frame\'s box characters go one per cell (boxRuns), the rest in runs', async () => {
  const { boxRuns } = await import('../../src/ui/term-render.ts');
  assert.deepEqual(boxRuns('│ab─┐ c'), [{ text: '│', box: true }, { text: 'ab', box: false }, { text: '─', box: true }, { text: '┐', box: true }, { text: ' c', box: false }]);
  assert.deepEqual(boxRuns('plain'), [{ text: 'plain', box: false }]);
  assert.deepEqual(boxRuns(''), []);
});

test('0.120.1: every device window is titled by its name and type, as Codefix names a computer', async () => {
  const { deviceTitle } = await import('../../src/ui/icons.ts');
  const t = new Topology();
  const kinds = ['pc', 'server', 'router', 'switch', 'linuxrouter', 'cloud'] as const;
  const titles = kinds.map((k) => { const p = t.add(k, 0, 0); return deviceTitle(p.label, p.device); });
  assert.deepEqual(titles.map((s) => s.replace(/^\S+ · /, '')), ['(PC Windows)', '(Servidor GNU/Linux)', '(Router IOS)', '(Switch IOS)', '(Router GNU/Linux)', '(WAN del ISP)']);
});
