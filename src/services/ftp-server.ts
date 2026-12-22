/**
 * vsftpd 3.0.5 (0.127.0): TCP 21 while its unit runs, with what /etc/vsftpd.conf allows — local users (PAM: their
 * password in /etc/shadow, not in /etc/ftpusers), anonymous (anon_root, /srv/ftp), write_enable and the anon_*
 * write switches, chroot_local_user and its «writable root» refusal. The file operations are sftp-server's, run with
 * the user's credentials (the VFS decides), the paths seen through the chroot. Its login lines go to its journal.
 */
import type { AppPayload, SftpOp, SftpResult } from '../net/packets.ts';
import type { Peer } from '../net/tcp.ts';
import type { Host } from '../devices/host.ts';
import type { Server } from '../devices/server.ts';
import type { Cred } from '../bash/vfs.ts';
import { canAccess } from '../bash/vfs.ts';
import { hostFs } from '../devices/host-fs.ts';
import { runsServices } from '../devices/kinds.ts';
import { hostUsers } from '../shells/host-system.ts';
import { shadowCheck } from '../shells/system-accounts.ts';
import { formatIp } from '../core/ip.ts';
import { cryptoRandom } from '../net/ssh-keys.ts';
import { toBase64 } from '../core/sha256.ts';
import { findPkgUnit, pkgLog, pkgUnitState } from '../net/pkg-units.ts';
import { groupNames } from './ssh-auth.ts';
import { resolveSftp, sftpRequest } from './sftp-server.ts';
import type { SftpUser } from './sftp-server.ts';
import { FTPUSERS, VSFTPD_CONF, ftpDenied, parseVsftpd } from './vsftpd-conf.ts';
import { ftpServerSecurity } from './ftp-security.ts';
import type { VsftpdConf } from './vsftpd-conf.ts';

export const FTP_PORT = 21;
const MAX_SESSIONS = 20;
const SESSION_ID_BYTES = 12;
const NOBODY: Cred = { uid: 65534, gid: 65534, groups: [65534] };
const ANONYMOUS = new Set(['anonymous', 'ftp']);

interface FtpSession {
  readonly user: string;
  readonly anonymous: boolean;
  readonly sftp: SftpUser;
  /** The chroot ('' = none): the client's / is this folder. */
  readonly root: string;
  /** The login folder as the client sees it. */
  readonly home: string;
  /** 0.128.0: logged in on a channel protected after AUTH (its replies travel protected too). */
  readonly secured?: boolean;
}

const sessions = new WeakMap<Host, Map<string, FtpSession>>();
type Reply = Extract<AppPayload, { app: 'FTP'; kind: 'ftp-reply' }>;
const reply = (code: number, text: string, extra: Partial<Reply> = {}): Reply => ({ app: 'FTP', kind: 'ftp-reply', code, text, ...extra });

const read = (host: Host, path: string): string | null => {
  try { return hostFs(host)?.readFile(path) ?? null; } catch { return null; }
};

/** Whether vsftpd runs on the host (installed, its unit active). */
export function vsftpdRunning(host: Host): boolean {
  const u = findPkgUnit(host, 'vsftpd');
  return u !== undefined && pkgUnitState(host, u).active;
}

function log(host: Host, line: string): void {
  const u = findPkgUnit(host, 'vsftpd');
  if (u) pkgLog(host, u, host.clock.now(), line);
}

/** PAM: the system's hash first (/etc/shadow); a Server's own SSH account when the system does not know the name. */
function passwordOk(host: Host, user: string, password: string): boolean {
  const fs = hostFs(host);
  const system = fs ? shadowCheck(fs, user, password) : undefined;
  if (system !== undefined) return system;
  const accounts = runsServices(host.kind) ? (host as Server).services.ssh.users : [];
  return accounts.some((a) => a.name === user && a.password === password);
}

function namesOf(host: Host): SftpUser['names'] {
  const users = hostUsers(host);
  const fs = hostFs(host);
  return { user: (uid) => users.find((u) => u.uid === uid)?.name ?? String(uid), group: (gid) => (fs ? groupNames(fs, [gid])[0] : undefined) ?? String(gid) };
}

