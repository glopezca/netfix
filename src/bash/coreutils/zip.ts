/** zip, with Info-ZIP 3.0's messages: add, -u, -f, -d, -m, -T. */
import type { Ctx, Gen } from '../types.ts';
import { dirname } from '../vfs.ts';
import { InflateError } from '../../core/deflate.ts';
import { matchPattern } from '../glob.ts';
import { MAX_UNPACKED, isFolder, readBytes, walk, writeBytes } from './archive.ts';
import { entryData, readZip, savedPercent, writeZip, zipEntry, type ZipEntry } from './zip-format.ts';

const HELP = `Copyright (c) 1990-2008 Info-ZIP - Type 'zip "-L"' for software license.
Zip 3.0 (July 5th 2008). Usage:
zip [-options] [-b path] [-t mmddyyyy] [-n suffixes] [zipfile list] [-xi list]
  The default action is to add or replace zipfile entries from list, which
  can include the special name - to compress standard input.
  If zipfile and list are omitted, zip compresses stdin to stdout.
  -f   freshen: only changed files  -u   update: only changed or new files
  -d   delete entries in zipfile    -m   move into zipfile (delete OS files)
  -r   recurse into directories     -j   junk (don't record) directory names
  -0   store only                   -l   convert LF to CR LF (-ll CR LF to LF)
  -1   compress faster              -9   compress better
  -q   quiet operation              -v   verbose operation/print version info
  -c   add one-line comments        -z   add zipfile comment
  -@   read names from stdin        -o   make zipfile as old as latest entry
  -x   exclude the following names  -i   include only the following names
  -F   fix zipfile (-FF try harder) -D   do not add directory entries
  -A   adjust self-extracting exe   -J   junk zipfile prefix (unzipsfx)
  -T   test zipfile integrity       -X   eXclude eXtra file attributes
  -y   store symbolic links as the link instead of the referenced file
  -e   encrypt                      -n   don't compress these suffixes
  -h2  show more help
  
`;
const LONG: Readonly<Record<string, string>> = { 'recurse-paths': 'r', quiet: 'q', 'junk-paths': 'j', delete: 'd', move: 'm', update: 'u', freshen: 'f', symlinks: 'y', test: 'T', exclude: 'x', include: 'i', 'no-dir-entries': 'D', verbose: 'v', help: 'h', 'names-stdin': '@' };
const FLAGS = 'rqjdmufyTDvhX@0123456789';

/** An error that ends zip, with its exit status. */
class ZipError extends Error {
  readonly status: number;
  constructor(message: string, status: number) { super(message); this.status = status; }
}
interface Options { readonly flags: Set<string>; readonly names: string[]; readonly exclude: string[]; readonly include: string[] }

/** -x and -i take every name up to the next option (or `@`). */
function options(args: readonly string[]): Options {
  const o: Options = { flags: new Set(), names: [], exclude: [], include: [] };
  let list = o.names;
  let literal = false;
  for (const a of args) {
    if (literal || !a.startsWith('-') || a === '-') { if (a === '@' && list !== o.names) list = o.names; else list.push(a); continue; }
    list = o.names;
    if (a === '--') { literal = true; continue; }
    const long = a.startsWith('--') ? LONG[a.slice(2)] : undefined;
    if (a.startsWith('--') && !long) throw new ZipError(`Invalid command arguments (long option '${a.slice(2)}' not supported)`, 16);
    for (const [i, c] of Array.from(long ?? a.slice(1)).entries()) {
      if (c === 'x' || c === 'i') {
        list = c === 'x' ? o.exclude : o.include;
        const rest = long ? '' : a.slice(i + 2);
        if (rest) list.push(rest);
        break;
      }
      if (c === 'e' || c === 'P') throw new ZipError('Invalid command arguments (encryption not supported)', 16);
      if (!FLAGS.includes(c)) throw new ZipError(`Invalid command arguments (short option '${c}' not supported)`, 16);
      o.flags.add(c);
    }
  }
  return o;
}

