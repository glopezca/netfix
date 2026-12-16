/**
 * htpasswd (apache2-utils): creates and updates the password files of Basic authentication (AuthUserFile), with
 * Apache's messages and exit codes: -c create, -b password on the line, -i from stdin, -n to stdout, -D delete,
 * -v verify; -m MD5 (default), -B bcrypt, -2/-5 SHA-256/512 crypt, -s SHA-1, -p plain text.
 */
import type { Ctx, Gen } from '../../bash/types.ts';
import { readLineFrom } from '../../bash/io.ts';
import { hashFor, verifyHash } from './htpasswd-hash.ts';
import type { HashKind } from './htpasswd-hash.ts';

const USAGE = `Usage:
\thtpasswd [-cimB25dpsDv] [-C cost] [-r rounds] passwordfile username
\thtpasswd -b[cmB25dpsDv] [-C cost] [-r rounds] passwordfile username password

\thtpasswd -n[imB25dps] [-C cost] [-r rounds] username
\thtpasswd -nb[mB25dps] [-C cost] [-r rounds] username password
 -c  Create a new file.
 -n  Don't update file; display results on stdout.
 -b  Use the password from the command line rather than prompting for it.
 -i  Read password from stdin without verification (for script usage).
 -m  Force MD5 encryption of the password (default).
 -B  Force bcrypt encryption of the password (very secure).
 -2  Force SHA-256 crypt() hash of the password (very secure).
 -5  Force SHA-512 crypt() hash of the password (very secure).
 -C  Set the computing time used for the bcrypt algorithm
     (higher is more secure but slower, default: 5, valid: 4 to 17).
 -r  Set the number of rounds used for the SHA-256, SHA-512 algorithms
     (higher is more secure but slower, default: 5000).
 -d  Force CRYPT encryption of the password (8 chars max, insecure).
 -s  Force SHA-1 encryption of the password (insecure).
 -p  Do not encrypt the password (plaintext, insecure).
 -D  Delete the specified user.
 -v  Verify password for the specified user.
On other systems than Windows and NetWare the '-p' flag will probably not work.
The SHA-1 algorithm does not use a salt and is less secure than the MD5 algorithm.
`;
const ERR_FILEPERM = 1;
const ERR_SYNTAX = 2;
const ERR_PWMISMATCH = 3;
const ERR_BADUSER = 6;
const ERR_ALG_NOT_SUPP = 10;
const KINDS: Readonly<Record<string, HashKind>> = { m: 'md5', B: 'bcrypt', '2': 'sha256', '5': 'sha512', s: 'sha', p: 'plain' };
const CONFLICTS: readonly [string, string][] = [['c', 'n'], ['c', 'D'], ['n', 'D'], ['c', 'v'], ['n', 'v'], ['D', 'v']];

interface Parsed { readonly flags: Set<string>; readonly pos: string[] }

function parse(args: readonly string[]): Parsed | null {
  const flags = new Set<string>();
  const pos: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i] ?? '';
    if (!a.startsWith('-') || a.length < 2 || pos.length > 0) { pos.push(a); continue; }
    for (const c of a.slice(1)) {
      if (c === 'C' || c === 'r') { i++; continue; }
      if (!'cnbimB25dpsDv'.includes(c)) return null;
      flags.add(c);
    }
  }
  return { flags, pos };
}

/** The password: from the line (-b), stdin (-i) or asked twice on the terminal (once for -v). */
function* password(ctx: Ctx, flags: Set<string>, given: string | undefined): Gen<string | number> {
  if (flags.has('b')) return given ?? '';
  if (flags.has('i')) return (yield* ctx.readLine('', true))?.text ?? '';
  const first = (yield* readLineFrom({ kind: 'tty' }, flags.has('v') ? 'Enter password: ' : 'New password: ', true))?.text ?? '';
  if (flags.has('v')) return first;
  const again = (yield* readLineFrom({ kind: 'tty' }, 'Re-type new password: ', true))?.text ?? '';
  if (again !== first) { ctx.err('htpasswd: password verification error\n'); return ERR_PWMISMATCH; }
  return first;
}

