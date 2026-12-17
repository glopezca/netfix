/** Shell skeleton shared by Linux and Windows: prompt, password input and SSH client sessions (with remote editors). */
import type { Host } from '../devices/host.ts';
import { tcpSteps, SSH_WAIT_MS } from './net-tools.ts';
import type { TcpResult } from '../net/tcp.ts';
import { runLive, runSteps, waitsLive, type Steps } from '../net/live-wait.ts';
import { SshLogin, parseSshArgs } from './ssh-client.ts';
import type { SshClientStore, LoginResult } from './ssh-client.ts';
import type { AppPayload } from '../net/packets.ts';
import type { EditSpec } from '../bash/types.ts';
import type { Frame, KeyInput } from '../editors/buffer.ts';

export interface Completion {
  readonly line: string;
  readonly candidates: readonly string[];
}

export interface ShellSession {
  prompt(): string;
  run(line: string): string[];
  /** True while the shell expects a password (input must be hidden). */
  secret(): boolean;
  readonly closed: boolean;
  /** 0.116.3: true once after the local shell ended (exit, logout, Ctrl+D): its terminal closes the window. */
  takeExit?(): boolean;
  /** Exit status once closed (the ssh client returns it). */
  readonly exitCode?: number;
  /** Ctrl+C */
  interrupt?(): string[];
  /** Applies the device's «Prompt con marca de fecha y hora» setting to the running session (Linux: PS1). */
  applyTimestampPrompt?(): void;
  /** Ctrl+D */
  eof?(): string[];
  complete?(line: string): Completion | null;
  /** The file a program (nano/vim) wants to edit full screen, local or through SSH. */
  editRequest?(): EditSpec | null;
  /** Writes the editor buffer; returns an error message or null. */
  saveEdit?(path: string, content: string): string | null;
  /** The editor was closed: the program that opened it continues. */
  closeEdit?(): string[];
  /** Frame of the full-screen program running (mc), or null. */
  screenFrame?(width: number, height: number): Frame | null;
  /** A key for the full-screen program; returns the shell output when the program ends. */
  screenKey?(key: KeyInput): string[];
  /** 0.103.0: the folder the shell is in, as it writes it (C:\\… on Windows); undefined in an ssh session. */
  workingDirectory?(): string | undefined;
  /** 0.103.0: `cd` without typing it (a host page's file browser); false when the folder cannot be entered. */
  changeDirectory?(path: string): boolean;
  /** 0.103.0: the folder of the file manager on screen (mc's active panel), as the shell writes it; null with none. */
  screenDirectory?(): string | null;
  /** 0.103.0: moves that file manager (mc) to `path`; false when there is none or it cannot list it. */
  setScreenDirectory?(path: string): boolean;
  /** A command waiting live for a reply (0.92.0): the output it prints when the wait ends, once; null: none. */
  later?(): Promise<string[]> | null;
  /** Set by an interactive terminal that calls later() (0.92.0); other callers (checks, ssh, scripts) stay synchronous. */
  liveWaits?: boolean;
  /** 0.113.0: a command is running (no prompt): it reads its input or waits live. */
  running?(): boolean;
  /** 0.113.0: pauses (true) or resumes the command running: its waits go on only when resumed, as the lines typed meanwhile. */
  setPaused?(on: boolean): void;
  paused?(): boolean;
  /** 0.114.0: what runs now can be paused (bash's own command; not a live ping or ssh, nor cmd.exe's). */
  canPause?(): boolean;
}

export const DEFAULT_SCREEN = { width: 80, height: 24 } as const;

export const SSH_PORT = 22;
/** Exit status of ssh when the connection fails. */
export const SSH_FAILED = 255;

type SshOutput = Extract<AppPayload, { app: 'SSH'; kind: 'output' }>;
type SshRequest = Extract<AppPayload, { app: 'SSH'; kind: 'command' | 'key' | 'edit' | 'screen' }>;
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

