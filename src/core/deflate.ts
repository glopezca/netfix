/** DEFLATE (RFC 1951), synchronous because the simulated terminal is: what gzip, tar -z and zip share. */
import { BitWriter, Block, CODE_ORDER, DIST_BASE, DIST_EXTRA, FIXED_DISTS, FIXED_LENGTHS, LENGTH_BASE, LENGTH_EXTRA, stored } from './deflate-trees.ts';

/** `partial`: what was read before the data ended too soon. */
export class InflateError extends Error {
  readonly partial: Uint8Array | undefined;
  constructor(message: string, partial?: Uint8Array) { super(message); this.partial = partial; }
}

const MAX_BITS = 15;

/** A canonical Huffman code: how many codes of each length, and the symbols in order. */
interface Huffman { readonly counts: number[]; readonly symbols: number[] }
function huffman(lengths: readonly number[]): Huffman {
  const counts = new Array<number>(MAX_BITS + 1).fill(0);
  for (const l of lengths) counts[l] = (counts[l] ?? 0) + 1;
  counts[0] = 0;
  const symbols = lengths.map((l, s) => [l, s] as const).filter(([l]) => l > 0).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map(([, s]) => s);
  return { counts, symbols };
}
const FIXED = { lengths: huffman(FIXED_LENGTHS), dists: huffman(FIXED_DISTS) };

class Inflater {
  private readonly input: Uint8Array;
  private readonly limit: number;
  private out = new Uint8Array(1024);
  private size = 0;
  private bitBuffer = 0;
  private bitCount = 0;
  pos = 0;
  constructor(input: Uint8Array, limit: number) { this.input = input; this.limit = limit; }

  private bits(n: number): number {
    while (this.bitCount < n) {
      const b = this.input[this.pos++];
      if (b === undefined) throw new InflateError('unexpected end of file');
      this.bitBuffer |= b << this.bitCount;
      this.bitCount += 8;
    }
    const v = this.bitBuffer & ((1 << n) - 1);
    this.bitBuffer >>>= n;
    this.bitCount -= n;
    return v;
  }
  private symbol(h: Huffman): number {
    let [code, first, index] = [0, 0, 0];
    for (let len = 1; len <= MAX_BITS; len++) {
      code |= this.bits(1);
      const count = h.counts[len] ?? 0;
      if (code - count < first) return h.symbols[index + (code - first)] ?? -1;
      index += count;
      first = (first + count) << 1;
      code <<= 1;
    }
    throw new InflateError('invalid compressed data--format violated');
  }
  private push(b: number): void {
    if (this.size >= this.limit) throw new InflateError('File too large');
    if (this.size === this.out.length) { const more = new Uint8Array(this.out.length * 2); more.set(this.out); this.out = more; }
    this.out[this.size++] = b;
  }
  private stored(): void {
    this.bitBuffer = this.bitCount = 0;
    const size = (this.input[this.pos] ?? 0) | ((this.input[this.pos + 1] ?? 0) << 8);
    const check = (this.input[this.pos + 2] ?? 0) | ((this.input[this.pos + 3] ?? 0) << 8);
    if (this.pos + 4 + size > this.input.length) throw new InflateError('unexpected end of file');
    if ((size ^ check) !== 0xffff) throw new InflateError('invalid compressed data--format violated');
    for (let i = 0; i < size; i++) this.push(this.input[this.pos + 4 + i] ?? 0);
    this.pos += 4 + size;
  }
  private tables(): { lengths: Huffman; dists: Huffman } {
    const [nLen, nDist, nCode] = [this.bits(5) + 257, this.bits(5) + 1, this.bits(4) + 4];
    const codeLengths = new Array<number>(19).fill(0);
    for (let i = 0; i < nCode; i++) codeLengths[CODE_ORDER[i] ?? 0] = this.bits(3);
    const code = huffman(codeLengths);
    const all: number[] = [];
    while (all.length < nLen + nDist) {
      const s = this.symbol(code);
      if (s < 16) all.push(s);
      else if (s === 16) all.push(...new Array<number>(3 + this.bits(2)).fill(all.at(-1) ?? 0));
      else all.push(...new Array<number>(s === 17 ? 3 + this.bits(3) : 11 + this.bits(7)).fill(0));
    }
    return { lengths: huffman(all.slice(0, nLen)), dists: huffman(all.slice(nLen, nLen + nDist)) };
  }
  private block(t: { lengths: Huffman; dists: Huffman }): void {
    for (;;) {
      const s = this.symbol(t.lengths);
      if (s === 256) return;
      if (s >= 0 && s < 256) { this.push(s); continue; }
      const length = (LENGTH_BASE[s - 257] ?? NaN) + this.bits(LENGTH_EXTRA[s - 257] ?? 0);
      const d = this.symbol(t.dists);
      const distance = (DIST_BASE[d] ?? NaN) + this.bits(DIST_EXTRA[d] ?? 0);
      if (!(length > 0) || !(distance <= this.size)) throw new InflateError('invalid compressed data--format violated');
      for (let i = 0; i < length; i++) this.push(this.out[this.size - distance] ?? 0);
    }
  }
  get soFar(): Uint8Array { return this.out.slice(0, this.size); }
  run(): Uint8Array {
    for (let last = 0; !last;) {
      last = this.bits(1);
      const type = this.bits(2);
      if (type === 3) throw new InflateError('invalid compressed data--format violated');
      if (type === 0) this.stored(); else this.block(type === 1 ? FIXED : this.tables());
    }
    this.pos -= this.bitCount >> 3; // whole bytes read ahead go back
    return this.soFar;
  }
}
/** Decompresses, up to `limit` bytes (a small archive may hold a huge file); `used`: how much of the input it was. */
export function inflate(input: Uint8Array, limit: number): { data: Uint8Array; used: number } {
  const i = new Inflater(input, limit);
  try { return { data: i.run(), used: i.pos }; } catch (e) {
    if (e instanceof InflateError && e.message === 'unexpected end of file') throw new InflateError(e.message, i.soFar);
    throw e;
  }
}

