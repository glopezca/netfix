/** mount: what is mounted. It mounts nothing: the simulated machine has one disk. */
import type { Ctx } from '../types.ts';
import { gnuOpts } from './common.ts';

/** Device, folder, type and options: an Ubuntu's, with the disk of /etc/fstab and df. */
export const MOUNTS: readonly (readonly [string, string, string, string])[] = [
  ['sysfs', '/sys', 'sysfs', 'rw,nosuid,nodev,noexec,relatime'],
  ['proc', '/proc', 'proc', 'rw,nosuid,nodev,noexec,relatime'],
  ['udev', '/dev', 'devtmpfs', 'rw,nosuid,relatime,size=1971456k,nr_inodes=492864,mode=755,inode64'],
  ['devpts', '/dev/pts', 'devpts', 'rw,nosuid,noexec,relatime,gid=5,mode=600,ptmxmode=000'],
  ['tmpfs', '/run', 'tmpfs', 'rw,nosuid,nodev,noexec,relatime,size=401484k,mode=755,inode64'],
  ['/dev/sda1', '/', 'ext4', 'rw,relatime,errors=remount-ro'],
  ['tmpfs', '/dev/shm', 'tmpfs', 'rw,nosuid,nodev,inode64'],
  ['tmpfs', '/run/lock', 'tmpfs', 'rw,nosuid,nodev,noexec,relatime,size=5120k,inode64'],
  ['cgroup2', '/sys/fs/cgroup', 'cgroup2', 'rw,nosuid,nodev,noexec,relatime,nsdelegate,memory_recursiveprot'],
];
const HELP = `
Usage:
 mount [-lhV]
 mount -t <type>

Mount a filesystem.

Options:
 -l, --show-labels       show also filesystem labels
 -t, --types <list>      limit the set of filesystem types
 -h, --help              display this help
 -V, --version           display version
`;

export function mount(ctx: Ctx): number {
  const p = gnuOpts(ctx.argv.slice(1), { flags: 'lhVvarw', withArg: 'toLU', long: { 'show-labels': 'l', help: 'h', version: 'V', verbose: 'v', all: 'a', 'read-only': 'r', 'types=': 't', 'options=': 'o' } });
  if (p.error) { ctx.err(`mount: ${p.error}\nTry 'mount --help' for more information.\n`); return 1; }
  if (p.opts.has('h')) { ctx.out(HELP); return 0; }
  if (p.opts.has('V')) { ctx.out('mount from util-linux 2.41 (libmount 2.41.0: selinux, smack, btrfs, verity, namespaces, idmapping, fd-based-mount, statmount, assert, debug)\n'); return 0; }
  const [device, folder] = p.operands;
  if (device === undefined && !p.opts.has('a')) {
    const types = p.multi.get('t')?.at(-1)?.split(',');
    // the shares this user opened, as gvfs shows them
    const gvfs = `/run/user/${ctx.cred.uid}/gvfs`;
    const mounts = ctx.sh.env.fs.tryLookup(gvfs, ctx.cred) ? [...MOUNTS, ['gvfsd-fuse', gvfs, 'fuse.gvfsd-fuse', `rw,nosuid,nodev,relatime,user_id=${ctx.cred.uid},group_id=${ctx.cred.gid}`] as const] : MOUNTS;
    for (const [dev, on, type, options] of mounts) if (!types || types.includes(type)) ctx.out(`${dev} on ${on} type ${type} (${options})\n`);
    return 0;
  }
  if (p.opts.has('a') && ctx.cred.uid === 0) return 0; // all of /etc/fstab is mounted
  const on = folder ?? device ?? '/';
  if (device !== undefined && folder === undefined && !MOUNTS.some(([d, f]) => d === device || f === device)) { ctx.err(`mount: ${on}: can't find in /etc/fstab.\n`); return 1; }
  const why = ctx.cred.uid !== 0 ? 'must be superuser to use mount'
    : !ctx.sh.env.fs.tryLookup(ctx.resolve(on), ctx.cred) ? 'mount point does not exist'
      : folder === undefined || MOUNTS.some(([d]) => d === device) ? `${device ?? ''} already mounted on ${MOUNTS.find(([d, f]) => d === device || f === device)?.[1] ?? '/'}` : `special device ${device ?? ''} does not exist`;
  ctx.err(`mount: ${on}: ${why}.\n       dmesg(1) may have more information after failed mount system call.\n`);
  return 32;
}
