/**
 * The `ftp` command (0.128.0): Ubuntu's tnftp (package tnftp) and Windows' built-in ftp.exe, line by line, so the
 * bash terminal (ftp-cmd.ts) and cmd.exe (windows.ts) drive the same client. It connects (the server's 220), asks for
 * the name and the password, then runs ftp> commands on vsftpd (ftp-cli-files.ts) and on the local folder (`local`).
 * Plain FTP only, as both clients: no TLS (a server that demands it refuses the login).
 */
import type { Host } from '../devices/host.ts';
import type { Steps } from '../net/live-wait.ts';
import { FTP_PORT, ftpHelloSteps, ftpUserSteps } from '../clients/ftp-client.ts';
import type { FtpSession } from '../clients/ftp-client.ts';
import { FTP_COMMANDS, NOT_CONNECTED, connectFailure, helpLines, invalid, loginFailed, namePrompt, type FtpFlavour } from './ftp-cli-text.ts';
import { getSteps, putSteps, remoteSteps } from './ftp-cli-files.ts';

/** The client's local folder, as its system shows it. */
export interface FtpLocal {
  here(): string;
  /** lcd: null when it moved, else why not; no folder = the home folder (tnftp) or where it is (Windows). */
  cd(dir: string | undefined): string | null;
  read(name: string): string | { readonly error: string };
  /** null when written, else why not. */
  write(name: string, data: string): string | null;
  glob(pattern: string): string[];
}

export interface FtpLine {
  readonly out: string[];
  readonly exit: boolean;
}

type Asking =
  | { readonly kind: 'user' }
  | { readonly kind: 'password'; readonly user: string }
  | { readonly kind: 'each'; readonly op: 'get' | 'put'; readonly names: readonly string[] };

const NEEDS_NOTHING = new Set(['?', 'help', 'open', 'lcd', 'prompt', 'passive', 'close', 'disconnect']);

export class FtpCli {
  conn: { readonly target: string; readonly ip: number; readonly port: number } | null = null;
  session: FtpSession | null = null;
  asking: Asking | null = null;
  passive = true;
  interactive = true;
  /** Binary (image) transfers: tnftp switches to them on a UNIX server; Windows starts in ASCII. */
  binary: boolean;
  /** The last reply line the server sent (the session reports each). */
  lastReply = '';
  /** 0.129.0: what the data connection's command got (and tnftp's own note), for the next listing or transfer. */
  dataLines: string[] = [];
  readonly host: Host;
  readonly flavour: FtpFlavour;
  readonly local: FtpLocal;
  private readonly localUser: string;

  constructor(host: Host, flavour: FtpFlavour, local: FtpLocal, localUser: string) {
    this.host = host;
    this.flavour = flavour;
    this.local = local;
    this.localUser = localUser;
    this.binary = flavour === 'tnftp';
  }

  prompt(): string {
    const a = this.asking;
    if (!a) return 'ftp> ';
    if (a.kind === 'user') return namePrompt(this.flavour, this.conn?.target ?? '', this.localUser);
    if (a.kind === 'password') return 'Password:';
    return this.flavour === 'tnftp' ? `m${a.op} ${a.names[0] ?? ''} [anpqy?]? ` : `m${a.op} ${a.names[0] ?? ''}? `;
  }

  secret(): boolean {
    return this.asking?.kind === 'password';
  }

  /** open: the server's greeting, then (`login`) the name question. */
  *openSteps(target: string, port = FTP_PORT, login = true): Steps<string[]> {
    if (this.conn) return [`Already connected to ${this.conn.target}, use close first.`];
    const hello = yield* ftpHelloSteps(this.host, target, port);
    if (!hello.ok) return connectFailure(this.flavour, target, port, hello.unknownHost, hello.why);
    this.conn = { target, ip: hello.ip, port };
    if (login) this.asking = { kind: 'user' };
    return [`Connected to ${target}.`, `220 ${hello.banner}`, ...(this.flavour === 'windows' ? ['200 Always in UTF8 mode.'] : [])];
  }

  /** One line typed at the ftp> prompt or as the answer to its question. */
  *lineSteps(line: string): Steps<FtpLine> {
    const a = this.asking;
    if (a) {
      this.asking = null;
      return { out: yield* this.answerSteps(a, line.trim()), exit: false };
    }
    const [word = '', ...args] = line.trim().split(/\s+/);
    if (!word) return { out: [], exit: false };
    const cmd = this.command(word);
    if (cmd === 'bye' || cmd === 'quit' || cmd === 'exit') return { out: this.conn ? this.close() : [], exit: true };
    return { out: yield* this.runSteps(cmd, args), exit: false };
  }

  /** A command as typed or abbreviated (unique prefix); '' when unknown, '*' when ambiguous. */
  private command(word: string): string {
    const known = FTP_COMMANDS[this.flavour];
    if (known.includes(word)) return word;
    const matches = known.filter((c) => c.startsWith(word));
    return matches.length === 1 ? (matches[0] ?? '') : matches.length > 1 ? '*' : '';
  }

