/**
 * What a package's maintainer scripts change besides the package itself: libnss-mdns (avahi-daemon brings it) puts
 * mdns4_minimal [NOTFOUND=return] into the «hosts:» line of /etc/nsswitch.conf on install and takes it out when the
 * last package that brings it goes, and libnss-resolve does the same with resolve [!UNAVAIL=return]; samba starts smbd and nmbd, and removing a package stops its units
 * (pkg-service.ts). The dependencies themselves are recorded by apt (apt-auto.ts).
 */
import { DOC_CONF, MANUAL_DIR } from '../services/apache/manual.ts';
import type { Vfs } from '../bash/vfs.ts';
import { FsError } from '../bash/vfs.ts';
import type { Host } from '../devices/host.ts';
import type { Server } from '../devices/server.ts';
import { hasPackage } from '../net/host-packages.ts';
import { DEFAULT_NSSWITCH, NSSWITCH, withMdns, withResolve } from './nsswitch.ts';
import { runsServices } from '../devices/kinds.ts';
import { ANY_HOST_FILES, shippedFiles } from './apt-defaults.ts';
import { pkgInstalled, pkgRemoved } from './pkg-service.ts';
import { notifyAppsChange } from '../net/device-apps.ts';
import { ANON_ROOT } from '../services/vsftpd-conf.ts';

/** Packages that add tabs to the Servicios of a GNU/Linux host (net/pkg-units.ts hostPanels). */
const WITH_PANELS: ReadonlySet<string> = new Set(['samba', 'vsftpd', 'nftables', 'avahi-daemon', 'winbind']);

function editNsswitch(fs: Vfs, edit: (text: string) => string): void {
  let text = DEFAULT_NSSWITCH;
  try { text = fs.readFile(NSSWITCH); } catch { /* a missing file is written again from Ubuntu's default */ }
  fs.writeFile(NSSWITCH, edit(text));
}

/** The package's configuration files on a PC, unless they are there already (dpkg keeps the conffiles you edited). */
function writeShipped(fs: Vfs, name: string): void {
  for (const [path, content] of shippedFiles(name)) {
    if (fs.exists(path)) continue;
    try {
      fs.mkdir(path.slice(0, path.lastIndexOf('/')), undefined, true, 0o755);
      fs.writeFile(path, content, undefined, false, 0o644);
    } catch (e) {
      // /etc/kea made a plain file by hand: the package is installed without that file (the tools still work).
      if (!(e instanceof FsError)) throw e;
    }
  }
}

/**
 * apache2-doc's postinst and prerm (apache2_invoke): a2enconf / a2disconf apache2-doc and a reload of a running Apache.
 * Removing it takes the manual away and keeps the conffile, as dpkg does.
 */
function apacheDoc(fs: Vfs, host: Host, on: boolean): void {
  const link = `/etc/apache2/conf-enabled/${DOC_CONF}.conf`;
  try {
    if (on && !fs.tryLookup(link)) fs.symlink(`../conf-available/${DOC_CONF}.conf`, link);
    if (!on) {
      if (fs.tryLookup(link)) fs.remove(link);
      if (fs.tryLookup(MANUAL_DIR)) fs.remove(MANUAL_DIR, undefined, true, true);
    }
  } catch (e) {
    if (!(e instanceof FsError)) throw e; // /etc/apache2 taken apart by hand: the package goes on without it
  }
  // a Server or GNU/Linux router (type import only: a value import of Server closes a cycle, apt-state.ts)
  const server = runsServices(host.kind) ? host as Server : undefined;
  if (server?.services.http.enabled) server.reloadWeb();
}

/** 0.121.0: what a package of an extension does as dpkg installs (on) or removes it, before its units start or stop. */
export type PackageScript = (fs: Vfs, host: Host, on: boolean) => void;
const scripts = new Map<string, PackageScript>();

/** Its maintainer scripts (postinst, prerm) for a package an extension defines; once per name. */
export function registerPackageScript(name: string, script: PackageScript): void {
  if (!scripts.has(name)) scripts.set(name, script);
}

function runScript(fs: Vfs, host: Host, name: string, on: boolean): void {
  try {
    scripts.get(name)?.(fs, host, on);
  } catch (e) {
    if (!(e instanceof FsError)) throw e; // a directory taken apart by hand: the package goes on without its files
  }
}

export function afterPackage(fs: Vfs, host: Host, name: string, on: boolean): void {
  // A Server or GNU/Linux router writes them from its Servicios settings (linux-files.ts); smb.conf has none.
  if (on && (!runsServices(host.kind) || ANY_HOST_FILES.has(name))) writeShipped(fs, name);
  if (name === 'apache2-doc') apacheDoc(fs, host, on);
  if (name === 'avahi-daemon' || name === 'libnss-mdns') {
    editNsswitch(fs, (text) => withMdns(text, hasPackage(host, 'libnss-mdns')));
  }
  if (name === 'libnss-resolve') editNsswitch(fs, (text) => withResolve(text, on));
  // vsftpd's postinst: the ftp account's home, the anonymous root (empty, root's: vsftpd will not serve a writable one).
  if (name === 'vsftpd' && on && !fs.exists(ANON_ROOT)) fs.mkdir(ANON_ROOT, undefined, true, 0o755);
  runScript(fs, host, name, on);
  if (on) pkgInstalled(host, name);
  else pkgRemoved(host, name);
  if (WITH_PANELS.has(name)) notifyAppsChange(host);
}
