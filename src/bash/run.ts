/** Command resolution (function → builtin → PATH) and execution of functions, programs and scripts. */
import type { DeclArg, Fds, Gen, CommandFn } from './types.ts';
import { DiscardSignal, ExitSignal, ReturnSignal } from './types.ts';
import type { FunctionDef } from './ast.ts';
import type { Interp } from './interp.ts';
import { BUILTINS } from './builtins/index.ts';
import { canAccess, FsError } from './vfs.ts';
import { findInPath, programName } from './path.ts';
import { execCompound } from './exec-compound.ts';
import { writeSink, makeCtx, isGen } from './io.ts';
import { ansiQuote } from './builtins/util.ts';

export type Resolved =
  | { readonly kind: 'function'; readonly def: FunctionDef }
  | { readonly kind: 'builtin'; readonly fn: CommandFn }
  | { readonly kind: 'program'; readonly fn: CommandFn; readonly path: string }
  | { readonly kind: 'script'; readonly path: string }
  | { readonly kind: 'error'; readonly status: number; readonly message: string };

/** Deeper recursion would overflow the JavaScript stack of the browser. */
const MAX_FUNCNEST = 200;

export { findInPath, programName };

function fromFile(sh: Interp, path: string, shown: string): Resolved {
  const node = sh.env.fs.tryLookup(path, sh.cred);
  if (!node) return { kind: 'error', status: 127, message: `${shown}: No such file or directory` };
  if (node.kind === 'dir') return { kind: 'error', status: 126, message: `${shown}: Is a directory` };
  if (!canAccess(node, sh.cred, 1) || !canAccess(node, sh.cred, 4) && !programName(sh.env.fs.readFile(path))) return { kind: 'error', status: 126, message: `${shown}: Permission denied` };
  const prog = programName(sh.env.fs.readFile(path));
  if (prog === undefined) return { kind: 'script', path };
  const fn = sh.env.commands.get(prog) ?? BUILTINS.get(prog);
  return fn ? { kind: 'program', fn, path } : { kind: 'error', status: 126, message: `${shown}: cannot execute binary file: Exec format error` };
}

export function resolveCommand(sh: Interp, name: string, opts: { noFunctions?: boolean; builtinOnly?: boolean } = {}): Resolved {
  if (name.includes('/')) return fromFile(sh, sh.resolvePath(name), name);
  if (!opts.noFunctions && !opts.builtinOnly) {
    const def = sh.functions.get(name);
    if (def) return { kind: 'function', def };
  }
  const b = BUILTINS.get(name);
  if (b && sh.enabledBuiltin(name)) return { kind: 'builtin', fn: b };
  if (opts.builtinOnly) return { kind: 'error', status: 1, message: `builtin: ${name}: not a shell builtin` };
  const path = findInPath(sh, name);
  if (path) return fromFile(sh, path, name);
  // A name with control characters (a CRLF script: `ls\r`) is shown as bash does, $'ls\r'.
  return { kind: 'error', status: 127, message: `${/[\x00-\x1f\x7f]/.test(name) ? ansiQuote(name) : name}: command not found` };
}

export function* runResolved(sh: Interp, r: Resolved, argv: readonly string[], fds: Fds, env: ReadonlyMap<string, string>, decl?: ReadonlyMap<number, DeclArg>): Gen<number> {
  switch (r.kind) {
    case 'error': {
      const handler = r.status === 127 && !(argv[0] ?? '').includes('/') ? sh.functions.get('command_not_found_handle') : undefined;
      if (handler) return yield* callFunction(sh, handler, ['command_not_found_handle', ...argv], fds);
      writeSink(sh, fds.get(2)?.write, r.status === 127 && sh.interactive ? `${r.message}\n` : `${sh.errPrefix()}${r.message}\n`);
      return r.status;
    }
    case 'function': return yield* callFunction(sh, r.def, argv, fds);
    case 'builtin': case 'program': {
      const ctx = { ...makeCtx(sh, argv, fds, env), decl };
      const res = r.fn(ctx);
      return isGen(res) ? yield* res : res;
    }
    case 'script': return yield* runScript(sh, r.path, argv[0] ?? r.path, argv.slice(1), fds, env);
  }
}

export function* callFunction(sh: Interp, def: FunctionDef, argv: readonly string[], fds: Fds): Gen<number> {
  const nest = Number(sh.getVar('FUNCNEST') ?? MAX_FUNCNEST) || MAX_FUNCNEST;
  if (sh.funcNames.length >= Math.min(nest, MAX_FUNCNEST)) {
    sh.error(`${def.name}: maximum function nesting level exceeded (${Math.min(nest, MAX_FUNCNEST)})`);
    throw new DiscardSignal(1);
  }
  const savedArgs = sh.args;
  sh.args = argv.slice(1);
  sh.funcNames.unshift(def.name);
  sh.vars.setArray('FUNCNAME', [...sh.funcNames, ...(sh.interactive ? [] : ['main'])].map((value) => ({ value })), false);
  sh.vars.pushScope();
  try {
    return yield* execCompound(sh, def.body, fds);
  } catch (e) {
    if (e instanceof ReturnSignal) return e.code;
    throw e;
  } finally {
    sh.vars.popScope();
    sh.funcNames.shift();
    sh.args = savedArgs;
    if (sh.funcNames.length) sh.vars.setArray('FUNCNAME', sh.funcNames.map((value) => ({ value })), false);
    else sh.vars.unset('FUNCNAME');
  }
}

