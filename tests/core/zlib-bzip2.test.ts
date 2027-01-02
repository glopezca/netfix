/** zlib's format against Node's, and bzip2 against what the real one made (tests/bash/corpus/22-bzip2 compares its bytes). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { constants, deflateSync, inflateSync } from 'node:zlib';
import { concatBytes, toBytes } from '../../src/core/bytes.ts';
import { Bzip2Error, bunzip2, bzip2 } from '../../src/core/bzip2.ts';
import { adler32, isZlib, zlibCompress, zlibDecompress } from '../../src/core/zlib.ts';

const LIMIT = 1 << 22;
const noise = (n: number, of = 256): Uint8Array => { let x = 7; return Uint8Array.from({ length: n }, () => ((x = (x * 1103515245 + 12345) & 0x7fffffff) >> 16) % of); };
/** Bytes whose frequencies make the longest codes there can be. */
const fibonacci = (): Uint8Array => { let [a, b] = [1, 1]; return concatBytes(Array.from({ length: 24 }, (_, i) => { [a, b] = [b, a + b]; return new Uint8Array(a).fill(i); })); };
const SAMPLES: readonly Uint8Array[] = [
  new Uint8Array(0), toBytes('a'), toBytes('hola\n'), toBytes('la mina '.repeat(5000)), toBytes(Array.from({ length: 6000 }, (_, i) => `línea ${(i * 7919) % 1000} ${i * i}`).join('\n')),
  noise(140_000), noise(120_000, 4), new Uint8Array(200_000), fibonacci(), concatBytes([noise(33_000), noise(33_000)]), ...[3, 4, 5, 254, 255, 256, 259, 260].map((n) => new Uint8Array(n).fill(65)),
];

test('zlib: every level goes both ways with Node', () => {
  for (const s of SAMPLES) for (let level = 0; level <= 9; level++) {
    const ours = zlibCompress(s, level);
    assert.deepEqual(new Uint8Array(inflateSync(ours)), s);
    assert.deepEqual(zlibDecompress(ours, LIMIT), s);
    const theirs = new Uint8Array(deflateSync(s, { level }));
    assert.deepEqual(zlibDecompress(theirs, LIMIT), s);
    assert.ok(isZlib(ours));
  }
  assert.deepEqual(zlibDecompress(new Uint8Array(deflateSync('hola', { strategy: constants.Z_HUFFMAN_ONLY })), LIMIT), toBytes('hola'));
  assert.equal(adler32(toBytes('Wikipedia')), 0x11e60398);
});

/** Node's own zlib is Chromium's, which chooses otherwise; these are the sizes zlib 1.3 gives. */
test('zlib: each level makes what the real one makes', () => {
  const lines = SAMPLES[4] ?? new Uint8Array(0);
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7, 8, 9].map((level) => zlibCompress(lines, level).length), [40125, 39152, 37132, 36555, 34751, 30708, 30223, 30185, 30185]);
});

test('zlib: damage is told, and a bomb stops', () => {
  const z = zlibCompress(toBytes('oro\n'.repeat(50)));
  const changed = (i: number, b: number): Uint8Array => z.map((x, k) => (k === (i < 0 ? z.length + i : i) ? b : x));
  assert.throws(() => zlibDecompress(toBytes('hola'), LIMIT), /incorrect header check/);
  assert.throws(() => zlibDecompress(changed(-1, 0), LIMIT), /incorrect data check/);
  assert.throws(() => zlibDecompress(Uint8Array.of(0x78, 0xbb, 0, 0, 0, 1), LIMIT), /need dictionary/);
  for (let i = 0; i < z.length; i++) assert.throws(() => zlibDecompress(z.slice(0, i), LIMIT), /unexpected end of file/);
  assert.throws(() => zlibDecompress(zlibCompress(new Uint8Array(1 << 20)), 1000), /File too large/);
});

test('bzip2: what it packs it unpacks, several blocks and several files too', () => {
  for (const s of SAMPLES) for (const level of [1, 9]) assert.deepEqual(bunzip2(bzip2(s, level), LIMIT), { data: s, rest: false });
  const two = concatBytes([bzip2(toBytes('a')), bzip2(new Uint8Array(0)), bzip2(toBytes('b'))]);
  assert.deepEqual(bunzip2(two, LIMIT), { data: toBytes('ab'), rest: false });
  assert.equal(bunzip2(concatBytes([two, toBytes('resto')]), LIMIT).rest, true);
});

test('bzip2: cut or changed anywhere it says so, and never hangs', () => {
  const whole = toBytes(Array.from({ length: 40 }, (_, i) => `mina ${i * 37}`).join(' '));
  const z = bzip2(whole);
  const kind = (b: Uint8Array): string => { try { bunzip2(b, LIMIT); return 'fine'; } catch (e) { assert.ok(e instanceof Bzip2Error, String(e)); return e.kind; } };
  for (let i = 0; i < z.length; i++) assert.equal(kind(z.slice(0, i)), 'eof');
  for (let i = 0; i < z.length - 1; i++) if (i !== 3) for (const bit of [1, 16, 128]) assert.notEqual(kind(z.map((x, k) => (k === i ? x ^ bit : x))), 'fine', `byte ${i}`);
  // (byte 3 is the block size: another one is valid too)
  assert.equal(kind(toBytes('hola')), 'magic');
  assert.throws(() => bunzip2(bzip2(new Uint8Array(1 << 22)), 1 << 20), { kind: 'large' });
});
