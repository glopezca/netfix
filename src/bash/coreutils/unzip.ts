/** unzip, with UnZip 6.00's messages: extract, list, test and print. */
import type { Ctx, Gen } from '../types.ts';
import { dirname, normalize } from '../vfs.ts';
import { fromBytes } from '../../core/bytes.ts';
import { InflateError } from '../../core/deflate.ts';
import { matchPattern } from '../glob.ts';
import { isTty } from '../io.ts';
import { strftime } from '../prompt.ts';
import { MAX_UNPACKED, isFolder, place, readBytes, settle, type Member } from './archive.ts';
import { errMsg } from './common.ts';
import { entryData, readZip, savedPercent, type ZipEntry } from './zip-format.ts';

const USAGE = `UnZip 6.00 of 20 April 2009, by Debian. Original by Info-ZIP.

Usage: unzip [-Z] [-opts[modifiers]] file[.zip] [list] [-x xlist] [-d exdir]
  Default action is to extract files in list, except those in xlist, to exdir;
  file[.zip] may be a wildcard.  -Z => ZipInfo mode ("unzip -Z" for usage).

  -p  extract files to pipe, no messages     -l  list files (short format)
  -t  test compressed archive data           -v  list verbosely/show version info
  -x  exclude files that follow (in xlist)   -d  extract files into exdir
modifiers:
  -n  never overwrite existing files         -q  quiet mode (-qq => quieter)
  -o  overwrite files WITHOUT prompting      -j  junk paths (do not make directories)
`;
const NAME_WIDTH = 22;
const FLAGS = 'lvtpnoqjZ1';

interface Options { readonly flags: Map<string, number>; readonly names: string[]; readonly exclude: string[]; dir: string }

/** Null: a wrong option. `-d` may come after the names, and -x takes the rest up to the next option. */
function options(args: readonly string[]): Options | null {
  const o: Options = { flags: new Map(), names: [], exclude: [], dir: '' };
  let list = o.names;
  for (let i = 0; i < args.length; i++) {
    const a = args[i] ?? '';
    if (!a.startsWith('-') || a === '-') { list.push(a); continue; }
    list = o.names;
    for (let k = 1; k < a.length; k++) {
      const c = a[k] ?? '';
      if (c === 'd') {
        const dir = a.slice(k + 1) || args[++i];
        if (!dir) return null;
        o.dir = dir;
        break;
      }
      if (c === 'x') { list = o.exclude; continue; }
      if (!FLAGS.includes(c)) return null;
      o.flags.set(c, (o.flags.get(c) ?? 0) + 1);
    }
  }
  return o;
}

class Unzip {
  private readonly ctx: Ctx;
  private readonly o: Options;
  private readonly file: string;
  private readonly entries: readonly ZipEntry[];
  private readonly patterns: readonly string[];
  private answer: 'ask' | 'all' | 'none';
  private room = MAX_UNPACKED;
  private status = 0;
  constructor(ctx: Ctx, o: Options, file: string, entries: readonly ZipEntry[]) {
    this.ctx = ctx;
    this.o = o;
    this.file = file;
    this.patterns = o.names.slice(1);
    this.entries = entries.filter((e) => (!this.patterns.length || this.patterns.some((p) => matchPattern(p, e.name))) && !o.exclude.some((p) => matchPattern(p, e.name)));
    this.answer = o.flags.has('n') ? 'none' : o.flags.has('o') ? 'all' : 'ask';
  }
  private get quiet(): number { return this.o.flags.get('q') ?? 0; }
  private say(text: string): void { if (!this.quiet) this.ctx.out(text); }
  private worse(status: number): void { this.status = Math.max(this.status, status); }
  /** Its data, within what the whole archive may unpack to; undefined (and a message) if damaged. */
  private data(e: ZipEntry): Uint8Array | undefined {
    if (e.encrypted) { this.ctx.err(`   skipping: ${e.name.padEnd(NAME_WIDTH)}  unable to get password\n`); this.worse(82); return undefined; }
    try {
      const data = entryData(e, this.room);
      this.room -= data.length;
      return data;
    } catch (x) {
      if (!(x instanceof InflateError)) throw x;
      this.ctx.err(`  error:  ${x.message} (${e.name})\n`);
      this.worse(x.message === 'unsupported compression method' ? 81 : 2);
      return undefined;
    }
  }

