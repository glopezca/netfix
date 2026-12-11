/**
 * Extensions' programs on GNU/Linux (shells/programs.ts): each one the host has, as a /usr/bin program of bash, run
 * with the terminal's user (its credentials, home and working folder) and its output.
 */
import type { CommandFn } from '../bash/types.ts';
import type { Host } from '../devices/host.ts';
import type { Vfs } from '../bash/vfs.ts';
import { programsOn, runProgram, userFiles } from './programs.ts';

export function extensionPrograms(host: Host): [string, CommandFn][] {
  return programsOn(host, 'linux').map((def): [string, CommandFn] => [def.name, function* (ctx) {
    const env = ctx.sh.env;
    const user = env.users().find((u) => u.uid === ctx.cred.uid);
    const files = userFiles(env.fs, ctx.cred, 'linux', user?.home ?? '/', ctx.cwd);
    const call = { host, system: 'linux' as const, argv: ctx.argv, user: user?.name ?? String(ctx.cred.uid), cwd: ctx.cwd, files, out: (t: string) => ctx.out(t), err: (t: string) => ctx.err(t) };
    // 0.106.0: a program that reads its input gets the terminal's lines (with its prompt) or the pipe's.
    return yield* runProgram(def, call, function* (input) {
      const line = yield* ctx.readLine(input.prompt, input.secret);
      return line === null || (line.eof && line.text === '') ? null : line.text;
    });
  }]);
}

/** Each alias of those programs: a symlink beside it in /usr/bin (as /usr/bin/vi → vim). */
export function seedProgramAliases(fs: Vfs, host: Host): void {
  for (const def of programsOn(host, 'linux')) for (const alias of def.aliases ?? []) fs.seed(`/usr/bin/${alias}`, { kind: 'link', target: def.name });
}
