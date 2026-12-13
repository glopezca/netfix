/**
 * 0.109.0: nc's data modes: `nc -l PORT` waits in a terminal, prints what a client sends and answers with its standard
 * input; `nc HOST PORT` sends its standard input and prints the reply. Enough for a chat in bash.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Topology } from '../../src/net/topology.ts';
import type { Pc } from '../../src/devices/pc.ts';
import type { Switch } from '../../src/devices/switch.ts';
import { createShell } from '../../src/shells/factory.ts';
import { choosePcSystem } from '../../src/net/device-apps.ts';
import { parseIp } from '../../src/core/ip.ts';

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

test('nc -l answers with its input and prints what came; nc HOST PORT sends and prints the reply', async () => {
  const [a, b] = lab();
  const server = createShell(a, 'linux');
  server.liveWaits = true;
  server.run('echo "bienvenido" > hola.txt');
  assert.deepEqual(server.run('nc -l 6000 < hola.txt'), []);
  assert.match(createShell(a, 'linux').run('ss -tlnp').join('\n'), /0\.0\.0\.0:6000 .*"nc"/);
  const client = createShell(b, 'linux');
  assert.deepEqual(client.run('echo "soy b" | nc 10.0.0.1 6000; echo "estado $?"'), ['bienvenido', 'estado 0']);
  assert.deepEqual(await server.later?.(), ['soy b']);
  assert.deepEqual(client.run('echo otra | nc -w 2 10.0.0.1 6000'), ['nc: connect to 10.0.0.1 port 6000 (tcp) failed: Connection refused'], 'one connection, then it ends');
  assert.deepEqual(client.run('nc nohay.lab 6000 < /dev/null'), ['nc: getaddrinfo for host "nohay.lab" port 6000: Name or service not known']);
});

test('nc -lk keeps listening until Ctrl+C; -w ends a wait with nobody; a bash loop of nc -l is a server', async () => {
  const [a, b] = lab();
  const server = createShell(a, 'linux');
  server.liveWaits = true;
  server.run('nc -lk 6001 < /dev/null');
  const client = createShell(b, 'linux');
  client.run('echo uno | nc 10.0.0.1 6001');
  assert.deepEqual(await server.later?.(), ['uno']);
  client.run('echo dos | nc 10.0.0.1 6001');
  assert.deepEqual(await server.later?.(), ['dos']);
  server.interrupt?.();
  assert.deepEqual(createShell(a, 'linux').run('nc -l -w 1 6002 < /dev/null; echo "estado $?"'), ['estado 1']);
  assert.deepEqual(createShell(a, 'linux').run('nc -l 80 < /dev/null'), ['nc: Permission denied']);
  const loop = createShell(a, 'linux');
  loop.liveWaits = true;
  loop.run('n=0; while (( n < 2 )); do n=$((n + 1)); nc -l 6003 <<< "respuesta $n" > recibido.txt; echo "llega: $(cat recibido.txt)"; done; echo fin');
  assert.deepEqual(client.run('echo a | nc 10.0.0.1 6003'), ['respuesta 1']);
  assert.deepEqual(await loop.later?.(), ['llega: a']);
  assert.deepEqual(client.run('echo b | nc 10.0.0.1 6003'), ['respuesta 2']);
  assert.deepEqual(await loop.later?.(), ['llega: b', 'fin']);
});

test('a script run with bash waits live as its terminal: a server loop of nc -l', async () => {
  const [a, b] = lab();
  const server = createShell(a, 'linux');
  server.liveWaits = true;
  server.run('printf \'%s\\n\' \'while true; do nc -l 6004 <<< "ok" > r.txt; echo "llega: $(cat r.txt)"; done\' > srv.sh');
  assert.deepEqual(server.run('bash srv.sh'), []);
  assert.deepEqual(createShell(b, 'linux').run('echo uno | nc 10.0.0.1 6004'), ['ok']);
  assert.deepEqual(await server.later?.(), ['llega: uno']);
  assert.deepEqual(createShell(b, 'linux').run('echo dos | nc 10.0.0.1 6004'), ['ok']);
  assert.deepEqual(await server.later?.(), ['llega: dos']);
  server.interrupt?.();
});
