/** The bzip2 format, synchronous because the simulated terminal is. The same input gives the same bytes as bzip2 1.0. */
import { GROUP, chooseTables } from './bzip2-codes.ts';
import { sortRotations } from './bzip2-sort.ts';
import { concatBytes } from './bytes.ts';

/** `magic`: it is not bzip2; `eof`: it ends too soon; `data`, `crc`: damaged. */
export class Bzip2Error extends Error {
  readonly kind: 'magic' | 'eof' | 'data' | 'crc' | 'large';
  constructor(kind: Bzip2Error['kind']) { super(`bzip2: ${kind}`); this.kind = kind; }
}
const at = (a: ArrayLike<number>, i: number): number => a[i] ?? 0;
const [RUN_A, RUN_B] = [0, 1];
const BLOCK_UNIT = 100_000;
/** bzip2 leaves this much of a block free. */
const SPARE = 19;
const MAX_RUN = 255;
const BLOCK_MAGIC = [0x31, 0x41, 0x59, 0x26, 0x53, 0x59];
const END_MAGIC = [0x17, 0x72, 0x45, 0x38, 0x50, 0x90];
const MAX_BITS = 20;
const MAX_TABLES = 6;

const CRC_TABLE = Int32Array.from({ length: 256 }, (_, i) => { let c = i << 24; for (let k = 0; k < 8; k++) c = c < 0 ? (c << 1) ^ 0x04c11db7 : c << 1; return c; });
const crcOf = (crc: number, b: number): number => (crc << 8) ^ at(CRC_TABLE, ((crc >>> 24) ^ b) & 255);
const joined = (all: number, block: number): number => ((all << 1) | (all >>> 31)) ^ block;

/** What is there of «BZh1»…«BZh9», which may be cut. */
const looksBzip2 = (b: Uint8Array): boolean => (b[0] ?? 0x42) === 0x42 && (b[1] ?? 0x5a) === 0x5a && (b[2] ?? 0x68) === 0x68 && (b[3] ?? 0x31) >= 0x31 && (b[3] ?? 0x31) <= 0x39;
export const isBzip2 = (b: Uint8Array): boolean => b.length > 3 && looksBzip2(b);

// ------------------------------------------------------------ compressing

class BitWriter {
  private out = new Uint8Array(1024);
  private size = 0;
  private buffer = 0;
  private count = 0;
  /** `n` bits (24 at most), the highest first. */
  bits(v: number, n: number): void {
    for (let left = n; left > 0;) {
      const take = Math.min(left, 8 - this.count);
      this.buffer = (this.buffer << take) | ((v >>> (left - take)) & ((1 << take) - 1));
      this.count += take;
      left -= take;
      if (this.count === 8) this.push();
    }
  }
  private push(): void {
    if (this.size === this.out.length) { const more = new Uint8Array(this.size * 2); more.set(this.out); this.out = more; }
    this.out[this.size++] = this.buffer;
    this.buffer = this.count = 0;
  }
  bytes(list: readonly number[]): void { for (const b of list) this.bits(b, 8); }
  word(v: number): void { this.bits(v >>> 16, 16); this.bits(v & 0xffff, 16); }
  done(): Uint8Array { if (this.count) this.bits(0, 8 - this.count); return this.out.slice(0, this.size); }
}

/** The last column of the sorted rotations as distances in a list of recent bytes, its zeros counted in base two. */
function toSymbols(block: Uint8Array, order: Int32Array, seen: readonly number[]): Uint16Array {
  const out = new Uint16Array(block.length + 1);
  const recent = [...seen];
  let [size, zeros] = [0, 0];
  const count = (): void => { for (let z = zeros; z > 0; z = (z - 1) >> 1) out[size++] = z & 1 ? RUN_A : RUN_B; zeros = 0; };
  for (const i of order) {
    const b = at(block, i === 0 ? block.length - 1 : i - 1);
    if (recent[0] === b) { zeros++; continue; }
    count();
    const where = recent.indexOf(b);
    recent.splice(where, 1);
    recent.unshift(b);
    out[size++] = where + 1;
  }
  count();
  out[size++] = seen.length + 1;
  return out.slice(0, size);
}
function writeLengths(to: BitWriter, lengths: readonly number[]): void {
  let now = at(lengths, 0);
  to.bits(now, 5);
  for (const l of lengths) {
    for (; now < l; now++) to.bits(2, 2);
    for (; now > l; now--) to.bits(3, 2);
    to.bits(0, 1);
  }
}
/** Each symbol's code. */
function codesOf(lengths: readonly number[]): number[] {
  const out = new Array<number>(lengths.length).fill(0);
  let code = 0;
  for (let l = 1; l <= MAX_BITS; l++, code <<= 1) lengths.forEach((x, s) => { if (x === l) out[s] = code++; });
  return out;
}
function writeBlock(to: BitWriter, block: Uint8Array, crc: number): void {
  const order = sortRotations(block);
  const used = new Uint8Array(256);
  for (const b of block) used[b] = 1;
  const seen = [...used.keys()].filter((b) => used[b]);
  const symbols = toSymbols(block, order, seen);
  const { lengths, selectors } = chooseTables(symbols, seen.length + 2);
  to.bytes(BLOCK_MAGIC);
  to.word(crc);
  to.bits(0, 1); // not randomised
  to.bits(order.indexOf(0), 24);
  const sixteens = Array.from({ length: 16 }, (_, i) => used.subarray(16 * i, 16 * i + 16));
  for (const s of sixteens) to.bits(s.includes(1) ? 1 : 0, 1);
  for (const s of sixteens) if (s.includes(1)) for (const u of s) to.bits(u, 1);
  to.bits(lengths.length, 3);
  to.bits(selectors.length, 15);
  const recent = [...lengths.keys()];
  for (const s of selectors) { const where = recent.indexOf(s); recent.splice(where, 1); recent.unshift(s); for (let k = 0; k < where; k++) to.bits(1, 1); to.bits(0, 1); }
  for (const l of lengths) writeLengths(to, l);
  const codes = lengths.map(codesOf);
  symbols.forEach((s, i) => { const t = at(selectors, Math.floor(i / GROUP)); to.bits(at(codes[t] ?? [], s), at(lengths[t] ?? [], s)); });
}

