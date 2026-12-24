/**
 * An SMB share as a folder of the device's disk (0.133.0): what Ubuntu's Files (gvfs) does at
 * /run/user/UID/gvfs/smb-share:server=…,share=… and what Windows' `net use Z:` does for drive Z:. Every folder of the
 * share is a mount of its own, so the terminal, mc and the apps work on it as on local files, and each operation is
 * an SMB request to the server, made with the login of who mounted it (the server's permissions decide).
 */
import type { Host } from '../devices/host.ts';
import { FsError, normalize, type Cred, type DirMount, type FsCode, type Vfs } from '../bash/vfs.ts';
import { smbCall, smbCallSteps, smbPath, type SmbClientStatus, type SmbLogin, type SmbResult } from './smb-client.ts';
import type { SmbEntry, SmbOp } from '../net/smb-types.ts';
import type { Steps } from '../net/live-wait.ts';
import { smbServerIpSteps } from '../shells/smbclient.ts';

/** The share a mount works on. */
export interface SmbShareRef {
  readonly host: Host;
  readonly ip: number;
  readonly login: SmbLogin;
  readonly share: string;
}

const CODES: Partial<Record<SmbClientStatus, FsCode>> = {
  NT_STATUS_OBJECT_NAME_NOT_FOUND: 'ENOENT', NT_STATUS_OBJECT_NAME_COLLISION: 'EEXIST', NT_STATUS_FILE_IS_A_DIRECTORY: 'EISDIR',
  NT_STATUS_NOT_A_DIRECTORY: 'ENOTDIR', NT_STATUS_DIRECTORY_NOT_EMPTY: 'ENOTEMPTY', NT_STATUS_DISK_FULL: 'ENOSPC',
};
const OK = 'NT_STATUS_OK';
/** Folders deeper than this are not followed (a link loop on the server would be an endless tree). */
const MAX_DEPTH = 32;

/** A failed request as the file system's error (access denied, and a server gone, read as Permission denied). */
function check(r: SmbResult): void {
  if (r.status !== OK) throw new FsError(CODES[r.status] ?? 'EACCES');
}

/**
 * The folder `dir` ('' is the share's root) of a share, its files and folders `owner`'s.
 * shortcut: each request runs synchronously (runSteps), so a server outside the page (live) is not waited for once
 * mounted; upgrade to Steps-aware Vfs calls if live shares are needed.
 */
export function smbDirMount(ref: SmbShareRef, owner: Cred, dir = ''): DirMount {
  const at = (name: string): string => smbPath(`${dir}\\${name}`);
  const call = (req: SmbOp): SmbResult => smbCall(ref.host, ref.ip, ref.login, ref.share, req);
  // The last listing: looking up its names (ls -l, the explorers) asks the server no more until something changes.
  let cache: Map<string, SmbEntry> | null = null;
  const done = (r: SmbResult): void => { cache = null; check(r); };
  const entry = (name: string): SmbEntry | undefined => {
    if (cache) return cache.get(name);
    const r = call({ op: 'stat', path: at(name) });
    return r.status === OK ? r.entry : undefined;
  };
  return {
    owner,
    list() {
      const r = call({ op: 'list', path: smbPath(dir) });
      check(r);
      cache = new Map((r.entries ?? []).filter((e) => e.name !== '.' && e.name !== '..').map((e) => [e.name, e]));
      return [...cache.keys()];
    },
    read(name) {
      const e = entry(name);
      if (!e || e.dir) return undefined;
      const r = call({ op: 'read', path: at(name) });
      return r.status === OK ? r.data ?? '' : undefined;
    },
    write: (name, data) => done(call({ op: 'write', path: at(name), data })),
    remove: (name) => done(call({ op: 'remove', path: at(name) })),
    dir: (name) => (dir.split('\\').length <= MAX_DEPTH && entry(name)?.dir ? smbDirMount(ref, owner, `${dir}\\${name}`) : undefined),
    mkdir: (name) => done(call({ op: 'mkdir', path: at(name) })),
    rmdir: (name) => done(call({ op: 'rmdir', path: at(name) })),
    rename: (from, to) => done(call({ op: 'rename', path: at(from), to: at(to) })),
  };
}

/** Why a share could not be mounted: the server's name was not found, or what the server (or network) answered. */
export type MountFailure = 'NAME_NOT_FOUND' | SmbClientStatus;

/** Finds the server and asks to use the share with that login: the share when the server accepts it. */
export function* smbShareSteps(host: Host, server: string, share: string, login: SmbLogin): Steps<SmbShareRef | MountFailure> {
  const ip = yield* smbServerIpSteps(host, server);
  if (ip === undefined) return 'NAME_NOT_FOUND';
  const tree = yield* smbCallSteps(host, ip, login, share, { op: 'tree' });
  return tree.status === OK ? { host, ip, login, share } : tree.status;
}

// ------------------------------------------------------------ GNU/Linux: gvfs, as Ubuntu's Files

