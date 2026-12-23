/**
 * Client side of an FTP session (0.127.0): USER/PASS on TCP 21, then each file operation as the FTP command a client
 * sends (LIST, RETR, STOR, MKD, DELE, RNFR/RNTO, SITE CHMOD). It is an sftp session to its callers (the PC's file
 * transfer app, mc's FTP link): the same requests and results, another protocol on the wire, in clear text.
 */
import type { Host } from '../devices/host.ts';
import type { AppPayload, SftpOp, SftpResult } from '../net/packets.ts';
import type { FtpClientSecurity } from '../services/ftp-security.ts';
import { resolveHost, tcpSteps } from '../shells/net-tools.ts';
import type { Steps } from '../net/live-wait.ts';
import type { TcpResult } from '../net/tcp.ts';
import { SftpSession } from './sftp-client.ts';
import { formatIp } from '../core/ip.ts';

export const FTP_PORT = 21;
/** 0.129.0: passive (PASV/EPSV: the server opens a port) or active (PORT: the client does). */
export type FtpDataMode = 'passive' | 'active';
// shortcut: the client's PORT ports count up from here (a real client asks its kernel for a free one).
const ACTIVE_FIRST_PORT = 50000;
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
  /** 0.128.0: logged in after AUTH: its commands travel protected. */
  secured = false;
  /** 0.129.0: how each listing or transfer opens its data connection; EPSV instead of PASV when `extended`. */
  dataMode: FtpDataMode = 'passive';
  extended = false;
  /** Passive refused: try active (tnftp's activefallback). */
  fallback = false;
  /** The client's own lines between replies (tnftp's «Passive mode refused.»). */
  onNote: ((line: string) => void) | null = null;
  private nextPort = ACTIVE_FIRST_PORT;

  /** PASV/EPSV or PORT before a data operation: null when the channel is ready, else the refusal to report. */
  private *openDataSteps(): Steps<SftpResult | null> {
    const modes: readonly FtpDataMode[] = this.dataMode === 'active' ? ['active'] : this.fallback ? ['passive', 'active'] : ['passive'];
    let last: SftpResult = { status: 'failure', message: 'Connection closed' };
    for (const mode of modes) {
      const ip = this.host.sourceFor(this.ip) ?? 0;
      const port = this.nextPort++;
      const command = mode === 'active' ? `PORT ${formatIp(ip).replace(/\./g, ',')},${port >> 8},${port & 255}` : this.extended ? 'EPSV' : 'PASV';
      const payload: AppPayload = { app: 'FTP', kind: 'ftp-data', session: this.id, mode, ...(this.extended ? { extended: true } : {}), ...(mode === 'active' ? { ip, port } : {}), ...(this.secured ? { secured: true } : {}) };
      const out = replyOf(yield* tcpSteps(this.host, this.ip, this.port, payload, FTP_WAIT_MS));
      if (!out) { this.closed = true; this.onExchange?.(command, '421 Connection closed'); return last; }
      this.onExchange?.(command, `${out.code} ${out.text}`);
      if (out.code < 400) return null;
      last = { status: 'failure', message: `${out.code} ${out.text}` };
      if (mode === 'passive' && modes.length > 1) this.onNote?.('Passive mode refused.');
    }
    return last;
  }

  override *requestSteps(req: SftpOp): Steps<SftpResult> {
    if (this.closed) return { status: 'failure', message: 'Connection closed' };
    if (req.op === 'list' || req.op === 'read' || req.op === 'write') {
      const refused = yield* this.openDataSteps();
      if (refused) return refused;
    }
    const command = ftpCommand(req);
    const r = yield* tcpSteps(this.host, this.ip, this.port, { app: 'FTP', kind: 'ftp-command', session: this.id, command, req, ...(this.secured ? { secured: true } : {}) }, FTP_WAIT_MS);
    const out = replyOf(r);
    if (!out) {
      this.closed = true;
      this.onExchange?.(command, '421 Connection closed');
      return { status: 'failure', message: 'Connection closed' };
    }
    this.onExchange?.(command, `${out.code} ${out.text}`);
    return out.result ?? { status: out.code < 400 ? 'ok' : 'failure', message: out.text };
  }
}

