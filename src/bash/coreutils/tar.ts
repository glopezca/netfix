/** tar, with GNU tar 1.35's messages: create, list, extract, append and update, -z and -j. */
import type { Ctx, Gen } from '../types.ts';
import { FsError, normalize } from '../vfs.ts';
import { fromBytes, toBytes } from '../../core/bytes.ts';
import { Bzip2Error, bunzip2, bzip2, isBzip2 } from '../../core/bzip2.ts';
import { InflateError } from '../../core/deflate.ts';
import { gunzip, gzip, isGzip } from '../../core/gzip.ts';
import { isTty } from '../io.ts';
import { strftime } from '../prompt.ts';
import { MAX_UNPACKED, isFolder, place, readBytes, settle, walk, writeBytes, type Member } from './archive.ts';
import { bzip2Failure } from './bzip2.ts';
import { errMsg } from './common.ts';
import { modeString } from './ls.ts';
import { readTar, writeTar } from './tar-format.ts';
import { TarUsage, excluder, selector, tarOptions, type TarOptions } from './tar-options.ts';

/** An error that ends tar («Error is not recoverable»). */
class TarFatal extends Error {}

const HELP = `Usage: tar [OPTION...] [FILE]...
GNU 'tar' saves many files together into a single tape or disk archive, and can
restore individual files from the archive.

Examples:
  tar -cf archive.tar foo bar  # Create archive.tar from files foo and bar.
  tar -tvf archive.tar         # List all files in archive.tar verbosely.
  tar -xf archive.tar          # Extract all files from archive.tar.

  -c, --create               create a new archive
  -x, --extract, --get       extract files from an archive
  -t, --list                 list the contents of an archive
  -r, --append               append files to the end of an archive
  -u, --update               only append files newer than copy in archive
  -f, --file=ARCHIVE         use archive file or device ARCHIVE
  -z, --gzip                 filter the archive through gzip
  -j, --bzip2                filter the archive through bzip2
  -a, --auto-compress        use archive suffix to determine the compression program
  -v, --verbose              verbosely list files processed
  -C, --directory=DIR        change to directory DIR
  -p, --preserve-permissions extract information about file permissions
  -k, --keep-old-files       don't replace existing files when extracting
  -O, --to-stdout            extract files to standard output
  -h, --dereference          follow symlinks
  -P, --absolute-names       don't strip leading '/'s from file names
      --exclude=PATTERN      exclude files, given as a PATTERN
      --strip-components=NUMBER  strip NUMBER leading components from file names
      --wildcards            use wildcards
      --remove-files         remove files after adding them to the archive
`;
const BY_SUFFIX: readonly (readonly [RegExp, NonNullable<TarOptions['filter']>])[] = [[/\.(t?gz|taz)$/, 'gzip'], [/\.(bz2|tbz2?|tz2)$/, 'bzip2'], [/\.(xz|txz)$/, 'xz'], [/\.(zst|tzst)$/, 'zstd']];

class Tar {
  private readonly ctx: Ctx;
  private readonly o: TarOptions;
  private readonly stripped = new Set<string>();
  private readonly excluded: (name: string) => boolean;
  private width = 19;
  failed = false;
  constructor(ctx: Ctx, o: TarOptions) { this.ctx = ctx; this.o = o; this.excluded = excluder(o.exclude); }

  private warn(text: string): void { this.ctx.err(`tar: ${text}\n`); }
  private problem(text: string): void { this.warn(text); this.failed = true; }
  private get stdio(): boolean { return this.o.file === '-'; }
  /** The name without what would leave the folder: a leading / or ../ */
  private safe(name: string): string {
    if (this.o.flags.has('P')) return name;
    const lead = /^(?:[\s\S]*\/)?\.\.(?:\/+|$)/.exec(name)?.[0] ?? /^\/+/.exec(name)?.[0] ?? '';
    const shown = lead.startsWith('/') && !lead.includes('..') ? '/' : lead;
    if (shown && !this.stripped.has(shown)) { this.stripped.add(shown); this.warn(`Removing leading \`${shown}' from member names`); }
    return name.slice(lead.length) || (name.endsWith('/') ? './' : '.');
  }
  private tell(m: Member, to: (t: string) => void): void {
    if (this.o.verbose + (this.o.mode === 't' ? 1 : 0) < 2) { to(`${m.name}\n`); return; }
    const numeric = this.o.flags.has('numeric-owner');
    const who = `${numeric || !m.user ? m.uid : m.user}/${numeric || !m.group ? m.gid : m.group}`;
    const size = String(m.data.length);
    this.width = Math.max(this.width, who.length + size.length);
    const mode = modeString({ kind: m.kind, mode: m.mode, uid: m.uid, gid: m.gid, size: m.data.length, mtime: m.mtime, generated: false });
    to(`${mode} ${who} ${size.padStart(this.width - who.length)} ${strftime('%Y-%m-%d %H:%M', m.mtime)} ${m.name}${m.kind === 'link' ? ` -> ${m.target}` : ''}\n`);
  }

  // ------------------------------------------------------------ writing

