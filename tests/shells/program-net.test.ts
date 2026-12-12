/**
 * 0.108.0: an extension program's TCP sockets (call.net) and its waits ({ until, ms }): a server program in one
 * terminal waits for a connection while another host's program sends it a message and gets the reply.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Topology } from '../../src/net/topology.ts';
import type { Pc } from '../../src/devices/pc.ts';
import type { Switch } from '../../src/devices/switch.ts';
import { createShell } from '../../src/shells/factory.ts';
import { choosePcSystem } from '../../src/net/device-apps.ts';
import { registerProgram, type ProgramCall, type ProgramRun } from '../../src/shells/programs.ts';
import { parseIp } from '../../src/core/ip.ts';
import { programNet } from '../../src/shells/program-net.ts';

const ip = (s: string): number => parseIp(s) ?? 0;
const doc = { es: { synopsis: 'x', summary: 'x' }, en: { synopsis: 'x', summary: 'x' } };

/** escucha PORT [MS]: takes one message, answers «eco:…», says what it got; or «nada» when MS pass. */
function* escucha(call: ProgramCall): ProgramRun {
  const port = Number(call.argv[1]);
  const got: string[] = [];
  if (!call.net.listen(port, (text, peer) => { got.push(`${text} (${peer.ip})`); return `eco:${text}`; })) { call.err('en uso\n'); return 1; }
  try {
    const r = yield { until: () => got.length > 0, ms: Number(call.argv[2] ?? 60_000) };
    call.out(r === null ? 'nada\n' : `recibido: ${got[0]}\n`);
    return 0;
  } finally {
    call.net.unlisten(port);
  }
}

/** manda HOST PORT TEXT: the reply, or why it did not go. */
function manda(call: ProgramCall): number {
  const r = call.net.send(call.argv[1] ?? '', Number(call.argv[2]), call.argv[3] ?? '', 2000);
  call.out('reply' in r ? `${r.reply}\n` : `error: ${r.error}\n`);
  return 'reply' in r ? 0 : 1;
}

registerProgram({ name: 'escucha', systems: ['linux'], doc, applies: () => true, run: escucha });
registerProgram({ name: 'manda', systems: ['linux'], doc, applies: () => true, run: manda });
/** siempre: waits for ever (a buggy program). */
registerProgram({ name: 'siempre', systems: ['linux'], doc, applies: () => true, run: function* siempre(): ProgramRun { for (;;) yield { until: () => false, ms: 1 }; } });

function lab(): { a: Pc; b: Pc } {
  const t = new Topology();
  const sw = t.add('switch', 0, 0).device as Switch;
  const [a, b] = [0, 1].map((i) => {
    const pc = t.add('pc', 0, 0).device as Pc;
    choosePcSystem(pc, 'linux');
    t.connect({ device: pc.id, port: 'FastEthernet0' }, { device: sw.id, port: `FastEthernet0/${i + 1}` });
    pc.setStatic({ ip: ip(`10.0.0.${i + 1}`), prefix: 24 });
    return pc;
  }) as [Pc, Pc];
  t.settle();
  return { a, b };
}

test('a server program waits in its terminal; another host\'s message reaches it and gets its reply', async () => {
  const { a, b } = lab();
  const server = createShell(a, 'linux');
  server.liveWaits = true;
  assert.deepEqual(server.run('escucha 7000'), []);
  assert.equal(server.prompt(), '', 'busy: no prompt while it waits');
  assert.match(createShell(a, 'linux').run('ss -tlnp').join('\n'), /LISTEN 0 +5 +0\.0\.0\.0:7000 +0\.0\.0\.0:\* +users:\(\("escucha",pid=11000,fd=3\)\)/, 'ss shows it');
  assert.deepEqual(createShell(b, 'linux').run('manda 10.0.0.1 7000 hola'), ['eco:hola']);
  assert.deepEqual(await server.later(), ['recibido: hola (10.0.0.2)']);
  assert.deepEqual(createShell(b, 'linux').run('manda 10.0.0.1 7000 otra'), ['error: refused'], 'ended: the port is closed again');
});

test('without a terminal the wait is fast-forwarded and times out; Ctrl+C closes the port', () => {
  const { a } = lab();
  assert.deepEqual(createShell(a, 'linux').run('escucha 7001 1000'), ['nada']);
  const server = createShell(a, 'linux');
  server.liveWaits = true;
  server.run('escucha 7002');
  server.interrupt();
  assert.deepEqual(createShell(a, 'linux').run('manda 127.0.0.1 7002 x'), ['error: refused']);
  assert.deepEqual(createShell(a, 'linux').run('manda nohay.lab 7002 x'), ['error: unresolved']);
});

test('the well-known ports stay the services\'; a run closes only its own port; a wait with no terminal ends', () => {
  const { a } = lab();
  assert.deepEqual(createShell(a, 'linux').run('escucha 80 10 2>&1'), ['en uso'], 'below 1024: the services\'');
  const server = createShell(a, 'linux');
  server.liveWaits = true;
  server.run('escucha 7100');
  const other = programNet(a, 'otro');
  assert.equal(other.listen(7100, () => ''), false, 'taken');
  other.unlisten(7100);
  assert.match(createShell(a, 'linux').run('ss -tlnp').join('\n'), /:7100 .*"escucha"/, 'another run cannot close it');
  server.interrupt?.();
  assert.deepEqual(createShell(a, 'linux').run('siempre | cat; echo "${PIPESTATUS[0]}"'), ['124'], 'stopped, as timeout(1) would');
});
