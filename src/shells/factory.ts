/** Creates the right shell for a host and operating system. */
import type { Host, HostOs } from '../devices/host.ts';
import type { ShellSession } from './base.ts';
import { LinuxShell } from './linux.ts';
import { WindowsShell } from './windows.ts';
import { linuxConsoleUser, windowsConsoleUser } from './console-account.ts';

export function defaultUser(host: Host, os: HostOs): string {
  return os === 'windows' ? windowsConsoleUser(host) : linuxConsoleUser(host);
}

export function createShell(host: Host, os: HostOs, user = defaultUser(host, os), remote = false): ShellSession {
  return os === 'windows' ? new WindowsShell(host, user, remote) : new LinuxShell(host, user, remote);
}
