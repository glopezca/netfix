/** bzip2 bunzip2 bzcat, with the messages of bzip2 1.0.8. */
import type { CommandFn, Ctx, Gen } from '../types.ts';
import type { StatInfo } from '../vfs.ts';
import { fromBytes, toBytes } from '../../core/bytes.ts';
import { Bzip2Error, bunzip2, bzip2 } from '../../core/bzip2.ts';
import { isTty } from '../io.ts';
import { MAX_UNPACKED, settle, writeBytes } from './archive.ts';
import { errMsg } from './common.ts';

const LONG: Readonly<Record<string, string>> = {
  stdout: 'c', decompress: 'd', compress: 'z', force: 'f', test: 't', keep: 'k', small: 's', quiet: 'q', version: 'V', license: 'L', verbose: 'v', help: 'h',
  fast: '1', best: '9', exponential: '', 'repetitive-best': '', 'repetitive-fast': '',
};
const VERSION = 'bzip2, a block-sorting file compressor.  Version 1.0.8, 13-Jul-2019.\n';
const HELP = `
   usage: NAME [flags and input files in any order]

   -h --help           print this message
   -d --decompress     force decompression
   -z --compress       force compression
   -k --keep           keep (don't delete) input files
   -f --force          overwrite existing output files
   -t --test           test compressed file integrity
   -c --stdout         output to standard out
   -q --quiet          suppress noncritical error messages
   -v --verbose        be verbose (a 2nd -v gives more)
   -L --license        display software version & license
   -V --version        display software version & license
   -s --small          use less memory (at most 2500k)
   -1 .. -9            set block size to 100k .. 900k
   --fast              alias for -1
   --best              alias for -9

   If invoked as \`bzip2', default action is to compress.
              as \`bunzip2',  default action is to decompress.
              as \`bzcat', default action is to decompress to stdout.

   If no file names are given, bzip2 compresses or decompresses
   from standard input to standard output.  You can combine
   short flags, so \`-v -4' means the same as -v4 or -4v, &c.

`;
const LICENSE = `   
   Copyright (C) 1996-2019 by Julian Seward.
   
   This program is free software; you can redistribute it and/or modify
   it under the terms set out in the LICENSE file, which is included
   in the bzip2 source distribution.
   
   This program is distributed in the hope that it will be useful,
   but WITHOUT ANY WARRANTY; without even the implied warranty of
   MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
   LICENSE file for more details.
   
`;
const RECOVER = "\nYou can use the `bzip2recover' program to attempt to recover\ndata from undamaged sections of corrupted files.\n\n";
const CORRUPTED = `\nIt is possible that the compressed file(s) have become corrupted.\nYou can use the -tvv option to test integrity of such files.\n${RECOVER}`;
const SUFFIXES: readonly (readonly [string, string])[] = [['.bz2', ''], ['.bz', ''], ['.tbz2', '.tar'], ['.tbz', '.tar']];
const STDIN = '(stdin)';
/** Names are lined up with at least this width. */
const NAME_WIDTH = 7;

/** What bzip2 says of data that cannot be read to its end; tar says it too. */
export function bzip2Failure(name: string, e: Bzip2Error, from = STDIN, to = '(stdout)', reason = 'Inappropriate ioctl for device'): string {
  const files = `\tInput file = ${from}, output file = ${to}\n`;
  if (e.kind === 'magic') return `${name}: ${from} is not a bzip2 file.\n`;
  if (e.kind === 'large') return `\n${name}: I/O or other error, bailing out.  Possible reason follows.\n${name}: File too large\n${files}`;
  if (e.kind === 'eof') return `\n${name}: Compressed file ends unexpectedly;\n\tperhaps it is corrupted?  *Possible* reason follows.\n${name}: ${reason}\n${files}${CORRUPTED}`;
  return `\n${name}: Data integrity error when decompressing.\n${files}${CORRUPTED}`;
}

interface Options { readonly flags: ReadonlySet<string>; readonly mode: string; readonly level: number; readonly files: readonly string[]; readonly bad?: string }
function options(name: string, args: readonly string[]): Options {
  const flags = new Set(name === 'bzcat' ? ['c'] : []);
  const files: string[] = [];
  let [mode, level, ended] = [name === 'bzip2' ? 'z' : 'd', 9, false];
  for (const a of args) {
    if (ended || !a.startsWith('-')) { files.push(a); continue; }
    if (a === '--') { ended = true; continue; }
    const long = a.startsWith('--') ? LONG[a.slice(2)] : undefined;
    for (const f of a.startsWith('--') ? [long ?? '?'] : a.slice(1)) {
      if (f === '' ) continue;
      if (!/[cdzftkshqVLv1-9]/.test(f)) return { flags, mode, level, files, bad: a };
      if (/[dzt]/.test(f)) mode = f; else if (/\d/.test(f)) level = Number(f); else flags.add(f);
    }
  }
  return { flags, mode, level, files };
}

