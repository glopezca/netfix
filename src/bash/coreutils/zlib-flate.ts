/** zlib-flate, of qpdf 11.9: zlib's format from the standard input to the standard output. */
import type { Ctx, Gen } from '../types.ts';
import { fromBytes, toBytes } from '../../core/bytes.ts';
import { DEFAULT_LEVEL, InflateError } from '../../core/deflate.ts';
import { zlibCompress, zlibDecompress } from '../../core/zlib.ts';
import { MAX_UNPACKED } from './archive.ts';

const USAGE = `Usage: zlib-flate { -uncompress | -compress[=n] }
If n is specified with -compress, it is a zlib compression level from
1 to 9 where lower numbers are faster and less compressed and higher
numbers are slower and more compressed
`;
const MAX_LEVEL = 9;

export function* zlibFlate(ctx: Ctx): Gen<number> {
  const [, order = ''] = ctx.argv;
  const level = /^-compress(?:=(.*))?$/s.exec(order);
  if (order === '--version') { ctx.out('zlib-flate from qpdf version 11.9.0\n'); return 0; }
  if (ctx.argv.length !== 2 || (!level && order !== '-uncompress')) { ctx.err(USAGE); return 2; }
  const bytes = toBytes(yield* ctx.readAll());
  if (level) {
    const n = level[1] === undefined ? DEFAULT_LEVEL : Number.parseInt(level[1], 10) || 0;
    if (n < 0 || n > MAX_LEVEL) { ctx.err('zlib-flate: flate: deflate: Init: zlib stream error\n'); return 2; }
    ctx.out(fromBytes(zlibCompress(bytes, n)));
    return 0;
  }
  if (!bytes.length) return 0;
  try { ctx.out(fromBytes(zlibDecompress(bytes, MAX_UNPACKED))); return 0; } catch (e) {
    if (!(e instanceof InflateError)) throw e;
    if (e.partial) ctx.out(fromBytes(e.partial));
    if (e.message === 'incorrect data check') return 0; // the real one does not say so
    if (e.message === 'unexpected end of file') { ctx.err('zlib-flate: WARNING: zlib code -5, msg = input stream is complete but output may still be valid\n'); return 3; }
    ctx.err(`zlib-flate: flate: inflate: data: ${e.message}\n`);
    return 2;
  }
}
