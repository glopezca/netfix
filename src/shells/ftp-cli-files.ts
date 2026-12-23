/**
 * The `ftp` client's commands on the server's files (0.128.0): listings, get/put (and mget/mput, one name at a time),
 * cd and the other remote commands, each with the replies vsftpd sends and the client's own lines around them.
 */
import type { FtpCli } from './ftp-cli.ts';
import type { FtpSession } from '../clients/ftp-client.ts';
import type { SftpOp, SftpResult } from '../net/packets.ts';
import type { Steps } from '../net/live-wait.ts';
import { longLine } from './sftp-format.ts';
import { globTest, transferred } from './ftp-cli-text.ts';

const LOST = '421 Service not available, remote server has closed connection.';
const lastPart = (path: string): string => path.split(/[\\/]/).filter(Boolean).pop() ?? path;

/** One request: the replies its data connection got (PASV/EPSV/PORT), the command's reply, and whether it ran. */
function* ask(cli: FtpCli, s: FtpSession, op: SftpOp): Steps<{ readonly r: SftpResult; readonly reply: string; readonly data: readonly string[]; readonly refused: boolean }> {
  cli.lastReply = '';
  cli.dataLines = [];
  const r = yield* s.requestSteps(op);
  // a data connection refused (550, or 421) stops the command before it is sent
  const refused = cli.lastReply === '' && cli.dataLines.length > 0;
  return { r, reply: cli.lastReply || LOST, data: [...cli.dataLines], refused };
}

const opening = (cli: FtpCli, name: string, bytes: number): string => `150 Opening ${cli.binary ? 'BINARY' : 'ASCII'} mode data connection for ${name} (${bytes} bytes).`;

function* list(cli: FtpCli, s: FtpSession, args: readonly string[], long: boolean): Steps<string[]> {
  const path = s.abs(args.find((a) => !a.startsWith('-')) ?? '.');
  const { r, reply, data, refused } = yield* ask(cli, s, { op: 'list', path });
  if (refused) return [...data];
  // vsftpd lists nothing (not an error) for a folder it cannot open; dot files only with -a.
  const all = args.some((a) => a.startsWith('-') && a.includes('a'));
  const entries = r.status === 'ok' ? (r.entries ?? []).filter((e) => all || !e.name.startsWith('.')) : [];
  const lines = entries.map((e) => (long ? longLine(e, cli.host.clock.now()) : e.name));
  const out = [...data, '150 Here comes the directory listing.', ...lines, r.status === 'ok' ? reply : '226 Directory send OK.'];
  return cli.flavour === 'windows' ? [...out, transferred('windows', lines.reduce((n, l) => n + l.length + 2, 0), false)] : out;
}

export function* getSteps(cli: FtpCli, s: FtpSession, remote: string, local = lastPart(remote)): Steps<string[]> {
  const out = cli.flavour === 'tnftp' ? [`local: ${local} remote: ${remote}`] : [];
  const { r, reply, data: dataLines, refused } = yield* ask(cli, s, { op: 'read', path: s.abs(remote) });
  out.push(...dataLines);
  if (refused) return out;
  if (r.status !== 'ok') return [...out, reply];
  const data = r.data ?? '';
  const err = cli.local.write(local, data);
  if (err !== null) return cli.flavour === 'tnftp' ? [`local: ${local}: ${err}`] : [`Error opening local file ${local}.`, `> ${local}:${err}`];
  return [...out, opening(cli, remote, data.length), reply, transferred(cli.flavour, data.length, false)];
}

export function* putSteps(cli: FtpCli, s: FtpSession, local: string, remote = lastPart(local)): Steps<string[]> {
  const data = cli.local.read(local);
  if (typeof data !== 'string') return cli.flavour === 'tnftp' ? [`local: ${local}: ${data.error}`] : [`${local}: File not found`];
  const out = cli.flavour === 'tnftp' ? [`local: ${local} remote: ${remote}`] : [];
  const { r, reply, data: dataLines, refused } = yield* ask(cli, s, { op: 'write', path: s.abs(remote), data });
  out.push(...dataLines);
  if (refused) return out;
  if (r.status !== 'ok') return [...out, reply];
  return [...out, '150 Ok to send data.', reply, transferred(cli.flavour, data.length, true)];
}

