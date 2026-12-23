/**
 * Servicios → FTP (0.129.0): what root does to vsftpd from a terminal, for the panel. Each change is a line of
 * /etc/vsftpd.conf (Ubuntu's commented line uncommented, or a new one at the end), then `systemctl restart vsftpd`,
 * whose start check decides (a bad value leaves the unit failed, its reason in the journal and here).
 */
import type { Host } from '../devices/host.ts';
import { hostSystem } from './host-system.ts';
import { findPkgUnit, pkgUnitState, setPkgUnitState } from '../net/pkg-units.ts';
import { startPkgUnit, stopPkgUnit } from './pkg-service.ts';
import { VSFTPD_CONF, parseVsftpd } from '../services/vsftpd-conf.ts';
import type { VsftpdConf } from '../services/vsftpd-conf.ts';

/** The switches the panel offers, in its order. */
export const FTP_SWITCHES = [
  'local_enable', 'write_enable', 'anonymous_enable', 'anon_upload_enable', 'anon_mkdir_write_enable', 'chroot_local_user',
  'allow_writeable_chroot', 'pasv_enable', 'port_enable', 'ssl_enable',
] as const;
/** Its text fields: '' removes the directive (back to vsftpd's default). */
export const FTP_FIELDS = ['ftpd_banner', 'pasv_min_port', 'pasv_max_port'] as const;
export type FtpField = (typeof FTP_FIELDS)[number];
export type FtpError = 'ftp.badPort' | 'ftp.badBanner';

const MAX_BANNER = 200;

export interface FtpView {
  readonly running: boolean;
  readonly conf: VsftpdConf;
  /** Why the last start failed (vsftpd's OOPS), or null. */
  readonly error: string | null;
}

const confText = (host: Host): string => {
  const fs = hostSystem(host).fs;
  return fs.tryLookup(VSFTPD_CONF)?.kind === 'file' ? fs.readFile(VSFTPD_CONF) : '';
};

export function ftpView(host: Host): FtpView {
  const u = findPkgUnit(host, 'vsftpd');
  const running = u !== undefined && pkgUnitState(host, u).active;
  const error = !running && u?.startError ? u.startError(host) : null;
  return { running, conf: parseVsftpd(confText(host)), error };
}

/** One directive set in the text: its active line replaced, else Ubuntu's commented one, else a new line; '' removes it. */
export function setDirective(text: string, key: string, value: string): string {
  const isActive = (l: string): boolean => new RegExp(`^\\s*${key}=`).test(l);
  const first = text.split('\n').findIndex(isActive);
  // vsftpd keeps the last value: every other active line of the key goes, so the panel's value is the one read.
  const lines = text.split('\n').filter((l, n) => !isActive(l) || (value !== '' && n === first));
  if (value === '') return lines.join('\n');
  const active = lines.findIndex(isActive);
  const commented = lines.findIndex((l) => new RegExp(`^\\s*#\\s*${key}=`).test(l));
  const line = `${key}=${value}`;
  const at = active >= 0 ? active : commented;
  if (at >= 0) return lines.map((l, n) => (n === at ? line : l)).join('\n');
  return `${text.replace(/\n*$/, '\n')}${line}\n`;
}

function checkField(key: FtpField, value: string): FtpError | null {
  if (key === 'ftpd_banner') return /[\x00-\x1f\x7f]/.test(value) || value.length > MAX_BANNER ? 'ftp.badBanner' : null;
  return value === '' || (/^\d{1,5}$/.test(value) && Number(value) >= 1024 && Number(value) <= 65535) ? null : 'ftp.badPort';
}

/** Writes the changes to /etc/vsftpd.conf and restarts vsftpd; the first invalid field stops it all. */
export function applyVsftpd(host: Host, switches: Readonly<Partial<Record<string, boolean>>>, fields: Readonly<Partial<Record<FtpField, string>>>): FtpError | null {
  for (const [key, value] of Object.entries(fields) as [FtpField, string][]) {
    const err = checkField(key, value.trim());
    if (err) return err;
  }
  let text = confText(host);
  for (const key of FTP_SWITCHES) {
    const on = switches[key];
    if (on !== undefined) text = setDirective(text, key, on ? 'YES' : 'NO');
  }
  for (const key of FTP_FIELDS) {
    const value = fields[key];
    if (value !== undefined) text = setDirective(text, key, value.trim());
  }
  hostSystem(host).fs.writeFile(VSFTPD_CONF, text, undefined, false, 0o644);
  setFtpRunning(host, false);
  setFtpRunning(host, true);
  return null;
}

/** systemctl enable --now / disable --now vsftpd. */
export function setFtpRunning(host: Host, on: boolean): void {
  const u = findPkgUnit(host, 'vsftpd');
  if (!u) return;
  setPkgUnitState(host, u, { enabled: on });
  if (on) startPkgUnit(host, u);
  else stopPkgUnit(host, u);
  host.notifyChange();
}
