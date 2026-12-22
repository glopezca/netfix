/**
 * What the two `ftp` clients say (0.128.0): tnftp 20230507 (Ubuntu's ftp) and Windows' ftp.exe. They speak the same
 * FTP to vsftpd and differ in their prompts, their messages and their default transfer type (ASCII on Windows).
 */
export type FtpFlavour = 'tnftp' | 'windows';

/** The commands each client knows here (help lists them; the rest answer as the client does to a wrong one). */
export const FTP_COMMANDS: Readonly<Record<FtpFlavour, readonly string[]>> = {
  tnftp: ['?', 'ascii', 'binary', 'bye', 'cd', 'cdup', 'chmod', 'close', 'delete', 'dir', 'disconnect', 'exit', 'get', 'help', 'lcd', 'ls', 'mget',
    'mkdir', 'mput', 'nlist', 'open', 'passive', 'prompt', 'put', 'pwd', 'quit', 'recv', 'rename', 'rmdir', 'send', 'type', 'user'],
  windows: ['?', 'ascii', 'binary', 'bye', 'cd', 'close', 'delete', 'dir', 'disconnect', 'get', 'help', 'lcd', 'ls', 'mget', 'mkdir', 'mput', 'open',
    'prompt', 'put', 'pwd', 'quit', 'recv', 'rename', 'rmdir', 'send', 'type', 'user'],
};

const COLUMN = 16;
const PER_ROW: Readonly<Record<FtpFlavour, number>> = { tnftp: 6, windows: 5 };

/** help / ?: the commands in columns, down each one, as both clients print them. */
export function helpLines(f: FtpFlavour): string[] {
  const names = FTP_COMMANDS[f];
  const rows = Math.ceil(names.length / PER_ROW[f]);
  const out = ['Commands may be abbreviated.  Commands are:', ''];
  for (let r = 0; r < rows; r++) {
    const row: string[] = [];
    for (let c = r; c < names.length; c += rows) row.push(names[c] ?? '');
    out.push(row.map((n) => n.padEnd(COLUMN)).join('').trimEnd());
  }
  return out;
}

export const NOT_CONNECTED = 'Not connected.';
export const invalid = (f: FtpFlavour): string => (f === 'tnftp' ? '?Invalid command.' : 'Invalid command.');
export const loginFailed = (f: FtpFlavour): string => (f === 'tnftp' ? 'ftp: Login failed.' : 'Login failed.');

/** The question for the login name; tnftp offers the local user's. */
export const namePrompt = (f: FtpFlavour, target: string, localUser: string): string =>
  (f === 'tnftp' ? `Name (${target}:${localUser}): ` : `User (${target}:(none)): `);

/** Why the connection did not open. */
export function connectFailure(f: FtpFlavour, target: string, port: number, unknownHost: boolean, why: string): string[] {
  if (f === 'windows') return [unknownHost ? `Unknown host ${target}.` : `> ftp: connect :${why}`];
  if (unknownHost) return [`ftp: Can't lookup \`${target}:ftp': Temporary failure in name resolution`];
  return [`ftp: Can't connect to \`${target}:${port}': ${why}`, `ftp: Can't connect to \`${target}:ftp'`];
}

/** The line before a data connection: tnftp asks for passive mode (EPSV), Windows offers a port (PORT). */
export function dataLine(f: FtpFlavour, passive: boolean, port: number): string {
  return f === 'tnftp' && passive ? `229 Entering Extended Passive Mode (|||${port}|)` : '200 PORT command successful. Consider using PASV.';
}

// shortcut: transfers take no time here, so the rates are made up from the size (Windows divides by its 0.00s as 1 ms).
const TNFTP_SECONDS = 0.002;

/** The summary after a transfer. */
export function transferred(f: FtpFlavour, bytes: number, sent: boolean): string {
  const how = sent ? 'sent' : 'received';
  if (f === 'windows') return `ftp: ${bytes} bytes ${how} in 0.00Seconds ${bytes.toFixed(2)}Kbytes/sec.`;
  return `${bytes} bytes ${how} in 00:00 (${(bytes / 1024 / TNFTP_SECONDS).toFixed(2)} KiB/s)`;
}

/** A shell-style pattern (*, ?) as a test on names. */
export function globTest(pattern: string): (name: string) => boolean {
  const re = new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`);
  return (name) => re.test(name);
}
