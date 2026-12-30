/** The tar format as GNU tar writes it (512-byte headers, long names in 'L' and 'K' members); reads ustar and pax too. */
import { concatBytes, fromBytes, toBytes } from '../../core/bytes.ts';
import type { Member } from './archive.ts';

const BLOCK = 512;
const RECORD = 20 * BLOCK;
const NAME_MAX = 100;
const TYPE = { file: '0', link: '2', dir: '5' } as const;

function header(name: Uint8Array, type: string, size: number, m?: Member): Uint8Array {
  const h = new Uint8Array(BLOCK);
  const put = (at: number, text: string | Uint8Array, max: number): void => h.set((typeof text === 'string' ? toBytes(text) : text).subarray(0, max), at);
  const octal = (at: number, v: number, width: number): void => put(at, `${v.toString(8).padStart(width - 1, '0')}\0`, width);
  put(0, name, NAME_MAX);
  octal(100, m?.mode ?? 0o644, 8);
  octal(108, m?.uid ?? 0, 8);
  octal(116, m?.gid ?? 0, 8);
  octal(124, size, 12);
  octal(136, Math.max(0, Math.floor((m?.mtime ?? 0) / 1000)), 12);
  put(148, ' '.repeat(8), 8);
  put(156, type, 1);
  if (m) put(157, m.target, NAME_MAX);
  put(257, 'ustar  \0', 8);
  put(265, m?.user ?? 'root', 31);
  put(297, m?.group ?? 'root', 31);
  put(148, `${h.reduce((a, b) => a + b, 0).toString(8).padStart(6, '0')}\0 `, 8);
  return h;
}
const padded = (d: Uint8Array): Uint8Array[] => [d, new Uint8Array((BLOCK - (d.length % BLOCK)) % BLOCK)];
function long(type: 'L' | 'K', text: Uint8Array): Uint8Array[] {
  if (text.length <= NAME_MAX) return [];
  const data = concatBytes([text, Uint8Array.of(0)]);
  return [header(toBytes('././@LongLink'), type, data.length), ...padded(data)];
}

export function writeTar(members: readonly Member[]): Uint8Array {
  const parts = members.flatMap((m) => {
    const name = toBytes(m.name);
    return [...long('K', toBytes(m.target)), ...long('L', name), header(name, TYPE[m.kind], m.data.length, m), ...padded(m.data)];
  });
  const size = parts.reduce((n, p) => n + p.length, 0) + 2 * BLOCK;
  return concatBytes([...parts, new Uint8Array(Math.ceil(size / RECORD) * RECORD - size + 2 * BLOCK)]);
}

/** `size path=value\n` records of a pax header. */
function pax(data: Uint8Array): Map<string, string> {
  const out = new Map<string, string>();
  for (let at = 0; at < data.length;) {
    const size = Number(/^\d+/.exec(fromBytes(data.subarray(at, at + 12)))?.[0] ?? 0);
    if (!size) break;
    const [, key = '', value = ''] = /^\d+ ([^=]+)=([\s\S]*)\n$/.exec(fromBytes(data.subarray(at, at + size))) ?? [];
    if (key) out.set(key, value);
    at += size;
  }
  return out;
}

/** Its members; `whole`: false when what follows is not a header, or the file ends too soon. Null: not a tar archive. */
export function readTar(b: Uint8Array): { members: Member[]; whole: boolean } | null {
  const members: Member[] = [];
  let next: { name?: string | undefined; target?: string | undefined } = {};
  for (let at = 0; at + BLOCK <= b.length;) {
    const h = b.subarray(at, at + BLOCK);
    if (h.every((x) => x === 0)) return { members, whole: true };
    const text = (from: number, max: number): string => { const f = h.subarray(from, from + max); const end = f.indexOf(0); return fromBytes(end < 0 ? f : f.subarray(0, end)); };
    const octal = (from: number, max: number): number => parseInt(text(from, max).trim() || '0', 8);
    if (octal(148, 8) !== h.reduce((a, x, i) => a + (i >= 148 && i < 156 ? 32 : x), 0)) return members.length ? { members, whole: false } : null;
    const size = octal(124, 12);
    const data = b.slice(at + BLOCK, at + BLOCK + size);
    if (!(size >= 0) || data.length < size) return { members, whole: false };
    at += BLOCK + Math.ceil(size / BLOCK) * BLOCK;
    const type = String.fromCharCode(h[156] ?? 0);
    const value = (): string => fromBytes(data).replace(/\0[\s\S]*$/, '');
    if (type === 'L') { next.name = value(); continue; }
    if (type === 'K') { next.target = value(); continue; }
    if (type === 'x') { const p = pax(data); next = { name: p.get('path') ?? next.name, target: p.get('linkpath') ?? next.target }; continue; }
    if (type === 'g') continue;
    const prefix = text(257, 6) === 'ustar' ? text(345, 155) : ''; // GNU's «ustar  » has none
    const name = next.name ?? (prefix ? `${prefix}/${text(0, NAME_MAX)}` : text(0, NAME_MAX));
    const kind = type === '5' || (name.endsWith('/') && type !== '2') ? 'dir' : type === '2' ? 'link' : 'file';
    members.push({
      name: kind === 'dir' && !name.endsWith('/') ? `${name}/` : name, kind, mode: octal(100, 8) & 0o7777, uid: octal(108, 8), gid: octal(116, 8),
      mtime: octal(136, 12) * 1000, user: text(265, 32), group: text(297, 32), data, target: next.target ?? text(157, NAME_MAX),
    });
    next = {};
  }
  return members.length ? { members, whole: true } : null;
}