type State =
  | { kind: 'local' }
  | { kind: 'login'; login: SshLogin }
  | { kind: 'remote'; target: string; ip: number; port: number; session: string; prompt: string; secret: boolean; edit: EditSpec | null; screen: Frame | null; size: { width: number; height: number };
      /** `ssh host command`: no banner and no "Connection closed" line. */
      quiet: boolean };

export abstract class BaseShell implements ShellSession {
  readonly host: Host;
  readonly user: string;
  closed = false;
  /** The local session ended (not an SSH one): told once to the terminal (takeExit). */
  protected exited = false;
  private state: State = { kind: 'local' };
  /** A command waiting live (0.92.0): its output, handed to the terminal once; the prompt is hidden meanwhile. */
  private waitOutput: Promise<string[]> | null = null;
  private busy = false;
  private waits = 0;
  /** Waits up to this one were interrupted (Ctrl+C): their late output is dropped. */
  private interruptedUpTo = 0;
  liveWaits = false;

  takeExit(): boolean {
    const exited = this.exited;
    this.exited = false;
    return exited;
  }

  constructor(host: Host, user: string) {
    this.host = host;
    this.user = user;
  }

  protected abstract localPrompt(): string;
  protected abstract runLocal(cmd: string, args: string[], line: string): string[];
  protected abstract notFound(cmd: string): string[];
  /** Client OS name sent in the SSH handshake (shown by the server's logs). */
  protected abstract readonly osName: string;
  /** Called when an ssh session started by the local shell ends (status 0, or 255 when it failed). */
  protected sshEnded(_status: number): string[] {
    return [];
  }

  /** The user's ~/.ssh (known_hosts and keys). */
  protected abstract sshStore(cwd?: string): SshClientStore;

  prompt(): string {
    if (this.busy) return '';
    if (this.state.kind === 'login') return this.state.login.prompt();
    if (this.state.kind === 'remote') return this.state.prompt;
    return this.localPrompt();
  }

  secret(): boolean {
    return (this.state.kind === 'login' && this.state.login.secret()) || (this.state.kind === 'remote' && this.state.secret)
      || (this.state.kind === 'local' && this.localSecret());
  }

  /** The local shell asks for a password (Windows: net use /user:NAME). */
  protected localSecret(): boolean {
    return false;
  }

  /** A command that waits live for a reply: what it prints when the wait ends. */
  /** The number the next waitFor gets, and whether that wait is still wanted (not interrupted by Ctrl+C). */
  protected nextWait(): number {
    return this.waits + 1;
  }

  protected stillWaiting(n: number): boolean {
    return n > this.interruptedUpTo;
  }

  protected waitFor(output: Promise<string[]>): void {
    const n = ++this.waits;
    this.busy = true;
    // A wait that ends in another wait (ping's next packet) stays busy: only the last one frees the prompt.
    const mine = output.then((lines) => (n <= this.interruptedUpTo ? [] : lines));
    // Output not handed to the terminal yet (a save, then closing the editor) comes first, not lost.
    const before = this.waitOutput;
    this.waitOutput = (before ? Promise.all([before, mine]).then(([a, b]) => [...a, ...b]) : mine)
      .finally(() => { if (this.waits === n) this.busy = false; });
  }

  later(): Promise<string[]> | null {
    const p = this.waitOutput;
    this.waitOutput = null;
    return p;
  }

  run(line: string): string[] {
    if (this.busy) return [];
    if (this.state.kind === 'login') return this.live(this.loginInput(this.state.login, line));
    if (this.state.kind === 'remote') return this.live(this.remoteSteps({ kind: 'command', line }));
    return this.runLocalLine(line);
  }

  /** An ssh exchange: synchronous, or live in a terminal whose network reaches out of the page (0.93.0). */
  private live(steps: Steps<string[]>): string[] {
    if (!this.liveWaits || !waitsLive(this.host.hooks)) return runSteps(this.host.hooks, steps);
    this.waitFor(this.inOrder(steps));
    return [];
  }

