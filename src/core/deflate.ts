/** DEFLATE (RFC 1951), synchronous because the simulated terminal is: what gzip, tar -z and zip share. */
import { concatBytes } from './bytes.ts';

export class InflateError extends Error {}

const LENGTH_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LENGTH_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
const CODE_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
const MAX_BITS = 15;
const FIXED_LENGTHS = Array.from({ length: 288 }, (_, i) => (i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8));
const FIXED_DISTS = new Array<number>(30).fill(5);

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
  run(): Uint8Array {
    for (let last = 0; !last;) {
      last = this.bits(1);
      const type = this.bits(2);
      if (type === 3) throw new InflateError('invalid compressed data--format violated');
      if (type === 0) this.stored(); else this.block(type === 1 ? FIXED : this.tables());
    }
    this.pos -= this.bitCount >> 3; // whole bytes read ahead go back
    return this.out.slice(0, this.size);
  }
}
/** Decompresses, up to `limit` bytes (a small archive may hold a huge file); `used`: how much of the input it was. */
export function inflate(input: Uint8Array, limit: number): { data: Uint8Array; used: number } {
  const i = new Inflater(input, limit);
  const data = i.run();
  return { data, used: i.pos };
}

const FIXED_CODES = ((): number[] => { // each symbol's fixed code, its bits reversed as the stream wants them
  const next = [0, 0, 0, 0, 0, 0, 0, 0, 0x30, 0x190]; // 7 bits: 0; 8: 00110000; 9: 110010000
  return FIXED_LENGTHS.map((len, s) => {
    const code = s >= 280 ? 0xc0 + (s - 280) : (next[len] ?? 0);
    if (s < 280) next[len] = code + 1;
    return reversed(code, len);
  });
})();
function reversed(code: number, bits: number): number {
  let r = 0;
  for (let i = 0; i < bits; i++) r |= ((code >> i) & 1) << (bits - 1 - i);
  return r;
}
const baseIndex = (bases: readonly number[], v: number): number => { let i = bases.length - 1; while ((bases[i] ?? 0) > v) i--; return i; };

const WINDOW = 32_768;
const MAX_MATCH = 258;
const MAX_CHAIN = 64;

class Deflater {
  private readonly input: Uint8Array;
  private readonly out: number[] = [];
  private bitBuffer = 0;
  private bitCount = 0;
  constructor(input: Uint8Array) { this.input = input; }
  private bits(v: number, n: number): void {
    this.bitBuffer |= v << this.bitCount;
    this.bitCount += n;
    while (this.bitCount >= 8) { this.out.push(this.bitBuffer & 255); this.bitBuffer >>>= 8; this.bitCount -= 8; }
  }
  private symbol(s: number): void { this.bits(FIXED_CODES[s] ?? 0, FIXED_LENGTHS[s] ?? 0); }
  private copy(length: number, distance: number): void {
    const l = baseIndex(LENGTH_BASE, length);
    this.symbol(257 + l);
    this.bits(length - (LENGTH_BASE[l] ?? 0), LENGTH_EXTRA[l] ?? 0);
    const d = baseIndex(DIST_BASE, distance);
    this.bits(reversed(d, 5), 5);
    this.bits(distance - (DIST_BASE[d] ?? 0), DIST_EXTRA[d] ?? 0);
  }
  /** shortcut: one block with the fixed codes, a few % larger than zlib's; upgrade to dynamic codes if a lab compares sizes. */
  run(): Uint8Array {
    const { input } = this;
    const head = new Map<number, number>();
    const prev = new Int32Array(input.length).fill(-1);
    const key = (i: number): number => ((input[i] ?? 0) << 16) | ((input[i + 1] ?? 0) << 8) | (input[i + 2] ?? 0);
    const remember = (i: number): void => { if (i + 2 < input.length) { const k = key(i); prev[i] = head.get(k) ?? -1; head.set(k, i); } };
    this.bits(1, 1); // the last block
    this.bits(1, 2); // fixed codes
    for (let i = 0; i < input.length;) {
      let [best, from] = [0, 0];
      let at = i + 2 < input.length ? head.get(key(i)) ?? -1 : -1;
      for (let tries = 0; at >= 0 && i - at <= WINDOW && tries < MAX_CHAIN && best < MAX_MATCH; tries++, at = prev[at] ?? -1) {
        let n = 0;
        while (n < MAX_MATCH && i + n < input.length && input[at + n] === input[i + n]) n++;
        if (n > best) [best, from] = [n, at];
      }
      if (best >= 3) this.copy(best, i - from); else this.symbol(input[i] ?? 0);
      for (const end = i + Math.max(best >= 3 ? best : 1, 1); i < end; i++) remember(i);
    }
    this.symbol(256);
    if (this.bitCount) this.bits(0, 8 - this.bitCount);
    return Uint8Array.from(this.out);
  }
}
/** Blocks with the bytes as they are. */
function storedBlocks(input: Uint8Array): Uint8Array {
  const parts: Uint8Array[] = [];
  for (let i = 0; i === 0 || i < input.length; i += 0xffff) {
    const part = input.subarray(i, i + 0xffff);
    const n = part.length;
    parts.push(Uint8Array.of(i + 0xffff >= input.length ? 1 : 0, n & 255, n >> 8, ~n & 255, (~n >> 8) & 255), part);
  }
  return concatBytes(parts);
}
export function deflate(input: Uint8Array): Uint8Array {
  const packed = new Deflater(input).run();
  return packed.length > input.length + 5 * Math.ceil((input.length + 1) / 0xffff) ? storedBlocks(input) : packed;
}