/** Damaged data ends the program, whatever is left to do. */
class Fatal extends Error { readonly status: number; constructor(status: number) { super('bzip2'); this.status = status; } }

class Run {
  private readonly ctx: Ctx;
  private readonly name: string;
  private readonly o: Options;
  private readonly width: number;
  private failedTests = false;
  status = 0;
  constructor(ctx: Ctx, name: string, o: Options) {
    this.ctx = ctx;
    this.name = name;
    this.o = o;
    this.width = Math.max(NAME_WIDTH, ...o.files.map((f) => f.length));
  }
  private has(f: string): boolean { return this.o.flags.has(f); }
  /** -t writes nothing and keeps the file; -c keeps it too. */
  private get replaces(): boolean { return !this.has('c') && this.o.mode !== 't'; }
  private fail(text: string, status = 1): void { this.ctx.err(`${this.name}: ${text}\n`); this.status = Math.max(this.status, status); }
  /** Noise -q silences. */
  private grumble(text: string, status = 0): void { if (this.has('q')) this.status = Math.max(this.status, status); else this.fail(text, status); }
  private start(from: string): void { if (this.has('v')) this.ctx.err(`  ${from}: ${' '.repeat(Math.max(0, this.width - from.length))}`); }

  *stdin(): Gen<void> {
    const packing = this.o.mode === 'z';
    if (isTty(this.ctx.fds.get(packing ? 1 : 0))) {
      this.fail(`I won't ${packing ? 'write compressed data to' : 'read compressed data from'} a terminal.\n${this.name}: For help, type: \`${this.name} --help'.`);
      return;
    }
    const bytes = toBytes(yield* this.ctx.readAll());
    if (packing) this.ctx.out(fromBytes(this.pack(STDIN, bytes)));
    else if (this.o.mode === 't') this.test(STDIN, bytes);
    else this.show(STDIN, bytes);
  }
  private pack(from: string, bytes: Uint8Array): Uint8Array {
    const packed = bzip2(bytes, this.o.level);
    this.start(from);
    const [size, small] = [bytes.length, packed.length];
    const fixed = (n: number, digits: number, width: number): string => n.toFixed(digits).padStart(width);
    if (this.has('v')) this.ctx.err(size ? `${fixed(size / small, 3, 6)}:1, ${fixed((8 * small) / size, 3, 6)} bits/byte, ${fixed(100 * (1 - small / size), 2, 5)}% saved, ${size} in, ${small} out.\n` : ' no data compressed.\n');
    return packed;
  }
  /** The data, or null when it is not bzip2's; damaged data ends the program. */
  private unpack(from: string, to: string, bytes: Uint8Array): Uint8Array | null {
    this.start(from);
    try {
      const r = bunzip2(bytes, MAX_UNPACKED);
      if (r.rest && !this.has('q')) this.ctx.err(`\n${this.name}: ${from}: trailing garbage after EOF ignored\n`);
      return r.data;
    } catch (e) {
      if (!(e instanceof Bzip2Error)) throw e;
      if (e.kind === 'magic' && this.has('f')) return bytes; // bzcat -f is cat
      if (e.kind === 'magic') {
        this.ctx.err(this.has('v') ? 'not a bzip2 file.\n' : bzip2Failure(this.name, e, from));
        this.status = 2;
        return null;
      }
      const reason = from === STDIN ? undefined : to === '(stdout)' ? 'Success' : 'No such file or directory';
      this.ctx.err(bzip2Failure(this.name, e, from, to, reason));
      if (to !== '(stdout)') this.ctx.err(`${this.name}: Deleting output file ${to}, if it exists.\n`);
      throw new Fatal(e.kind === 'large' ? 1 : 2);
    }
  }
  private show(from: string, bytes: Uint8Array): void {
    const data = this.unpack(from, '(stdout)', bytes);
    if (data) { this.ctx.out(fromBytes(data)); this.done(); }
  }
  private done(): void { if (this.o.mode === 'd' && this.has('v')) this.ctx.err('done\n'); }
  private test(from: string, bytes: Uint8Array): void {
    const say = (text: string): void => this.ctx.err(this.has('v') ? `${text}\n` : `${this.name}: ${from}: ${text}\n`);
    this.start(from);
    try {
      if (bunzip2(bytes, MAX_UNPACKED).rest && !this.has('q')) say('trailing garbage after EOF ignored');
      if (this.has('v')) this.ctx.err('ok\n');
    } catch (e) {
      if (!(e instanceof Bzip2Error)) throw e;
      say({ magic: 'bad magic number (file not created by bzip2)', eof: 'file ends unexpectedly', large: 'file too large', data: 'data integrity (CRC) error in data', crc: 'data integrity (CRC) error in data' }[e.kind]);
      this.failedTests = true;
      this.status = 2;
    }
  }