/** mget / mput: the names the patterns match (on the server or here), one question each while prompting is on. */
function* many(cli: FtpCli, s: FtpSession, op: 'get' | 'put', patterns: readonly string[]): Steps<string[]> {
  let names: string[];
  if (op === 'put') names = patterns.flatMap((p) => cli.local.glob(p));
  else {
    const { r } = yield* ask(cli, s, { op: 'list', path: s.cwd });
    const files = (r.entries ?? []).filter((e) => e.kind === 'file').map((e) => e.name);
    names = patterns.flatMap((p) => files.filter(globTest(p)));
  }
  if (cli.interactive && names.length) {
    cli.asking = { kind: 'each', op, names };
    return [];
  }
  const out: string[] = [];
  for (const n of names) out.push(...(op === 'get' ? yield* getSteps(cli, s, n) : yield* putSteps(cli, s, n)));
  return out;
}

const USAGE: Readonly<Record<string, string>> = {
  get: 'get remote-file [local-file]', put: 'put local-file [remote-file]', cd: 'cd remote-directory', delete: 'delete remote-file',
  mkdir: 'mkdir directory-name', rmdir: 'rmdir directory-name', rename: 'rename from-name to-name', chmod: 'chmod mode remote-file',
  mget: 'mget remote-files', mput: 'mput local-files',
};

/** A command on the server's files (the session logged in); null when `cmd` is not one of them. */
export function* remoteSteps(cli: FtpCli, s: FtpSession, cmd: string, args: readonly string[]): Steps<string[] | null> {
  const [a, b] = args;
  const need = USAGE[cmd];
  if (need && (a === undefined || ((cmd === 'rename' || cmd === 'chmod') && b === undefined))) return [`usage: ${need}`];
  switch (cmd) {
    case 'ls': return yield* list(cli, s, args, cli.flavour === 'tnftp');
    case 'dir': return yield* list(cli, s, args, true);
    case 'nlist': return yield* list(cli, s, args, false);
    case 'pwd': return [`257 "${s.cwd}" is the current directory`, ...(cli.flavour === 'tnftp' ? [`Remote directory: ${s.cwd}`] : [])];
    case 'cd': case 'cdup': {
      const r = yield* s.cdSteps(cmd === 'cdup' ? '..' : a ?? '.');
      return [r.status === 'ok' ? '250 Directory successfully changed.' : '550 Failed to change directory.'];
    }
    case 'get': case 'recv': return yield* getSteps(cli, s, a ?? '', b);
    case 'put': case 'send': return yield* putSteps(cli, s, a ?? '', b);
    case 'mget': case 'mput': return yield* many(cli, s, cmd === 'mget' ? 'get' : 'put', args);
    case 'delete': return [(yield* ask(cli, s, { op: 'remove', path: s.abs(a ?? '') })).reply];
    case 'mkdir': return [(yield* ask(cli, s, { op: 'mkdir', path: s.abs(a ?? '') })).reply];
    case 'rmdir': return [(yield* ask(cli, s, { op: 'rmdir', path: s.abs(a ?? '') })).reply];
    case 'rename': {
      const { r, reply } = yield* ask(cli, s, { op: 'rename', path: s.abs(a ?? ''), to: s.abs(b ?? '') });
      return r.status === 'ok' ? ['350 Ready for RNTO.', reply] : ['550 RNFR command failed.'];
    }
    case 'chmod': {
      if (!/^[0-7]{1,4}$/.test(a ?? '')) return [`usage: ${USAGE['chmod']}`];
      return [(yield* ask(cli, s, { op: 'chmod', path: s.abs(b ?? ''), mode: parseInt(a ?? '0', 8) })).reply];
    }
    default: return null;
  }
}
