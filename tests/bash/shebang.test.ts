/** `./script` reads its `#!` line as Linux does (binfmt_script), so any interpreter on the host runs it, as in real bash. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { CommandFn } from '../../src/bash/types.ts';
import { shebangOf } from '../../src/bash/run.ts';
import { splitString } from '../../src/bash/coreutils/sysinfo.ts';
import { makeEnv, runScript } from './harness.ts';

/** A registered program that shows the argv it gets, as an interpreter would receive it. */
const showargs: CommandFn = (c) => {
  c.out(`${c.argv.map((a) => `[${a}]`).join(' ')}\n`);
  return 0;
};
const env = (): ReturnType<typeof makeEnv> => makeEnv(new Map([['showargs', showargs]]));
const run = (files: Readonly<Record<string, string>>, line: string): string => {
  const setup = Object.entries(files).map(([name, text]) => `printf '%s' '${text.replaceAll("'", `'\\''`)}' > ${name}; chmod +x ${name}`).join('; ');
  return runScript(`${setup}; ${line}`, { env: env() }).out;
};

test('the #! line as the kernel reads it: interpreter, then the rest of the line as one argument', () => {
  assert.deepEqual(shebangOf('#!/bin/bash\necho'), { interp: '/bin/bash', arg: undefined });
  assert.deepEqual(shebangOf('#!  /usr/bin/env  python3 -u  \n'), { interp: '/usr/bin/env', arg: 'python3 -u' });
  assert.deepEqual(shebangOf('#!/bin/bash\r\n'), { interp: '/bin/bash\r', arg: undefined }, 'a CRLF line keeps its \\r');
  assert.equal(shebangOf('echo hi'), null);
  assert.equal(shebangOf('#!   \n'), null, 'an empty #! is no interpreter');
  assert.equal(shebangOf(`#!/x ${'a'.repeat(300)}`)?.arg?.length, 256 - '#!/x '.length, 'the kernel reads 256 bytes');
});

test('an interpreter by path or through env gets [interpreter, argument, script, args]', () => {
  assert.equal(run({ 't': '#!/usr/bin/showargs -q -v\nbody' }, './t a "b c"'), '[/usr/bin/showargs] [-q -v] [./t] [a] [b c]\n');
  assert.equal(run({ 't': '#!/usr/bin/env showargs\nbody' }, './t x'), '[showargs] [./t] [x]\n');
  assert.equal(run({ 't': '#!/usr/bin/env -S showargs -u "two words"\n' }, './t'), '[showargs] [-u] [two words] [./t]\n', 'env -S splits');
  assert.equal(run({ 't': '#!/bin/showargs\n' }, '/tmp/t'), '[/bin/showargs] [/tmp/t]\n', '/bin is /usr/bin');
  assert.equal(run({ 't': '#!/usr/bin/showargs\n' }, 'PATH=/tmp:$PATH; t 1'), '[/usr/bin/showargs] [/tmp/t] [1]\n', 'found in PATH: its full path');
});

test('shell scripts: #!/bin/bash options apply, #!/bin/sh and no #! still run, bash FILE ignores the line', () => {
  assert.equal(run({ 's': '#!/bin/bash -e\nfalse\necho no' }, './s; echo "st=$?"'), 'st=1\n', '-e stops at false');
  assert.equal(run({ 's': '#!/bin/sh\necho "$0 $1"' }, './s uno'), './s uno\n');
  assert.equal(run({ 's': 'echo plain $#' }, './s a b'), 'plain 2\n', 'no #!: bash runs it itself');
  assert.equal(run({ 's': '#!/usr/bin/showargs\necho by bash' }, 'bash s'), 'by bash\n');
  assert.equal(run({ 's': '#!/bin/bash -x\necho traced' }, './s 2>&1'), '+ echo traced\ntraced\n');
});

test('interpreters that cannot run: bash 5\'s messages and statuses (checked against real bash)', () => {
  const bad = (files: Readonly<Record<string, string>>, line = './t; echo "st=$?"'): string => run(files, `${line} 2>&1`);
  assert.equal(bad({ 't': '#!/usr/bin/nope\n' }), 'script.sh: line 1: ./t: cannot execute: required file not found\nst=127\n');
  assert.equal(bad({ 't': '#!/bin/bash\r\necho hi\r\n' }), 'script.sh: line 1: ./t: cannot execute: required file not found\nst=127\n', 'a CRLF file: /bin/bash\\r');
  assert.equal(bad({ 't': '#!/tmp\n' }), 'script.sh: ./t: /tmp: bad interpreter: Permission denied\nst=126\n');
  assert.equal(bad({ 't': '#!/tmp/i\n', 'i': '#!/tmp/t\n' }), 'script.sh: ./t: /tmp/i: bad interpreter: Too many levels of symbolic links\nst=126\n', 'interpreters that run each other');
  assert.equal(run({ 't': '#!/tmp/i arg\nbody', 'i': '#!/usr/bin/showargs\n' }, './t z'), '[/usr/bin/showargs] [/tmp/i] [arg] [./t] [z]\n', 'an interpreter script runs through its own #!');
  assert.equal(run({ 't': '#!/tmp/p x\necho run by bash $1', 'p': 'echo never\n' }, './t z'), 'run by bash z\n', 'an interpreter that is no program (ENOEXEC): bash runs the file itself');
  assert.equal(run({ 't': '#!\necho empty' }, './t'), 'empty\n');
  // A script that runs itself through env: on Linux argv grows each round until execve fails (E2BIG); never a crash here.
  assert.match(bad({ 't': '#!/usr/bin/env ./t\n' }), /\.\/t: Argument list too long\nst=126\n$/);
});

test('env -S splits as GNU env: quotes, backslashes, empty words, after -i and VAR=', () => {
  assert.deepEqual(splitString(`a  'b c' "d \\"e\\"" f\\ g '' x"y"z`), ['a', 'b c', 'd "e"', 'f g', '', 'xyz']);
  assert.equal(runScript(`env -i -S'showargs  "x y"' B`, { env: env() }).out, '[showargs] [x y] [B]\n');
  assert.match(runScript(`env -i A=1 -S'showargs' 2>&1`, { env: env() }).out, /-Sshowargs/, 'after VAR=, as GNU env: a command named -S…');
});
