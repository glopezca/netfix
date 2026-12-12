/**
 * The accounts a GNU/Linux system has (0.107.0): /etc/passwd and /etc/group as root or a program left them (useradd,
 * an extension's), read back as the users the shell knows; and /etc/shadow's password hashes, checked by sudo, su
 * and the SSH server. The hash is Netfix's own, shaped as yescrypt's ($y$j9T$salt$digest) and only as safe as a
 * simulation needs: anyone with root reads the file anyway.
 */
import type { UserInfo } from '../bash/types.ts';
import { ROOT, type Vfs } from '../bash/vfs.ts';

const FIRST_PERSON_UID = 1000;
const NOBODY = 65534;
/** The hash the rootfs seeds for a password Netfix keeps elsewhere (the console account, an SSH account). */
export const UNKNOWN_HASH = '$y$j9T$netfix$';
const HASH_RE = /^\$y\$j9T\$([./0-9A-Za-z]{1,32})\$([./0-9A-Za-z]{43})$/;
const ALPHABET = './0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';

const read = (fs: Vfs, path: string): string | null => {
  try {
    return fs.readFile(path, ROOT);
  } catch {
    return null;
  }
};

/** FNV-1a over the salt and the password, stretched to 43 characters of crypt's alphabet. */
function digest(salt: string, password: string): string {
  let out = '';
  let h = 0x811c9dc5;
  const input = `${salt}$${password}`;
  for (let round = 0; out.length < 43; round++) {
    for (const ch of `${input}#${round}`) h = Math.imul(h ^ (ch.codePointAt(0) ?? 0), 0x01000193) >>> 0;
    for (let k = 0; k < 4 && out.length < 43; k++) out += ALPHABET[(h >>> (k * 6)) & 63] ?? '.';
  }
  return out;
}

/** /etc/shadow's field for `password`: a new salt unless one is given (to check an existing hash). */
export function hashPassword(password: string, salt?: string): string {
  const s = salt ?? Array.from({ length: 16 }, () => ALPHABET[Math.floor(Math.random() * 64)]).join('');
  return `$y$j9T$${s}$${digest(s, password)}`;
}

/**
 * Whether `typed` is `name`'s password by /etc/shadow: true or false when its field is a hash of Netfix's or a locked
 * one (!…); undefined when the system does not know it (no line, *, the seeded placeholder): ask the other sources.
 */
export function shadowCheck(fs: Vfs, name: string, typed: string): boolean | undefined {
  const line = read(fs, '/etc/shadow')?.split('\n').find((l) => l.startsWith(`${name}:`));
  const field = line?.split(':')[1];
  if (field === undefined || field === '' || field === '*' || field === UNKNOWN_HASH) return undefined;
  if (field.startsWith('!')) return false;
  const m = HASH_RE.exec(field);
  return m ? hashPassword(typed, m[1]) === field : undefined;
}

let cached: { passwd: string; group: string; users: UserInfo[] } | null = null;

/**
 * The people of /etc/passwd (root and UIDs from 1000, not nobody) with their groups from /etc/group; null when the
 * file cannot be read. Lines that do not parse are skipped, as getent does.
 */
export function passwdUsers(fs: Vfs): UserInfo[] | null {
  const passwd = read(fs, '/etc/passwd');
  if (passwd === null) return null;
  const group = read(fs, '/etc/group') ?? '';
  // Copies: the cache is shared by every host whose files read the same.
  const copy = (list: UserInfo[]): UserInfo[] => list.map((u) => ({ ...u, groups: [...u.groups] }));
  if (cached?.passwd === passwd && cached.group === group) return copy(cached.users);
  const members = group.split('\n').map((l) => l.split(':')).filter((p) => p.length >= 4);
  const users: UserInfo[] = [];
  for (const line of passwd.split('\n')) {
    const [name = '', , uidText = '', gidText = '', , home = '', shell = ''] = line.split(':');
    const uid = Number(uidText);
    const gid = Number(gidText);
    if (!/^[a-z_][a-z0-9_-]*\$?$/.test(name) || uidText === '' || !Number.isInteger(uid) || gidText === '' || !Number.isInteger(gid) || !home.startsWith('/')) continue;
    if (uid !== 0 && (uid < FIRST_PERSON_UID || uid === NOBODY)) continue;
    const extra = members.filter((p) => (p[3] ?? '').split(',').includes(name)).map((p) => Number(p[2])).filter((g) => Number.isInteger(g) && g !== gid);
    users.push({ name, uid, gid, home, shell: shell || '/bin/sh', groups: [gid, ...extra] });
  }
  cached = { passwd, group, users };
  return copy(users);
}
