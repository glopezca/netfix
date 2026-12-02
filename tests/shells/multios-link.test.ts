/** 0.101.0: a MultiOS PC's GNU/Linux user finds the Windows user's folder at ~/Windows (a link), as WSL users keep one. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Topology } from '../../src/net/topology.ts';
import type { Pc } from '../../src/devices/pc.ts';
import { choosePcSystem } from '../../src/net/device-apps.ts';
import { createShell } from '../../src/shells/factory.ts';
import { hostSystem } from '../../src/shells/host-system.ts';

const pc = (system: 'linux' | 'windows' | 'both'): Pc => {
  const p = new Topology().add('pc', 0, 0).device as Pc;
  choosePcSystem(p, system);
  return p;
};

test('MultiOS: ~/Windows takes bash to C:\\Users\\user, and what is saved there cmd.exe sees', () => {
  const p = pc('both');
  const bash = createShell(p, 'linux');
  assert.match(bash.run('ls -ld ~/Windows').join('\n'), /Windows(\x1B\[0m)? -> \/mnt\/c\/Users\/user/);
  assert.equal(bash.run('cd ~/Windows && pwd -P').join('\n').trim(), '/mnt/c/Users/user');
  bash.run('echo hola > ~/Windows/nota.txt');
  assert.match(createShell(p, 'windows').run('type nota.txt').join('\n'), /hola/);
});

test('only on MultiOS, and never over something already there', () => {
  for (const system of ['linux', 'windows'] as const) {
    const p = pc(system);
    hostSystem(p);
    assert.equal(hostSystem(p).fs.tryLookup(`/home/alumno/Windows`, undefined, false), undefined, system);
  }
  const p = pc('linux');
  createShell(p, 'linux').run('mkdir ~/Windows');
  choosePcSystem(p, 'both'); // Windows added later: its disk and the link are made then, but a folder of that name stays
  hostSystem(p);
  assert.equal(hostSystem(p).fs.tryLookup('/home/alumno/Windows', undefined, false)?.kind, 'dir');
});