/** Linux reads this much of a file for its `#!` line (BINPRM_BUF_SIZE). */
const SHEBANG_BYTES = 256;
/** Interpreters that are scripts themselves, followed at most this deep (BINPRM_MAX_RECURSION), as Linux does. */
const MAX_INTERPRETERS = 4;
/**
 * Scripts running scripts (`#!/usr/bin/env ./self`), per host: on Linux each round's argv grows until execve fails with
 * E2BIG; here the JavaScript stack would overflow first, so the nesting stops long before, with that error.
 */
const MAX_SCRIPT_DEPTH = 40;
const scriptDepth = new WeakMap<object, number>();

export interface Shebang {
  readonly interp: string;
  /** The rest of the line, one argument (Linux does not split it: `env -S` does). */
  readonly arg: string | undefined;
}

/**
 * A `#!` line as the kernel reads it (binfmt_script): spaces and tabs around the interpreter, at most one argument, and
 * a `\r` (a file saved on Windows) kept, so `#!/bin/bash\r` names no interpreter. Null for no `#!` or an empty one.
 */
export function shebangOf(content: string): Shebang | null {
  if (!content.startsWith('#!')) return null;
  const line = (content.slice(2, SHEBANG_BYTES).split('\n')[0] ?? '').replace(/^[ \t]+|[ \t]+$/g, '');
  const m = /^([^ \t]+)(?:[ \t]+(.*))?$/.exec(line);
  return m ? { interp: m[1] ?? '', arg: m[2] || undefined } : null;
}

type Plan =
  | { readonly kind: 'shell' }
  | { readonly kind: 'missing' }
  | { readonly kind: 'bad'; readonly why: string }
  | { readonly kind: 'run'; readonly r: Resolved; readonly argv: readonly string[] };

/** What execve does with a script: run it with the interpreter of its `#!` (following scripts as interpreters), or not. */
function execPlan(sh: Interp, content: string, script: string, args: readonly string[]): Plan {
  const first = shebangOf(content);
  if (!first) return { kind: 'shell' }; // ENOEXEC: bash runs the file itself
  let bang = first;
  let argv = [script, ...args];
  for (let depth = 0; depth < MAX_INTERPRETERS; depth++) {
    argv = [bang.interp, ...(bang.arg === undefined ? [] : [bang.arg]), ...argv];
    // No PATH lookup: a relative interpreter is from the current directory, as for the kernel.
    const r = resolveCommand(sh, bang.interp.includes('/') ? bang.interp : `./${bang.interp}`);
    if (r.kind === 'error' && r.status === 127) return { kind: 'missing' }; // ENOENT (also `#!/bin/bash\r`)
    // ENOEXEC (a file that is no program): bash then runs the script itself, as without #!
    if (r.kind === 'error') return /Exec format/.test(r.message) ? { kind: 'shell' } : { kind: 'bad', why: 'Permission denied' };
    if (r.kind !== 'script') return { kind: 'run', r, argv };
    let text: string;
    try { text = sh.env.fs.readFile(r.path, sh.cred); } catch { return { kind: 'bad', why: 'Permission denied' }; }
    const next = shebangOf(text);
    if (!next) return { kind: 'shell' };
    bang = next;
  }
  return { kind: 'bad', why: 'Too many levels of symbolic links' }; // ELOOP
}

/** `./script`, `/path/script`: its `#!` interpreter, as execve runs it; without one, a non-interactive child shell. */
export function* runScript(sh: Interp, path: string, arg0: string, args: readonly string[], fds: Fds, env: ReadonlyMap<string, string>): Gen<number> {
  let content: string;
  try {
    content = sh.env.fs.readFile(path, sh.cred);
  } catch (e) {
    const msg = e instanceof FsError ? e.message : String(e);
    writeSink(sh, fds.get(2)?.write, `${sh.errPrefix()}${arg0}: ${msg}\n`);
    return 126;
  }
  // The interpreter gets the name execve got: as typed with a slash, else where PATH found it.
  const plan = execPlan(sh, content, arg0.includes('/') ? arg0 : path, args);
  if (plan.kind === 'shell' || plan.kind === 'run') {
    const depth = scriptDepth.get(sh.env) ?? 0;
    if (depth >= MAX_SCRIPT_DEPTH) {
      writeSink(sh, fds.get(2)?.write, `${sh.errPrefix()}${arg0}: Argument list too long\n`);
      return 126;
    }
    scriptDepth.set(sh.env, depth + 1);
    try {
      if (plan.kind === 'shell') return yield* sh.spawn(arg0, args, env).runScriptText(content, fds);
      return yield* runResolved(sh, plan.r, plan.argv, fds, env);
    } finally {
      scriptDepth.set(sh.env, depth);
    }
  }
  // bash 5's words: the line number for a missing interpreter, the shell's name alone for a bad one
  if (plan.kind === 'missing') {
    writeSink(sh, fds.get(2)?.write, `${sh.errPrefix()}${arg0}: cannot execute: required file not found\n`);
    return 127;
  }
  const interp = shebangOf(content)?.interp ?? '';
  writeSink(sh, fds.get(2)?.write, `${sh.interactive ? 'bash' : sh.arg0}: ${arg0}: ${interp}: bad interpreter: ${plan.why}\n`);
  return 126;
}