  file(given: string): void {
    const { ctx, o } = this;
    const { fs } = ctx.sh.env;
    const path = ctx.resolve(given);
    let stat: StatInfo;
    let bytes: Uint8Array;
    try {
      stat = fs.stat(path, ctx.cred, !this.replaces || this.has('f'));
      const suffix = o.mode === 'z' ? SUFFIXES.find(([s]) => given.endsWith(s)) : undefined;
      if (suffix) { this.grumble(`Input file ${given} already has ${suffix[0]} suffix.`, 1); return; }
      if (stat.kind === 'dir') { this.fail(`Input file ${given} is a directory.`); return; }
      if (this.replaces && stat.kind !== 'file') { this.grumble(`Input file ${given} is not a normal file.`, 1); return; }
      bytes = toBytes(fs.readFile(path, ctx.cred));
    } catch (e) { this.fail(`Can't open input${o.mode === 't' ? '' : ' file'} ${given}: ${errMsg(e)}.`); return; }
    if (o.mode === 't') { this.test(given, bytes); return; }
    if (this.replaces) { this.replace(given, stat, bytes); return; }
    if (o.mode === 'z' && isTty(ctx.fds.get(1))) { this.fail(`I won't write compressed data to a terminal.\n${this.name}: For help, type: \`${this.name} --help'.`); return; }
    if (o.mode === 'z') ctx.out(fromBytes(this.pack(given, bytes))); else this.show(given, bytes);
  }
  private nameFor(given: string): string {
    if (this.o.mode === 'z') return `${given}.bz2`;
    const known = SUFFIXES.find(([s]) => given.endsWith(s));
    if (known) return given.slice(0, -known[0].length) + known[1];
    this.grumble(`Can't guess original name for ${given} -- using ${given}.out`);
    return `${given}.out`;
  }
  /** The new file in place of the old one, with its mode, owner and date. */
  private replace(given: string, stat: StatInfo, bytes: Uint8Array): void {
    const { ctx } = this;
    const to = this.nameFor(given);
    const path = ctx.resolve(to);
    if (!this.has('f') && ctx.sh.env.fs.tryLookup(path, ctx.cred, false)) { this.fail(`Output file ${to} already exists.`); return; }
    const data = this.o.mode === 'z' ? this.pack(given, bytes) : this.unpack(given, to, bytes);
    if (!data) return;
    const failed = writeBytes(ctx, path, data);
    if (failed) { this.fail(`Can't create output file ${to}: ${failed}.`); return; }
    this.done();
    settle(ctx, path, { name: to, kind: 'file', mode: stat.mode, uid: stat.uid, gid: stat.gid, user: '', group: '', mtime: stat.mtime, data, target: '' }, true);
    if (!this.has('k')) try { ctx.sh.env.fs.remove(ctx.resolve(given), ctx.cred); } catch (e) { this.fail(`Can't delete input file ${given}: ${errMsg(e)}.`); }
  }
  *all(): Gen<number> {
    const { files } = this.o;
    if (!files.length) yield* this.stdin();
    for (const [i, f] of files.entries()) {
      try { this.file(f); } catch (e) {
        if (!(e instanceof Fatal)) throw e;
        if (i + 1 < files.length) this.ctx.err(`${this.name}: WARNING: some files have not been processed:\n${this.name}:    ${files.length} specified on command line, ${files.length - i - 1} not processed yet.\n\n`);
        throw e;
      }
    }
    if (this.failedTests && !this.has('q')) this.ctx.err(RECOVER);
    return this.status;
  }
}

const run: CommandFn = function* (ctx: Ctx): Gen<number> {
  const name = (ctx.argv[0] ?? '').replace(/^.*\//, '');
  const o = options(name, ctx.argv.slice(1));
  const help = `${VERSION}${HELP.replace('NAME', name)}`;
  if (o.bad !== undefined) { ctx.err(`${name}: Bad flag \`${o.bad}'\n${help}`); return 1; }
  if (o.flags.has('h')) { ctx.err(help); return 0; }
  if (o.flags.has('V') || o.flags.has('L')) { ctx.err(`${VERSION}${LICENSE}`); return 0; }
  try { return yield* new Run(ctx, name, o).all(); } catch (e) {
    if (e instanceof Fatal) return e.status;
    throw e;
  }
};
export const BZIP2_TOOLS: ReadonlyMap<string, CommandFn> = new Map([['bzip2', run], ['bunzip2', run], ['bzcat', run]]);
