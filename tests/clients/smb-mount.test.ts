/**
 * 0.133.0: an SMB share mounted as a folder of the PC's disk: under /run/user/UID/gvfs on GNU/Linux (Ubuntu's Files)
 * and as a drive's folder on Windows; the file operations reach the share and the server's permissions decide.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EXAMPLES } from '../../src/net/examples.ts';
import { createShell } from '../../src/shells/factory.ts';
import type { Host } from '../../src/devices/host.ts';
import { hostSystem, hostUsers } from '../../src/shells/host-system.ts';
import { runSteps } from '../../src/net/live-wait.ts';
import { ANONYMOUS } from '../../src/clients/smb-client.ts';
import { gvfsMount, gvfsMounts, gvfsPath, parseAddress, shownPath, smbShareSteps } from '../../src/clients/smb-mount.ts';
import { FsError } from '../../src/bash/vfs.ts';
import { exportFiles } from '../../src/bash/vfs-persist.ts';
import { freeDrives, mapDriveSteps, mappedDrives, unmapDrive } from '../../src/shells/win-smb.ts';

function lab() {
  const t = EXAMPLES.find((e) => e.id === 'samba')!.build();
  const srv = t.byLabel('SRV') as Host;
  const pc = t.byLabel('PC1') as Host;
  const user = hostUsers(pc).find((u) => u.uid >= 1000)!;
  const onSrv = (cmd: string): string => createShell(srv, 'linux', 'root').run(cmd).join('\n');
  return { t, srv, pc, user, fs: hostSystem(pc).fs, onSrv };
}

test('gvfs: //srv/publico mounts at /run/user/UID/gvfs/smb-share:server=srv,share=publico, owned by the user', () => {
  const { pc, user, fs, onSrv } = lab();
  const ref = runSteps(pc.hooks, smbShareSteps(pc, 'srv', 'publico', ANONYMOUS));
  if (typeof ref === 'string') return assert.fail(ref);
  const path = gvfsMount(fs, user, 'SRV', 'publico', ref);
  assert.equal(path, `/run/user/${user.uid}/gvfs/smb-share:server=srv,share=publico`);
  assert.deepEqual(gvfsMounts(fs, user.uid).map((m) => [m.server, m.share]), [['srv', 'publico']]);
  const st = fs.stat(path, user);
  assert.equal(st.uid, user.uid);
  assert.equal(st.mode, 0o700);
  fs.mkdir(`${path}/docs`, user);
  fs.writeFile(`${path}/docs/nota.txt`, 'hola\n', user);
  assert.equal(onSrv('cat /srv/samba/publico/docs/nota.txt'), 'hola');
  assert.deepEqual(fs.readdir(`${path}/docs`, user), ['nota.txt']);
  assert.equal(fs.readFile(`${path}/docs/nota.txt`, user), 'hola\n');
  fs.rename(`${path}/docs/nota.txt`, `${path}/docs/leeme.txt`, user);
  assert.equal(onSrv('ls --color=never /srv/samba/publico/docs'), 'leeme.txt');
  fs.remove(`${path}/docs`, user, true);
  assert.equal(onSrv('ls --color=never /srv/samba/publico'), '');
  // another user of the PC cannot go into it
  assert.throws(() => fs.readdir(path, { uid: 1234, gid: 1234 }), (e: unknown) => e instanceof FsError && e.code === 'EACCES');
  fs.unmount(path);
  assert.deepEqual(gvfsMounts(fs, user.uid), []);
});

test('gvfs: the server decides (wrong password, a share that is not there, a server that is not found)', () => {
  const { pc } = lab();
  assert.equal(runSteps(pc.hooks, smbShareSteps(pc, 'srv', 'profes', { user: 'ana', password: 'mal' })), 'NT_STATUS_LOGON_FAILURE');
  assert.equal(runSteps(pc.hooks, smbShareSteps(pc, 'srv', 'nada', ANONYMOUS)), 'NT_STATUS_BAD_NETWORK_NAME');
  assert.equal(runSteps(pc.hooks, smbShareSteps(pc, 'nadie', 'publico', ANONYMOUS)), 'NAME_NOT_FOUND');
  assert.equal(typeof runSteps(pc.hooks, smbShareSteps(pc, 'srv', 'profes', { user: 'ana', password: 'ana1' })), 'object');
});

test('gvfs: names that are not a server or share, and real files, are never mounted over', () => {
  const { user, fs } = lab();
  assert.equal(gvfsPath(user.uid, '../etc', 'x'), null);
  assert.equal(gvfsPath(user.uid, 'srv', 'a/b'), null);
  assert.throws(() => fs.mountRemote('/etc', { list: () => [], read: () => undefined, write: () => undefined, remove: () => undefined, owner: user }), /File exists/);
  fs.unmount('/var/www/html'); // a service's folder is not a remote tree: unmount leaves it
  fs.unmount('/etc');
  assert.ok(fs.exists('/etc'));
});

test('Windows: the explorer\'s drive is a net use mapping (same list, freed letters)', () => {
  const { t } = lab();
  const win = t.byLabel('PC0') as Host;
  assert.equal(freeDrives(win)[0], 'Z:');
  assert.equal(runSteps(win.hooks, mapDriveSteps(win, 'Y:', 'srv', 'publico', ANONYMOUS)), 'NT_STATUS_OK');
  assert.match(createShell(win, 'windows').run('net use').join('\n'), /OK {11}Y: {8}\\\\srv\\publico/);
  assert.ok(!freeDrives(win).includes('Y:'));
  assert.deepEqual(mappedDrives(win).map((m) => m.local), ['Y:']);
  unmapDrive(win, 'Y:');
  assert.deepEqual(mappedDrives(win), []);
});

test('the address bar: // and smb:// on GNU/Linux, \\\\ on Windows; and how a folder is shown', () => {
  assert.deepEqual(parseAddress('linux', 'smb://srv/publico/docs/', '/home/alumno'), { kind: 'share', server: 'srv', share: 'publico', rest: 'docs' });
  assert.deepEqual(parseAddress('linux', '//srv/publico', '/home/alumno'), { kind: 'share', server: 'srv', share: 'publico', rest: '' });
  assert.deepEqual(parseAddress('linux', '\\\\srv\\publico', '/home/alumno'), { kind: 'bad' }, 'backslashes are Windows\'');
  assert.deepEqual(parseAddress('linux', '~/Documentos/../x', '/home/alumno'), { kind: 'path', path: '/home/alumno/x' });
  assert.deepEqual(parseAddress('windows', '\\\\SRV\\profes\\notas', ''), { kind: 'share', server: 'SRV', share: 'profes', rest: 'notas' });
  assert.deepEqual(parseAddress('windows', '//srv/publico', ''), { kind: 'bad' });
  assert.deepEqual(parseAddress('windows', 'z:\\docs', ''), { kind: 'path', path: '/mnt/z/docs' });
  assert.deepEqual(parseAddress('linux', 'smb://../etc', '/h'), { kind: 'bad' });
  assert.deepEqual(parseAddress('linux', 'smb://srv/publico/../../../../etc', '/h'), { kind: 'bad' }, 'never above the share');
  assert.deepEqual(parseAddress('linux', '//srv/publico/./docs', '/h'), { kind: 'bad' });
  assert.deepEqual(parseAddress('windows', '\\\\srv\\publico\\..\\x', ''), { kind: 'bad' });
  assert.equal(shownPath('windows', '/mnt/z/docs/a', 1000), 'Z:\\docs\\a');
  assert.equal(shownPath('windows', '/mnt/c', 1000), 'C:\\');
  assert.equal(shownPath('linux', '/run/user/1000/gvfs/smb-share:server=srv,share=publico/docs', 1000), 'smb://srv/publico/docs');
  assert.equal(shownPath('linux', '/run/user/1000/gvfs/smb-share:server=srv,share=publico', 1000), 'smb://srv/publico/');
  assert.equal(shownPath('linux', '/home/alumno', 1000), '/home/alumno');
});

test('review: a folder never moves into a share, a link never redirects a mount, a link loop ends, the mount is never saved', () => {
  const { pc, user, fs, onSrv } = lab();
  const ref = runSteps(pc.hooks, smbShareSteps(pc, 'srv', 'publico', ANONYMOUS));
  if (typeof ref === 'string') return assert.fail(ref);
  const path = gvfsMount(fs, user, 'srv', 'publico', ref);
  fs.mkdir(`${user.home}/docs`, user);
  assert.throws(() => fs.rename(`${user.home}/docs`, `${path}/docs`, user), /Operation not permitted/);
  assert.ok(fs.exists(`${user.home}/docs`), 'the folder stays where it was');
  fs.chmod(path, 0o750, user);
  assert.ok(!exportFiles(fs).some((f) => f.path.startsWith(path)), 'a mounted share is not the lab\'s');
  // a link loop on the server: the tree stops after a few dozen folders
  onSrv('ln -s . /srv/samba/publico/loop');
  assert.ok(fs.tryLookup(`${path}${'/loop'.repeat(5)}`, user), 'a few levels are followed');
  assert.equal(fs.tryLookup(`${path}${'/loop'.repeat(40)}`, user), undefined);
  fs.unmount(path);
  // the user owns /run/user/UID: a link put in gvfs's place does not take the mount elsewhere
  fs.rename(`/run/user/${user.uid}/gvfs`, `/run/user/${user.uid}/old`, user);
  fs.symlink('/tmp', `/run/user/${user.uid}/gvfs`, user);
  assert.throws(() => gvfsMount(fs, user, 'srv', 'publico', ref), /Operation not permitted/);
  assert.ok(!fs.exists('/tmp/smb-share:server=srv,share=publico'));
  assert.throws(() => fs.mountRemote(`/run/user/${user.uid}/gvfs/x`, { list: () => [], read: () => undefined, write: () => undefined, remove: () => undefined, owner: user }), /Operation not permitted/);
});
