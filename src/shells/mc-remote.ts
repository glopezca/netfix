/**
 * mc's remote panels (0.127.0): Left/Right › FTP link (ftp://), SFTP link (sftp://) and Shell link (sh://), opened on
 * a machine typed as mc takes it — [user[:password]@]machine[:port][/dir]. FTP without a user logs in as anonymous;
 * the others as the local user, with its SSH keys, asking the password only when the server wants it (mc's own
 * dialog). The host key is accepted and remembered, as mc's sftpfs does. Its file operations are the session's
 * requests, so the server's permissions apply. Shell links run over the same SSH session's sftp channel (FISH sends
 * shell commands instead; what the panel can do is the same).
 */
import type { Host } from '../devices/host.ts';
import type { Vfs } from '../bash/vfs.ts';
import type { UserInfo } from '../bash/types.ts';
import type { SftpEntry, SftpOp, SftpResult } from '../net/packets.ts';
import type { McConnect, McEntry, McFs, McLink } from '../editors/mc-fs.ts';
import { joinPath, onUrl } from '../editors/mc-fs.ts';
import { mcFormat, mcT } from '../editors/mc-i18n.ts';
import { FileTransfer } from '../clients/file-transfer.ts';
import type { SftpSession } from '../clients/sftp-client.ts';

const SCHEME: Readonly<Record<McLink, string>> = { ftp: 'ftp', sftp: 'sftp', shell: 'sh' };
const PORT: Readonly<Record<McLink, number>> = { ftp: 21, sftp: 22, shell: 22 };
const TARGET = /^(?:([^@:/\s]+)(?::([^@\s]*))?@)?([^:/\s]+)(?::(\d{1,5}))?(\/\S*)?$/;
const MAX_WALK = 2000;

interface Target { readonly user: string | null; readonly password: string | null; readonly host: string; readonly port: number; readonly dir: string | null }