/** Where Ubuntu's Files mounts a user's network folders (/mnt and /media stay for mount.cifs, /mnt/samba for /etc/fstab). */
export const gvfsDir = (uid: number): string => `/run/user/${uid}/gvfs`;
const SAFE = /^[A-Za-z0-9][A-Za-z0-9._$-]{0,79}$/;

/** The folder of //server/share under gvfs (null for a name that is not a server's or a share's). */
export function gvfsPath(uid: number, server: string, share: string): string | null {
  if (!SAFE.test(server) || !SAFE.test(share)) return null;
  return `${gvfsDir(uid)}/smb-share:server=${server.toLowerCase()},share=${share.toLowerCase()}`;
}

/** A mounted share: its folder, server and share. */
export interface SmbMountInfo {
  readonly path: string;
  readonly server: string;
  readonly share: string;
}

/** The shares mounted for this user (gvfs's folder names). */
export function gvfsMounts(fs: Vfs, uid: number): SmbMountInfo[] {
  const dir = gvfsDir(uid);
  const node = fs.tryLookup(dir);
  if (node?.kind !== 'dir') return [];
  return [...node.children.keys()].flatMap((n) => {
    const m = /^smb-share:server=([^,]+),share=(.+)$/.exec(n);
    return m ? [{ path: `${dir}/${n}`, server: m[1] ?? '', share: m[2] ?? '' }] : [];
  });
}

/** Mounts a share for `user` at its gvfs folder (owned by the user, 700). */
export function gvfsMount(fs: Vfs, user: Cred, server: string, share: string, ref: SmbShareRef): string {
  const path = gvfsPath(user.uid, server, share);
  if (!path) throw new FsError('EINVAL');
  const run = `/run/user/${user.uid}`;
  if (!fs.tryLookup(run)) fs.seed(run, { kind: 'dir' }, 0o700, user.uid, user.gid);
  const gvfs = fs.tryLookup(gvfsDir(user.uid), user, false);
  if (!gvfs) fs.seed(gvfsDir(user.uid), { kind: 'dir' }, 0o500, user.uid, user.gid);
  else if (gvfs.kind !== 'dir' || gvfs.uid !== user.uid) throw new FsError('EPERM');
  fs.mountRemote(path, smbDirMount(ref, user));
  return path;
}

// ------------------------------------------------------------ Windows: drive letters

/** The disk folder of a drive letter (C: is /mnt/c, so Z: is /mnt/z). */
export const driveDir = (letter: string): string => `/mnt/${letter.slice(0, 1).toLowerCase()}`;

// ------------------------------------------------------------ the explorer's address bar

/** What the address bar asks for: a share (and a folder in it, a/b), a folder of the disk, or nothing it understands. */
export type Address =
  | { readonly kind: 'share'; readonly server: string; readonly share: string; readonly rest: string }
  | { readonly kind: 'path'; readonly path: string }
  | { readonly kind: 'bad' };

/** smb://srv/share or //srv/share (GNU/Linux), \\srv\share (Windows); else /path and ~ (GNU/Linux) or C:\path (Windows). */
export function parseAddress(os: 'linux' | 'windows', text: string, home: string): Address {
  const s = text.trim();
  const unc = os === 'windows' ? /^\\\\([^\\/]+)\\([^\\/]+)((?:\\[^\\/]*)*)$/.exec(s) : /^(?:smb:)?\/\/([^/]+)\/([^/]+)((?:\/[^/]*)*)$/.exec(s);
  if (unc) {
    const [server = '', share = ''] = [unc[1], unc[2]];
    if (!SAFE.test(server) || !SAFE.test(share)) return { kind: 'bad' };
    const parts = (unc[3] ?? '').split(/[\\/]/).filter(Boolean);
    if (parts.some((p) => p === '.' || p === '..')) return { kind: 'bad' }; // a folder in the share, never above it
    return { kind: 'share', server, share, rest: parts.join('/') };
  }
  if (os === 'windows') {
    const d = /^([a-z]):(\\.*)?$/i.exec(s);
    return d ? { kind: 'path', path: normalize(`${driveDir(d[1] ?? 'c')}/${(d[2] ?? '').replaceAll('\\', '/')}`) } : { kind: 'bad' };
  }
  if (s === '~' || s.startsWith('~/')) return { kind: 'path', path: normalize(`${home}/${s.slice(1)}`) };
  return s.startsWith('/') ? { kind: 'path', path: normalize(s) } : { kind: 'bad' };
}

/** A folder as the explorer writes it: smb://srv/share/dir inside a gvfs mount, Z:\dir for a drive's folder. */
export function shownPath(os: 'linux' | 'windows', dir: string, uid: number): string {
  if (os === 'windows') {
    const m = /^\/mnt\/([a-z])(\/.*)?$/.exec(dir);
    return m ? `${(m[1] ?? 'c').toUpperCase()}:\\${(m[2] ?? '').slice(1).replaceAll('/', '\\')}` : dir;
  }
  const g = new RegExp(`^${gvfsDir(uid)}/smb-share:server=([^,]+),share=([^/]+)(/.*)?$`).exec(dir);
  return g ? `smb://${g[1]}/${g[2]}${g[3] ?? '/'}` : dir;
}
