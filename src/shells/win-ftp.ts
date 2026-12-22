/**
 * ftp.exe (0.128.0): Windows' own FTP client, in every Windows (no package). Its options (-n, -i, -s:script, -A), the
 * client of ftp-cli.ts on the folder cmd.exe is in, and its ftp> prompt until bye or quit (windows.ts holds it).
 */
import type { Host } from '../devices/host.ts';
import type { Steps } from '../net/live-wait.ts';
import { FTP_PORT } from '../clients/ftp-client.ts';
import { FtpCli, type FtpLine, type FtpLocal } from './ftp-cli.ts';
import { WinFs } from './win-fsctx.ts';
import { toWindowsPath } from './win-path.ts';

const USAGE = [
  '', 'Transfers files to and from a computer running an FTP server service', '(sometimes called a daemon). Ftp can be used interactively.', '',
  'FTP [-v] [-d] [-i] [-n] [-g] [-s:filename] [-a] [-A] [-x:sendbuffer] [-r:recvbuffer] [-b:asyncbuffers] [-w:windowsize] [host]', '',
  '  -n             Suppresses auto-login upon initial connection.',
  '  -i             Turns off interactive prompting during multiple file transfers.',
  '  -s:filename    Specifies a text file containing FTP commands; the commands will automatically run after FTP starts.',
  '  -A             login as anonymous.',
  '  host           Specifies the host name or IP address of the remote host to connect to.',
];

/** The folder cmd.exe is in, as the terminal's account (its permissions); lcd moves only ftp's own. */
export function windowsFtpLocal(w: WinFs): FtpLocal {
  let dir = w.cwd;
  const at = (name: string): string | null => new WinFs(w.fs, w.cred, dir).path(name);
  return {
    here: () => toWindowsPath(dir),
    cd: (d) => {
      if (d === undefined) return null;
      const p = at(d);
      if (p === null || w.kindOf(p) !== 'dir') return 'File not found';
      dir = p;
      return null;
    },
    read: (name) => {
      const p = at(name);
      try { return p === null ? { error: 'File not found' } : w.fs.readFile(p, w.cred); } catch { return { error: 'File not found' }; }
    },
    write: (name, data) => {
      const p = at(name);
      try { if (p === null) return 'Permission denied'; w.fs.writeFile(p, data, w.cred); return null; } catch { return 'Permission denied'; }
    },
    glob: (pattern) => {
      const l = new WinFs(w.fs, w.cred, dir).listing(pattern);
      return typeof l === 'string' ? [] : l.names.filter((n) => at(n) !== null && w.kindOf(at(n) ?? '') === 'file');
    },
  };
}

/** A script's lines (-s:), each shown after the prompt it answers (a password, without it), as ftp.exe echoes them. */
function* scriptSteps(cli: FtpCli, start: Steps<string[]>, script: readonly string[]): Steps<FtpLine> {
  const out = yield* start;
  for (const line of script) {
    out.push(`${cli.prompt()}${cli.secret() ? '' : line}`);
    const r = yield* cli.lineSteps(line);
    out.push(...r.out);
    if (r.exit) return { out, exit: true };
  }
  return { out, exit: false };
}

/** ftp [options] [host]: the client and what it says first; lines alone when it does not start (-? or a bad script). */
export function startWindowsFtp(host: Host, args: readonly string[], w: WinFs, user: string): { readonly cli: FtpCli; readonly steps: Steps<FtpLine> } | string[] {
  const flags = args.filter((a) => a.startsWith('-')).map((a) => a.toLowerCase());
  if (flags.some((f) => f === '-?' || f === '-h')) return USAGE;
  const target = args.find((a) => !a.startsWith('-'));
  const scriptArg = args.find((a) => /^-s:/i.test(a));
  let script: string[] = [];
  if (scriptArg) {
    const p = w.path(scriptArg.slice(3));
    try { script = p === null ? [] : w.fs.readFile(p, w.cred).split(/\r?\n/).filter((l) => l.trim() !== ''); } catch { return [`Error opening script file ${scriptArg.slice(3)}.`]; }
  }
  const cli = new FtpCli(host, 'windows', windowsFtpLocal(w), user);
  cli.interactive = !flags.includes('-i');
  const anonymous = args.includes('-A');
  const login = !flags.includes('-n') && !anonymous;
  function* begin(): Steps<string[]> {
    if (!target) return [];
    const out = yield* cli.openSteps(target, FTP_PORT, login);
    if (anonymous && cli.conn) out.push(...(yield* cli.lineSteps('user anonymous guest')).out);
    return out;
  }
  return { cli, steps: scriptSteps(cli, begin(), script) };
}
