/**
 * `ftp` on GNU/Linux (0.128.0): tnftp, once its package is installed (apt or the device's settings). Its options, then
 * the client (ftp-cli.ts) at its prompt on the terminal, or reading its standard input (ftp -n host <<EOF … EOF).
 */
import type { CommandFn, Ctx, Gen } from '../bash/types.ts';
import type { Host } from '../devices/host.ts';
import { hasPackage } from '../net/host-packages.ts';
import { joinPath } from '../clients/sftp-client.ts';
import { FTP_PORT } from '../clients/ftp-client.ts';
import { FsError } from '../bash/vfs.ts';
import { stepsIn } from './live-steps.ts';
import { FtpCli, type FtpLocal } from './ftp-cli.ts';
import { globTest } from './ftp-cli-text.ts';

const USAGE = 'usage: ftp [-46AadefginpRtVv] [-N NETRC] [-o OUTPUT] [-P PORT] [-q QUITTIME]\n           [-r RETRY] [-s SRCADDR] [-T DIR,MAX[,INC]] [-x XFERSIZE]\n           [[USER@]HOST [PORT]]\n';

interface Options {
  readonly login: boolean;
  readonly interactive: boolean;
  readonly passive: boolean;
  readonly host?: string;
  readonly user?: string;
  readonly port: number;
}

/** -n no auto-login, -i no mget/mput questions, -A active mode, -p passive (the default); [user@]host [port]. */
function options(argv: readonly string[]): Options | string {
  let login = true;
  let interactive = true;
  let passive = true;
  const rest: string[] = [];
  for (const a of argv) {
    if (!a.startsWith('-') || a === '-') rest.push(a);
    else for (const f of a.slice(1)) {
      if (f === 'n') login = false;
      else if (f === 'i') interactive = false;
      else if (f === 'A') passive = false;
      else if (!'46adefgpRtVv'.includes(f)) return `ftp: invalid option -- '${f}'\n${USAGE}`;
    }
  }
  const [dest, port] = rest;
  const at = dest?.lastIndexOf('@') ?? -1;
  const portNumber = port === undefined ? FTP_PORT : Number(port);
  if (rest.length > 2 || !Number.isInteger(portNumber) || portNumber < 1 || portNumber > 65535) return USAGE;
  return { login, interactive, passive, host: at >= 0 ? dest?.slice(at + 1) : dest, user: at >= 0 ? dest?.slice(0, at) : undefined, port: portNumber };
}

function reason(e: unknown): string {
  if (!(e instanceof FsError)) throw e;
  return e.code === 'EACCES' ? 'Permission denied' : e.code === 'EISDIR' ? 'Is a directory' : 'No such file or directory';
}

/** The local folder, as the terminal's user (its permissions). */
function linuxLocal(ctx: Ctx): FtpLocal {
  const fs = ctx.sh.env.fs;
  let cwd = ctx.cwd;
  const path = (name: string): string => joinPath(cwd, name);
  return {
    here: () => cwd,
    cd: (dir) => {
      const to = joinPath(cwd, dir ?? ctx.env.get('HOME') ?? '/');
      if (fs.tryLookup(to, ctx.cred)?.kind !== 'dir') return 'No such file or directory';
      cwd = to;
      return null;
    },
    read: (name) => { try { return fs.readFile(path(name), ctx.cred); } catch (e) { return { error: reason(e) }; } },
    write: (name, data) => { try { fs.writeFile(path(name), data, ctx.cred); return null; } catch (e) { return reason(e); } },
    glob: (pattern) => {
      try { return fs.readdir(cwd, ctx.cred).filter(globTest(pattern)).filter((n) => fs.tryLookup(path(n), ctx.cred)?.kind === 'file'); } catch { return []; }
    },
  };
}

export function ftp(host: Host): CommandFn {
  return function* run(ctx: Ctx): Gen<number> {
    if (!hasPackage(host, 'tnftp')) {
      ctx.err("Command 'ftp' not found, but can be installed with:\nsudo apt install tnftp\n");
      return 127;
    }
    const o = options(ctx.argv.slice(1));
    if (typeof o === 'string') { ctx.err(o); return 1; }
    const me = ctx.sh.env.users().find((u) => u.uid === ctx.cred.uid)?.name ?? 'root';
    const cli = new FtpCli(host, 'tnftp', linuxLocal(ctx), me);
    cli.passive = o.passive;
    cli.interactive = o.interactive;
    const say = (lines: readonly string[]): void => { if (lines.length) ctx.out(`${lines.join('\n')}\n`); };
    if (o.host) {
      say(yield* stepsIn(host.hooks, cli.openSteps(o.host, o.port, o.login && !o.user), ctx.sh.liveWaits));
      if (o.user && o.login && cli.conn) {
        say(['331 Please specify the password.']);
        cli.asking = { kind: 'password', user: o.user };
      }
    }
    for (;;) {
      const line = yield* ctx.readLine(cli.prompt(), cli.secret());
      if (line === null) { say(cli.conn ? ['221 Goodbye.'] : []); return 0; }
      const r = yield* stepsIn(host.hooks, cli.lineSteps(line.text), ctx.sh.liveWaits);
      say(r.out);
      if (r.exit) return 0;
    }
  };
}