function anonymousSession(host: Host, conf: VsftpdConf): FtpSession | Reply {
  if (!conf.anonymous) return reply(530, 'Login incorrect.');
  if (hostFs(host)?.tryLookup(conf.anonRoot)?.kind !== 'dir') return reply(500, `OOPS: vsftpd: cannot change directory:${conf.anonRoot}`);
  return { user: 'ftp', anonymous: true, sftp: { cred: NOBODY, home: conf.anonRoot, names: namesOf(host) }, root: conf.anonRoot, home: '/' };
}

function localSession(host: Host, conf: VsftpdConf, user: string, password: string): FtpSession | Reply {
  if (!conf.local) return reply(530, 'This FTP server is anonymous only.');
  const info = hostUsers(host).find((u) => u.name === user);
  if (!info || ftpDenied(read(host, FTPUSERS), user) || !passwordOk(host, user, password)) return reply(530, 'Login incorrect.');
  const cred = { uid: info.uid, gid: info.gid, groups: info.groups };
  if (conf.chroot && !conf.writableChroot) {
    // vsftpd 2.3.5+: the user must not be able to write to the folder it is jailed in (CVE-2011-2523's lesson).
    const home = hostFs(host)?.tryLookup(info.home);
    if (!home) return reply(500, `OOPS: vsftpd: cannot change directory:${info.home}`);
    if (canAccess(home, cred, 2)) return reply(500, 'OOPS: vsftpd: refusing to run with writable root inside chroot()');
  }
  return { user, anonymous: false, sftp: { cred, home: info.home, names: namesOf(host) }, root: conf.chroot ? info.home : '', home: conf.chroot ? '/' : info.home };
}

/** What a client typed, as one journal line (no control characters to fake others). */
const clean = (text: string): string => text.replace(/[\x00-\x1f\x7f]/g, '?').slice(0, 64);

/** Clients whose AUTH the server accepted (234): only they log in secured, whatever a login payload claims. */
const authed = new WeakMap<Host, Set<number>>();

function login(host: Host, payload: Extract<AppPayload, { kind: 'ftp-login' }>, peer: Peer): Reply {
  const secured = payload.secured === true && (authed.get(host)?.delete(peer.ip) ?? false);
  const req = { ...payload, secured };
  const conf = parseVsftpd(read(host, VSFTPD_CONF) ?? '');
  const from = `::ffff:${formatIp(peer.ip)}`;
  const anonymous = ANONYMOUS.has(req.user);
  const sec = conf.ssl ? ftpServerSecurity() : null;
  const refused = sec?.login(host, read(host, VSFTPD_CONF) ?? '', anonymous, req.secured === true);
  if (refused) return reply(refused.code, refused.text, { secured: req.secured });
  const found = anonymous ? anonymousSession(host, conf) : localSession(host, conf, req.user, req.password);
  const s = 'app' in found || !req.secured ? found : { ...found, secured: true };
  if ('app' in s) {
    log(host, `[${clean(req.user)}] FAIL LOGIN: Client "${from}"`);
    return req.secured ? { ...s, secured: true } : s;
  }
  const open = sessions.get(host) ?? new Map<string, FtpSession>();
  if (open.size >= MAX_SESSIONS) open.delete(open.keys().next().value ?? '');
  const id = `f${toBase64(cryptoRandom(SESSION_ID_BYTES), false).replace(/[+/]/g, 'x')}`;
  open.set(id, s);
  sessions.set(host, open);
  log(host, `[${s.user}] OK LOGIN: Client "${from}"${s.anonymous ? `, anon password "${clean(req.password)}"` : ''}`);
  return reply(230, 'Login successful.', { session: id, secured: req.secured });
}

/** Whether the configuration lets this session run a write operation. */
function writeAllowed(conf: VsftpdConf, s: FtpSession, op: SftpOp['op']): boolean {
  if (!conf.write) return false;
  if (!s.anonymous) return true;
  if (op === 'write') return conf.anonUpload;
  if (op === 'mkdir') return conf.anonMkdir;
  return op !== 'chmod' && conf.anonOther; // SITE CHMOD is never the anonymous user's
}

