/**
 * Client side of an FTP session (0.127.0): USER/PASS on TCP 21, then each file operation as the FTP command a client
 * sends (LIST, RETR, STOR, MKD, DELE, RNFR/RNTO, SITE CHMOD). It is an sftp session to its callers (the PC's file
 * transfer app, mc's FTP link): the same requests and results, another protocol on the wire, in clear text.
 */
import type { Host } from '../devices/host.ts';
import type { SftpOp, SftpResult } from '../net/packets.ts';
import { resolveHost, tcpSteps } from '../shells/net-tools.ts';
import type { Steps } from '../net/live-wait.ts';
import type { TcpResult } from '../net/tcp.ts';
import { SftpSession } from './sftp-client.ts';

export const FTP_PORT = 21;
const FTP_WAIT_MS = 30_000;

/** A command and the server's reply line, as a client's log shows them. */
export type FtpExchange = (command: string, reply: string) => void;

/** The FTP command a request is sent as. */
export function ftpCommand(req: SftpOp): string {
  switch (req.op) {
    case 'realpath': return 'PWD';
    case 'list': return `LIST ${req.path}`;
    case 'stat': return `CWD ${req.path}`;
    case 'read': return `RETR ${req.path}`;
    case 'write': return `STOR ${req.path}`;
    case 'mkdir': return `MKD ${req.path}`;
    case 'rmdir': return `RMD ${req.path}`;
    case 'remove': return `DELE ${req.path}`;
    case 'rename': return `RNFR ${req.path} / RNTO ${req.to}`;
    case 'chmod': return `SITE CHMOD ${(req.mode & 0o7777).toString(8)} ${req.path}`;
  }
}

/** Why the connection did not open, as FTP clients say it. */
function connectError(r: TcpResult): string {
  if (r.kind === 'refused') return 'Connection refused';
  if (r.kind === 'timeout') return 'Connection timed out';
  return 'No route to host';
}

export class FtpSession extends SftpSession {
  /** Each command and reply (the client's log); none by default. */
  onExchange: FtpExchange | null = null;

  override *requestSteps(req: SftpOp): Steps<SftpResult> {
    if (this.closed) return { status: 'failure', message: 'Connection closed' };
    const command = ftpCommand(req);
    const r = yield* tcpSteps(this.host, this.ip, this.port, { app: 'FTP', kind: 'ftp-command', session: this.id, command, req }, FTP_WAIT_MS);
    const out = r.kind === 'ok' && r.reply.app === 'FTP' && r.reply.kind === 'ftp-reply' ? r.reply : undefined;
    if (!out) {
      this.closed = true;
      this.onExchange?.(command, '421 Connection closed');
      return { status: 'failure', message: 'Connection closed' };
    }
    this.onExchange?.(command, `${out.code} ${out.text}`);
    return out.result ?? { status: out.code < 400 ? 'ok' : 'failure', message: out.text };
  }
}

export type FtpLogin = { readonly session: FtpSession; readonly lines: readonly string[] } | { readonly session: null; readonly lines: readonly string[] };

/** Connects and logs in; the lines are the client's dialogue (its commands and the server's replies). */
export function* ftpLoginSteps(host: Host, target: string, port: number, user: string, password: string): Steps<FtpLogin> {
  const resolved = resolveHost(host, target);
  if (resolved.kind === 'error') return { session: null, lines: [`ftp: ${target}: Name or service not known`] };
  const r = yield* tcpSteps(host, resolved.ip, port, { app: 'FTP', kind: 'ftp-login', user, password }, FTP_WAIT_MS);
  if (r.kind !== 'ok') return { session: null, lines: [`ftp: connect: ${connectError(r)}`] };
  const out = r.reply.app === 'FTP' && r.reply.kind === 'ftp-reply' ? r.reply : undefined;
  const lines = ['220 (vsFTPd 3.0.5)', `USER ${user}`, '331 Please specify the password.', 'PASS ****', out ? `${out.code} ${out.text}` : '421 Service not available'];
  if (!out?.session || out.code !== 230) return { session: null, lines };
  return { session: new FtpSession(host, resolved.ip, port, out.session), lines };
}
