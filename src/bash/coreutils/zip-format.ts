/** The zip format (PKWARE's APPNOTE) as Info-ZIP writes it on Unix: modes, links and dates included. */
import { concatBytes, crc32, fromBytes, toBytes } from '../../core/bytes.ts';
import { wallMs } from '../../core/clock.ts';
import { InflateError, deflate, inflate } from '../../core/deflate.ts';

const [LOCAL, CENTRAL, END] = [0x04034b50, 0x02014b50, 0x06054b50];
const [LOCAL_SIZE, CENTRAL_SIZE, END_SIZE] = [30, 46, 22];
const MAX_COMMENT = 0xffff;
const UTF8 = 0x800;
const UNIX_TIME = 0x5455;
const [TYPE_MASK, TYPE_LINK, TYPE_DIR, TYPE_FILE] = [0o170000, 0o120000, 0o040000, 0o100000];

export interface ZipEntry {
  readonly name: string;
  readonly kind: 'file' | 'dir' | 'link';
  readonly mode: number;
  readonly mtime: number;
  readonly crc: number;
  readonly size: number;
  /** 0 stored, 8 deflated. */
  readonly method: number;
  readonly raw: Uint8Array;
  readonly encrypted: boolean;
}

/** An entry with its data packed, if that makes it smaller. */
export function zipEntry(e: Pick<ZipEntry, 'name' | 'kind' | 'mode' | 'mtime'>, data: Uint8Array, store: boolean): ZipEntry {
  const packed = store || e.kind !== 'file' || data.length === 0 ? data : deflate(data);
  const smaller = packed.length < data.length;
  return { ...e, crc: crc32(data), size: data.length, method: smaller ? 8 : 0, raw: smaller ? packed : data, encrypted: false };
}
/** Its data; an InflateError when it is damaged or larger than `limit`. */
export function entryData(e: ZipEntry, limit: number): Uint8Array {
  if (e.method !== 0 && e.method !== 8) throw new InflateError('unsupported compression method');
  const data = e.method === 8 ? inflate(e.raw, limit).data : e.raw;
  if (crc32(data) !== e.crc) throw new InflateError('bad CRC');
  return data;
}

function dosTime(ms: number): [number, number] {
  const d = new Date(wallMs(ms));
  const year = Math.max(1980, d.getUTCFullYear());
  return [(d.getUTCHours() << 11) | (d.getUTCMinutes() << 5) | (d.getUTCSeconds() >> 1), ((year - 1980) << 9) | ((d.getUTCMonth() + 1) << 5) | d.getUTCDate()];
}
function msOf(time: number, date: number): number {
  const wall = Date.UTC(1980 + (date >> 9), ((date >> 5) & 15) - 1, date & 31, time >> 11, (time >> 5) & 63, (time & 31) * 2);
  return wall - (wallMs(wall) - wall);
}
/** A header: its fields as [value, bytes]. */
function fields(...list: readonly (readonly [number, 2 | 4])[]): Uint8Array {
  const out = new Uint8Array(list.reduce((n, [, size]) => n + size, 0));
  const view = new DataView(out.buffer);
  let at = 0;
  for (const [v, size] of list) { if (size === 2) view.setUint16(at, v, true); else view.setUint32(at, v >>> 0, true); at += size; }
  return out;
}

export function writeZip(entries: readonly ZipEntry[]): Uint8Array {
  const [locals, centrals]: [Uint8Array[], Uint8Array[]] = [[], []];
  let offset = 0;
  for (const e of entries) {
    const name = toBytes(e.name);
    const [time, date] = dosTime(e.mtime);
    const extra = concatBytes([fields([UNIX_TIME, 2], [5, 2]), Uint8Array.of(1), fields([Math.floor(e.mtime / 1000), 4])]);
    const common = [[e.method === 8 ? 20 : 10, 2], [name.length === e.name.length ? 0 : UTF8, 2], [e.method, 2], [time, 2], [date, 2], [e.crc, 4], [e.raw.length, 4], [e.size, 4], [name.length, 2], [extra.length, 2]] as const;
    const local = concatBytes([fields([LOCAL, 4], ...common), name, extra, e.raw]);
    const type = e.kind === 'dir' ? TYPE_DIR : e.kind === 'link' ? TYPE_LINK : TYPE_FILE;
    const attributes = (type | (e.mode & 0o7777)) * 0x10000 + (e.kind === 'dir' ? 0x10 : 0);
    centrals.push(fields([CENTRAL, 4], [0x031e, 2], ...common, [0, 2], [0, 2], [0, 2], [attributes, 4], [offset, 4]), name, extra);
    locals.push(local);
    offset += local.length;
  }
  const size = centrals.reduce((n, c) => n + c.length, 0);
  return concatBytes([...locals, ...centrals, fields([END, 4], [0, 2], [0, 2], [entries.length, 2], [entries.length, 2], [size, 4], [offset, 4], [0, 2])]);
}

/** The date of the «extended timestamp» field, exact and in UTC. */
function unixTime(extra: Uint8Array): number | undefined {
  const v = new DataView(extra.buffer, extra.byteOffset, extra.byteLength);
  for (let at = 0; at + 4 <= extra.length; at += 4 + v.getUint16(at + 2, true)) {
    if (v.getUint16(at, true) === UNIX_TIME && at + 9 <= extra.length && (extra[at + 4] ?? 0) & 1) return v.getUint32(at + 5, true) * 1000;
  }
  return undefined;
}

/** Null: not a zip file. */
export function readZip(b: Uint8Array): ZipEntry[] | null {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let end = b.length - END_SIZE;
  while (end >= 0 && end >= b.length - END_SIZE - MAX_COMMENT && v.getUint32(end, true) !== END) end--;
  if (end < 0 || v.getUint32(end, true) !== END) return null;
  const out: ZipEntry[] = [];
  let at = v.getUint32(end + 16, true);
  for (let i = v.getUint16(end + 10, true); i > 0; i--) {
    if (at + CENTRAL_SIZE > b.length || v.getUint32(at, true) !== CENTRAL) return null;
    const u16 = (o: number): number => v.getUint16(at + o, true);
    const u32 = (o: number): number => v.getUint32(at + o, true);
    const [nameSize, extraSize, commentSize, local] = [u16(28), u16(30), u16(32), u32(42)];
    const nameEnd = at + CENTRAL_SIZE + nameSize;
    const name = fromBytes(b.subarray(at + CENTRAL_SIZE, nameEnd));
    if (nameEnd + extraSize > b.length || local + LOCAL_SIZE > b.length || v.getUint32(local, true) !== LOCAL) return null;
    const data = local + LOCAL_SIZE + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
    const mode = b[at + 5] === 3 ? u32(38) >>> 16 : 0; // only Unix tells modes
    const kind = name.endsWith('/') ? 'dir' : (mode & TYPE_MASK) === TYPE_LINK ? 'link' : 'file';
    out.push({
      name, kind, mode: mode & 0o7777 || (kind === 'dir' ? 0o755 : 0o644), mtime: unixTime(b.subarray(nameEnd, nameEnd + extraSize)) ?? msOf(u16(12), u16(14)),
      crc: u32(16), size: u32(24), method: u16(10), raw: b.slice(data, data + u32(20)), encrypted: (u16(8) & 1) === 1,
    });
    at = nameEnd + extraSize + commentSize;
  }
  return out;
}
/** Saved space, as Info-ZIP rounds it. */
export const savedPercent = (size: number, packed: number): number => (size ? Math.trunc((200 * (size - packed)) / size + 1) >> 1 : 0);