  names(): number { for (const e of this.entries) this.ctx.out(`${e.name}\n`); return this.entries.length ? 0 : 11; }
  list(verbose: boolean): number {
    const { out } = this.ctx;
    const size = this.entries.reduce((n, e) => n + e.size, 0);
    const packed = this.entries.reduce((n, e) => n + e.raw.length, 0);
    const when = (e: ZipEntry): string => strftime('%Y-%m-%d %H:%M', e.mtime);
    const percent = (s: number, p: number): string => `${String(savedPercent(s, p)).padStart(3)}%`;
    const files = `${this.entries.length} file${this.entries.length === 1 ? '' : 's'}`;
    this.say(`Archive:  ${this.file}\n`);
    if (verbose) {
      if (this.quiet < 2) out(' Length   Method    Size  Cmpr    Date    Time   CRC-32   Name\n--------  ------  ------- ---- ---------- ----- --------  ----\n');
      for (const e of this.entries) out(`${String(e.size).padStart(8)}  ${e.method === 0 ? 'Stored' : e.method === 8 ? 'Defl:N' : 'Unk:' + String(e.method).padStart(2, '0')}${String(e.raw.length).padStart(9)} ${percent(e.size, e.raw.length)} ${when(e)} ${e.crc.toString(16).padStart(8, '0')}  ${e.name}\n`);
      if (this.quiet < 2) out(`--------          -------  ---                            -------\n${String(size).padStart(8)}         ${String(packed).padStart(8)} ${percent(size, packed)}                            ${files}\n`);
    } else {
      if (this.quiet < 2) out('  Length      Date    Time    Name\n---------  ---------- -----   ----\n');
      for (const e of this.entries) out(`${String(e.size).padStart(9)}  ${when(e)}   ${e.name}\n`);
      if (this.quiet < 2) out(`---------                     -------\n${String(size).padStart(9)}                     ${files}\n`);
    }
    return this.entries.length ? 0 : 11;
  }
  print(): number {
    for (const e of this.entries) { const data = e.kind === 'dir' ? undefined : this.data(e); if (data) this.ctx.out(fromBytes(data)); }
    return this.unmatched();
  }
  test(): number {
    this.say(`Archive:  ${this.file}\n`);
    for (const e of this.entries) if (this.data(e)) this.say(`    testing: ${e.name.padEnd(NAME_WIDTH)}   OK\n`);
    if (this.status) this.ctx.out(`At least one error was detected in ${this.file}.\n`);
    else if (this.quiet < 2) this.ctx.out(`No errors detected in ${this.patterns.length || this.o.exclude.length ? `${this.file} for the ${this.entries.length} file${this.entries.length === 1 ? '' : 's'} tested` : `compressed data of ${this.file}`}.\n`);
    return this.unmatched();
  }
  private unmatched(): number {
    for (const p of this.patterns) if (!this.entries.some((e) => matchPattern(p, e.name))) { this.ctx.err(`caution: filename not matched:  ${p}\n`); this.worse(11); }
    return this.status;
  }

