/** Raw bytes in text files, DEFLATE and gzip, checked against Node's zlib. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync, gunzipSync, gzipSync, inflateRawSync, constants } from 'node:zlib';
import { byteSize, concatBytes, crc32, fromBytes, toBytes } from '../../src/core/bytes.ts';
import { deflate, inflate } from '../../src/core/deflate.ts';
import { gunzip, gzip } from '../../src/core/gzip.ts';

const LIMIT = 1 << 22;
const noise = (n: number): Uint8Array => { let x = 7; return Uint8Array.from({ length: n }, () => (x = (x * 1103515245 + 12345) & 0x7fffffff) >> 16 & 255); };
const SAMPLES: readonly Uint8Array[] = [
  new Uint8Array(0), toBytes('a'), toBytes('hola\n'), toBytes('la mina '.repeat(5000)), toBytes(Array.from({ length: 3000 }, (_, i) => `línea ${i} ñ €`).join('\n')),
  noise(300), noise(140_000), new Uint8Array(200_000), concatBytes([noise(40_000), noise(40_000)]),
];

test('any bytes survive as text, and text stays text', () => {
  const all = Uint8Array.from({ length: 256 }, (_, i) => i);
  for (const b of [all, ...SAMPLES, Uint8Array.of(0xc3), Uint8Array.of(0xed, 0xa0, 0x80, 0x41), Uint8Array.of(0xf0, 0x9f, 0x98, 0x80, 0xff), Uint8Array.of(0xef, 0xbb, 0xbf, 0x41), Uint8Array.of(0xc0, 0xaf, 0xf5)]) {
    const text = fromBytes(b);
    assert.deepEqual(toBytes(text), b);
    assert.deepEqual(toBytes(JSON.parse(JSON.stringify(text)) as string), b, 'through the saved JSON');
  }
  assert.equal(fromBytes(toBytes('añ😀')), 'añ😀');
  assert.equal(byteSize('añ😀\udcff'), 8);
  assert.equal(fromBytes(Uint8Array.of(0x61, 0xff, 0xc3, 0xb1)), 'a\udcffñ');
});

test('deflate and inflate agree with zlib, in both directions', () => {
  for (const s of SAMPLES) {
    const ours = deflate(s);
    assert.deepEqual(new Uint8Array(inflateRawSync(ours)), s);
    assert.ok(ours.length <= s.length + 5 * Math.ceil((s.length + 1) / 0xffff));
    for (const options of [{}, { level: 0 }, { strategy: constants.Z_FIXED }, { level: 1 }]) {
      const theirs = new Uint8Array(deflateRawSync(s, options));
      const r = inflate(concatBytes([theirs, Uint8Array.of(9, 9, 9)]), LIMIT);
      assert.deepEqual(r.data, s);
      assert.equal(r.used, theirs.length, 'it knows where the data ends');
    }
  }
});

test('gzip: name and date kept, members joined, damage and bombs refused', () => {
  const data = toBytes('oro\n'.repeat(50));
  assert.deepEqual(new Uint8Array(gunzipSync(gzip(data, 'oro.txt', 1000))), data);
  const own = gunzip(gzip(data, 'oro.txt', 1000), LIMIT);
  assert.deepEqual([own.name, own.seconds, own.crc], ['oro.txt', 1000, crc32(data)]);
  assert.equal(fromBytes(gunzip(concatBytes([gzip(toBytes('a')), new Uint8Array(gzipSync('b'))]), LIMIT).data), 'ab');
  const broken = gzip(data);
  broken[broken.length - 5] = (broken[broken.length - 5] ?? 0) ^ 1;
  assert.throws(() => gunzip(broken, LIMIT), /crc error/);
  assert.throws(() => gunzip(gzip(data).slice(0, 20), LIMIT), /unexpected end of file/);
  assert.throws(() => gunzip(toBytes('hola, mina de oro'), LIMIT), /not in gzip format/);
  assert.throws(() => gunzip(new Uint8Array(gzipSync(new Uint8Array(1 << 23))), LIMIT), /File too large/);
});