/** The file's lines, or the exit code after saying why it cannot be read. */
function readFile(ctx: Ctx, file: string, create: boolean): string[] | number {
  if (create) return [];
  try {
    return ctx.sh.env.fs.readFile(ctx.resolve(file), ctx.cred).split('\n').filter((l) => l.trim() !== '');
  } catch (e) {
    const missing = e instanceof Error && 'code' in e && (e as { code: string }).code === 'ENOENT';
    ctx.err(missing ? `htpasswd: cannot modify file ${file}; use '-c' to create it\n` : `htpasswd: cannot open file ${file} for read/write access\n`);
    return ERR_FILEPERM;
  }
}

function writeFile(ctx: Ctx, file: string, lines: readonly string[], create: boolean): number {
  try {
    ctx.sh.env.fs.writeFile(ctx.resolve(file), lines.map((l) => `${l}\n`).join(''), ctx.cred, false, 0o644);
    return 0;
  } catch {
    ctx.err(create ? `htpasswd: cannot create file ${file}\n` : `htpasswd: cannot open file ${file} for read/write access\n`);
    return ERR_FILEPERM;
  }
}

/** -D and -v on an existing file. */
function* deleteOrVerify(ctx: Ctx, flags: Set<string>, file: string, user: string, given: string | undefined): Gen<number> {
  const lines = readFile(ctx, file, false);
  if (typeof lines === 'number') return lines;
  const at = lines.findIndex((l) => l.startsWith(`${user}:`));
  if (at < 0) { ctx.err(`User ${user} not found\n`); return flags.has('D') ? 0 : ERR_BADUSER; }
  if (flags.has('D')) {
    ctx.err(`Deleting password for user ${user}\n`);
    return writeFile(ctx, file, lines.filter((_, i) => i !== at), false);
  }
  const pw = yield* password(ctx, flags, given);
  if (typeof pw === 'number') return pw;
  if (verifyHash((lines[at] ?? '').slice(user.length + 1), pw)) { ctx.err(`Password for user ${user} correct.\n`); return 0; }
  ctx.err('password verification failed\n');
  return ERR_PWMISMATCH;
}

export function* htpasswd(ctx: Ctx): Gen<number> {
  const p = parse(ctx.argv.slice(1));
  const f = p?.flags ?? new Set<string>();
  const want = (f.has('n') ? 1 : 2) + (f.has('b') ? 1 : 0) - (f.has('D') && f.has('b') ? 1 : 0);
  if (!p || p.pos.length !== want) { ctx.err(USAGE); return ERR_SYNTAX; }
  const clash = CONFLICTS.find(([a, b]) => f.has(a) && f.has(b));
  if (clash) { ctx.err(`htpasswd: -${clash[0]} and -${clash[1]} options conflict\n`); return ERR_SYNTAX; }
  if (f.has('d')) { ctx.err('htpasswd: CRYPT is not available in Netfix; use -m (the default) or -B\n'); return ERR_ALG_NOT_SUPP; }
  const [file = '', user = '', given] = f.has('n') ? ['', ...p.pos] : p.pos;
  if (user.includes(':')) { ctx.err("htpasswd: username contains illegal character ':'\n"); return ERR_BADUSER; }
  if (f.has('D') || f.has('v')) return yield* deleteOrVerify(ctx, f, file, user, given);
  const kind = [...f].map((c) => KINDS[c]).find((k) => k !== undefined) ?? 'md5';
  if (kind === 'plain') ctx.err('Warning: storing passwords as plain text might just not work on this platform.\n');
  const lines = f.has('n') ? [] : readFile(ctx, file, f.has('c'));
  if (typeof lines === 'number') return lines;
  const pw = yield* password(ctx, f, given);
  if (typeof pw === 'number') return pw;
  const record = `${user}:${hashFor(kind, pw)}`;
  if (f.has('n')) { ctx.out(`${record}\n\n`); return 0; }
  const at = lines.findIndex((l) => l.startsWith(`${user}:`));
  ctx.err(`${at < 0 ? 'Adding' : 'Updating'} password for user ${user}\n`);
  return writeFile(ctx, file, at < 0 ? [...lines, record] : lines.map((l, i) => (i === at ? record : l)), f.has('c'));
}