/** What was typed in mc's dialog, with or without its scheme. */
export function parseTarget(link: McLink, text: string): Target | null {
  const m = TARGET.exec(text.trim().replace(/^[a-z]+:\/\//, ''));
  if (!m?.[3]) return null;
  return { user: m[1] ?? null, password: m[2] ?? null, host: m[3], port: Number(m[4] ?? PORT[link]), dir: m[5] ?? null };
}

const entryOf = (e: SftpEntry): McEntry => ({ name: e.name, dir: e.kind === 'dir', link: e.kind === 'link', exec: e.kind === 'file' && (e.mode & 0o111) !== 0, size: e.size, mtime: e.mtime });
const why = (r: SftpResult): string => r.message ?? (r.status === 'permission-denied' ? 'Permission denied' : r.status === 'no-such-file' ? 'No such file or directory' : 'Failure');

/** The panel's file system over a logged-in session. */
function remoteFs(s: SftpSession, url: string, local: McFs, localDir: string): McFs {
  const ask = (req: SftpOp): SftpResult => s.request(req);
  const done = (r: SftpResult): string | null => (r.status === 'ok' ? null : why(r));
  const list = (dir: string): McEntry[] | string => { const r = ask({ op: 'list', path: dir }); return r.status === 'ok' ? (r.entries ?? []).map(entryOf) : why(r); };
  const isDir = (path: string): boolean => ask({ op: 'stat', path }).entry?.kind === 'dir';
  const into = (src: string, target: string): string => (isDir(target) ? joinPath(target, src.split('/').pop() ?? '') : target);
  let walked = 0;
  const copyOne = (src: string, to: string): string | null => {
    if (++walked > MAX_WALK) return 'Too many files';
    if (!isDir(src)) { const r = ask({ op: 'read', path: src }); return r.status === 'ok' ? done(ask({ op: 'write', path: to, data: r.data ?? '' })) : why(r); }
    const made = ask({ op: 'mkdir', path: to });
    const listed = list(src);
    if (typeof listed === 'string') return listed;
    return listed.reduce<string | null>((err, e) => err ?? copyOne(joinPath(src, e.name), joinPath(to, e.name)), made.status === 'ok' || isDir(to) ? null : why(made));
  };
  const removeOne = (path: string): string | null => {
    if (++walked > MAX_WALK) return 'Too many files';
    if (!isDir(path)) return done(ask({ op: 'remove', path }));
    const listed = list(path);
    if (typeof listed === 'string') return listed;
    return listed.reduce<string | null>((err, e) => err ?? removeOne(joinPath(path, e.name)), null) ?? done(ask({ op: 'rmdir', path }));
  };
  const each = (paths: readonly string[], fn: (p: string) => string | null): string | null => { walked = 0; return paths.reduce<string | null>((err, p) => err ?? fn(p), null); };
  return {
    url, home: s.cwd, root: '', // '' : ".." shows at its / too, and leaves the link (mc.ts)
    list,
    read: (path) => { const r = ask({ op: 'read', path }); return r.status === 'ok' ? r.data ?? '' : { error: why(r) }; },
    write: (path, content) => done(ask({ op: 'write', path, data: content })),
    copy: (sources, target) => each(sources, (src) => copyOne(src, into(src, target))),
    move: (sources, target) => each(sources, (src) => done(ask({ op: 'rename', path: src, to: into(src, target) }))),
    remove: (paths) => each(paths, removeOne),
    mkdir: (path) => done(ask({ op: 'mkdir', path })),
    prompt: () => local.prompt(localDir),
    show: (path) => `${url}${path}`,
    parse: (text, dir) => onUrl(text, url) ?? (text.startsWith('/') ? text : joinPath(dir, text)),
  };
}

/** The password question of each link, as mc words it. */
function passwordQuestion(link: McLink, who: string): string {
  if (link === 'ftp') return mcFormat(mcT('FTP: Password required for %s'), who);
  return link === 'sftp' ? mcFormat(mcT('sftp: Enter password for %s '), who).trimEnd() : mcFormat(mcT('fish: Password is required for %s'), who);
}

/** Opens a link from the local panel in `localDir`; mc asks the password and calls again when told to. */
export function mcConnect(host: Host, fs: Vfs, acct: UserInfo, local: McFs, localDir: string, link: McLink, text: string, typed: string | null, passive = true): McConnect {
  const t = parseTarget(link, text);
  if (!t) return { error: mcFormat(mcT('Cannot chdir to "%s"'), text) };
  const anonymous = link === 'ftp' && t.user === null;
  const user = t.user ?? (link === 'ftp' ? 'anonymous' : acct.name);
  const known = t.password ?? typed ?? (anonymous ? 'anonymous@' : null);
  if (link === 'ftp' && known === null) return { ask: passwordQuestion(link, user) };
  const ft = new FileTransfer(host, fs, acct);
  let wanted = false;
  const ok = ft.connect({ host: t.host, port: t.port, user, password: known ?? '', protocol: link === 'ftp' ? 'ftp' : 'sftp', transferMode: passive ? 'passive' : 'active' }, {
    hostKey: () => true, passphrase: () => known ?? '',
    password: () => { wanted = known === null; return known; },
  });
  if (!ok || !ft.session) {
    if (wanted) return { ask: passwordQuestion(link, `${user}@${t.host}`) };
    const err = [...ft.log].reverse().find((l) => l.kind === 'error' && !/Could not connect/.test(l.text))?.text ?? 'Could not connect to server';
    return { error: err.replace(/^(Error|Response): /, '') };
  }
  const url = `${SCHEME[link]}://${user}@${t.host}${t.port === PORT[link] ? '' : `:${t.port}`}`;
  const panel = remoteFs(ft.session, url, local, localDir);
  if (t.dir && panel.list(t.dir) instanceof Array) return { ...panel, home: t.dir };
  return panel;
}
