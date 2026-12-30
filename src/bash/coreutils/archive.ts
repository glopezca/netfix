/** What tar, zip and gzip share: reading files into members and writing members back to the disk. */
import type { Ctx } from '../types.ts';
import type { FsNode } from '../vfs.ts';
import { FsError, MAX_TOTAL, ROOT, dirname, normalize } from '../vfs.ts';
import { fromBytes, toBytes } from '../../core/bytes.ts';
import { errMsg } from './common.ts';
import { userName } from './fileinfo.ts';

/** The most an archive may unpack to: twice the disk, so a zip bomb stops soon. */
export const MAX_UNPACKED = 2 * MAX_TOTAL;

export interface Member {
  /** As it is in the archive; a folder's ends in `/`. */
  readonly name: string;
  readonly kind: 'file' | 'dir' | 'link';
  readonly mode: number;
  readonly uid: number;
  readonly gid: number;
  readonly user: string;
  readonly group: string;
  readonly mtime: number;
  readonly data: Uint8Array;
  readonly target: string;
}

export interface WalkOptions {
  readonly recurse: boolean;
  /** What a symbolic link points to instead of the link. */
  readonly follow: boolean;
  skip(shown: string, abs: string): boolean;
  failed(shown: string, e: unknown, reading: boolean): void;
}

function memberOf(ctx: Ctx, abs: string, shown: string, follow: boolean): Member {
  const { fs } = ctx.sh.env;
  const node = fs.lookup(abs, ctx.cred, follow);
  if (node.kind === 'dev') throw new FsError('EINVAL');
  return {
    name: node.kind === 'dir' ? `${shown.replace(/\/+$/, '')}/` : shown, kind: node.kind, mode: node.mode, uid: node.uid, gid: node.gid,
    user: userName(ctx, node.uid), group: userName(ctx, node.gid), mtime: node.mtime,
    data: new Uint8Array(0), target: node.kind === 'link' ? node.target : '',
  };
}

/** A path and, in a folder, all that is in it, each before what it holds. */
export function* walk(ctx: Ctx, abs: string, shown: string, o: WalkOptions, depth = 0): Generator<Member, void> {
  if (o.skip(shown, abs)) return;
  const { fs } = ctx.sh.env;
  let reading = false;
  let names: string[] = [];
  let m: Member;
  try {
    m = memberOf(ctx, abs, shown, o.follow);
    reading = true;
    if (m.kind === 'file') m = { ...m, data: toBytes(fs.readFile(abs, ctx.cred)) };
    if (m.kind === 'dir' && o.recurse) names = fs.readdir(abs, ctx.cred);
  } catch (e) {
    o.failed(shown, e, reading);
    return;
  }
  yield m;
  if (depth < 64) for (const n of names) yield* walk(ctx, normalize(n, abs), `${m.name}${n}`, o, depth + 1); // a loop of links ends
}

/** The mode, owner and date of what was unpacked; a service's or a generated file keeps its own. */
export function settle(ctx: Ctx, path: string, m: Member, keep: boolean): void {
  const node = ctx.sh.env.fs.tryLookup(path, ctx.cred, false) as FsNode | undefined;
  if (!node || node.kind === 'link' || (node.kind === 'file' && node.generated) || (ctx.cred.uid !== 0 && node.uid !== ctx.cred.uid)) return;
  node.mode = keep ? m.mode & 0o7777 : m.mode & 0o777 & ~ctx.sh.umask;
  node.mtime = m.mtime;
  node.dirty = true;
  if (ctx.cred.uid === 0 && keep) { node.uid = m.uid; node.gid = m.gid; }
}

/** Writes a member at `path`, with the folders on the way; throws an FsError. */
export function place(ctx: Ctx, path: string, m: Member): void {
  const { fs } = ctx.sh.env;
  const mode = 0o777 & ~ctx.sh.umask;
  const old = fs.tryLookup(path, ctx.cred, false);
  if (m.kind === 'dir') { if (old?.kind !== 'dir') fs.mkdir(path, ctx.cred, true, mode | 0o700); return; }
  fs.mkdir(dirname(path), ctx.cred, true, mode | 0o700);
  if (old && old.kind !== 'dir' && (old.kind === 'link' || m.kind === 'link')) fs.remove(path, ctx.cred);
  if (m.kind === 'link') { fs.symlink(m.target, path, ctx.cred); return; }
  const text = fromBytes(m.data);
  try {
    fs.writeFile(path, text, ctx.cred, false, 0o666 & ~ctx.sh.umask);
  } catch (e) {
    if (!(e instanceof FsError) || e.code !== 'EACCES' || old?.kind !== 'file') throw e;
    fs.remove(path, ctx.cred); // a read-only file in a folder of one's own is replaced
    fs.writeFile(path, text, ctx.cred, false, 0o666 & ~ctx.sh.umask);
  }
}

/** The bytes of a file on the disk. */
export const readBytes = (ctx: Ctx, name: string): Uint8Array => toBytes(ctx.sh.env.fs.readFile(ctx.resolve(name), ctx.cred));
/** Writes an archive; a message when it cannot. */
export function writeBytes(ctx: Ctx, path: string, bytes: Uint8Array): string | undefined {
  try {
    ctx.sh.env.fs.writeFile(path, fromBytes(bytes), ctx.cred, false, 0o666 & ~ctx.sh.umask);
    return undefined;
  } catch (e) { return errMsg(e); }
}
export const isFolder = (ctx: Ctx, path: string): boolean => ctx.sh.env.fs.tryLookup(path, ROOT)?.kind === 'dir';