  /** What the names given hold; `known`: -u's dates in the archive. */
  private collect(archive: string | undefined, known?: ReadonlyMap<string, number>): Member[] {
    const { ctx, o } = this;
    const out: Member[] = [];
    const say = this.stdio ? ctx.err : ctx.out;
    for (const { dir, name } of o.names) {
      const base = ctx.resolve(dir || '.');
      if (dir && !isFolder(ctx, base)) throw new TarFatal(`${dir.replace(/\/$/, '')}: Cannot open: No such file or directory`);
      const members = walk(ctx, normalize(name, base), name, {
        recurse: !o.flags.has('no-recursion'), follow: o.flags.has('h'),
        skip: (shown, abs) => {
          if (abs === archive) { this.warn(`${shown}: archive cannot contain itself; not dumped`); return true; }
          return o.exclude.length > 0 && this.excluded(shown);
        },
        failed: (shown, e, reading) => this.problem(`${shown}: Cannot ${reading ? 'open' : 'stat'}: ${errMsg(e)}`),
      });
      for (const m of members) {
        const stored = this.safe(m.name);
        if (known && (known.get(stored) ?? -1) >= Math.floor(m.mtime / 1000) * 1000) continue;
        if (o.verbose) this.tell(m, say);
        out.push({ ...m, name: stored });
      }
    }
    return out;
  }
  private filterFor(): TarOptions['filter'] {
    return this.o.filter ?? (this.o.autoFilter ? BY_SUFFIX.find(([re]) => re.test(this.o.file))?.[1] : undefined);
  }
  /** shortcut: only gzip and bzip2 pack; xz and zstd answer as on a machine without them. Upgrade if a lab needs one. */
  private supported(filter: TarOptions['filter']): void {
    if (!filter || filter === 'gzip' || filter === 'bzip2') return;
    this.ctx.err(`tar (child): ${filter}: Cannot exec: No such file or directory\ntar (child): Error is not recoverable: exiting now\n`);
    throw new TarFatal('Child returned status 2');
  }
  private save(members: readonly Member[], filter: TarOptions['filter']): void {
    const tar = writeTar(members);
    const bytes = filter === 'bzip2' ? bzip2(tar) : filter ? gzip(tar) : tar;
    if (this.stdio) { this.ctx.out(fromBytes(bytes)); return; }
    const failed = writeBytes(this.ctx, this.ctx.resolve(this.o.file), bytes);
    if (failed) throw new TarFatal(`${this.o.file}: Cannot ${/large|space/.test(failed) ? 'write' : 'open'}: ${failed}`);
  }
  create(): void {
    if (!this.o.names.length) throw new TarUsage('Cowardly refusing to create an empty archive');
    if (this.stdio && isTty(this.ctx.fds.get(1))) throw new TarFatal('Refusing to write archive contents to terminal (missing -f option?)');
    const archive = this.stdio ? undefined : this.ctx.resolve(this.o.file);
    if (archive !== undefined && isFolder(this.ctx, archive)) throw new TarFatal(`${this.o.file}: Cannot open: Is a directory`);
    const filter = this.filterFor();
    this.supported(filter);
    this.save(this.collect(archive), filter);
    if (this.o.flags.has('remove-files') && !this.failed) this.removeSources();
  }
  private removeSources(): void {
    for (const { dir, name } of this.o.names) {
      try { this.ctx.sh.env.fs.remove(normalize(name, this.ctx.resolve(dir || '.')), this.ctx.cred, true, true); } catch (e) { this.problem(`${name}: Cannot unlink: ${errMsg(e)}`); }
    }
  }
  *append(): Gen<void> {
    const path = this.ctx.resolve(this.o.file);
    if (this.o.filter) throw new TarUsage('Cannot update compressed archives');
    if (this.stdio) throw new TarFatal("Options '-Aru' are incompatible with '-f -'");
    const old = this.ctx.sh.env.fs.exists(path) ? yield* this.load() : [];
    const known = this.o.mode === 'u' ? new Map(old.map((m) => [m.name, m.mtime])) : undefined;
    this.save([...old, ...this.collect(path, known)], undefined);
  }

  // ------------------------------------------------------------ reading

