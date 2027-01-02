/** The Huffman tables of a bzip2 block, chosen as bzip2 1.0 chooses them: the same symbols give the same bytes. */
const at = (a: ArrayLike<number>, i: number): number => a[i] ?? 0;
/** Symbols coded with one table before choosing again. */
export const GROUP = 50;
const ROUNDS = 4;
const MAX_MADE = 17;
const [CHEAP, DEAR] = [0, 15];

/** Lengths of at most MAX_MADE bits for these frequencies. */
function codeLengths(freq: ArrayLike<number>, symbols: number): number[] {
  // a weight is the frequency (times 256) and, in its low byte, the depth of its tree
  const weight = [0, ...Array.from({ length: symbols }, (_, i) => Math.max(1, at(freq, i)) * 256)];
  for (;;) {
    const lengths = treeLengths([...weight], symbols);
    if (Math.max(...lengths) <= MAX_MADE) return lengths;
    for (let i = 1; i <= symbols; i++) weight[i] = (1 + Math.floor(Math.floor(at(weight, i) / 256) / 2)) * 256;
  }
}
function treeLengths(weight: number[], symbols: number): number[] {
  const parent = new Array<number>(2 * symbols + 1).fill(-1);
  const heap = [0];
  let size = 0;
  const rise = (from: number): void => {
    const v = at(heap, from);
    let k = from;
    while (at(weight, v) < at(weight, at(heap, k >> 1))) { heap[k] = at(heap, k >> 1); k >>= 1; }
    heap[k] = v;
  };
  const sink = (): void => {
    const v = at(heap, 1);
    let k = 1;
    for (let j = 2; j <= size; j = 2 * k) {
      if (j < size && at(weight, at(heap, j + 1)) < at(weight, at(heap, j))) j++;
      if (at(weight, v) < at(weight, at(heap, j))) break;
      heap[k] = at(heap, j);
      k = j;
    }
    heap[k] = v;
  };
  const take = (): number => { const v = at(heap, 1); heap[1] = at(heap, size--); sink(); return v; };
  for (let i = 1; i <= symbols; i++) { heap[++size] = i; rise(size); }
  for (let node = symbols + 1; size > 1; node++) {
    const [a, b] = [take(), take()];
    parent[a] = parent[b] = node;
    const [wa, wb] = [at(weight, a), at(weight, b)];
    weight[node] = (Math.floor(wa / 256) + Math.floor(wb / 256)) * 256 + 1 + Math.max(wa % 256, wb % 256);
    heap[++size] = node;
    rise(size);
  }
  return Array.from({ length: symbols }, (_, i) => { let n = 0; for (let k = i + 1; at(parent, k) >= 0; k = at(parent, k)) n++; return n; });
}

/** The first tables: each good for a stretch of symbols that appears about as often as the others'. */
function firstTables(freq: ArrayLike<number>, symbols: number, total: number, tables: number): number[][] {
  const out: number[][] = [];
  let [left, start] = [total, 0];
  for (let part = tables; part > 0; part--) {
    const aim = Math.floor(left / part);
    let [end, sum] = [start - 1, 0];
    while (sum < aim && end < symbols - 1) sum += at(freq, ++end);
    if (end > start && part !== tables && part !== 1 && (tables - part) % 2 === 1) sum -= at(freq, end--);
    out[part - 1] = Array.from({ length: symbols }, (_, v) => (v >= start && v <= end ? CHEAP : DEAR));
    start = end + 1;
    left -= sum;
  }
  return out;
}

export interface Tables { readonly lengths: readonly (readonly number[])[]; /** Which table each group of symbols uses. */ readonly selectors: readonly number[] }
export function chooseTables(mtf: Uint16Array, symbols: number): Tables {
  const freq = new Uint32Array(symbols);
  for (const s of mtf) freq[s] = at(freq, s) + 1;
  const tables = mtf.length < 200 ? 2 : mtf.length < 600 ? 3 : mtf.length < 1200 ? 4 : mtf.length < 2400 ? 5 : 6;
  let lengths = firstTables(freq, symbols, mtf.length, tables);
  let selectors: number[] = [];
  for (let round = 0; round < ROUNDS; round++) {
    selectors = [];
    const used = lengths.map(() => new Uint32Array(symbols));
    for (let from = 0; from < mtf.length; from += GROUP) {
      const group = mtf.subarray(from, from + GROUP);
      let [best, least] = [0, Infinity];
      lengths.forEach((l, t) => { let cost = 0; for (const s of group) cost += at(l, s); if (cost < least) [best, least] = [t, cost]; });
      selectors.push(best);
      const mine = used[best] ?? freq;
      for (const s of group) mine[s] = at(mine, s) + 1;
    }
    lengths = used.map((u) => codeLengths(u, symbols));
  }
  return { lengths, selectors };
}
