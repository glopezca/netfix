/**
 * Bytes as text and back, without loss. A file of a simulated disk is a string; one that is not UTF-8 text (an archive)
 * keeps each byte that does not decode as a lone surrogate U+DC80-U+DCFF, as Python's `surrogateescape` does: text stays
 * readable, and pipes, copies and the saved JSON carry the rest untouched.
 */
const ESCAPED = /[\udc80-\udcff]/u; // with `u`, only lone surrogates match, never the second half of a pair

export function toBytes(text: string): Uint8Array {
  if (!ESCAPED.test(text)) return new TextEncoder().encode(text);
  const out = new Uint8Array(text.length * 3);
  let n = 0;
  for (const c of text) {
    const cp = c.codePointAt(0) ?? 0;
    if (cp < 0x80) out[n++] = cp;
    else if (cp >= 0xdc80 && cp <= 0xdcff) out[n++] = cp - 0xdc00;
    else n += new TextEncoder().encodeInto(c, out.subarray(n)).written;
  }
  return out.slice(0, n);
}

/** The length in bytes. */
export const byteSize = (text: string): number => toBytes(text).length;

/** How many bytes the UTF-8 character at `i` takes (0: not one). */
function utf8At(b: Uint8Array, i: number): number {
  const c = b[i] ?? 0;
  const size = c < 0x80 ? 1 : c >= 0xc2 && c <= 0xdf ? 2 : c >= 0xe0 && c <= 0xef ? 3 : c >= 0xf0 && c <= 0xf4 ? 4 : 0;
  for (let k = 1; k < size; k++) if (((b[i + k] ?? 0) & 0xc0) !== 0x80) return 0;
  const next = b[i + 1] ?? 0;
  // overlong forms, surrogates and what is above U+10FFFF are not UTF-8
  return (c === 0xe0 && next < 0xa0) || (c === 0xed && next > 0x9f) || (c === 0xf0 && next < 0x90) || (c === 0xf4 && next > 0x8f) ? 0 : size;
}

export function fromBytes(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch { /* not all text */ }
  const decoder = new TextDecoder('utf-8', { ignoreBOM: true });
  const parts: string[] = [];
  let from = 0;
  for (let i = 0; i < bytes.length;) {
    const size = utf8At(bytes, i);
    if (size) { i += size; continue; }
    parts.push(decoder.decode(bytes.subarray(from, i)), String.fromCharCode(0xdc00 + (bytes[i] ?? 0)));
    from = ++i;
  }
  parts.push(decoder.decode(bytes.subarray(from)));
  return parts.join('');
}

/** Joins pieces of bytes. */
export function concatBytes(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
/** CRC-32 of gzip and zip. */
export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of bytes) c = (CRC_TABLE[(c ^ b) & 255] ?? 0) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