  private *load(): Gen<Member[]> {
    const { ctx, o } = this;
    if (this.stdio && ctx.fds.get(0)?.read?.kind === 'tty') throw new TarFatal('Refusing to read archive contents from terminal (missing -f option?)');
    this.supported(o.filter);
    let bytes: Uint8Array;
    try { bytes = this.stdio ? toBytes(yield* ctx.readAll()) : readBytes(ctx, o.file); } catch (e) {
      const what = e instanceof FsError && e.code === 'EISDIR' ? 'read' : 'open';
      if (o.filter) { ctx.err(`tar (child): ${o.file}: Cannot ${what}: ${errMsg(e)}\ntar (child): Error is not recoverable: exiting now\n`); throw new TarFatal('Child returned status 2'); }
      throw new TarFatal(`${o.file}: Cannot ${what}: ${errMsg(e)}`);
    }
    const packed = isGzip(bytes) ? 'gzip' : isBzip2(bytes) ? 'bzip2' : undefined;
    if (packed && (o.mode === 'r' || o.mode === 'u')) throw new TarFatal('Cannot update compressed archives');
    const filter = o.filter ?? packed;
    if (filter) bytes = filter === 'bzip2' ? this.unbzipped(bytes) : this.unzipped(bytes);
    const r = readTar(bytes);
    if (!r && bytes.length && !bytes.every((b) => b === 0)) { this.problem('This does not look like a tar archive'); if (bytes.length > 512) this.warn('Skipping to next header'); }
    else if (r && !r.whole) throw new TarFatal('Unexpected EOF in archive');
    return r?.members ?? [];
  }
  private unzipped(bytes: Uint8Array): Uint8Array {
    try { return gunzip(bytes, MAX_UNPACKED).data; } catch (e) {
      if (!(e instanceof InflateError)) throw e;
      this.ctx.err(`\ngzip: stdin: ${e.message}\n`);
      throw new TarFatal('Child returned status 1');
    }
  }
  private unbzipped(bytes: Uint8Array): Uint8Array {
    try { return bunzip2(bytes, MAX_UNPACKED).data; } catch (e) {
      if (!(e instanceof Bzip2Error)) throw e;
      this.ctx.err(bzip2Failure('bzip2', e));
      throw new TarFatal('Child returned status 2');
    }
  }
  *read(): Gen<void> {
    const { o } = this;
    const members = yield* this.load();
    const base = this.ctx.resolve(o.dirs.reduce((from, d) => normalize(d, from), this.ctx.cwd));
    if (o.mode === 'x' && o.dirs.length && !isFolder(this.ctx, base)) throw new TarFatal(`${o.dirs.at(-1) ?? ''}: Cannot open: No such file or directory`);
    const pick = selector(o.names.map((n) => n.name), o.flags.has('wildcards'));
    const folders: [string, Member][] = [];
    for (const m of members) {
      if (!pick.wants(m.name) || (o.exclude.length > 0 && this.excluded(m.name))) continue;
      if (o.mode === 't') this.tell(m, this.ctx.out); else this.extract(m, base, folders);
    }
    for (const [path, m] of folders.reverse()) settle(this.ctx, path, m, this.keeps); // last: a read-only folder takes its files first
    for (const n of pick.missing()) this.problem(`${n}: Not found in archive`);
  }
  private get keeps(): boolean { return !this.o.flags.has('no-same-permissions') && (this.ctx.cred.uid === 0 || this.o.flags.has('p')); }
  private extract(m: Member, base: string, folders: [string, Member][]): void {
    const { ctx, o } = this;
    const parts = m.name.split('/');
    const name = o.strip ? parts.filter((p, i) => p !== '' || i === parts.length - 1).slice(o.strip).join('/') : m.name;
    if (!name) return;
    if (o.verbose) this.tell(m, o.flags.has('O') ? ctx.err : ctx.out);
    if (o.flags.has('O')) { if (m.kind === 'file') ctx.out(fromBytes(m.data)); return; }
    const shown = this.safe(name);
    const path = normalize(shown, base);
    const there = ctx.sh.env.fs.tryLookup(path, ctx.cred, false);
    if (o.flags.has('k') && there && m.kind !== 'dir') { this.problem(`${shown}: Cannot open: File exists`); return; }
    try {
      place(ctx, path, m);
      if (m.kind === 'dir') folders.push([path, m]); else settle(ctx, path, o.flags.has('o') ? { ...m, uid: ctx.cred.uid, gid: ctx.cred.gid } : m, this.keeps);
    } catch (e) {
      this.problem(`${shown}: Cannot ${m.kind === 'dir' ? 'mkdir' : m.kind === 'link' ? `create symlink to '${m.target}'` : 'open'}: ${errMsg(e)}`);
    }
  }
}

export function* tar(ctx: Ctx): Gen<number> {
  try {
    const o = tarOptions(ctx.argv.slice(1));
    if (o.flags.has('help') || o.flags.has('usage')) { ctx.out(HELP); return 0; }
    if (o.flags.has('version')) { ctx.out('tar (GNU tar) 1.35\nCopyright (C) 2023 Free Software Foundation, Inc.\n'); return 0; }
    if (!o.mode) throw new TarUsage("You must specify one of the '-Acdtrux', '--delete' or '--test-label' options");
    const run = new Tar(ctx, o);
    if (o.mode === 'c') run.create(); else if (o.mode === 'r' || o.mode === 'u') yield* run.append(); else yield* run.read();
    if (run.failed) ctx.err('tar: Exiting with failure status due to previous errors\n');
    return run.failed ? 2 : 0;
  } catch (e) {
    if (e instanceof TarUsage) { ctx.err(`tar: ${e.message}\nTry 'tar --help' or 'tar --usage' for more information.\n`); return e.status; }
    if (!(e instanceof TarFatal)) throw e;
    ctx.err(`tar: ${e.message}\ntar: Error is not recoverable: exiting now\n`);
    return 2;
  }
}
