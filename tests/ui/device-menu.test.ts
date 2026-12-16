/** The device context menu (extension SDK): Abrir, the extensions' entries for that device, then Eliminar. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Topology } from '../../src/net/topology.ts';
import { menuEntries, registerDeviceAction } from '../../src/ui/device-menu.ts';

test('entries: Abrir first, an extension\'s only on the devices it applies to, Eliminar last and only when editable', () => {
  const t = new Topology();
  const pc = t.add('pc', 0, 0);
  const sw = t.add('switch', 100, 0);
  const runs: string[] = [];
  registerDeviceAction({ id: 'xsample-open', label: { es: 'Abrir en Ejemplo', en: 'Open in Sample' }, applies: (p) => p.device.kind === 'pc', run: (p) => { runs.push(p.label); } });
  const labels = (p: typeof pc, editable: boolean): string[] => menuEntries(p, editable, 'es-ES').map((e) => e.label);
  assert.deepEqual(labels(pc, true), ['Abrir', 'Abrir en Ejemplo', 'Eliminar']);
  assert.deepEqual(labels(pc, false), ['Abrir', 'Abrir en Ejemplo'], 'a locked lab deletes nothing');
  assert.deepEqual(labels(sw, true), ['Abrir', 'Eliminar']);
  assert.deepEqual(menuEntries(pc, true, 'en-GB').map((e) => e.label), ['Open', 'Open in Sample', 'Delete']);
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
  assert.deepEqual(entries().map((e) => e.label), ['Abrir', 'Pausar', 'Detener', 'Eliminar']);
  entries().find((e) => e.id === 'pause')?.run?.(srv);
  assert.deepEqual(entries().map((e) => e.label), ['Abrir', 'Reanudar', 'Detener', 'Eliminar'], 'the cmd.exe one still runs, but cannot be paused');
  assert.deepEqual(core(menuEntries(srv, true, 'en-GB')).map((e) => e.label), ['Open', 'Resume', 'Stop', 'Delete']);
  entries().find((e) => e.id === 'stop')?.run?.(srv);
  assert.deepEqual(calls, ['pause', 'stop', 'stop-cmd', 'stop-ping'], 'a live ping is stopped, never paused');
  assert.deepEqual(core(menuEntries(t.add('pc', 50, 0), true, 'es-ES')).map((e) => e.label), ['Abrir', 'Eliminar'], 'nothing running: no entries');
  // Chosen after the program ended (the menu was open meanwhile): no Ctrl+C on an idle shell.
  state = 'running';
  const stop = entries().find((e) => e.id === 'stop');
  state = null;
  calls.length = 0;
  stop?.run?.(srv);
  assert.deepEqual(calls, ['stop-cmd', 'stop-ping'], 'only those still running');
});
