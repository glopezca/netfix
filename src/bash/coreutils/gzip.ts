/** gzip gunzip zcat, with GNU gzip 1.12's messages. */
import type { CommandFn, Ctx, Gen } from '../types.ts';
import type { StatInfo } from '../vfs.ts';
import { dirname, normalize } from '../vfs.ts';
import { fromBytes, toBytes } from '../../core/bytes.ts';
import { DEFAULT_LEVEL, InflateError } from '../../core/deflate.ts';
import { gunzip, gzip, isGzip, type Gunzipped } from '../../core/gzip.ts';
import { isTty } from '../io.ts';
import { strftime } from '../prompt.ts';
import { MAX_UNPACKED, settle, writeBytes } from './archive.ts';
import { errMsg, gnuOpts, type GnuOpts } from './common.ts';

const LONG = { stdout: 'c', 'to-stdout': 'c', decompress: 'd', uncompress: 'd', force: 'f', help: 'h', keep: 'k', list: 'l', 'no-name': 'n', name: 'N', quiet: 'q', silent: 'q', recursive: 'r', test: 't', verbose: 'v', version: 'V', fast: '1', best: '9' };
const HELP = `Usage: gzip [OPTION]... [FILE]...
Compress or uncompress FILEs (by default, compress FILES in-place).

  -c, --stdout      write on standard output, keep original files unchanged
  -d, --decompress  decompress
  -f, --force       force overwrite of output file and compress links
  -k, --keep        keep (don't delete) input files
  -l, --list        list compressed file contents
  -q, --quiet       suppress all warnings
  -r, --recursive   operate recursively on directories
  -t, --test        test compressed file integrity
  -v, --verbose     verbose mode
  -1, --fast        compress faster
  -9, --best        compress better

With no FILE, or when FILE is -, read standard input.
`;
const SUFFIX = /(\.gz|\.tgz|\.taz|-gz|\.z|-z|_z|\.Z)$/;
const unpackedName = (name: string): string => name.replace(SUFFIX, (s) => (/^\.t[ga]z$/.test(s) ? '.tar' : ''));

/** Saved space as gzip prints it. */
const ratio = (packed: number, size: number): string => `${(size ? (100 * (size - packed)) / size : 0).toFixed(1).padStart(5)}%`;

