/** What the corpus (21-archives, against the real tools) cannot show: hostile archives, owners, limits, prompts and mount. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync, gzipSync } from 'node:zlib';
import { fromBytes, toBytes } from '../../src/core/bytes.ts';
import { bzip2 } from '../../src/core/bzip2.ts';
import { ROOT, type Vfs } from '../../src/bash/vfs.ts';
import { writeTar } from '../../src/bash/coreutils/tar-format.ts';
import { readZip, writeZip, zipEntry } from '../../src/bash/coreutils/zip-format.ts';
import type { Member } from '../../src/bash/coreutils/archive.ts';
import { NOW, makeEnv, runScript } from './harness.ts';

const seed = (fs: Vfs, path: string, bytes: Uint8Array): void => fs.seed(path, { kind: 'file', content: fromBytes(bytes) }, 0o666, 1000, 1000);
const member = (name: string, more: Partial<Member> = {}): Member => ({ name, kind: 'file', mode: 0o644, uid: 0, gid: 0, user: 'root', group: 'root', mtime: NOW, data: toBytes('malo\n'), target: '', ...more });

test('nothing leaves the folder it is unpacked in, nor touches what the user cannot write', () => {
  const env = makeEnv();
  seed(env.fs, '/tmp/m.tar', writeTar([member('../../fuera'), member('/etc/hostname'), member('a/../../otro')]));
  seed(env.fs, '/tmp/m.zip', writeZip(['../../fuera', '/etc/hostname', 'x/../../otro'].map((name) => zipEntry({ name, kind: 'file', mode: 0o644, mtime: NOW }, toBytes('malo\n'), false))));
  const r = runScript('mkdir t z; tar xf m.tar -C t; unzip -q m.zip -d z; cat /etc/hostname; cd t && find . -type f; cd ../z && find . -type f; ls /tmp', { env });
  assert.match(r.out, /pc0\n\.\/etc\/hostname\n\.\/fuera\n\.\/otro\n\.\/etc\/hostname\n\.\/fuera\n\.\/x\/otro\nm\.tar\nm\.zip\nt\nz\n$/);
  assert.match(runScript('tar xPf m.tar /etc/hostname; cat /etc/hostname', { env }).out, /Cannot open: Permission denied[\s\S]*pc0\n$/);
});

test('modes: the umask for a user, all of them with -p; root keeps the owner; a read-only folder still takes its files', () => {
  const env = makeEnv();
  seed(env.fs, '/tmp/m.tar', writeTar([member('d/', { kind: 'dir', mode: 0o555, data: new Uint8Array(0) }), member('d/f', { mode: 0o4777, uid: 1000, gid: 1000 })]));
  assert.equal(runScript("umask 027; tar xf m.tar; stat -c '%a %U' d d/f; chmod 755 d; tar xpf m.tar; stat -c '%a' d/f", { env }).out, '550 alumno\n750 alumno\n4777\n');
  assert.match(runScript('tar tvf m.tar', { env }).out, /^dr-xr-xr-x root\/root +0 2026-/);
});

test('a bomb and a damaged archive stop with a message', () => {
  const env = makeEnv();
  const big = new Uint8Array(20_000_000);
  seed(env.fs, '/tmp/b.gz', new Uint8Array(gzipSync(big)));
  seed(env.fs, '/tmp/b.zip', writeZip([{ ...zipEntry({ name: 'b', kind: 'file', mode: 0o644, mtime: NOW }, toBytes(''), false), method: 8, size: big.length, raw: new Uint8Array(deflateRawSync(big)) }]));
  const zip = writeZip([zipEntry({ name: 'a', kind: 'file', mode: 0o644, mtime: NOW }, toBytes('hola'), true)]);
  zip[zip.indexOf(0x68, 40)] = 0x78;
  seed(env.fs, '/tmp/c.zip', zip);
  const r = runScript('gunzip b.gz; echo $?; unzip b.zip; echo $?; unzip -tq c.zip; echo $?; ls', { env });
  assert.match(r.out, /gzip: b\.gz: File too large\n1\n[\s\S]*File too large \(b\)\n2\n[\s\S]*bad CRC \(a\)\nAt least one error was detected in c\.zip\.\n2\nb\.gz\nb\.zip\nc\.zip\n$/);
  for (let i = 0; i < zip.length; i++) assert.doesNotThrow(() => readZip(zip.slice(0, i)), 'cut anywhere');
});

test('unzip and gzip ask before writing over a file in a terminal', () => {
  const script = 'echo 1 > a; echo 1 > b; zip -q z a b; echo 2 > a; echo 2 > b; unzip z; cat a b; gzip -k a; gzip -k a';
  const r = runScript(script, { tty: true, input: ['r', 'c', 'A', 'n'] });
  assert.match(r.out, /replace a\? \[y\]es, \[n\]o, \[A\]ll, \[N\]one, \[r\]ename: new name: /);
  assert.match(r.out, /replace b\?[^\n]* extracting: b +\n2\n1\ngzip: a\.gz already exists; do you wish to overwrite \(y or n\)\? \tnot overwritten\n$/);
  assert.match(runScript('echo a | gzip', { tty: true }).out, /compressed data not written to a terminal/);
});

test('mount lists the devices, filters by type and mounts nothing', () => {
  const run = (s: string): string => runScript(s).out;
  assert.match(run('mount'), /^sysfs on \/sys type sysfs \([^)]*\)\n[\s\S]*\/dev\/sda1 on \/ type ext4 \(rw,relatime,errors=remount-ro\)\n/);
  assert.equal(run('mount -t ext4; mount | grep -c ^/dev'), '/dev/sda1 on / type ext4 (rw,relatime,errors=remount-ro)\n1\n');
  assert.equal(run('mount /dev/sdb1 /mnt; echo $?'), 'mount: /mnt: must be superuser to use mount.\n       dmesg(1) may have more information after failed mount system call.\n32\n');
  assert.equal(run('mount /mnt; echo $?'), "mount: /mnt: can't find in /etc/fstab.\n1\n");
  assert.match(run('mount -z'), /^mount: invalid option -- 'z'\nTry 'mount --help' for more information\.\n$/);
  const env = makeEnv();
  env.fs.mkdir('/run/user/1000/gvfs', ROOT, true, 0o755);
  assert.match(runScript('mount', { env }).out, /gvfsd-fuse on \/run\/user\/1000\/gvfs type fuse\.gvfsd-fuse/);
});

/** What the real zlib-flate (qpdf 11.9) answers; it is not in the corpus because few machines have it. */
test('zlib-flate, and what file says of it', () => {
  const run = (s: string): string => runScript(s).out;
  assert.equal(run('echo hola | zlib-flate -compress | base64; echo hola | zlib-flate -compress=9 | base64; echo hola | zlib-flate -compress=1 | base64'), 'eJzLyM9J5AIABdkBrw==\neNrLyM9J5AIABdkBrw==\neAHLyM9J5AIABdkBrw==\n');
  assert.equal(run('echo hola | zlib-flate -compress > h.z; file h.z; zlib-flate -uncompress < h.z; echo $?'), 'h.z: zlib compressed data\nhola\n0\n');
  assert.equal(run('echo hola | zlib-flate -uncompress; echo $?'), 'zlib-flate: flate: inflate: data: incorrect header check\n2\n');
  assert.equal(run('echo hola | zlib-flate -compress | head -c 9 | zlib-flate -uncompress; echo $?'), 'hola\nzlib-flate: WARNING: zlib code -5, msg = input stream is complete but output may still be valid\n3\n');
  assert.equal(run('zlib-flate -uncompress < /dev/null; echo $?; echo a | zlib-flate -compress=10; echo $?'), '0\nzlib-flate: flate: deflate: Init: zlib stream error\n2\n');
  assert.match(run('zlib-flate -compress x; echo $?'), /^Usage: zlib-flate \{ -uncompress \| -compress\[=n\] \}\n[\s\S]*\n2\n$/);
  assert.equal(run('echo x marca el sitio > a; file a'), 'a: ASCII text\n');
});

test('bzip2: a bomb stops, and nothing binary goes to the terminal', () => {
  const env = makeEnv();
  seed(env.fs, '/tmp/b.bz2', bzip2(new Uint8Array(20_000_000)));
  assert.match(runScript('bunzip2 b.bz2; echo $?; tar xf b.bz2; echo $?; ls', { env }).out, /bunzip2: File too large\n[\s\S]*Deleting output file b, if it exists\.\n1\n[\s\S]*Child returned status 2[\s\S]*\n2\nb\.bz2\n$/);
  assert.equal(runScript('echo a | bzip2; echo $?', { tty: true }).out, "bzip2: I won't write compressed data to a terminal.\nbzip2: For help, type: `bzip2 --help'.\n1\n");
});
