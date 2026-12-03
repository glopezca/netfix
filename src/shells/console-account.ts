/**
 * A PC's console account (0.103.0): its user in place of alumno (GNU/Linux) and user (Windows), and an optional
 * password that sudo and su ask for. For a host page that gives its own PC (Codefix's standalone IDE): set it on a new
 * PC before its system is first used, since the user's home and C:\Users folder are laid out then. Saved with the
 * topology (net/topology-host.ts). Servers keep admin and Administrator.
 */
import type { Host } from '../devices/host.ts';
import { runsServices } from '../devices/kinds.ts';

export interface ConsoleAccount { readonly user: string; readonly password?: string }

/** A user name both systems take: lower case, as useradd's default NAME_REGEX; not root. */
const USER_RE = /^[a-z_][a-z0-9_-]{0,31}$/;
const PASSWORD_MAX = 64;
// Also the system's own accounts and groups (rootfs.ts): a user named sudo or shadow would share a group's name.
const RESERVED = new Set(['root', 'admin', 'administrator', 'guest', 'nobody', 'nogroup', 'daemon', 'bin', 'sys', 'adm', 'sudo', 'shadow', 'users', 'www-data', 'staff', 'syslog', 'systemd-network', 'messagebus', 'sshd']);

/** Why `a` cannot be a console account, or null when it can. */
export function consoleAccountError(a: ConsoleAccount): string | null {
  if (!USER_RE.test(a.user) || RESERVED.has(a.user)) return 'user: lower-case letters, digits, _ and -, starting with a letter or _ (not root, admin…)';
  if (a.password !== undefined && (a.password.length === 0 || a.password.length > PASSWORD_MAX || /[\p{C}]/u.test(a.password))) return `password: 1 to ${PASSWORD_MAX} printable characters`;
  return null;
}

/** Gives a PC its console account (undefined: alumno and user again). Throws on an invalid one or on a server. */
export function setConsoleAccount(host: Host, account: ConsoleAccount | undefined): void {
  if (account === undefined) { host.console = undefined; return; }
  if (runsServices(host.kind)) throw new Error('console account: PCs only');
  const error = consoleAccountError(account);
  if (error) throw new Error(`console account: ${error}`);
  host.console = account.password === undefined ? { user: account.user } : { user: account.user, password: account.password };
}

/** The console user of GNU/Linux: admin on servers, the PC's account or alumno. */
export function linuxConsoleUser(host: Host): string {
  return runsServices(host.kind) ? 'admin' : host.console?.user ?? 'alumno';
}

/** The console user of Windows: Administrator on servers, the PC's account or user. */
export function windowsConsoleUser(host: Host): string {
  return runsServices(host.kind) ? 'Administrator' : host.console?.user ?? 'user';
}

/** The password sudo and su ask of `name` when it is the PC's console user (undefined: none, as before). */
export function consolePassword(host: Host, name: string): string | undefined {
  return host.console?.user === name ? host.console.password : undefined;
}
