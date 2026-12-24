/** Per-device switches (Configuración tab of each PC, Server and GNU/Linux router), within what the lab allows. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { choosePcSystem, freshApps, onAppsChange, defaultApps, deviceApps, setDeviceApps, customApps, appAvailable, parseApps, labViewOf, APPS_BY_KIND } from '../../src/net/device-apps.ts';
import { setFeature } from '../../src/net/lab-features.ts';
import { Topology } from '../../src/net/topology.ts';
import type { Pc } from '../../src/devices/pc.ts';
import type { Server } from '../../src/devices/server.ts';

test('defaults (0.134.0): a PC has IP, the file explorer and the browser; no mail, SFTP, SSH or service panels; only the terminal of its system', () => {
  assert.deepEqual(defaultApps({ kind: 'pc', os: 'windows' }), ['ip', 'explorer', 'browser', 'windows']);
  assert.deepEqual(defaultApps({ kind: 'pc', os: 'linux' }), ['ip', 'explorer', 'browser', 'linux']);
  assert.deepEqual(defaultApps({ kind: 'server', os: 'linux' }), ['ip', 'ssh', 'dhcp', 'dns', 'http', 'mail', 'files', 'log', 'firewall', 'linux']);
  assert.deepEqual(defaultApps({ kind: 'linuxrouter', os: 'linux' }), ['firewall', 'vpn', 'ssh', 'dhcp', 'dns', 'http', 'mail', 'files', 'log', 'linux']);
  assert.deepEqual(freshApps({ kind: 'server', os: 'linux' }), ['ip', 'files', 'log', 'linux'], 'placed from the palette: no service');
  assert.deepEqual(freshApps({ kind: 'linuxrouter', os: 'linux' }), ['files', 'log', 'linux']);
  assert.deepEqual(APPS_BY_KIND.pc, ['ip', 'explorer', 'sftp', 'browser', 'mail', 'ssh', 'sysctl', 'firewall', 'files', 'log', 'linux', 'windows']);
});

test('a device choice is kept until it equals the defaults again; the defaults follow the system', () => {
  const t = new Topology();
  const pc = t.add('pc', 0, 0).device as Pc;
  setDeviceApps(pc, ['ip', 'browser', 'mail', 'ssh', 'windows']);
  assert.deepEqual(deviceApps(pc), ['ip', 'browser', 'mail', 'ssh', 'windows']);
  setDeviceApps(pc, ['windows', 'browser', 'explorer', 'ip', 'nope' as never]);
  assert.equal(customApps(pc), undefined, 'same as the defaults (in any order, unknown ids dropped): not kept');
  pc.os = 'linux';
  assert.deepEqual(deviceApps(pc), ['ip', 'explorer', 'browser', 'linux']);
});

test('available = allowed by the lab and switched on in the device', () => {
  const t = new Topology();
  const pc = t.add('pc', 0, 0).device as Pc;
  const srv = t.add('server', 0, 0).device as Server;
  assert.equal(appAvailable(pc, 'browser'), true);
  assert.equal(appAvailable(pc, 'mail'), false, 'off in the device');
  assert.equal(appAvailable(srv, 'sysctl'), true, 'the kernel parameters have no box: always there');
  setDeviceApps(srv, freshApps(srv));
  assert.equal(appAvailable(srv, 'sysctl'), true);
  assert.equal(appAvailable(srv, 'firewall'), false, 'not installed');
  t.features = setFeature(t.features, 'server', 'sysctl', false);
  assert.equal(appAvailable(srv, 'sysctl'), false, 'unless the lab takes them away');
  t.features = setFeature(t.features, 'pc', 'apps', false);
  assert.equal(appAvailable(pc, 'browser'), false, 'the lab «apps» switch covers the four PC applications');
  assert.equal(labViewOf(srv).webHideOff, false);
  t.webHideOff = true;
  assert.equal(labViewOf(srv).webHideOff, true);
});

test('untrusted lists: wrong types, unknown or foreign ids and absurd lengths', () => {
  assert.equal(parseApps('ssh', 'pc'), undefined);
  assert.equal(parseApps(Array.from({ length: 500 }, () => 'ssh'), 'pc'), undefined);
  assert.deepEqual(parseApps(['ssh', 'ssh', 'dhcp', 7, 'windows'], 'pc'), ['ssh', 'windows'], 'a PC has no DHCP panel');
  assert.deepEqual(parseApps([], 'server'), []);
});

test('the device choices and the web option travel with the file', () => {
  const t = new Topology();
  const pc = t.add('pc', 0, 0).device as Pc;
  const srv = t.add('server', 0, 0).device as Server;
  setDeviceApps(pc, ['ip', 'sftp', 'browser', 'linux', 'windows']);
  const json = t.toJSON();
  assert.equal(json.devices.find((d) => d.kind === 'server')?.pc?.enabled, undefined, 'defaults are not saved');
  assert.equal(json.webHideOff, undefined);
  t.webHideOff = true;
  const again = Topology.fromJSON(JSON.parse(JSON.stringify(t.toJSON())));
  const pc2 = [...again.placed.values()].find((p) => p.device.kind === 'pc')!.device as Pc;
  assert.deepEqual(deviceApps(pc2), ['ip', 'sftp', 'browser', 'linux', 'windows']);
  assert.equal(again.webHideOff, true);
  assert.equal(labViewOf(pc2).webHideOff, true);
  assert.deepEqual(deviceApps([...again.placed.values()].find((p) => p.label === 'Server0')!.device as Server), deviceApps(srv));
});

test('the system chosen when a PC is placed: its stack and its terminals', () => {
  const t = new Topology();
  const pc = t.add('pc', 0, 0).device as Pc;
  choosePcSystem(pc, 'linux');
  assert.deepEqual([pc.os, deviceApps(pc)], ['linux', ['ip', 'explorer', 'browser', 'linux']]);
  choosePcSystem(pc, 'both');
  assert.deepEqual([pc.os, deviceApps(pc)], ['windows', ['ip', 'explorer', 'browser', 'linux', 'windows']]);
  choosePcSystem(pc, 'windows');
  assert.deepEqual([pc.os, customApps(pc)], ['windows', undefined]);
});

test('a file from before v0.25 (no «enabled»): a PC with a mail account keeps its Correo tab', () => {
  const t = new Topology();
  const pc = t.add('pc', 0, 0).device as Pc;
  pc.mailAccount = { name: 'Ana', address: 'ana@aula.lab', incoming: 'srv', outgoing: 'srv', user: 'ana', password: 'ana1', protocol: 'POP3' };
  const again = Topology.fromJSON(JSON.parse(JSON.stringify(t.toJSON())));
  const pc2 = [...again.placed.values()].find((p) => p.device.kind === 'pc')!.device as Pc;
  assert.ok(deviceApps(pc2).includes('mail'));
});

test('a change of boxes is announced (the open window follows it); the same list is not', () => {
  const t = new Topology();
  const srv = t.add('server', 0, 0).device as Server;
  const seen: unknown[] = [];
  onAppsChange((d) => seen.push(d));
  setDeviceApps(srv, deviceApps(srv));
  assert.equal(seen.length, 0);
  setDeviceApps(srv, freshApps(srv));
  assert.deepEqual(seen, [srv]);
});
