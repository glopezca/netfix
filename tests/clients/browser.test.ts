/** 0.137.1: what the browser tells the server it takes; curl says its own. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BrowserEngine } from '../../src/clients/browser.ts';
import { parseIp } from '../../src/core/ip.ts';
import type { Pc } from '../../src/devices/pc.ts';
import { Topology } from '../../src/net/topology.ts';
import { createShell } from '../../src/shells/factory.ts';

test('the browser asks for HTML first, on every request; curl takes anything', () => {
  const t = new Topology();
  const [pc, srv] = [t.add('pc', 0, 0).device as Pc, t.add('pc', 0, 0).device as Pc];
  const sw = t.add('switch', 0, 0).device;
  [pc, srv].forEach((d, i) => {
    t.connect({ device: d.id, port: 'FastEthernet0' }, { device: sw.id, port: `FastEthernet0/${i + 1}` });
    d.setStatic({ ip: parseIp(`10.0.0.${i + 1}`)!, prefix: 24 });
  });
  t.settle();
  const got: (string | undefined)[] = [];
  srv.tcp.listen(8000, (req) => {
    if (req.app !== 'HTTP' || req.kind !== 'request') return null;
    got.push(req.headers?.['accept']);
    const to = req.path === '/' ? { headers: { location: '/otra' } } : {};
    return { app: 'HTTP', kind: 'response', status: req.path === '/' ? 302 : 200, reason: 'OK', server: '', contentType: 'text/html', body: 'hola', ...to };
  });
  const web = new BrowserEngine(pc);
  assert.equal(web.open('http://10.0.0.2:8000/').kind, 'page');
  web.open('http://10.0.0.2:8000/otra', { method: 'POST', form: [['a', '1']] });
  createShell(pc, 'linux').run('curl -s http://10.0.0.2:8000/otra');
  assert.equal(got.length, 4, 'a page, where it sends, a form and curl');
  for (const accept of got.slice(0, 3)) assert.match(accept ?? '', /^text\/html,/);
  assert.equal(got[3], '*/*');
});