const READS: ReadonlySet<SftpOp['op']> = new Set(['realpath', 'list', 'stat', 'read']);

/** The client's path (from its login folder) on the server's file system, through the chroot. */
const real = (s: FtpSession, path: string): string => {
  const seen = resolveSftp(s.home, path);
  return s.root ? resolveSftp('/', `${s.root}/${seen}`) : seen;
};
const seen = (s: FtpSession, path: string): string => (s.root ? path.slice(s.root.length) || '/' : path);

function mapped(s: FtpSession, req: SftpOp): SftpOp {
  return req.op === 'rename' ? { ...req, path: real(s, req.path), to: real(s, req.to) } : { ...req, path: real(s, req.path) };
}

const OK_TEXT: Readonly<Record<SftpOp['op'], [number, string]>> = {
  realpath: [257, 'is the current directory'], list: [226, 'Directory send OK.'], stat: [213, 'Status follows.'], read: [226, 'Transfer complete.'],
  write: [226, 'Transfer complete.'], mkdir: [257, 'created'], rmdir: [250, 'Remove directory operation successful.'], remove: [250, 'Delete operation successful.'],
  rename: [250, 'Rename successful.'], chmod: [200, 'SITE CHMOD command ok.'],
};

function answer(s: FtpSession, req: SftpOp, r: SftpResult): Reply {
  const result: SftpResult = r.path !== undefined ? { ...r, path: seen(s, r.path) } : r;
  if (r.status !== 'ok') {
    const text = r.status === 'permission-denied' ? 'Permission denied.' : req.op === 'list' || req.op === 'stat' || req.op === 'realpath' ? 'Failed to change directory.' : req.op === 'mkdir' ? 'Create directory operation failed.' : 'Failed to open file.';
    return reply(550, text, { result });
  }
  const [code, text] = OK_TEXT[req.op];
  return reply(code, code === 257 ? `"${result.path ?? '/'}" ${text}` : text, { result });
}

function command(host: Host, req: Extract<AppPayload, { kind: 'ftp-command' }>): Reply {
  const s = sessions.get(host)?.get(req.session);
  if (!s) return reply(530, 'Please login with USER and PASS.');
  const r = commandReply(host, s, req);
  return s.secured ? { ...r, secured: true } : r;
}

function commandReply(host: Host, s: FtpSession, req: Extract<AppPayload, { kind: 'ftp-command' }>): Reply {
  const fs = hostFs(host);
  if (!fs) return reply(421, 'Service not available, closing control connection.');
  if (!READS.has(req.req.op) && !writeAllowed(parseVsftpd(read(host, VSFTPD_CONF) ?? ''), s, req.req.op)) return reply(550, 'Permission denied.', { result: { status: 'permission-denied', message: 'Permission denied' } });
  return answer(s, req.req, sftpRequest(fs, s.sftp, mapped(s, req.req)));
}

/** The control connection's handler: a login or a command; anything else resets the connection. */
export function ftpServe(host: Host, payload: AppPayload, peer: Peer): AppPayload | null {
  if (payload.app !== 'FTP') return null;
  if (payload.kind === 'ftp-login') return login(host, payload, peer);
  if (payload.kind === 'ftp-command') return command(host, payload);
  const conf = read(host, VSFTPD_CONF) ?? '';
  if (payload.kind === 'ftp-hello') return reply(220, parseVsftpd(conf).banner);
  const sec = ftpServerSecurity();
  // vsftpd without SSL (or with ssl_enable=NO) answers AUTH as any command before the login.
  if (payload.kind !== 'ftp-auth') return null;
  if (!sec || !parseVsftpd(conf).ssl) return reply(530, 'Please login with USER and PASS.');
  const out = sec.auth(host, conf, payload.mechanism);
  if (out.code === 234) authed.set(host, (authed.get(host) ?? new Set<number>()).add(peer.ip));
  return { app: 'FTP', kind: 'ftp-reply', ...out };
}

/** TCP 21 on a host (topology.ts, for every host it adds): it answers while vsftpd runs. */
export function attachFtp(host: Host): void {
  host.tcp.listen(FTP_PORT, (req, peer) => ftpServe(host, req, peer), () => vsftpdRunning(host));
}
