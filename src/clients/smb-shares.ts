/**
 * The shares a device's terminal user has open (0.133.1), for any file browser (the PC's explorer, an embedding page's):
 * on GNU/Linux gvfs mounts under /run/user/UID/gvfs; on Windows the drives net use maps, each the folder /mnt/<letter>
 * of the disk (C: is /mnt/c), mounted again whenever the mappings change (net use in a terminal or a browser).
 */
import type { Host } from '../devices/host.ts';
import type { UserInfo } from '../bash/types.ts';
import { defaultLinuxUser, hostSystem, hostUsers } from '../shells/host-system.ts';
import { usersDir, windowsAccount } from '../shells/win-system.ts';
import { windowsConsoleUser } from '../shells/console-account.ts';
import { mapDriveSteps, mappedDrives, onDrivesChange, unmapDrive } from '../shells/win-smb.ts';
import { drive, type Steps } from '../net/live-wait.ts';
import type { SmbLogin } from './smb-client.ts';
import { driveDir, gvfsMount, gvfsMounts, smbDirMount, smbShareSteps, type MountFailure } from './smb-mount.ts';

/** Who a file browser works as: the terminal's user, and the folder it opens on (~, or C:\Users\NAME on Windows). */
export interface TerminalAccount { readonly user: UserInfo; readonly home: string }

export function terminalAccount(host: Host): TerminalAccount | null {
  const users = hostUsers(host);
  if (host.os !== 'windows') {
    const u = users.find((x) => x.name === defaultLinuxUser(host));
    return u ? { user: u, home: u.home } : null;
  }
  const name = windowsConsoleUser(host);
  const u = windowsAccount(users, name, defaultLinuxUser(host));
  return u ? { user: u, home: hostSystem(host).fs.tryLookup(usersDir(name))?.kind === 'dir' ? usersDir(name) : u.home } : null;
}

function syncDrives(host: Host): void {
  const fs = hostSystem(host).fs;
  const user = terminalAccount(host)?.user;
  if (!user) return;
  const maps = mappedDrives(host).filter((m) => m.local);
  const mnt = fs.tryLookup('/mnt')?.kind === 'dir' ? fs.readdir('/mnt') : [];
  for (const name of mnt) if (!maps.some((m) => driveDir(m.local) === `/mnt/${name}`)) fs.unmount(`/mnt/${name}`); // only remote trees go
  for (const m of maps) {
    try { fs.mountRemote(driveDir(m.local), smbDirMount({ host, ip: m.ip, login: m.login, share: m.share }, user)); } catch { /* a real folder there stays */ }
  }
}
onDrivesChange(syncDrives);

/** An open share: its folder on the disk, and its drive letter on Windows ('' on GNU/Linux). */
export interface OpenShare { readonly path: string; readonly server: string; readonly share: string; readonly drive: string }

export function openShares(host: Host): OpenShare[] {
  if (host.os === 'windows') return mappedDrives(host).filter((m) => m.local).map((m) => ({ path: driveDir(m.local), server: m.server, share: m.share, drive: m.local }));
  const uid = terminalAccount(host)?.user.uid;
  return uid === undefined ? [] : gvfsMounts(hostSystem(host).fs, uid).map((m) => ({ ...m, drive: '' }));
}

const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

/** Where //server/share is open already, or null. */
export function shareMountedAt(host: Host, server: string, share: string): string | null {
  return openShares(host).find((m) => same(m.server, server) && same(m.share, share))?.path ?? null;
}

/** Unmount (GNU/Linux) or disconnect the drive (Windows) of an open share's folder. */
export function closeShare(host: Host, path: string): void {
  const open = openShares(host).find((m) => m.path === path);
  if (!open) return;
  if (open.drive) unmapDrive(host, open.drive);
  else hostSystem(host).fs.unmount(path);
}

export type ShareResult = { readonly path: string } | { readonly fail: MountFailure };

/** Opens //server/share with that login: gvfs on GNU/Linux, drive `letter` on Windows. */
export function* connectShareSteps(host: Host, server: string, share: string, login: SmbLogin, letter = ''): Steps<ShareResult> {
  if (host.os === 'windows') {
    const s = yield* mapDriveSteps(host, letter, server, share, login);
    return s === 'NT_STATUS_OK' ? { path: driveDir(letter) } : { fail: s };
  }
  const acct = terminalAccount(host);
  const ref = yield* smbShareSteps(host, server, share, login);
  if (typeof ref === 'string') return { fail: ref };
  if (!acct) return { fail: 'NT_STATUS_ACCESS_DENIED' };
  return { path: gvfsMount(hostSystem(host).fs, acct.user, server, share, ref) };
}

/** connectShareSteps for a page: waited for live when the server is outside it. */
export function connectShare(host: Host, server: string, share: string, login: SmbLogin, letter = ''): Promise<ShareResult> {
  return drive(host.hooks, connectShareSteps(host, server, share, login, letter));
}
