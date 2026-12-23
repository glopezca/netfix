/**
 * Engine of the PC's graphical file transfer app (FileZilla-like): quick connect over SFTP (the host key and passphrase
 * questions answered by the UI) or FTP (0.127.0: USER/PASS in clear, each command and reply in the log), a local and a
 * remote pane, transfers and a message log.
 */
import type { Host } from '../devices/host.ts';
import type { SftpEntry, SftpResult } from '../net/packets.ts';
import type { Cred, Vfs } from '../bash/vfs.ts';
import { FsError } from '../bash/vfs.ts';
import type { UserInfo } from '../bash/types.ts';
import { SshLogin } from '../shells/ssh-client.ts';
import { runSteps, type Steps } from '../net/live-wait.ts';
import { linuxSshStore } from '../shells/ssh-stores.ts';
import { baseName, joinPath, SftpSession } from './sftp-client.ts';
import { ftpLoginSteps, type FtpDataMode, type FtpSecure } from './ftp-client.ts';
import { ftpClientSecurities } from '../services/ftp-security.ts';

export interface ConnectParams {
  readonly host: string;
  readonly port: number;
  readonly user: string;
  readonly password: string;
  /** Private key path in ~/.ssh ('' = the default keys). */
  readonly identity?: string;
  /** SFTP (default) or FTP. */
  /** sftp (default), ftp, or (0.128.0) the id of a registered FTP security mechanism (services/ftp-security.ts). */
  readonly protocol?: string;
  /**
   * 0.129.0, FTP: FileZilla's transfer mode. Unset ("Default"): passive (PASV), falling back to active when refused;
   * 'passive' or 'active': only that one.
   */
  readonly transferMode?: FtpDataMode;
}

/** Questions the UI answers with its own dialogs. */
export interface Asker {
  hostKey(host: string, fingerprint: string): boolean;
  passphrase(path: string): string | null;
  /** The password, asked only when the server wants one (mc's dialog); null gives up. Without it: ConnectParams'. */
  password?(): string | null;
  /** 0.128.0: a yes/no question from an FTP security mechanism (what the server sent after AUTH); none says no. */
  confirm?(text: string): boolean;
}

export interface LogLine {
  readonly kind: 'status' | 'command' | 'error';
  readonly text: string;
}

const MAX_LOG = 200;

export class FileTransfer {
  private readonly host: Host;
  private readonly fs: Vfs;
  private readonly acct: UserInfo;
  private readonly cred: Cred;
  session: SftpSession | null = null;
  target = '';
  localDir: string;
  log: LogLine[] = [];

  constructor(host: Host, fs: Vfs, acct: UserInfo) {
    this.host = host;
    this.fs = fs;
    this.acct = acct;
    this.cred = { uid: acct.uid, gid: acct.gid, groups: acct.groups };
    this.localDir = acct.home;
  }

  private add(kind: LogLine['kind'], text: string): void {
    this.log = [...this.log.slice(-(MAX_LOG - 1)), { kind, text }];
  }

  private *loginLoop(login: SshLogin, p: ConnectParams, ask: Asker): Steps<SftpSession | null> {
    let r = yield* login.beginSteps();
    let passwordSent = false;
    for (;;) {
      r.lines.filter((l) => l.trim()).forEach((l) => this.add(/denied|failed|closed|refused|timed out|Could not|incorrect|verification/i.test(l) ? 'error' : 'status', l));
      if (r.failed) return null;
      if (r.session) return new SftpSession(this.host, r.session.ip, p.port, r.session.id);
      const waiting = login.waiting();
      if (waiting === 'hostkey') r = yield* login.inputSteps(ask.hostKey(p.host, login.hostFingerprint()) ? 'yes' : 'no');
      else if (waiting === 'passphrase') r = yield* login.inputSteps(ask.passphrase(login.prompt()) ?? '');
      else if (waiting === 'password' && !passwordSent) {
        passwordSent = true;
        const typed = ask.password ? ask.password() : p.password;
        if (typed === null) return null;
        r = yield* login.inputSteps(typed);
      }
      else { this.add('error', 'Error: Authentication failed.'); return null; }
    }
  }

  connect(p: ConnectParams, ask: Asker): boolean {
    return runSteps(this.host.hooks, this.connectSteps(p, ask));
  }