const WINDOW = 32_768;
const [MIN_MATCH, MAX_MATCH] = [3, 258];
const MIN_LOOKAHEAD = MAX_MATCH + MIN_MATCH + 1;
const MAX_DISTANCE = WINDOW - MIN_LOOKAHEAD;
/** A copy of three bytes from farther than this takes more than the three. */
const TOO_FAR = 4096;
const HASH_MASK = 0x7fff;
const STORED_MAX = 0xffff;

/** How hard each level looks: fewer tries after a `good` match, no waiting for a better one after a `lazy` one, enough with a `nice` one, and the `chain` of places tried. */
interface Effort { readonly good: number; readonly lazy: number; readonly nice: number; readonly chain: number }
const effort = (good: number, lazy: number, nice: number, chain: number): Effort => ({ good, lazy, nice, chain });
const EFFORTS: readonly Effort[] = [
  effort(0, 0, 0, 0), effort(4, 4, 8, 4), effort(4, 5, 16, 8), effort(4, 6, 32, 32), effort(4, 4, 16, 16), effort(8, 16, 32, 32),
  effort(8, 16, 128, 128), effort(8, 32, 128, 256), effort(32, 128, 258, 1024), effort(32, 258, 258, 4096),
];
/** The last level that takes the first match it finds. */
const FASTEST = 3;
export const DEFAULT_LEVEL = 6;

/** zlib's search for repeated text, step by step: the same input and level give the same bytes. */
class Deflater {
  private readonly input: Uint8Array;
  private readonly effort: Effort;
  private readonly head = new Int32Array(HASH_MASK + 1).fill(-1);
  private readonly prev: Int32Array;
  private readonly block = new Block();
  private readonly to = new BitWriter();
  private blockStart = 0;
  /** Where zlib's buffer begins: what is there or before does not count as a match. */
  private base = 0;
  private from = 0;
  constructor(input: Uint8Array, level: number) { this.input = input; this.effort = EFFORTS[level] ?? effort(8, 16, 128, 128); this.prev = new Int32Array(input.length); }