  /** The entry's name in the folder: never out of it. */
  private safe(e: ZipEntry): string {
    let name = e.name;
    if (name.startsWith('/')) { this.ctx.err(`warning:  stripped absolute path spec from ${e.name}\n`); this.worse(1); name = name.replace(/^\/+/, ''); }
    const parts = name.split('/');
    if (parts.includes('..')) { this.ctx.err(`warning:  skipped "../" path component(s) in ${e.name}\n`); this.worse(1); name = parts.filter((p) => p !== '..').join('/'); }
    return this.o.flags.has('j') ? name.slice(name.lastIndexOf('/') + 1) : name;
  }
  /** Whether to write over a file; a new name when the answer is [r]ename. */
  private *overwrite(shown: string): Gen<string | null> {
    while (this.answer === 'ask') {
      const prompt = `replace ${shown}? [y]es, [n]o, [A]ll, [N]one, [r]ename: `;
      if (!isTty(this.ctx.fds.get(0))) this.ctx.err(prompt); // a terminal shows it with the line
      const r = yield* this.ctx.readLine(prompt);
      const a = r?.text.trim() ?? '';
      if (!r) { this.ctx.err(' NULL\n(EOF or read error, treating as "[N]one" ...)\n'); this.answer = 'none'; this.worse(1); return null; }
      if (/^y/i.test(a)) return shown;
      if (a.startsWith('n')) return null;
      if (a.startsWith('A')) this.answer = 'all';
      else if (a.startsWith('N')) this.answer = 'none';
      else if (/^r/i.test(a)) { const to = (yield* this.ctx.readLine('new name: '))?.text.trim(); if (to) return to; }
      else this.ctx.err(`error:  invalid response [${a || '{ENTER}'}]\n`);
    }
    return this.answer === 'all' ? shown : null;
  }
  *extract(): Gen<number> {
    const { ctx, o } = this;
    this.say(`Archive:  ${this.file}\n`);
    const base = ctx.resolve(o.dir || '.');
    if (o.dir && !isFolder(ctx, base)) {
      try {
        if (!isFolder(ctx, dirname(base))) ctx.sh.env.fs.lookup(dirname(base), ctx.cred);
        ctx.sh.env.fs.mkdir(base, ctx.cred, false, 0o777 & ~ctx.sh.umask);
      } catch (e) { ctx.err(`checkdir:  cannot create extraction directory: ${o.dir}\n           ${errMsg(e)}\n`); return 2; }
    }
    const folders: [string, Member][] = [];
    const links: { shown: string; target: string; path: string; m: Member }[] = [];
    for (const e of this.entries) {
      const name = this.safe(e);
      if (!name) continue;
      const shown = `${o.dir ? `${o.dir.replace(/\/+$/, '')}/` : ''}${name}`;
      const done = yield* this.one(e, shown, folders);
      if (done && e.kind === 'link') links.push({ shown: done.shown, target: done.m.target, path: done.path, m: done.m });
    }
    if (links.length) this.say('finishing deferred symbolic links:\n');
    for (const l of links) { // last, so no file of the archive is written through one
      this.say(`  ${l.shown.padEnd(NAME_WIDTH)} -> ${l.target}\n`);
      this.write(l.path, l.m, l.shown);
    }
    for (const [path, m] of folders.reverse()) settle(ctx, path, m, false);
    return this.unmatched();
  }
  private *one(e: ZipEntry, shown: string, folders: [string, Member][]): Gen<{ shown: string; path: string; m: Member } | null> {
    const { ctx } = this;
    let [to, path] = [shown, ctx.resolve(shown)];
    const there = ctx.sh.env.fs.tryLookup(path, ctx.cred, false);
    if (e.kind === 'dir') {
      if (there?.kind === 'dir') return null;
      this.say(`   creating: ${shown}\n`);
    } else if (there) {
      const answer = yield* this.overwrite(shown);
      if (answer === null) return null;
      [to, path] = [answer, ctx.resolve(answer)];
    }
    const data = this.data(e);
    if (!data) return null;
    const m: Member = { name: e.name, kind: e.kind, mode: e.mode, uid: ctx.cred.uid, gid: ctx.cred.gid, user: '', group: '', mtime: e.mtime, data, target: e.kind === 'link' ? fromBytes(data) : '' };
    if (e.kind === 'link') { this.say(`    linking: ${to.padEnd(NAME_WIDTH)}  -> ${m.target} \n`); this.folderOf(path); return { shown: to, path, m }; }
    if (e.kind === 'file') this.say(`${e.method ? '  inflating' : ' extracting'}: ${to.padEnd(NAME_WIDTH)}  \n`);
    if (this.write(path, m, to) && e.kind === 'dir') folders.push([normalize(path, '/'), m]);
    return null;
  }
  /** A link waits for the end, but its folder does not. */
  private folderOf(path: string): void {
    try { this.ctx.sh.env.fs.mkdir(dirname(path), this.ctx.cred, true, 0o777 & ~this.ctx.sh.umask); } catch { /* the link will say it */ }
  }
  private write(path: string, m: Member, shown: string): boolean {
    try {
      place(this.ctx, path, m);
      settle(this.ctx, path, m, false);
      return true;
    } catch (e) {
      this.ctx.err(`error:  cannot create ${shown}\n        ${errMsg(e)}\n`);
      this.worse(m.kind === 'dir' ? 2 : 50);
      return false;
    }
  }
}

/** The file, or the file with .zip; a message when neither is there or it is no zip. */
function open(ctx: Ctx, given: string): { file: string; entries: ZipEntry[] } | null {
  const file = [given, `${given}.zip`, `${given}.ZIP`].find((f) => ctx.sh.env.fs.tryLookup(ctx.resolve(f), ctx.cred)?.kind === 'file');
  if (!file) { ctx.err(`unzip:  cannot find or open ${given}, ${given}.zip or ${given}.ZIP.\n`); return null; }
  let entries: ZipEntry[] | null;
  try { entries = readZip(readBytes(ctx, file)); } catch (e) { ctx.err(`error:  cannot open zipfile [ ${file} ]\n        ${errMsg(e)}\n`); return null; }
  if (entries) return { file, entries };
  ctx.out(`Archive:  ${file}\n`);
  ctx.err(`  End-of-central-directory signature not found.  Either this file is not
  a zipfile, or it constitutes one disk of a multi-part archive.  In the
  latter case the central directory and zipfile comment will be found on
  the last disk(s) of this archive.
unzip:  cannot find zipfile directory in one of ${given} or
        ${given}.zip, and cannot find ${given}.ZIP, period.\n`);
  return null;
}

export function* unzip(ctx: Ctx): Gen<number> {
  const o = options(ctx.argv.slice(1));
  if (!o) { ctx.err(USAGE); return 10; }
  const [given] = o.names;
  if (!given) { ctx.out(USAGE); return 0; }
  const zip = open(ctx, given);
  if (!zip) return 9;
  const run = new Unzip(ctx, o, zip.file, zip.entries);
  if (o.flags.has('Z')) return o.flags.has('1') ? run.names() : run.list(false); // shortcut: -Z alone lists as -l; upgrade to zipinfo's table if a lab uses it
  if (o.flags.has('l') || o.flags.has('v')) return run.list(o.flags.has('v'));
  if (o.flags.has('p')) return run.print();
  return o.flags.has('t') ? run.test() : yield* run.extract();
}