  private close(): string[] {
    this.conn = null;
    this.session = null;
    return ['221 Goodbye.'];
  }

  private *answerSteps(a: Asking, text: string): Steps<string[]> {
    if (a.kind === 'user') {
      const user = text || (this.flavour === 'tnftp' ? this.localUser : '');
      if (!user) return [loginFailed(this.flavour)];
      this.asking = { kind: 'password', user };
      return ['331 Please specify the password.'];
    }
    if (a.kind === 'password') return yield* this.loginSteps(a.user, text);
    const s = this.session;
    const [name, ...rest] = a.names;
    const answer = text.toLowerCase();
    if (!s || name === undefined || answer === 'q') return [];
    const all = answer === 'a' ? a.names : answer === '' || answer === 'y' ? [name] : [];
    const out: string[] = [];
    for (const n of all) out.push(...(a.op === 'get' ? yield* getSteps(this, s, n) : yield* putSteps(this, s, n)));
    if (answer !== 'a' && rest.length) this.asking = { ...a, names: rest };
    return out;
  }

  /** tnftp: EPSV while passive (falling back to PORT); Windows' ftp.exe only knows active mode (PORT). */
  applyMode(): void {
    const s = this.session;
    if (!s) return;
    const passive = this.flavour === 'tnftp' && this.passive;
    s.dataMode = passive ? 'passive' : 'active';
    s.extended = this.flavour === 'tnftp';
    s.fallback = passive;
  }

  private *loginSteps(user: string, password: string): Steps<string[]> {
    const c = this.conn;
    if (!c) return [NOT_CONNECTED];
    const r = yield* ftpUserSteps(this.host, c.ip, c.port, user, password);
    if (!r.session) return [`${r.code} ${r.text}`, loginFailed(this.flavour)];
    this.session = r.session;
    r.session.onExchange = (command, reply) => {
      if (/^(PASV|EPSV|PORT)\b/.test(command)) this.dataLines.push(reply);
      else this.lastReply = reply;
    };
    r.session.onNote = (line) => { this.dataLines.push(line); };
    this.applyMode();
    yield* r.session.startSteps();
    return [`${r.code} ${r.text}`, ...(this.flavour === 'tnftp' ? ['Remote system type is UNIX.', 'Using binary mode to transfer files.'] : [])];
  }

  private *runSteps(cmd: string, args: readonly string[]): Steps<string[]> {
    if (cmd === '*') return [this.flavour === 'tnftp' ? '?Ambiguous command.' : 'Ambiguous command.'];
    if (cmd === '') return [invalid(this.flavour)];
    if (NEEDS_NOTHING.has(cmd)) return yield* this.clientSteps(cmd, args);
    if (!this.conn) return [NOT_CONNECTED];
    if (cmd === 'user') return yield* this.userSteps(args);
    const s = this.session;
    if (!s) return ['530 Please login with USER and PASS.'];
    if (cmd === 'binary' || cmd === 'ascii') {
      this.binary = cmd === 'binary';
      return [`200 Switching to ${this.binary ? 'Binary' : 'ASCII'} mode.`];
    }
    if (cmd === 'type') return [`Using ${this.binary ? 'binary' : 'ascii'} mode to transfer files.`];
    return (yield* remoteSteps(this, s, cmd, args)) ?? [invalid(this.flavour)];
  }

  /** What needs no login: help, open, close, lcd and the client's own switches. */
  private *clientSteps(cmd: string, args: readonly string[]): Steps<string[]> {
    if (cmd === '?' || cmd === 'help') return helpLines(this.flavour);
    if (cmd === 'open') return args[0] ? yield* this.openSteps(args[0], Number(args[1]) || FTP_PORT) : ['usage: open host-name [port]'];
    if (cmd === 'close' || cmd === 'disconnect') return this.conn ? this.close() : [NOT_CONNECTED];
    if (cmd === 'prompt') {
      this.interactive = !this.interactive;
      return [`Interactive mode ${this.interactive ? 'on' : 'off'}.`];
    }
    if (cmd === 'passive') {
      this.passive = !this.passive; // tnftp's setpassive: activefallback follows it
      this.applyMode();
      return [`Passive mode: ${this.passive ? 'on' : 'off'}; fallback to active mode: ${this.passive ? 'on' : 'off'}.`];
    }
    const err = this.local.cd(args[0]);
    if (err !== null) return [this.flavour === 'tnftp' ? `local: ${args[0] ?? ''}: ${err}` : `${args[0] ?? ''}: ${err}`];
    return [this.flavour === 'tnftp' ? `Local directory now: ${this.local.here()}` : `Local directory now ${this.local.here()}.`];
  }

  /** user NAME [PASSWORD]: logs in again (the password asked when not given). */
  private *userSteps(args: readonly string[]): Steps<string[]> {
    const [name, password] = args;
    if (!name) return ['usage: user username [password [account]]'];
    if (password !== undefined) return ['331 Please specify the password.', ...(yield* this.loginSteps(name, password))];
    this.asking = { kind: 'password', user: name };
    return ['331 Please specify the password.'];
  }
}