  /** Live ssh exchanges one after another, as sent: a save is answered before the editor's close (review). */
  private sshQueue: Promise<unknown> = Promise.resolve();
  private inOrder<T>(steps: Steps<T>): Promise<T> {
    const next = this.sshQueue.then(() => runLive(steps));
    this.sshQueue = next.catch(() => undefined);
    return next;
  }

  private *loginInput(login: SshLogin, line: string): Steps<string[]> {
    return yield* this.loginStep(login, yield* login.inputSteps(line));
  }

  /** A line typed in the local shell (Windows: one command; Linux: bash). */
  protected runLocalLine(line: string): string[] {
    const args = line.trim().split(/\s+/).filter(Boolean);
    const cmd = args.shift();
    if (!cmd) return [];
    if (cmd.toLowerCase() === 'ssh') return this.startSsh(args);
    return this.runLocal(cmd, args, line.trim());
  }

  protected sshActive(): boolean {
    return this.state.kind !== 'local';
  }

  interrupt(): string[] {
    this.busy = false;
    this.interruptedUpTo = this.waits;
    if (this.state.kind === 'remote') return this.live(this.remoteSteps({ kind: 'key', key: 'int' }));
    if (this.state.kind === 'login') return this.endSsh([], SSH_FAILED);
    return this.localInterrupt();
  }

  eof(): string[] {
    if (this.state.kind === 'remote') return this.live(this.remoteSteps({ kind: 'key', key: 'eof' }));
    if (this.state.kind === 'login') return this.endSsh([], SSH_FAILED);
    return this.localEof();
  }

  protected localInterrupt(): string[] {
    return [];
  }

  running(): boolean {
    return this.busy || (this.isLocal() && this.localRunning());
  }

  /** A command of the local shell in progress (a program reading its input, a live wait). */
  protected localRunning(): boolean {
    return false;
  }

  protected localEof(): string[] {
    return [];
  }

  editRequest(): EditSpec | null {
    return this.state.kind === 'remote' ? this.state.edit : this.localEditRequest();
  }

  saveEdit(path: string, content: string): string | null {
    if (this.state.kind !== 'remote') return this.localSaveEdit(path, content);
    const st = this.state;
    const steps = tcpSteps(this.host, st.ip, st.port, { app: 'SSH', kind: 'edit', session: st.session, action: 'save', path, content });
    const error = (r: TcpResult): string | null => {
      const out = r.kind === 'ok' && r.reply.app === 'SSH' && r.reply.kind === 'output' ? r.reply : undefined;
      return out ? out.saveError ?? null : 'Connection lost';
    };
    if (!this.liveWaits || !waitsLive(this.host.hooks)) return error(runSteps(this.host.hooks, steps));
    // Live (0.94.0): sent now, answered later. The server said whether the file is writable when the editor opened it
    // (EditSpec.readOnly), so the editor goes on; a failure is printed in the terminal when the answer comes.
    this.waitFor(this.inOrder(steps).then((r) => { const e = error(r); return e ? [`${path}: ${e}`] : []; }));
    return null;
  }

  closeEdit(): string[] {
    if (this.state.kind === 'remote') return this.live(this.remoteSteps({ kind: 'edit', action: 'close' }));
    return this.localCloseEdit();
  }

  screenFrame(width: number, height: number): Frame | null {
    if (this.state.kind !== 'remote') return this.localScreenFrame(width, height);
    const st = this.state;
    if (st.screen && (st.size.width !== width || st.size.height !== height)) {
      this.state = { ...st, size: { width, height } };
      this.remoteRequest({ kind: 'screen', width, height });
    }
    return this.state.kind === 'remote' ? this.state.screen : null;
  }