class Run {
  private readonly ctx: Ctx;
  private readonly p: GnuOpts;
  private readonly decompress: boolean;
  private readonly toStdout: boolean;
  private readonly totals = { packed: 0, size: 0, files: 0 };
  status = 0;
  constructor(ctx: Ctx, p: GnuOpts) {
    const name = ctx.argv[0] ?? '';
    this.ctx = ctx;
    this.p = p;
    this.toStdout = p.opts.has('c') || /zcat$/.test(name);
    this.decompress = p.opts.has('d') || /(gunzip|zcat)$/.test(name);
  }
  /** The last of -1…-9 given. */
  private get level(): number { return Number([...this.p.opts.keys()].filter((k) => /^[1-9]$/.test(k)).at(-1) ?? DEFAULT_LEVEL); }
  private has(o: string): boolean { return this.p.opts.has(o); }
  /** gzip's status: 1 an error, 2 a warning (an error is never forgotten). */
  private say(text: string, status: 1 | 2, blank = false): void {
    if (status === 1 || !this.has('q')) this.ctx.err(`${blank ? '\n' : ''}gzip: ${text}\n`);
    if (this.status !== 1) this.status = status;
  }
  private open(name: string, bytes: Uint8Array): Gunzipped | null {
    try { return gunzip(bytes, MAX_UNPACKED); } catch (e) {
      if (!(e instanceof InflateError)) throw e;
      this.say(`${name}: ${e.message}`, 1, true);
      return null;
    }
  }
  *stdin(): Gen<void> {
    if (!this.decompress && !this.has('l') && !this.has('t') && !this.has('f') && isTty(this.ctx.fds.get(1))) {
      this.ctx.err('gzip: compressed data not written to a terminal. Use -f to force compression.\nFor help, type: gzip -h\n');
      this.status = 1;
      return;
    }
    const bytes = toBytes(yield* this.ctx.readAll());
    if (!this.decompress && !this.has('t') && !this.has('l')) { this.ctx.out(fromBytes(gzip(bytes, '', 0, this.level))); return; }
    const r = this.open('stdin', bytes);
    if (r && this.has('l')) this.list('stdout', bytes.length, r);
    else if (r && !this.has('t')) this.ctx.out(fromBytes(r.data));
  }
  *file(given: string): Gen<void> {
    const { fs } = this.ctx.sh.env;
    const reading = this.decompress || this.has('l') || this.has('t');
    // gunzip x is gunzip x.gz when there is no x
    const name = reading && !SUFFIX.test(given) && !fs.tryLookup(this.ctx.resolve(given), this.ctx.cred, false) ? `${given}.gz` : given;
    let stat: StatInfo;
    let bytes: Uint8Array;
    try {
      const path = this.ctx.resolve(name);
      stat = fs.stat(path, this.ctx.cred, this.toStdout || this.has('f') || this.has('l') || this.has('t'));
      if (stat.kind === 'link') { this.say(`${name}: Too many levels of symbolic links`, 1); return; }
      if (stat.kind === 'dir') {
        if (!this.has('r')) { this.say(`${name} is a directory -- ignored`, 2); return; }
        for (const n of fs.readdir(path, this.ctx.cred)) yield* this.file(`${name.replace(/\/$/, '')}/${n}`);
        return;
      }
      if (!reading && !this.toStdout && SUFFIX.test(name)) { if (!this.has('r')) this.ctx.err(`gzip: ${name} already has ${SUFFIX.exec(name)?.[0] ?? ''} suffix -- unchanged\n`); return; }
      bytes = toBytes(fs.readFile(path, this.ctx.cred));
    } catch (e) { this.say(`${name}: ${errMsg(e)}`, 1); return; }
    if (reading) yield* this.unpack(name, stat, bytes); else yield* this.pack(name, stat, bytes);
  }
  private *pack(name: string, stat: StatInfo, bytes: Uint8Array): Gen<void> {
    const packed = gzip(bytes, this.has('n') ? '' : name.slice(name.lastIndexOf('/') + 1), this.has('n') ? 0 : Math.floor(stat.mtime / 1000), this.level);
    if (this.toStdout) {
      if (isTty(this.ctx.fds.get(1)) && !this.has('f')) this.say('compressed data not written to a terminal. Use -f to force compression.\nFor help, type: gzip -h', 1);
      else this.ctx.out(fromBytes(packed));
      return;
    }
    const saved = ratio(packed.length - 18 - (this.has('n') ? 0 : toBytes(name.slice(name.lastIndexOf('/') + 1)).length + 1), bytes.length);
    yield* this.replace(name, `${name}.gz`, stat, packed, saved);
  }
  private *unpack(name: string, stat: StatInfo, bytes: Uint8Array): Gen<void> {
    if (!this.toStdout && !this.has('l') && !this.has('t') && !SUFFIX.test(name)) { this.say(`${name}: unknown suffix -- ignored`, 2); return; }
    if (this.toStdout && this.has('f') && !isGzip(bytes)) { this.ctx.out(fromBytes(bytes)); return; } // zcat -f is cat
    const r = this.open(name, bytes);
    if (!r) return;
    if (this.has('l')) { this.list(unpackedName(name), bytes.length, r); return; }
    if (this.has('t')) { if (this.has('v')) this.ctx.err(`${name}:\t OK\n`); return; }
    if (this.toStdout) { this.ctx.out(fromBytes(r.data)); return; }
    const to = this.has('N') && r.name && !r.name.includes('/') ? normalize(r.name, dirname(this.ctx.resolve(name))) : unpackedName(name);
    yield* this.replace(name, to, stat, r.data, ratio(r.packed, r.data.length));
  }
  /** The new file in place of the old one, with its mode, owner and date. */
  private *replace(name: string, to: string, stat: StatInfo, data: Uint8Array, saved: string): Gen<void> {
    const { ctx } = this;
    const [from, path] = [ctx.resolve(name), ctx.resolve(to)];
    if (!this.has('f') && ctx.sh.env.fs.tryLookup(path, ctx.cred, false)) {
      const answer = isTty(ctx.fds.get(0)) ? yield* ctx.readLine(`gzip: ${to} already exists; do you wish to overwrite (y or n)? `) : null;
      if (!/^y/i.test(answer?.text ?? '')) { if (answer) { ctx.err('\tnot overwritten\n'); this.status ||= 2; } else this.say(`${to} already exists;\tnot overwritten`, 2); return; }
    }
    const failed = writeBytes(ctx, path, data);
    if (failed) { this.say(`${to}: ${failed}`, 1); return; }
    settle(ctx, path, { name: to, kind: 'file', mode: stat.mode, uid: stat.uid, gid: stat.gid, user: '', group: '', mtime: stat.mtime, data, target: '' }, true);
    if (!this.has('k')) try { ctx.sh.env.fs.remove(from, ctx.cred); } catch (e) { this.say(`${name}: ${errMsg(e)}`, 1); }
    if (this.has('v')) ctx.err(`${name}:\t${saved} -- ${this.has('k') ? 'created' : 'replaced with'} ${to}\n`);
  }
  private list(name: string, packed: number, r: Gunzipped): void {
    const verbose = this.has('v');
    if (!this.totals.files++ && !this.has('q')) this.ctx.out(`${verbose ? 'method  crc     date  time  ' : ''}         compressed        uncompressed  ratio uncompressed_name\n`);
    const row = (p: number, s: number, saved: string, n: string): string => `${String(p).padStart(19)} ${String(s).padStart(19)} ${saved} ${n}\n`;
    const when = strftime('%b %e %H:%M', r.seconds * 1000);
    this.ctx.out(`${verbose ? `defla ${r.crc.toString(16).padStart(8, '0')} ${when} ` : ''}${row(packed, r.data.length, ratio(r.packed, r.data.length), name)}`);
    this.totals.packed += packed;
    this.totals.size += r.data.length;
  }
  end(): number {
    const { files, packed, size } = this.totals;
    if (files > 1 && !this.has('q')) this.ctx.out(`${this.has('v') ? ' '.repeat(28) : ''}${String(packed).padStart(19)} ${String(size).padStart(19)} ${ratio(packed, size)} (totals)\n`);
    return this.status;
  }
}

const run: CommandFn = function* (ctx: Ctx): Gen<number> {
  const p = gnuOpts(ctx.argv.slice(1), { flags: 'acdfhklLnNqrtvV123456789', withArg: 'bS', long: LONG });
  if (p.error) {
    const short = /invalid option -- '(.)'/.exec(p.error)?.[1];
    ctx.err(short ? `gzip: -${short} not supported in this version\nTry \`gzip --help' for more information.\n` : `gzip: ${p.error}\nTry \`gzip --help' for more information.\n`);
    return 1;
  }
  if (p.opts.has('h')) { ctx.out(HELP); return 0; }
  if (p.opts.has('V')) { ctx.out('gzip 1.13\nCopyright (C) 2023 Free Software Foundation, Inc.\nCopyright (C) 1993 Jean-loup Gailly.\n'); return 0; }
  const r = new Run(ctx, p);
  for (const f of p.operands.length ? p.operands : ['-']) if (f === '-') yield* r.stdin(); else yield* r.file(f);
  return r.end();
};
export const GZIP_TOOLS: ReadonlyMap<string, CommandFn> = new Map([['gzip', run], ['gunzip', run], ['zcat', run]]);
