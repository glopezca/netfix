/** The Huffman codes of a DEFLATE block (RFC 1951), chosen as zlib chooses them: the same symbols give the same bytes. */

export const LENGTH_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
export const LENGTH_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
export const DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
export const DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
/** The order in which a block gives the lengths of its code of codes. */
export const CODE_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
export const FIXED_LENGTHS: readonly number[] = Array.from({ length: 288 }, (_, i) => (i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8));
export const FIXED_DISTS: readonly number[] = new Array<number>(30).fill(5);
const END = 256;
const [LITERALS, DISTANCES, CODES] = [286, 30, 19];
const MAX_BITS = 15;
const MAX_CODE_BITS = 7;

const at = (a: ArrayLike<number>, i: number): number => a[i] ?? 0;
const baseIndex = (bases: readonly number[], v: number): number => { let i = bases.length - 1; while (at(bases, i) > v) i--; return i; };
const LENGTH_CODE = Uint8Array.from({ length: 259 }, (_, n) => Math.max(0, baseIndex(LENGTH_BASE, n)));
const distCode = (d: number): number => baseIndex(DIST_BASE, d);

export class BitWriter {
  private out = new Uint8Array(1024);
  private size = 0;
  private buffer = 0;
  private count = 0;
  byte(b: number): void {
    if (this.size === this.out.length) { const more = new Uint8Array(this.size * 2); more.set(this.out); this.out = more; }
    this.out[this.size++] = b;
  }
  /** `n` bits (16 at most), the lowest first. */
  bits(v: number, n: number): void {
    this.buffer |= v << this.count;
    this.count += n;
    while (this.count >= 8) { this.byte(this.buffer & 255); this.buffer >>>= 8; this.count -= 8; }
  }
  align(): void { if (this.count) this.bits(0, 8 - this.count); }
  done(): Uint8Array { this.align(); return this.out.slice(0, this.size); }
}

/** The lengths of the codes, none over `max` bits; at least two symbols have one. */
function codeLengths(given: ArrayLike<number>, symbols: number, max: number): number[] {
  const freq = Array.from({ length: 2 * symbols + 1 }, (_, i) => (i < symbols ? at(given, i) : 0));
  const depth = new Array<number>(freq.length).fill(0);
  const dad = new Array<number>(freq.length).fill(0);
  const heap = [0];
  for (let i = 0; i < symbols; i++) if (at(freq, i)) heap.push(i);
  let top = heap.length > 1 ? at(heap, heap.length - 1) : -1;
  while (heap.length < 3) { const s = top < 2 ? ++top : 0; freq[s] = 1; heap.push(s); }
  let size = heap.length - 1;
  const before = (a: number, b: number): boolean => at(freq, a) < at(freq, b) || (at(freq, a) === at(freq, b) && at(depth, a) <= at(depth, b));
  const sink = (from: number): void => {
    const v = at(heap, from);
    let k = from;
    for (let j = 2 * k; j <= size; j *= 2) {
      if (j < size && before(at(heap, j + 1), at(heap, j))) j++;
      if (before(v, at(heap, j))) break;
      heap[k] = at(heap, j);
      k = j;
    }
    heap[k] = v;
  };
  for (let k = size >> 1; k >= 1; k--) sink(k);
  const order: number[] = []; // the two rarest first
  let node = symbols;
  do {
    const a = at(heap, 1);
    heap[1] = at(heap, size--);
    sink(1);
    const b = at(heap, 1);
    order.push(a, b);
    freq[node] = at(freq, a) + at(freq, b);
    depth[node] = Math.max(at(depth, a), at(depth, b)) + 1;
    dad[a] = dad[b] = node;
    heap[1] = node++;
    sink(1);
  } while (size >= 2);
  return limited(order, at(heap, 1), dad, symbols, max);
}
/** The lengths of a tree, its codes over `max` bits shortened at the cost of others. */
function limited(order: readonly number[], root: number, dad: readonly number[], symbols: number, max: number): number[] {
  const len = new Array<number>(root + 1).fill(0);
  const count = new Array<number>(max + 2).fill(0);
  let over = 0;
  for (const n of [...order].reverse()) {
    len[n] = at(len, at(dad, n)) + 1;
    if (at(len, n) > max) { len[n] = max; over++; }
    if (n < symbols) count[at(len, n)] = at(count, at(len, n)) + 1;
  }
  if (!over) return len.slice(0, symbols);
  for (; over > 0; over -= 2) {
    let bits = max - 1;
    while (!at(count, bits)) bits--;
    count[bits] = at(count, bits) - 1;
    count[bits + 1] = at(count, bits + 1) + 2;
    count[max] = at(count, max) - 1;
  }
  const leaves = order.filter((n) => n < symbols);
  let i = 0;
  for (let bits = max; bits > 0; bits--) for (let n = at(count, bits); n > 0; n--) len[at(leaves, i++)] = bits;
  return len.slice(0, symbols);
}

/** Each symbol's code, its bits reversed as the stream wants them. */
function codesOf(lengths: readonly number[]): number[] {
  const next = new Array<number>(MAX_BITS + 2).fill(0);
  for (const l of lengths) if (l) next[l + 1] = at(next, l + 1) + 1;
  for (let b = 1; b <= MAX_BITS + 1; b++) next[b] = (at(next, b) + at(next, b - 1)) << (b > 1 ? 1 : 0);
  return lengths.map((l) => {
    if (!l) return 0;
    let code = at(next, l);
    next[l] = code + 1;
    let r = 0;
    for (let i = 0; i < l; i++, code >>= 1) r = (r << 1) | (code & 1);
    return r;
  });
}
interface Code { readonly lengths: readonly number[]; readonly codes: readonly number[] }
const codeOf = (lengths: readonly number[]): Code => ({ lengths, codes: codesOf(lengths) });
const FIXED = { literals: codeOf(FIXED_LENGTHS), dists: codeOf(FIXED_DISTS) };