/** `level`: blocks of 100 kB (1) to 900 kB (9). */
export function bzip2(data: Uint8Array, level = 9): Uint8Array {
  const to = new BitWriter();
  to.bytes([0x42, 0x5a, 0x68, 0x30 + level]);
  const most = level * BLOCK_UNIT - SPARE;
  const block = new Uint8Array(most + SPARE);
  let [size, crc, all] = [0, -1, 0];
  const close = (): void => { if (size) { writeBlock(to, block.slice(0, size), ~crc); all = joined(all, ~crc); } [size, crc] = [0, -1]; };
  for (let i = 0; i < data.length;) { // four equal bytes, then how many more there are
    const b = at(data, i);
    let run = 1;
    while (run < MAX_RUN && data[i + run] === b) run++;
    for (let k = 0; k < run; k++) crc = crcOf(crc, b);
    for (let k = 0; k < Math.min(run, 4); k++) block[size++] = b;
    if (run >= 4) block[size++] = run - 4;
    i += run;
    if (size >= most && i < data.length) close();
  }
  close();
  to.bytes(END_MAGIC);
  to.word(all);
  return to.done();
}

// ------------------------------------------------------------ decompressing

interface Decoder { /** The first code of each length, where its symbols begin, and the symbols. */ readonly limit: Int32Array; readonly base: Int32Array; readonly symbols: readonly number[] }
function decoder(lengths: readonly number[]): Decoder {
  const symbols = lengths.map((l, s) => [l, s] as const).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map(([, s]) => s);
  const limit = new Int32Array(MAX_BITS + 2);
  const base = new Int32Array(MAX_BITS + 2);
  let [code, index] = [0, 0];
  for (let l = 1; l <= MAX_BITS; l++, code <<= 1) {
    const n = lengths.filter((x) => x === l).length;
    base[l] = index - code;
    code += n;
    index += n;
    limit[l] = code;
  }
  return { limit, base, symbols };
}

