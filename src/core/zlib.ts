/** The zlib format (RFC 1950): DEFLATE with a two-byte header and the Adler-32 of the data. */
import { concatBytes } from './bytes.ts';
import { DEFAULT_LEVEL, InflateError, deflate, inflate } from './deflate.ts';

const TRAILER = 4;
const DEFLATED_32K = 0x78;
const DICTIONARY = 0x20;
const ADLER_BASE = 65_521;
/** Bytes that fit before the sums need their remainder. */
const ADLER_RUN = 3800;

export function adler32(b: Uint8Array): number {
  let [low, high] = [1, 0];
  for (let i = 0; i < b.length; i += ADLER_RUN) {
    for (const x of b.subarray(i, i + ADLER_RUN)) { low += x; high += low; }
    low %= ADLER_BASE;
    high %= ADLER_BASE;
  }
  return high * 0x10000 + low;
}
const be32 = (n: number): Uint8Array => Uint8Array.of(n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255);

/** It begins as zlib's usual headers do. */
export const isZlib = (b: Uint8Array): boolean => ((b[0] ?? 0) & 0x8f) === 8 && b.length > 1 && ((b[0] ?? 0) * 256 + (b[1] ?? 0)) % 31 === 0;

export function zlibCompress(data: Uint8Array, level = DEFAULT_LEVEL): Uint8Array {
  const flags = (level < 2 ? 0 : level < 6 ? 1 : level === 6 ? 2 : 3) << 6;
  return concatBytes([Uint8Array.of(DEFLATED_32K, flags + 31 - ((DEFLATED_32K * 256 + flags) % 31)), deflate(data, level), be32(adler32(data))]);
}
/** Up to `limit` bytes; the messages are zlib's. */
export function zlibDecompress(b: Uint8Array, limit: number): Uint8Array {
  if (b.length < 2) throw new InflateError('unexpected end of file');
  if (((b[0] ?? 0) * 256 + (b[1] ?? 0)) % 31 !== 0) throw new InflateError('incorrect header check');
  if (((b[0] ?? 0) & 15) !== 8) throw new InflateError('unknown compression method');
  if ((b[0] ?? 0) >> 4 > 7) throw new InflateError('invalid window size');
  if ((b[1] ?? 0) & DICTIONARY) throw new InflateError('need dictionary');
  const { data, used } = inflate(b.subarray(2), limit);
  const end = b.subarray(2 + used, 2 + used + TRAILER);
  if (end.length < TRAILER) throw new InflateError('unexpected end of file', data);
  if (new DataView(end.buffer, end.byteOffset).getUint32(0) !== adler32(data)) throw new InflateError('incorrect data check', data);
  return data;
}
