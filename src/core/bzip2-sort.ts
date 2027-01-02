/** The Burrows-Wheeler transform's sort: the order of all the rotations of a block, by doubling the length compared (repeated text does not slow it down). */
export function sortRotations(block: Uint8Array): Int32Array {
  const n = block.length;
  let order = new Int32Array(n);
  let spare = new Int32Array(n);
  let rank = new Int32Array(n);
  let next = new Int32Array(n);
  const count = new Int32Array(Math.max(256, n) + 1);
  for (const b of block) count[b + 1] = (count[b + 1] ?? 0) + 1;
  for (let c = 1; c <= 256; c++) count[c] = (count[c] ?? 0) + (count[c - 1] ?? 0);
  for (let i = 0; i < n; i++) { const b = block[i] ?? 0; const to = count[b] ?? 0; order[to] = i; count[b] = to + 1; }
  let classes = 0;
  for (let k = 0; k < n; k++) { const i = order[k] ?? 0; if (k > 0 && block[i] !== block[order[k - 1] ?? 0]) classes++; rank[i] = classes; }
  for (let length = 1; classes < n - 1 && length < n; length *= 2) {
    // by the second half: the order so far, moved back; then, without disturbing it, by the first
    for (let k = 0; k < n; k++) { const i = (order[k] ?? 0) - length; spare[k] = i < 0 ? i + n : i; }
    count.fill(0, 0, classes + 2);
    for (let i = 0; i < n; i++) { const r = (rank[i] ?? 0) + 1; count[r] = (count[r] ?? 0) + 1; }
    for (let r = 1; r <= classes; r++) count[r] = (count[r] ?? 0) + (count[r - 1] ?? 0);
    for (let k = 0; k < n; k++) { const i = spare[k] ?? 0; const r = rank[i] ?? 0; const to = count[r] ?? 0; order[to] = i; count[r] = to + 1; }
    classes = 0;
    for (let k = 0; k < n; k++) {
      const [i, before] = [order[k] ?? 0, order[k - 1] ?? 0];
      if (k > 0 && (rank[i] !== rank[before] || rank[(i + length) % n] !== rank[(before + length) % n])) classes++;
      next[i] = classes;
    }
    [rank, next] = [next, rank];
  }
  return order;
}
