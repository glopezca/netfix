/**
 * The password hashes of an htpasswd file, as htpasswd writes them and Apache checks them: MD5 `$apr1$` (the default),
 * SHA-1 `{SHA}`; bcrypt (`-B`) and SHA-256/512 crypt (`-2`, `-5`) keep their prefixes over Netfix's own digest.
 * Plain text (`-p`) does not work on Linux, as in Apache: it never matches.
 */
import { toBase64, utf8 } from '../../core/sha256.ts';

const S = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
const K = Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32) >>> 0);
const rotl = (x: number, n: number): number => ((x << n) | (x >>> (32 - n))) >>> 0;

/** RFC 1321. */
export function md5(data: Uint8Array): Uint8Array {
  const n = ((data.length + 8) >>> 6) + 1;
  const w = new Uint32Array(n * 16);
  data.forEach((b, i) => { w[i >> 2]! |= b << ((i % 4) * 8); });
  w[data.length >> 2]! |= 0x80 << ((data.length % 4) * 8);
  w[n * 16 - 2] = (data.length * 8) >>> 0;
  w[n * 16 - 1] = Math.floor(data.length / 0x20000000);
  const h = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476];
  for (let o = 0; o < w.length; o += 16) {
    let [a, b, c, d] = h as [number, number, number, number];
    for (let i = 0; i < 64; i++) {
      const r = i >> 4;
      const f = r === 0 ? (b & c) | (~b & d) : r === 1 ? (d & b) | (~d & c) : r === 2 ? b ^ c ^ d : c ^ (b | ~d);
      const g = r === 0 ? i : r === 1 ? (5 * i + 1) % 16 : r === 2 ? (3 * i + 5) % 16 : (7 * i) % 16;
      const t = (f + a + K[i]! + w[o + g]!) >>> 0;
      a = d; d = c; c = b;
      b = (b + rotl(t, S[r * 4 + (i % 4)]!)) >>> 0;
    }
    h[0] = (h[0]! + a) >>> 0; h[1] = (h[1]! + b) >>> 0; h[2] = (h[2]! + c) >>> 0; h[3] = (h[3]! + d) >>> 0;
  }
  return new Uint8Array(h.flatMap((x) => [x & 255, (x >>> 8) & 255, (x >>> 16) & 255, x >>> 24]));
}

/** FIPS 180-1. */
export function sha1(data: Uint8Array): Uint8Array {
  const n = ((data.length + 8) >>> 6) + 1;
  const w = new Uint32Array(n * 16);
  data.forEach((b, i) => { w[i >> 2]! |= b << (24 - (i % 4) * 8); });
  w[data.length >> 2]! |= 0x80 << (24 - (data.length % 4) * 8);
  w[n * 16 - 1] = (data.length * 8) >>> 0;
  w[n * 16 - 2] = Math.floor(data.length / 0x20000000);
  const h = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0];
  const x = new Uint32Array(80);
  for (let o = 0; o < w.length; o += 16) {
    for (let i = 0; i < 80; i++) x[i] = i < 16 ? w[o + i]! : rotl(x[i - 3]! ^ x[i - 8]! ^ x[i - 14]! ^ x[i - 16]!, 1);
    let [a, b, c, d, e] = h as [number, number, number, number, number];
    for (let i = 0; i < 80; i++) {
      const f = i < 20 ? (b & c) | (~b & d) : i < 40 || i >= 60 ? b ^ c ^ d : (b & c) | (b & d) | (c & d);
      const k = i < 20 ? 0x5a827999 : i < 40 ? 0x6ed9eba1 : i < 60 ? 0x8f1bbcdc : 0xca62c1d6;
      const t = (rotl(a, 5) + f + e + k + x[i]!) >>> 0;
      e = d; d = c; c = rotl(b, 30); b = a; a = t;
    }
    h[0] = (h[0]! + a) >>> 0; h[1] = (h[1]! + b) >>> 0; h[2] = (h[2]! + c) >>> 0; h[3] = (h[3]! + d) >>> 0; h[4] = (h[4]! + e) >>> 0;
  }
  return new Uint8Array(h.flatMap((v) => [v >>> 24, (v >>> 16) & 255, (v >>> 8) & 255, v & 255]));
}

const ITOA64 = './0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const NONE = new Uint8Array(0);
const cat = (...parts: readonly Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
};
const to64 = (v: number, n: number): string => Array.from({ length: n }, (_, i) => ITOA64[(v >>> (6 * i)) & 63]).join('');

/** Apache's MD5 crypt (`$apr1$salt$…`: md5crypt with its own magic). */
export function apr1(password: string, salt: string): string {
  const pw = utf8(password);
  const s = utf8(salt.slice(0, 8));
  let alt = md5(cat(pw, s, pw));
  let ctx = cat(pw, utf8('$apr1$'), s);
  for (let left = pw.length; left > 0; left -= 16) ctx = cat(ctx, alt.slice(0, Math.min(left, 16)));
  for (let i = pw.length; i; i >>= 1) ctx = cat(ctx, i & 1 ? new Uint8Array(1) : pw.slice(0, 1));
  alt = md5(ctx);
  for (let i = 0; i < 1000; i++) alt = md5(cat(i & 1 ? pw : alt, i % 3 ? s : NONE, i % 7 ? pw : NONE, i & 1 ? alt : pw));
  const f = alt;
  const group = (a: number, b: number, c: number): string => to64((f[a]! << 16) | (f[b]! << 8) | f[c]!, 4);
  return `$apr1$${salt.slice(0, 8)}$${group(0, 6, 12)}${group(1, 7, 13)}${group(2, 8, 14)}${group(3, 9, 15)}${group(4, 10, 5)}${to64(f[11]!, 2)}`;
}

export type HashKind = 'md5' | 'sha' | 'bcrypt' | 'sha256' | 'sha512' | 'plain';
const SIMULATED: Readonly<Record<string, string>> = { bcrypt: '$2y$05$', sha256: '$5$', sha512: '$6$' };
const SALT_LEN = 22;

const randomSalt = (n: number): string => Array.from({ length: n }, () => ITOA64[Math.floor(Math.random() * 64)]).join('');

/** Netfix's digest for the hashes it does not compute for real (bcrypt's 22 salt + 31 characters). */
function simulated(prefix: string, salt: string, password: string): string {
  const d = toBase64(cat(md5(utf8(`${prefix}${salt}:${password}`)), sha1(utf8(`${salt}:${password}`))), false).replace(/\+/g, '.');
  return `${prefix}${salt}${d.slice(0, 31)}`;
}

export function hashFor(kind: HashKind, password: string, salt?: string): string {
  if (kind === 'md5') return apr1(password, salt ?? randomSalt(8));
  if (kind === 'sha') return `{SHA}${toBase64(sha1(utf8(password)))}`;
  if (kind === 'plain') return password;
  return simulated(SIMULATED[kind] ?? '$2y$05$', salt ?? randomSalt(SALT_LEN), password);
}

/** Whether `password` matches an htpasswd hash (as mod_authn_file checks it on Linux). */
export function verifyHash(hash: string, password: string): boolean {
  if (hash.startsWith('$apr1$')) return apr1(password, hash.split('$')[2] ?? '') === hash;
  if (hash.startsWith('{SHA}')) return hashFor('sha', password) === hash;
  for (const prefix of Object.values(SIMULATED)) {
    if (hash.startsWith(prefix)) return simulated(prefix, hash.slice(prefix.length, prefix.length + SALT_LEN), password) === hash;
  }
  return false;
}