/** What a client reads on connecting: the server's 220 greeting, or why it could not (no name, no connection). */
export type FtpGreeting =
  | { readonly ok: true; readonly ip: number; readonly banner: string }
  | { readonly ok: false; readonly unknownHost: boolean; readonly why: string };

type Reply = Extract<AppPayload, { app: 'FTP'; kind: 'ftp-reply' }>;
const replyOf = (r: TcpResult): Reply | undefined => (r.kind === 'ok' && r.reply.app === 'FTP' && r.reply.kind === 'ftp-reply' ? r.reply : undefined);
const LOST = { code: 421, text: 'Service not available, remote server has closed connection.' } as const;

export function* ftpHelloSteps(host: Host, target: string, port: number): Steps<FtpGreeting> {
  const resolved = resolveHost(host, target);
  if (resolved.kind === 'error') return { ok: false, unknownHost: true, why: 'Name or service not known' };
  const r = yield* tcpSteps(host, resolved.ip, port, { app: 'FTP', kind: 'ftp-hello' }, FTP_WAIT_MS);
  if (r.kind !== 'ok') return { ok: false, unknownHost: false, why: connectError(r) };
  return { ok: true, ip: resolved.ip, banner: (replyOf(r)?.text ?? '(vsFTPd 3.0.5)').replace(/[\x00-\x1f\x7f]/g, '?') };
}

/** AUTH <mechanism> (RFC 2228): the server's reply and what the mechanism sends back. */
export function* ftpAuthSteps(host: Host, ip: number, port: number, mechanism: string): Steps<{ readonly code: number; readonly text: string; readonly data?: string }> {
  const out = replyOf(yield* tcpSteps(host, ip, port, { app: 'FTP', kind: 'ftp-auth', mechanism }, FTP_WAIT_MS));
  return out ? { code: out.code, text: out.text, data: out.data } : LOST;
}

/** USER and PASS: the reply, and the session when it is 230. */
export function* ftpUserSteps(host: Host, ip: number, port: number, user: string, password: string, secured = false): Steps<{ readonly code: number; readonly text: string; readonly session: FtpSession | null }> {
  const out = replyOf(yield* tcpSteps(host, ip, port, { app: 'FTP', kind: 'ftp-login', user, password, ...(secured ? { secured } : {}) }, FTP_WAIT_MS));
  if (!out) return { ...LOST, session: null };
  const session = out.code === 230 && out.session ? new FtpSession(host, ip, port, out.session) : null;
  if (session) session.secured = secured;
  return { code: out.code, text: out.text, session };
}

export type FtpLogin = { readonly session: FtpSession | null; readonly lines: readonly string[] };

/** A security mechanism to negotiate before the login, and how to ask the user about what the server sends. */
export interface FtpSecure {
  readonly client: FtpClientSecurity;
  readonly confirm: (text: string) => boolean;
}

/** Connects and logs in; the lines are the client's dialogue (its commands and the server's replies). */
export function* ftpLoginSteps(host: Host, target: string, port: number, user: string, password: string, secure?: FtpSecure): Steps<FtpLogin> {
  const hello = yield* ftpHelloSteps(host, target, port);
  if (!hello.ok) return { session: null, lines: [hello.unknownHost ? `ftp: ${target}: ${hello.why}` : `ftp: connect: ${hello.why}`] };
  const lines = [`220 ${hello.banner}`];
  if (secure) {
    const auth = yield* ftpAuthSteps(host, hello.ip, port, secure.client.mechanism);
    lines.push(`AUTH ${secure.client.mechanism}`, `${auth.code} ${auth.text}`);
    const refused = auth.code === 234 ? secure.client.accept(host, target, auth.data ?? '', secure.confirm) : `${auth.code} ${auth.text}`;
    if (refused !== null) return { session: null, lines: auth.code === 234 ? [...lines, refused] : lines };
  }
  const r = yield* ftpUserSteps(host, hello.ip, port, user, password, secure !== undefined);
  return { session: r.session, lines: [...lines, `USER ${user}`, '331 Please specify the password.', 'PASS ****', `${r.code} ${r.text}`] };
}