  /** Notes the three bytes at `i`; the last place they (or others with their hash) were, -1 if none. */
  private insert(i: number): number {
    const { input } = this;
    if (i + MIN_MATCH > input.length) return -1;
    const h = (((input[i] ?? 0) << 10) ^ ((input[i + 1] ?? 0) << 5) ^ (input[i + 2] ?? 0)) & HASH_MASK;
    const last = this.head[h] ?? -1;
    this.prev[i] = last;
    this.head[h] = i;
    return last > this.base && i - last <= MAX_DISTANCE ? last : -1;
  }
  /** The longest match at `i` that is longer than `than` (else `than`); `from` says where. */
  private longest(i: number, first: number, than: number): number {
    const { input, prev } = this;
    const left = input.length - i;
    const nice = Math.min(this.effort.nice, left);
    const most = Math.min(MAX_MATCH, left);
    const limit = Math.max(this.base, i - MAX_DISTANCE);
    let tries = than >= this.effort.good ? this.effort.chain >> 2 : this.effort.chain;
    let best = than;
    for (let at = first; ;) {
      if (input[at + best] === input[i + best]) {
        let n = 0;
        while (n < most && input[at + n] === input[i + n]) n++;
        if (n > best) { best = n; this.from = at; if (n >= nice) break; }
      }
      at = prev[at] ?? -1;
      if (at <= limit || --tries === 0) break;
    }
    return Math.min(best, left);
  }
  private slide(i: number): void { if (Math.min(this.base + 2 * WINDOW, this.input.length) - i < MIN_LOOKAHEAD && i - this.base >= WINDOW + MAX_DISTANCE) this.base += WINDOW; }
  private flush(end: number, last: boolean): void { this.block.flush(this.to, this.input.subarray(this.blockStart, end), last); this.blockStart = end; }

  private fast(): void {
    const { input } = this;
    for (let i = 0; i < input.length;) {
      this.slide(i);
      const near = this.insert(i);
      const n = near < 0 ? 0 : this.longest(i, near, MIN_MATCH - 1);
      const full = n >= MIN_MATCH ? this.block.add(i - this.from, n) : this.block.add(0, input[i] ?? 0);
      if (n >= MIN_MATCH && n <= this.effort.lazy && input.length - i - n >= MIN_MATCH) for (let k = 1; k < n; k++) this.insert(i + k);
      i += Math.max(n >= MIN_MATCH ? n : 1, 1);
      if (full) this.flush(i, false);
    }
  }
  /** Before taking a match, looks whether the next byte begins a longer one. */
  private lazy(): void {
    const { input } = this;
    let [length, waiting] = [MIN_MATCH - 1, false];
    let i = 0;
    while (i < input.length) {
      this.slide(i);
      const near = this.insert(i);
      const [before, beforeFrom] = [length, this.from];
      length = MIN_MATCH - 1;
      if (near >= 0 && before < this.effort.lazy) {
        length = this.longest(i, near, before);
        if (length === MIN_MATCH && i - this.from > TOO_FAR) length = MIN_MATCH - 1;
      }
      if (before >= MIN_MATCH && length <= before) {
        const full = this.block.add(i - 1 - beforeFrom, before);
        for (const end = i + before - 1; ++i < end;) this.insert(i);
        [length, waiting] = [MIN_MATCH - 1, false];
        if (full) this.flush(i, false);
        continue;
      }
      if (waiting && this.block.add(0, input[i - 1] ?? 0)) this.flush(i, false);
      waiting = true;
      i++;
    }
    if (waiting) this.block.add(0, input[i - 1] ?? 0);
  }
  run(fast: boolean): Uint8Array {
    if (fast) this.fast(); else this.lazy();
    this.flush(this.input.length, true);
    return this.to.done();
  }
}
function storedBlocks(input: Uint8Array): Uint8Array {
  const to = new BitWriter();
  let i = 0;
  do stored(to, input.subarray(i, i + STORED_MAX), (i += STORED_MAX) >= input.length); while (i < input.length);
  return to.done();
}
/** `level`: 0 as it is, 1 fast … 9 smallest. */
export function deflate(input: Uint8Array, level = DEFAULT_LEVEL): Uint8Array {
  return level === 0 ? storedBlocks(input) : new Deflater(input, level).run(level <= FASTEST);
}
