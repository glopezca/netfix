/** The gzip format (RFC 1952). */
import { concatBytes, crc32, fromBytes, toBytes } from './bytes.ts';
import { DEFAULT_LEVEL, InflateError, deflate, inflate } from './deflate.ts';

const [FHCRC, FEXTRA, FNAME, FCOMMENT] = [2, 4, 8, 16];
const HEADER = 10;
const TRAILER = 8;

export const isGzip = (b: Uint8Array): boolean => b[0] === 0x1f && b[1] === 0x8b;
const le32 = (n: number): Uint8Array => Uint8Array.of(n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255);

/** `name` and `seconds`: the original file's, which gzip keeps (none from standard input). */
export function gzip(data: Uint8Array, name = '', seconds = 0, level = DEFAULT_LEVEL): Uint8Array {
  return concatBytes([
    Uint8Array.of(0x1f, 0x8b, 8, name ? FNAME : 0), le32(seconds), Uint8Array.of(level === 9 ? 2 : level === 1 ? 4 : 0, 3), ...(name ? [toBytes(name), Uint8Array.of(0)] : []),
    deflate(data, level), le32(crc32(data)), le32(data.length),
  ]);
}

export interface Gunzipped { readonly data: Uint8Array; readonly name: string; readonly seconds: number; readonly crc: number; /** Compressed data, without header and trailer. */ readonly packed: number }

function member(b: Uint8Array, limit: number): Gunzipped & { size: number } {
  if (!isGzip(b)) throw new InflateError('not in gzip format');
  if (b.length < HEADER + TRAILER) throw new InflateError('unexpected end of file');
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const flags = b[3] ?? 0;
  let at = HEADER;
  const text = (): string => { const end = b.indexOf(0, at); if (end < 0) throw new InflateError('unexpected end of file'); const s = fromBytes(b.subarray(at, end)); at = end + 1; return s; };
  if (flags & FEXTRA) at += 2 + (b[at] ?? 0) + ((b[at + 1] ?? 0) << 8);
  const name = flags & FNAME ? text() : '';
  if (flags & FCOMMENT) text();
  if (flags & FHCRC) at += 2;
  const { data, used } = inflate(b.subarray(at), limit);
  at += used;
  if (at + TRAILER > b.length) throw new InflateError('unexpected end of file');
  const crc = view.getUint32(at, true);
  if (crc !== crc32(data)) throw new InflateError('invalid compressed data--crc error');
  if (view.getUint32(at + 4, true) !== data.length) throw new InflateError('invalid compressed data--length error');
  return { data, name, seconds: view.getUint32(4, true), crc, packed: used, size: at + TRAILER };
}
/** All its members, one after another (`cat a.gz b.gz`), as one. */
export function gunzip(b: Uint8Array, limit: number): Gunzipped {
  const first = member(b, limit);
  const parts = [first.data];
  let { size, packed } = first;
  for (let total = first.data.length; isGzip(b.subarray(size));) {
    const next = member(b.subarray(size), limit - total);
    parts.push(next.data);
    total += next.data.length;
    size += next.size;
    packed += next.packed;
  }
  return parts.length === 1 ? first : { ...first, data: concatBytes(parts), packed };
}
