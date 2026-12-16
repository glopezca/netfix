/**
 * 0.113.0: a terminal's command running, paused and resumed (a host page's Pause and Stop), and the activity a device
 * shows on the canvas.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Topology } from '../../src/net/topology.ts';
import type { Pc } from '../../src/devices/pc.ts';
import type { Switch } from '../../src/devices/switch.ts';
import { createShell } from '../../src/shells/factory.ts';
import { choosePcSystem } from '../../src/net/device-apps.ts';
import { parseIp } from '../../src/core/ip.ts';
import { deviceActivity, registerDeviceActivity } from '../../src/ui/device-activity.ts';

function lab(): [Pc, Pc] {
  const t = new Topology();
  const sw = t.add('switch', 0, 0).device as Switch;
  const pcs = [0, 1].map((i) => {
    const pc = t.add('pc', 0, 0).device as Pc;
    choosePcSystem(pc, 'linux');
    t.connect({ device: pc.id, port: 'FastEthernet0' }, { device: sw.id, port: `FastEthernet0/${i + 1}` });
    pc.setStatic({ ip: parseIp(`10.0.0.${i + 1}`) ?? 0, prefix: 24 });
    return pc;
  }) as [Pc, Pc];
  t.settle();
  return pcs;
}

const tick = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

test('running while a command reads its input or waits; paused, a wait ends only when resumed', async () => {
  const [a, b] = lab();
  const sh = createShell(a, 'linux');
  sh.liveWaits = true;
  assert.equal(sh.running?.(), false, 'at the prompt');
  sh.setPaused?.(true);
  assert.equal(sh.paused?.(), false, 'nothing running: nothing to pause');
  sh.run('read nombre');
  assert.equal(sh.running?.(), true, 'reading its input');
  assert.equal(sh.canPause?.(), true, 'its own command: pausable');
  sh.setPaused?.(true);
  assert.deepEqual(sh.run('ana'), [], 'typed while paused: kept');
  assert.equal(sh.running?.(), true);
  sh.setPaused?.(false);
  assert.deepEqual(await sh.later?.(), [], 'resumed: the line read');
  assert.deepEqual(sh.run('echo "hola $nombre"'), ['hola ana']);
  sh.run('nc -l 6000 <<< hola'); // in a pipeline nc -l does not wait live
  assert.equal(sh.running?.(), true, 'waiting live for a connection');
  sh.setPaused?.(true);
  assert.equal(sh.paused?.(), true);
  const client = createShell(b, 'linux');
  assert.deepEqual(client.run('echo soy-b | nc -w 3 10.0.0.1 6000'), ['hola']);
  const out = sh.later?.();
  let done = false;
  void out?.then(() => { done = true; });
  await tick(200);
  assert.equal(done, false, 'paused: what came is not printed yet');
  sh.setPaused?.(false);
  assert.deepEqual(await out, ['soy-b'], 'resumed: the program goes on');
  assert.equal(sh.running?.(), false);
});

test('Ctrl+C ends a paused command, the lines typed meanwhile with it', () => {
  const [a] = lab();
  const sh = createShell(a, 'linux');
  sh.liveWaits = true;
  sh.run('read x');
  sh.setPaused?.(true);
  sh.run('echo nunca');
  sh.interrupt?.();
  assert.equal(sh.paused?.(), false);
  assert.equal(sh.running?.(), false);
  assert.deepEqual(sh.run('echo $x-fin'), ['-fin'], 'nothing typed while paused was run');
});

test('a device\'s activity: running wins over paused; none without a source saying so', () => {
  const [a, b] = lab();
  assert.equal(deviceActivity(a), null);
  registerDeviceActivity((d) => (d === a ? 'paused' : null));
  registerDeviceActivity((d) => (d === a ? 'running' : d === b ? 'paused' : null));
  assert.equal(deviceActivity(a), 'running');
  assert.equal(deviceActivity(b), 'paused');
});

test('0.114.0: a device\'s runs count in its activity; an ended one does not', async () => {
  const { registerDeviceRuns } = await import('../../src/ui/device-activity.ts');
  const [a] = lab();
  let state: 'running' | 'paused' | null = 'paused';
  registerDeviceRuns((d) => (d === a ? [{ state: () => state, stop: () => undefined }] : []));
  assert.equal(deviceActivity(a), 'paused');
  state = null;
  assert.equal(deviceActivity(a), null);
});