  /** As steps (0.94.0): the SFTP app waits live for a server outside the page (live-wait.ts drive). */
  *connectSteps(p: ConnectParams, ask: Asker): Steps<boolean> {
    this.disconnect();
    this.add('status', `Status: Connecting to ${p.host}:${p.port}...`);
    const secure = ftpClientSecurities().find((c) => c.id === p.protocol);
    if (p.protocol === 'ftp' || secure) return yield* this.ftpSteps(p, secure && { client: secure, confirm: (text) => ask.confirm?.(text) ?? false });
    const store = linuxSshStore(this.fs, this.acct);
    const login = new SshLogin(this.host, 'Linux', store, {
      user: p.user || this.acct.name, target: p.host, port: p.port, identities: p.identity ? [p.identity] : [],
      strict: 'ask', password: true, pubkey: true, batch: false, subsystem: 'sftp',
    });
    const s = yield* this.loginLoop(login, p, ask);
    if (!s) {
      this.add('error', 'Error: Could not connect to server');
      return false;
    }
    yield* s.startSteps();
    this.session = s;
    this.target = `${p.user || this.acct.name}@${p.host}`;
    this.add('status', `Status: Connected to ${p.host}`);
    this.add('status', `Status: Directory listing of "${s.cwd}" successful`);
    return true;
  }

  /** FTP: the login dialogue in the log, then each command and its reply as FileZilla shows them. */
  private *ftpSteps(p: ConnectParams, secure?: FtpSecure): Steps<boolean> {
    const user = p.user || this.acct.name;
    const r = yield* ftpLoginSteps(this.host, p.host, p.port, user, p.password, secure);
    for (const line of r.lines) {
      const sent = /^(USER|PASS|AUTH) /.test(line);
      this.add(!sent && /^[45]\d\d |^ftp: /.test(line) ? 'error' : sent ? 'command' : 'status', sent ? `Command: ${line}` : `Response: ${line}`);
    }
    if (!r.session) {
      this.add('error', 'Error: Could not connect to server');
      return false;
    }
    const s = r.session;
    s.onExchange = (command, reply) => {
      this.add('command', `Command: ${command}`);
      this.add(/^[45]/.test(reply) ? 'error' : 'status', `Response: ${reply}`);
    };
    s.dataMode = p.transferMode ?? 'passive';
    s.fallback = p.transferMode === undefined;
    yield* s.startSteps();
    this.session = s;
    this.target = `${secure ? secure.client.id : 'ftp'}://${user}@${p.host}`;
    this.add('status', `Status: Directory listing of "${s.cwd}" successful`);
    return true;
  }

  disconnect(): void {
    if (this.session) this.add('status', 'Status: Disconnected from server');
    this.session = null;
  }

  // ------------------------------------------------------------ panes

  localList(): SftpEntry[] {
    try {
      return this.fs.readdir(this.localDir, this.cred).flatMap((name) => {
        try {
          const st = this.fs.stat(joinPath(this.localDir, name), this.cred, false);
          const kind = st.kind === 'file' || st.kind === 'dir' || st.kind === 'link' ? st.kind : 'other';
          return [{ name, kind, size: st.size, mode: st.mode, mtime: st.mtime, owner: String(st.uid), group: String(st.gid) }];
        } catch { return []; }
      });
    } catch {
      this.add('error', `Error: Directory ${this.localDir}: permission denied`);
      return [];
    }
  }

  remoteList(): readonly SftpEntry[] {
    return runSteps(this.host.hooks, this.remoteListSteps());
  }

  *remoteListSteps(): Steps<readonly SftpEntry[]> {
    if (!this.session) return [];
    const r = yield* this.session.requestSteps({ op: 'list', path: this.session.cwd });
    if (r.status !== 'ok') this.fail(`Directory ${this.session.cwd}`, r);
    return r.entries ?? [];
  }

  localCd(name: string): void {
    const dir = joinPath(this.localDir, name);
    if (this.fs.tryLookup(dir, this.cred)?.kind === 'dir') this.localDir = dir;
  }

  remoteCd(name: string): void {
    runSteps(this.host.hooks, this.remoteCdSteps(name));
  }

  *remoteCdSteps(name: string): Steps<void> {
    if (!this.session) return;
    const r = yield* this.session.cdSteps(name);
    if (r.status !== 'ok') this.fail(`cd ${name}`, r);
    else this.add('status', `Status: Directory listing of "${this.session.cwd}" successful`);
  }

