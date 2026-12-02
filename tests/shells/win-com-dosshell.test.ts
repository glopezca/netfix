/** 0.102.0: Windows programs as .com (C:\Windows\win.com style), and dosshell (C:\Windows\Command) as the DOS Shell's mc. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Topology } from '../../src/net/topology.ts';
import type { Pc } from '../../src/devices/pc.ts';
import { createShell } from '../../src/shells/factory.ts';
import { registerProgram } from '../../src/shells/programs.ts';

const pc = (): Pc => new Topology().add('pc', 0, 0).device as Pc;
const doc = { es: { synopsis: 'wincom', summary: 'prueba' }, en: { synopsis: 'wincom', summary: 'test' } };

test('a program can be a .com: run with or without it, never as .exe; %PATH% lists its folder once', () => {
  registerProgram({ name: 'wincom', systems: ['windows'], windowsDir: 'Windows', windowsExt: 'com', doc, applies: () => true, run: (c) => { c.out('wincom ok\n'); } });
  const sh = createShell(pc(), 'windows');
  sh.prompt();
  assert.match(sh.run('dir C:\\Windows').join('\n'), /wincom\.com/);
  assert.match(sh.run('wincom').join('\n'), /wincom ok/);
  assert.match(sh.run('wincom.com').join('\n'), /wincom ok/);
  assert.doesNotMatch(sh.run('wincom.exe').join('\n'), /wincom ok/, 'its own extension only');
  const path = sh.run('echo %PATH%').join('');
  assert.equal(path.toLowerCase().split(';').filter((d) => d.trim() === 'c:\\windows').length, 1, `C:\\Windows once: ${path}`);
});

test('dosshell (C:\\Windows\\Command\\DOSSHELL.EXE, in %PATH%) opens Midnight Commander', () => {
  const p = pc();
  const sh = createShell(p, 'windows');
  sh.prompt();
  assert.match(sh.run('dir C:\\Windows\\Command').join('\n'), /DOSSHELL\.EXE/);
  assert.match(sh.run('echo %PATH%').join(''), /C:\\Windows\\Command/);
  for (const name of ['dosshell', 'DOSSHELL.EXE']) {
    const w = createShell(p, 'windows');
    w.prompt();
    w.run(name);
    const text = (w.screenFrame?.(100, 30)?.rows ?? []).map((r) => r.map((s) => s.text).join('')).join('\n');
    assert.match(text, /user/, `${name}: mc on C:\\Users\\user`);
  }
});