  screenKey(key: KeyInput): string[] {
    if (this.state.kind !== 'remote') return this.localScreenKey(key);
    return this.live(this.remoteSteps({ kind: 'screen', key, ...this.state.size }));
  }

  /** Not in an ssh session (nor logging in): the folder methods act on this host. */
  protected isLocal(): boolean {
    return this.state.kind === 'local';
  }

  protected localScreenFrame(_width: number, _height: number): Frame | null {
    return null;
  }

  protected localScreenKey(_key: KeyInput): string[] {
    return [];
  }

  protected localEditRequest(): EditSpec | null {
    return null;
  }

  protected localSaveEdit(_path: string, _content: string): string | null {
    return 'No hay ningún editor abierto';
  }

  protected localCloseEdit(): string[] {
    return [];
  }

  // ------------------------------------------------------------ ssh client

  protected startSsh(args: readonly string[], cwd?: string): string[] {
    const opts = parseSshArgs(args, this.user);
    if (typeof opts === 'string') return this.endSsh(opts.split('\n'), SSH_FAILED);
    const login = new SshLogin(this.host, this.osName, this.sshStore(cwd), opts);
    this.state = { kind: 'login', login };
    return this.live(this.sshBegin(login));
  }

  private *sshBegin(login: SshLogin): Steps<string[]> {
    return yield* this.loginStep(login, yield* login.beginSteps());
  }

  private endSsh(lines: string[], status: number): string[] {
    this.state = { kind: 'local' };
    return [...lines, ...this.sshEnded(status)];
  }

  /** Output of a login step; once authenticated, an interactive session or the remote command. */
  private *loginStep(login: SshLogin, r: LoginResult): Steps<string[]> {
    if (r.failed) return this.endSsh(r.lines, SSH_FAILED);
    if (!r.session) return r.lines;
    const { target, port, command } = login.opts;
    const quiet = command !== undefined;
    this.state = { kind: 'remote', target, ip: r.session.ip, port, session: r.session.id, prompt: r.session.prompt, secret: false, edit: null, screen: null, size: { ...DEFAULT_SCREEN }, quiet };
    if (!quiet) return [...r.lines, ...r.session.banner];
    const out = [...r.lines, ...yield* this.remoteSteps({ kind: 'command', line: command })];
    if (this.state.kind !== 'remote') return out;
    // `ssh host command` runs no login shell: the remote "logout" is not shown.
    const end = yield* this.remoteSteps({ kind: 'command', line: 'exit $?' });
    return [...out, ...(end[0] === 'logout' ? end.slice(1) : end)];
  }

  /** Synchronous: a window resize while a remote full-screen program runs (its output is the next frame). */
  private remoteRequest(req: DistributiveOmit<SshRequest, 'app' | 'session'>): string[] {
    return runSteps(this.host.hooks, this.remoteSteps(req));
  }

  private *remoteSteps(req: DistributiveOmit<SshRequest, 'app' | 'session'>): Steps<string[]> {
    if (this.state.kind !== 'remote') return [];
    const st = this.state;
    const r = yield* tcpSteps(this.host, st.ip, st.port, { ...req, app: 'SSH', session: st.session } as SshRequest, SSH_WAIT_MS);
    const out: SshOutput | undefined = r.kind === 'ok' && r.reply.app === 'SSH' && r.reply.kind === 'output' ? r.reply : undefined;
    const closing = st.quiet && out ? [] : [`Connection to ${st.target} closed.`];
    if (!out || out.closed) return this.endSsh([...(out?.lines ?? []), ...closing], out ? out.status ?? 0 : SSH_FAILED);
    this.state = { ...st, prompt: out.prompt ?? st.prompt, secret: out.secret ?? false, edit: out.edit ?? null, screen: out.screen ?? null };
    return [...out.lines];
  }

  /** True while connected to a remote host (used by the UI to label the terminal). */
  remoteTarget(): string | undefined {
    return this.state.kind === 'remote' ? this.state.target : undefined;
  }
}