  private fail(what: string, r: SftpResult): void {
    this.add('error', `Error: ${what}: ${r.status === 'permission-denied' ? 'permission denied' : r.status === 'no-such-file' ? 'no such file or directory' : r.message ?? 'failure'}`);
  }

  upload(name: string): boolean {
    return runSteps(this.host.hooks, this.uploadSteps(name));
  }

  *uploadSteps(name: string): Steps<boolean> {
    if (!this.session) return false;
    const src = joinPath(this.localDir, name);
    let data: string;
    try {
      data = this.fs.readFile(src, this.cred);
    } catch (e) {
      if (!(e instanceof FsError)) throw e;
      this.add('error', `Error: ${src}: ${e.code === 'EACCES' ? 'permission denied' : 'cannot read'}`);
      return false;
    }
    const dst = joinPath(this.session.cwd, baseName(src));
    this.add('command', `Command: put "${src}" "${dst}"`);
    const r = (yield* this.session.requestSteps({ op: 'write', path: dst, data }));
    if (r.status !== 'ok') { this.fail(`put ${dst}`, r); return false; }
    this.add('status', `Status: File transfer successful, transferred ${data.length} bytes`);
    return true;
  }

  download(name: string): boolean {
    return runSteps(this.host.hooks, this.downloadSteps(name));
  }

  *downloadSteps(name: string): Steps<boolean> {
    if (!this.session) return false;
    const src = joinPath(this.session.cwd, name);
    this.add('command', `Command: get "${src}" "${joinPath(this.localDir, name)}"`);
    const r = (yield* this.session.requestSteps({ op: 'read', path: src }));
    if (r.status !== 'ok') { this.fail(`get ${src}`, r); return false; }
    try {
      this.fs.writeFile(joinPath(this.localDir, name), r.data ?? '', this.cred);
    } catch {
      this.add('error', `Error: ${joinPath(this.localDir, name)}: permission denied`);
      return false;
    }
    this.add('status', `Status: File transfer successful, transferred ${(r.data ?? '').length} bytes`);
    return true;
  }

  /** mkdir / delete / rename on the remote side. */
  remote(op: 'mkdir' | 'delete' | 'rename', name: string, to?: string): boolean {
    return runSteps(this.host.hooks, this.remoteSteps(op, name, to));
  }

  *remoteSteps(op: 'mkdir' | 'delete' | 'rename', name: string, to?: string): Steps<boolean> {
    if (!this.session) return false;
    const path = joinPath(this.session.cwd, name);
    const entry = (yield* this.session.requestSteps({ op: 'stat', path })).entry;
    const r = op === 'mkdir' ? (yield* this.session.requestSteps({ op: 'mkdir', path }))
      : op === 'rename' ? (yield* this.session.requestSteps({ op: 'rename', path, to: joinPath(this.session.cwd, to ?? name) }))
        : (yield* this.session.requestSteps({ op: entry?.kind === 'dir' ? 'rmdir' : 'remove', path }));
    this.add('command', `Command: ${op === 'delete' ? (entry?.kind === 'dir' ? 'rmdir' : 'rm') : op} "${path}"${to ? ` "${to}"` : ''}`);
    if (r.status !== 'ok') { this.fail(`${op} ${path}`, r); return false; }
    return true;
  }

  /** 0.130.0: mkdir, rename or delete on the local side (the selected card), as the PC's user; false with its error logged. */
  local(op: 'mkdir' | 'delete' | 'rename', name: string, to?: string): boolean {
    const path = joinPath(this.localDir, name);
    try {
      if (op === 'mkdir') this.fs.mkdir(path, this.cred);
      else if (op === 'rename') this.fs.rename(path, joinPath(this.localDir, to ?? name), this.cred);
      else this.fs.remove(path, this.cred, false, this.fs.tryLookup(path, this.cred)?.kind === 'dir');
    } catch (e) {
      this.add('error', `Error: ${op} ${path}: ${e instanceof Error ? e.message : 'failure'}`);
      return false;
    }
    this.add('status', `Status: ${op === 'delete' ? 'Deleted' : op === 'mkdir' ? 'Created directory' : 'Renamed'} "${path}"${to ? ` to "${to}"` : ''}`);
    return true;
  }
}
