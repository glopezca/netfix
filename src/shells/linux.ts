/** Ubuntu terminal: a GNU bash 5.3 session on the host's system, plus the ssh client of BaseShell. */
import { BaseShell } from './base.ts';
import type { Completion } from './base.ts';
import { splitArgs } from './net-tools.ts';
import { hostSystem } from './host-system.ts';
import { changeDir } from '../bash/builtins/dirs.ts';
import { linuxSshStore } from './ssh-stores.ts';
import type { SshClientStore } from './ssh-client.ts';
import { BashSession } from '../bash/shell.ts';
import type { EditSpec, UserInfo } from '../bash/types.ts';
import type { Frame, KeyInput } from '../editors/buffer.ts';
import type { Host } from '../devices/host.ts';
import { LINUX_TIMESTAMP_PS1, timestampPromptOn } from './prompt-clock.ts';

const FALLBACK_UID = 1999;

/** Splits terminal text into lines (a final line without newline is kept). */
export function textLines(text: string): string[] {
  if (text === '') return [];
  const lines = text.split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  return lines;
}

export class LinuxShell extends BaseShell {
  protected readonly osName = 'Linux';
  private readonly remoteSession: boolean;
  private session: BashSession;
  /** 0.113.0: paused — what resumes the command's waits, and the lines typed meanwhile. */
  private pause: { readonly resumed: Promise<void>; readonly resume: () => void; readonly lines: string[] } | null = null;
  /** The PS1 that the timestamp prompt replaced (undefined: PS1 was unset), to give it back when unticked. */
  private plainPs1: { readonly value: string | undefined } | undefined;
  exitCode = 0;

  constructor(host: Host, user: string, remote = false) {
    super(host, user);
    this.remoteSession = remote;
    this.session = this.newSession();
  }

  private account(): UserInfo {
    const found = hostSystem(this.host).env.users().find((u) => u.name === this.user);
    return found ?? { name: this.user, uid: FALLBACK_UID, gid: FALLBACK_UID, home: '/', shell: '/bin/bash', groups: [FALLBACK_UID] };
  }

  protected sshStore(cwd?: string): SshClientStore {
    return linuxSshStore(hostSystem(this.host).env.fs, this.account(), cwd);
  }

  private newSession(): BashSession {
    const session = new BashSession(hostSystem(this.host).env, this.account(), { login: this.remoteSession });
    this.plainPs1 = undefined;
    this.timestamp(session);
    return session;
  }

  /** As if PS1="…" were typed (ticked) or the previous PS1 restored (unticked); a PS1 set by hand is left alone. */
  private timestamp(session: BashSession): void {
    const current = session.variable('PS1');
    if (timestampPromptOn(this.host)) {
      if (current === LINUX_TIMESTAMP_PS1) return;
      this.plainPs1 = { value: current };
      session.assign('PS1', LINUX_TIMESTAMP_PS1);
    } else if (current === LINUX_TIMESTAMP_PS1 && this.plainPs1 !== undefined) {
      session.assign('PS1', this.plainPs1.value);
    }
  }

  applyTimestampPrompt(): void {
    this.timestamp(this.session);
  }

  /** The interpreter (tests and the documentation tab use it). */
  bash(): BashSession {
    return this.session;
  }

  protected localPrompt(): string {
    return this.session.prompt();
  }

  override secret(): boolean {
    return this.sshActive() ? super.secret() : this.session.secret();
  }

  protected notFound(cmd: string): string[] {
    return [`${cmd}: command not found`];
  }

  protected runLocal(_cmd: string, _args: string[], line: string): string[] {
    return this.runLocalLine(line);
  }

  protected override runLocalLine(line: string): string[] {
    if (this.pause && this.localRunning()) { this.pause.lines.push(line); return []; }
    hostSystem(this.host);
    this.session.sh.liveWaits = this.liveWaits;
    return this.after(this.session.input(line));
  }

  /** Output of the session, then whatever it paused on (an ssh connection) or its end. */
  private after(text: string): string[] {
    const out = textLines(text);
    const pending = this.session.pending();
    if (pending?.kind === 'ssh') out.push(...this.startSsh(pending.args, pending.cwd));
    if (pending?.kind === 'wait') {
      const resumed = (): Promise<void> | undefined => this.pause?.resumed; // paused: the wait ends when resumed
      this.waitFor(pending.until.then(resumed).then(() => (this.session.pending() === pending ? this.after(this.session.resume('')) : [])));
    }
    if (this.session.closed) {
      this.exitCode = this.session.exitCode;
      if (this.remoteSession) this.closed = true;
      else {
        this.exited = true;
        this.session = this.newSession();
      }
    }
    return out;
  }

  protected override sshEnded(status: number): string[] {
    return this.after(this.session.resume(String(status)));
  }

  protected override localInterrupt(): string[] {
    this.setPaused(false, false); // Ctrl+C ends it paused too; what was typed meanwhile goes with it
    return this.after(this.session.interrupt());
  }

  protected override localRunning(): boolean {
    return this.session.running();
  }

  paused(): boolean {
    return this.pause !== null;
  }

  canPause(): boolean {
    return this.localRunning();
  }

  /** Only a command running is paused; resumed, the lines typed meanwhile run as if typed then (`replay` false: dropped). */
  setPaused(on: boolean, replay = true): void {
    if (on === (this.pause !== null)) return;
    if (on) {
      if (!this.localRunning()) return; // the session's own command: a wait it does not gate (ping, ssh) is never paused
      let resume = (): void => undefined;
      const resumed = new Promise<void>((r) => { resume = r; });
      this.pause = { resumed, resume, lines: [] };
      return;
    }
    const { resume, lines } = this.pause ?? { resume: () => undefined, lines: [] };
    this.pause = null;
    resume();
    if (replay && lines.length) this.waitFor(Promise.resolve(lines.flatMap((l) => this.runLocalLine(l))));
  }

  protected override localEof(): string[] {
    return this.after(this.session.eof());
  }

  complete(line: string): Completion | null {
    return this.sshActive() ? null : this.session.complete(line);
  }

  protected override localEditRequest(): EditSpec | null {
    return this.session.editRequest();
  }

  protected override localSaveEdit(path: string, content: string): string | null {
    const p = this.session.pending();
    return p?.kind === 'edit' ? p.save(path, content) : 'No hay ningún editor abierto';
  }

  workingDirectory(): string | undefined {
    return this.isLocal() ? this.session.sh.cwd : undefined;
  }

  changeDirectory(path: string): boolean {
    // As `cd` (its permission checks, OLDPWD and PWD), without a line in the terminal.
    return this.isLocal() && changeDir(this.session.sh, path, false) === null;
  }

  screenDirectory(): string | null {
    return this.isLocal() ? this.session.screen()?.folder ?? null : null;
  }

  setScreenDirectory(path: string): boolean {
    const app = this.isLocal() ? this.session.screen() : null;
    return app?.goToFolder?.(this.session.sh.resolvePath(path)) ?? false;
  }

  protected override localScreenFrame(width: number, height: number): Frame | null {
    return this.session.screen()?.frame(width, height) ?? null;
  }

  protected override localScreenKey(key: KeyInput): string[] {
    const app = this.session.screen();
    if (!app) return [];
    app.key(key);
    return app.closed ? this.after(this.session.resume('0')) : [];
  }

  protected override localCloseEdit(): string[] {
    return this.session.pending()?.kind === 'edit' ? this.after(this.session.resume('0')) : [];
  }
}

export { splitArgs };