/** [symbol, extra value, extra bits] of a list of lengths, its runs shortened. */
function runsOf(lengths: readonly number[]): (readonly [number, number, number])[] {
  const out: (readonly [number, number, number])[] = [];
  let [before, count] = [-1, 0];
  let [most, least] = lengths[0] === 0 ? [138, 3] : [7, 4];
  lengths.forEach((l, i) => {
    const next = lengths[i + 1];
    if (++count < most && l === next) return;
    if (count < least) for (; count > 0; count--) out.push([l, 0, 0]);
    else if (l !== 0) { if (l !== before) { out.push([l, 0, 0]); count--; } out.push([16, count - 3, 2]); }
    else out.push(count <= 10 ? [17, count - 3, 3] : [18, count - 11, 7]);
    [count, before] = [0, l];
    [most, least] = next === 0 ? [138, 3] : l === next ? [6, 3] : [7, 4];
  });
  return out;
}
const upTo = (lengths: readonly number[], least: number): readonly number[] => { let n = lengths.length; while (n > least && !lengths[n - 1]) n--; return lengths.slice(0, n); };

/** Symbols of a block: literals (distance 0) and copies. */
export const BLOCK_SYMBOLS = 16_383;
export class Block {
  private readonly values = new Uint16Array(BLOCK_SYMBOLS);
  private readonly dists = new Uint16Array(BLOCK_SYMBOLS);
  private readonly literalFreq = new Uint32Array(LITERALS);
  private readonly distFreq = new Uint32Array(DISTANCES);
  private size = 0;

  /** A literal (distance 0) or a copy; true when the block is full. */
  add(distance: number, value: number): boolean {
    this.values[this.size] = value;
    this.dists[this.size++] = distance;
    const s = distance ? END + 1 + at(LENGTH_CODE, value) : value;
    this.literalFreq[s] = at(this.literalFreq, s) + 1;
    if (distance) { const d = distCode(distance); this.distFreq[d] = at(this.distFreq, d) + 1; }
    return this.size === BLOCK_SYMBOLS;
  }
  private cost(literals: readonly number[], dists: readonly number[]): number {
    let n = 0;
    this.literalFreq.forEach((f, s) => { n += f * (at(literals, s) + at(LENGTH_EXTRA, s - END - 1)); });
    this.distFreq.forEach((f, s) => { n += f * (at(dists, s) + at(DIST_EXTRA, s)); });
    return n;
  }
  private symbols(to: BitWriter, literals: Code, dists: Code): void {
    const put = (c: Code, s: number): void => to.bits(at(c.codes, s), at(c.lengths, s));
    for (let i = 0; i < this.size; i++) {
      const [value, distance] = [at(this.values, i), at(this.dists, i)];
      if (!distance) { put(literals, value); continue; }
      const l = at(LENGTH_CODE, value);
      put(literals, END + 1 + l);
      to.bits(value - at(LENGTH_BASE, l), at(LENGTH_EXTRA, l));
      const d = distCode(distance);
      put(dists, d);
      to.bits(distance - at(DIST_BASE, d), at(DIST_EXTRA, d));
    }
    put(literals, END);
  }
  /** Writes it in the shortest way (as it is, fixed codes or its own) and empties it; `raw`: the bytes it stands for. */
  flush(to: BitWriter, raw: Uint8Array, last: boolean): void {
    this.literalFreq[END] = 1;
    const literals = codeOf(codeLengths(this.literalFreq, LITERALS, MAX_BITS));
    const dists = codeOf(codeLengths(this.distFreq, DISTANCES, MAX_BITS));
    const [shownLiterals, shownDists] = [upTo(literals.lengths, END + 1), upTo(dists.lengths, 1)];
    const runs = [...runsOf(shownLiterals), ...runsOf(shownDists)];
    const runFreq = new Uint32Array(CODES);
    for (const [s] of runs) runFreq[s] = at(runFreq, s) + 1;
    const code = codeOf(codeLengths(runFreq, CODES, MAX_CODE_BITS));
    const given = upTo(CODE_ORDER.map((s) => at(code.lengths, s)), 4);
    const header = 14 + 3 * given.length + runs.reduce((n, [s, , extra]) => n + at(code.lengths, s) + extra, 0);
    const own = (header + this.cost(literals.lengths, dists.lengths) + 10) >> 3;
    const fixed = (this.cost(FIXED_LENGTHS, FIXED_DISTS) + 10) >> 3;
    if (raw.length + 4 <= Math.min(own, fixed)) stored(to, raw, last);
    else if (fixed <= own) { to.bits(last ? 3 : 2, 3); this.symbols(to, FIXED.literals, FIXED.dists); } else {
      to.bits(last ? 5 : 4, 3);
      to.bits(shownLiterals.length - 257, 5);
      to.bits(shownDists.length - 1, 5);
      to.bits(given.length - 4, 4);
      for (const l of given) to.bits(l, 3);
      for (const [s, value, extra] of runs) { to.bits(at(code.codes, s), at(code.lengths, s)); to.bits(value, extra); }
      this.symbols(to, literals, dists);
    }
    this.size = 0;
    this.literalFreq.fill(0);
    this.distFreq.fill(0);
  }
}
/** A block with its bytes as they are (65 535 at most). */
export function stored(to: BitWriter, raw: Uint8Array, last: boolean): void {
  to.bits(last ? 1 : 0, 3);
  to.align();
  for (const b of [raw.length & 255, raw.length >> 8, ~raw.length & 255, (~raw.length >> 8) & 255]) to.byte(b);
  for (const b of raw) to.byte(b);
}