class Zip {
  private readonly ctx: Ctx;
  private readonly o: Options;
  private readonly file: string;
  private readonly path: string;
  private readonly old: ZipEntry[];
  private readonly existed: boolean;
  private readonly sources: string[] = [];
  private totals = { size: 0, packed: 0 };
  constructor(ctx: Ctx, o: Options) {
    const [name = ''] = o.names;
    this.ctx = ctx;
    this.o = o;
    this.file = /\.[^/]*$/.test(name) ? name : `${name}.zip`;
    this.path = ctx.resolve(this.file);
    this.existed = ctx.sh.env.fs.tryLookup(this.path, ctx.cred) !== undefined;
    this.old = this.existed ? this.load() : [];
  }
  private has(f: string): boolean { return this.o.flags.has(f); }
  private say(text: string): void { if (!this.has('q')) this.ctx.out(text); }
  private warn(text: string): void { this.ctx.err(`\tzip warning: ${text}\n`); }
  private load(): ZipEntry[] {
    const entries = readZip(readBytes(this.ctx, this.file));
    if (entries) return entries;
    for (const t of ['missing end signature--probably not a zip file (did you', 'remember to use binary mode when you transferred it?)', '(if you are trying to read a damaged archive try -F)']) this.warn(t);
    throw new ZipError(`Zip file structure invalid (${this.file})`, 3);
  }
  private wanted(name: string): boolean {
    const { exclude, include } = this.o;
    return !exclude.some((p) => matchPattern(p, name)) && (!include.length || include.some((p) => matchPattern(p, name)));
  }
  /** The new entries, by name. */
  private collect(names: readonly string[]): Map<string, ZipEntry> {
    const out = new Map<string, ZipEntry>();
    const before = new Map(this.old.map((e) => [e.name, e]));
    const there = names.filter((n) => this.ctx.sh.env.fs.tryLookup(this.ctx.resolve(n), this.ctx.cred, !this.has('y')));
    for (const n of names) if (!there.includes(n)) this.warn(`name not matched: ${n}`);
    for (const given of there) {
      const members = walk(this.ctx, this.ctx.resolve(given), given, {
        recurse: this.has('r'), follow: !this.has('y'), skip: (_shown, abs) => abs === this.path,
        failed: (shown) => this.warn(`could not open for reading: ${shown}`),
      });
      for (const m of members) {
        const full = m.name.replace(/^\/+/, '').replace(/^(?:\.\/+)+/, '');
        const name = this.has('j') ? full.slice(full.lastIndexOf('/') + 1) : full;
        if (!name || name === '.' || !this.wanted(full) || (m.kind === 'dir' && (this.has('j') || this.has('D')))) continue;
        this.sources.push(this.ctx.resolve(m.name));
        const was = before.get(name);
        if ((this.has('u') || this.has('f')) && (was ? Math.floor(m.mtime / 1000) <= Math.floor(was.mtime / 1000) : this.has('f'))) continue;
        out.set(name, this.entry(name, m.kind === 'link' ? new TextEncoder().encode(m.target) : m.data, m, was !== undefined));
      }
    }
    return out;
  }
  private entry(name: string, data: Uint8Array, m: Pick<ZipEntry, 'kind' | 'mode' | 'mtime'>, was: boolean): ZipEntry {
    const e = zipEntry({ name, kind: m.kind, mode: m.mode, mtime: m.mtime }, data, this.has('0'));
    const how = `(${e.method ? 'deflated' : 'stored'} ${savedPercent(e.size, e.raw.length)}%)`;
    this.say(`${this.has('f') ? 'freshening:' : was ? 'updating:' : '  adding:'} ${name}${this.has('v') ? `\t(in=${e.size}) (out=${e.raw.length})` : ''} ${how}\n`);
    this.totals = { size: this.totals.size + e.size, packed: this.totals.packed + e.raw.length };
    return e;
  }
  private cannot(why: string): never {
    this.ctx.err(`zip I/O error: ${why}`);
    throw new ZipError(`Could not create output file (${this.file})`, 15);
  }
  private save(entries: readonly ZipEntry[]): void {
    const failed = writeBytes(this.ctx, this.path, writeZip(entries));
    if (failed) this.cannot(failed);
  }
  add(names: readonly string[]): number {
    if (!isFolder(this.ctx, dirname(this.path))) this.cannot('No such file or directory');
    const update = this.has('u') || this.has('f');
    const fresh = this.collect(this.has('f') && !names.length ? this.old.map((e) => e.name).filter((n) => this.ctx.sh.env.fs.exists(this.ctx.resolve(n))) : names);
    if (!fresh.size && update && this.existed) return 12;
    if (!fresh.size) throw new ZipError(`Nothing to do! (${this.has('r') && names[0] ? `try: zip -r ${this.file} . -i ${names[0]}` : this.file})`, 12);
    const kept = this.old.map((e) => fresh.get(e.name) ?? e);
    const known = new Set(this.old.map((e) => e.name));
    this.save([...kept, ...[...fresh.values()].filter((e) => !known.has(e.name))]);
    const { size, packed } = this.totals;
    if (this.has('v')) this.say(`total bytes=${size}, compressed=${packed} -> ${savedPercent(size, packed)}% savings\n`);
    if (this.has('T')) this.test();
    if (this.has('m')) this.removeSources();
    return 0;
  }
  /** -m: files first, then the folders left empty. */
  private removeSources(): void {
    const { fs } = this.ctx.sh.env;
    for (const s of [...this.sources].reverse()) {
      try { if (fs.lookup(s, this.ctx.cred, false).kind === 'dir') fs.remove(s, this.ctx.cred, false, true); else fs.remove(s, this.ctx.cred); } catch { /* not empty, or not ours */ }
    }
  }
  delete(names: readonly string[]): number {
    const gone = this.old.filter((e) => names.some((n) => matchPattern(n, e.name)));
    for (const n of names) if (!this.old.some((e) => matchPattern(n, e.name))) this.warn(`name not matched: ${n}`);
    if (!gone.length) throw new ZipError(`Nothing to do! (${this.file})`, 12);
    for (const e of gone) this.say(`deleting: ${e.name}\n`);
    const left = this.old.filter((e) => !gone.includes(e));
    if (!left.length) this.warn('zip file empty');
    this.save(left);
    return 0;
  }
  test(): number {
    const entries = readZip(readBytes(this.ctx, this.file)) ?? [];
    try { for (const e of entries) entryData(e, MAX_UNPACKED); } catch (e) {
      if (!(e instanceof InflateError)) throw e;
      this.say(`test of ${this.file} FAILED\n`);
      throw new ZipError('Zip file invalid, could not spawn unzip, or wrong unzip (original files unmodified)', 8);
    }
    this.say(`test of ${this.file} OK\n`);
    return 0;
  }
}

export function* zip(ctx: Ctx): Gen<number> {
  try {
    const o = options(ctx.argv.slice(1));
    if (o.flags.has('h') || !o.names.length) { ctx.out(HELP); return 0; }
    const names = o.names.slice(1);
    if (o.flags.has('@')) names.push(...(yield* ctx.readAll()).split('\n').filter(Boolean));
    const run = new Zip(ctx, o);
    if (o.flags.has('d')) return run.delete(names);
    if (o.flags.has('T') && !names.length) return run.test();
    return run.add(names);
  } catch (e) {
    if (!(e instanceof ZipError)) throw e;
    ctx.err(`\nzip error: ${e.message}\n`);
    return e.status;
  }
}