class Reader {
  private readonly input: Uint8Array;
  private readonly limit: number;
  private readonly out: Uint8Array[] = [];
  private total = 0;
  private buffer = 0;
  private count = 0;
  private readonly text = new Uint8Array(9 * BLOCK_UNIT);
  pos = 0;
  constructor(input: Uint8Array, limit: number) { this.input = input; this.limit = limit; }
  /** `n` bits, 24 at most. */
  private bits(n: number): number {
    while (this.count < n) {
      if (this.pos >= this.input.length) throw new Bzip2Error('eof');
      this.buffer = (this.buffer << 8) | at(this.input, this.pos++);
      this.count += 8;
    }
    this.count -= n;
    const v = (this.buffer >>> this.count) & ((1 << n) - 1);
    this.buffer &= (1 << this.count) - 1;
    return v;
  }
  private word(): number { return (this.bits(16) << 16) | this.bits(16); }
  private symbol(d: Decoder): number {
    let code = 0;
    for (let l = 1; l <= MAX_BITS; l++) {
      code = (code << 1) | this.bits(1);
      if (code < at(d.limit, l)) return d.symbols[code + at(d.base, l)] ?? -1;
    }
    throw new Bzip2Error('data');
  }
  private used(): number[] {
    const sixteens = this.bits(16);
    const seen: number[] = [];
    for (let i = 0; i < 16; i++) if (sixteens & (0x8000 >> i)) { const row = this.bits(16); for (let k = 0; k < 16; k++) if (row & (0x8000 >> k)) seen.push(16 * i + k); }
    if (!seen.length) throw new Bzip2Error('data');
    return seen;
  }
  private tables(symbols: number): { decoders: Decoder[]; selectors: number[] } {
    const [tables, groups] = [this.bits(3), this.bits(15)];
    if (tables < 2 || tables > MAX_TABLES || groups < 1) throw new Bzip2Error('data');
    const recent = Array.from({ length: tables }, (_, i) => i);
    const selectors = Array.from({ length: groups }, () => {
      let where = 0;
      while (this.bits(1)) if (++where >= tables) throw new Bzip2Error('data');
      const [t = 0] = recent.splice(where, 1);
      recent.unshift(t);
      return t;
    });
    const decoders = Array.from({ length: tables }, () => {
      let now = this.bits(5);
      return decoder(Array.from({ length: symbols }, () => {
        for (;;) {
          if (now < 1 || now > MAX_BITS) throw new Bzip2Error('data');
          if (!this.bits(1)) return now;
          now += this.bits(1) ? -1 : 1;
        }
      }));
    });
    return { decoders, selectors };
  }
  /** The last column of the sorted rotations. */
  private column(size: number): Uint8Array {
    const recent = this.used();
    const end = recent.length + 1;
    const { decoders, selectors } = this.tables(end + 1);
    const column = this.text;
    let [filled, run, weight] = [0, 0, 1];
    for (let i = 0; ; i++) {
      const d = decoders[selectors[Math.floor(i / GROUP)] ?? -1];
      if (!d) throw new Bzip2Error('data');
      const s = this.symbol(d);
      if (s === RUN_A || s === RUN_B) { run += weight << s; weight *= 2; if (run > size) throw new Bzip2Error('data'); continue; }
      if (filled + run + (s === end ? 0 : 1) > size) throw new Bzip2Error('data');
      if (run) { column.fill(at(recent, 0), filled, filled + run); filled += run; [run, weight] = [0, 1]; }
      if (s === end) return column.subarray(0, filled);
      const [b = 0] = recent.splice(s - 1, 1);
      recent.unshift(b);
      column[filled++] = b;
    }
  }
  /** One block; its CRC. */
  private block(size: number): number {
    const crc = this.word();
    if (this.bits(1)) throw new Bzip2Error('data'); // shortcut: «randomised» blocks, only made by bzip2 0.9.0 (1998) and older
    const start = this.bits(24);
    const column = this.column(size);
    if (start >= column.length) throw new Bzip2Error('data');
    const from = new Int32Array(257);
    for (const b of column) from[b + 1] = at(from, b + 1) + 1;
    for (let b = 1; b < 256; b++) from[b] = at(from, b) + at(from, b - 1);
    const next = new Int32Array(column.length);
    column.forEach((b, i) => { const to = at(from, b); next[to] = i; from[b] = to + 1; });
    const made = this.unrun(column, next, start);
    if (made !== crc) throw new Bzip2Error('crc');
    return crc;
  }
  /** The text, its runs given back; its CRC. */
  private unrun(column: Uint8Array, next: Int32Array, start: number): number {
    let text = new Uint8Array(Math.min(2 * column.length, this.limit - this.total) + 1);
    let [size, crc, equal, last, i] = [0, -1, 0, -1, start];
    const put = (b: number): void => {
      if (this.total + size >= this.limit) throw new Bzip2Error('large');
      if (size === text.length) { const more = new Uint8Array(size * 2); more.set(text); text = more; }
      text[size++] = b;
      crc = crcOf(crc, b);
    };
    for (let k = 0; k < column.length; k++) {
      i = at(next, i);
      const b = at(column, i);
      if (equal === 4) { for (let n = b; n > 0; n--) put(last); [equal, last] = [0, -1]; continue; }
      equal = b === last ? equal + 1 : 1;
      last = b;
      put(b);
    }
    this.out.push(text.subarray(0, size));
    this.total += size;
    return ~crc;
  }
  /** One file, from its «BZh». */
  private stream(): void {
    const size = (at(this.input, this.pos + 3) - 0x30) * BLOCK_UNIT;
    this.pos += 4;
    for (let all = 0; ;) {
      const magic = Array.from({ length: 6 }, () => this.bits(8));
      if (magic.every((b, i) => b === BLOCK_MAGIC[i])) { all = joined(all, this.block(size)); continue; }
      if (!magic.every((b, i) => b === END_MAGIC[i])) throw new Bzip2Error('data');
      if (this.word() !== all) throw new Bzip2Error('crc');
      this.buffer = this.count = 0;
      return;
    }
  }
  run(): { data: Uint8Array; rest: boolean } {
    if (!isBzip2(this.input)) throw new Bzip2Error(looksBzip2(this.input) ? 'eof' : 'magic');
    while (isBzip2(this.input.subarray(this.pos))) this.stream();
    return { data: concatBytes(this.out), rest: this.pos < this.input.length };
  }
}
/** All its files, one after another (`cat a.bz2 b.bz2`), as one; up to `limit` bytes. `rest`: there is something else after them. */
export const bunzip2 = (b: Uint8Array, limit: number): { data: Uint8Array; rest: boolean } => new Reader(b, limit).run();
