/**
 * vsftpd's /etc/vsftpd.conf (Ubuntu's package default, shortened) and /etc/ftpusers, what Netfix reads of them, and
 * why vsftpd 3.0.5 exits as it starts («500 OOPS: …»). Netfix's vsftpd is built without SSL: ssl_enable=YES stops it,
 * as a vsftpd compiled without OpenSSL does (FTPS is left to whoever adds real TLS).
 */

export const VSFTPD_CONF = '/etc/vsftpd.conf';
export const FTPUSERS = '/etc/ftpusers';
/** The anonymous user's root (the ftp account's home on Ubuntu). */
export const ANON_ROOT = '/srv/ftp';

export const DEFAULT_VSFTPD_CONF = `# Example config file /etc/vsftpd.conf
#
# The default compiled in settings are fairly paranoid. This sample file
# loosens things up a bit, to make the ftp daemon more usable.
# Please see vsftpd.conf.5 for all compiled in defaults.
#
# READ THIS: This example file is NOT an exhaustive list of vsftpd options.
#
# Run standalone?  vsftpd can run either from an inetd or as a standalone
# daemon started from an initscript.
listen=NO
#
# This directive enables listening on IPv6 sockets. By default, listening
# on the IPv6 "any" address (::) will accept connections from both IPv6
# and IPv4 clients.
listen_ipv6=YES
#
# Allow anonymous FTP? (Disabled by default).
anonymous_enable=NO
#
# Uncomment this to allow local users to log in.
local_enable=YES
#
# Uncomment this to enable any form of FTP write command.
#write_enable=YES
#
# Default umask for local users is 077. You may wish to change this to 022,
# if your users expect that (022 is used by most other ftpd's)
#local_umask=022
#
# Uncomment this to allow the anonymous FTP user to upload files. This only
# has an effect if the above global write enable is activated.
#anon_upload_enable=YES
#
# Uncomment this if you want the anonymous FTP user to be able to create
# new directories.
#anon_mkdir_write_enable=YES
#
# Activate directory messages - messages given to remote users when they
# go into a certain directory.
dirmessage_enable=YES
#
# If enabled, vsftpd will display directory listings with the time
# in  your  local  time  zone.
use_localtime=YES
#
# Activate logging of uploads/downloads.
xferlog_enable=YES
#
# Make sure PORT transfer connections originate from port 20 (ftp-data).
connect_from_port_20=YES
#
# You may override where the log file goes if you like.
#xferlog_file=/var/log/vsftpd.log
#
# You may fully customise the login banner string:
#ftpd_banner=Welcome to blah FTP service.
#
# You may restrict local users to their home directories.
#chroot_local_user=YES
#
# This option should be the name of a directory which is empty.
secure_chroot_dir=/var/run/vsftpd/empty
#
# This string is the name of the PAM service vsftpd will use.
pam_service_name=vsftpd
#
# This option specifies the location of the RSA certificate to use for SSL
# encrypted connections.
rsa_cert_file=/etc/ssl/certs/ssl-cert-snakeoil.pem
rsa_private_key_file=/etc/ssl/private/ssl-cert-snakeoil.key
ssl_enable=NO
`;

export const DEFAULT_FTPUSERS = `# /etc/ftpusers: list of users disallowed FTP access. See ftpusers(5).

root
daemon
bin
sys
sync
games
man
lp
mail
news
uucp
nobody
`;

/** What the server does with the file's settings (the rest are accepted and have no effect here). */
export interface VsftpdConf {
  readonly anonymous: boolean;
  readonly local: boolean;
  readonly write: boolean;
  readonly anonUpload: boolean;
  readonly anonMkdir: boolean;
  readonly anonOther: boolean;
  readonly chroot: boolean;
  readonly writableChroot: boolean;
  readonly anonRoot: string;
  readonly banner: string;
  readonly ssl: boolean;
  readonly listen: boolean;
  readonly listenIpv6: boolean;
  /** Names vsftpd does not know: it will not start. */
  readonly unknown: readonly string[];
  /** A boolean option whose value is not YES/NO/TRUE/FALSE/1/0. */
  readonly badBool: string | null;
  /** 0.128.0: every boolean option (with vsftpd's defaults) and every value set, by name. */
  readonly bools: Readonly<Record<string, boolean>>;
  readonly values: Readonly<Record<string, string>>;
}

const BOOLS: Readonly<Record<string, boolean>> = {
  anonymous_enable: false, local_enable: false, write_enable: false, anon_upload_enable: false, anon_mkdir_write_enable: false,
  anon_other_write_enable: false, chroot_local_user: false, allow_writeable_chroot: false, ssl_enable: false, listen: false, listen_ipv6: false,
  dirmessage_enable: false, use_localtime: false, xferlog_enable: false, connect_from_port_20: false, xferlog_std_format: false,
  userlist_enable: false, userlist_deny: true, tcp_wrappers: false, pasv_enable: true, port_enable: true, hide_ids: false, ls_recurse_enable: false,
  no_anon_password: false, anon_world_readable_only: true, force_dot_files: false, chown_uploads: false, guest_enable: false,
  ascii_upload_enable: false, ascii_download_enable: false, async_abor_enable: false, deny_email_enable: false, chroot_list_enable: false,
  seccomp_sandbox: true, require_ssl_reuse: true, allow_anon_ssl: false, force_local_logins_ssl: true, force_local_data_ssl: true,
  ssl_tlsv1: true, ssl_sslv2: false, ssl_sslv3: false, utf8_filesystem: false, run_as_launching_user: false, virtual_use_local_privs: false,
};

const VALUES: ReadonlySet<string> = new Set([
  'secure_chroot_dir', 'pam_service_name', 'rsa_cert_file', 'rsa_private_key_file', 'local_umask', 'anon_umask', 'file_open_mode', 'xferlog_file',
  'vsftpd_log_file', 'ftpd_banner', 'banner_file', 'anon_root', 'local_root', 'listen_port', 'listen_address', 'ftp_username', 'nopriv_user',
  'pasv_min_port', 'pasv_max_port', 'pasv_address', 'idle_session_timeout', 'data_connection_timeout', 'max_clients', 'max_per_ip', 'userlist_file',
  'chroot_list_file', 'user_config_dir', 'guest_username', 'ssl_ciphers', 'local_max_rate', 'anon_max_rate', 'message_file', 'ftp_data_port', 'user_sub_token',
]);

const TRUE = /^(yes|true|1)$/i;
const FALSE = /^(no|false|0)$/i;

/** The file as vsftpd reads it: name=value lines, # comments, the last value wins. */
export function parseVsftpd(text: string): VsftpdConf {
  const b: Record<string, boolean> = { ...BOOLS };
  const v: Record<string, string> = {};
  const unknown: string[] = [];
  let badBool: string | null = null;
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const at = line.indexOf('=');
    const name = (at < 0 ? line : line.slice(0, at)).trim();
    const value = at < 0 ? '' : line.slice(at + 1).trim();
    if (name in BOOLS) {
      if (TRUE.test(value)) b[name] = true;
      else if (FALSE.test(value)) b[name] = false;
      else badBool ??= name;
    } else if (VALUES.has(name)) v[name] = value;
    else unknown.push(name);
  }
  return {
    anonymous: b['anonymous_enable'] === true, local: b['local_enable'] === true, write: b['write_enable'] === true, anonUpload: b['anon_upload_enable'] === true,
    anonMkdir: b['anon_mkdir_write_enable'] === true, anonOther: b['anon_other_write_enable'] === true, chroot: b['chroot_local_user'] === true,
    writableChroot: b['allow_writeable_chroot'] === true, anonRoot: v['anon_root'] || ANON_ROOT, banner: v['ftpd_banner'] || '(vsFTPd 3.0.5)',
    ssl: b['ssl_enable'] === true, listen: b['listen'] === true, listenIpv6: b['listen_ipv6'] === true, unknown, badBool, bools: b, values: v,
  };
}

/** Why vsftpd will not start with this file; `ssl`: a registered security mechanism decides about ssl_enable (0.128.0). */
export function vsftpdStartError(text: string | null, ssl?: (conf: string) => string | null): string | null {
  if (text === null) return '500 OOPS: cannot open config file:/etc/vsftpd.conf';
  const c = parseVsftpd(text);
  if (c.unknown[0] !== undefined) return `500 OOPS: unrecognised variable in config file: ${c.unknown[0]}`;
  if (c.badBool !== null) return `500 OOPS: bad bool value in config file for: ${c.badBool}`;
  if (c.listen && c.listenIpv6) return '500 OOPS: run two copies of vsftpd for IPv4 and IPv6';
  if (c.ssl) return ssl ? ssl(text) : '500 OOPS: SSL: ssl_enable is set but SSL support not compiled in';
  return null;
}

/** /etc/ftpusers: the names it lists may not log in. */
export function ftpDenied(text: string | null, user: string): boolean {
  return (text ?? '').split('\n').some((l) => l.trim() === user);
}

/**
 * 0.129.0: where vsftpd writes its log: vsftpd_log_file (/var/log/vsftpd.log) with xferlog_enable, as Ubuntu's
 * configuration has it. shortcut: xferlog_std_format=YES (wu-ftpd's xferlog) writes nothing here.
 */
export function vsftpdLogFile(conf: VsftpdConf): string | null {
  if (!conf.bools['xferlog_enable'] || conf.bools['xferlog_std_format']) return null;
  const file = conf.values['vsftpd_log_file'] || '/var/log/vsftpd.log';
  return file.startsWith('/') ? file : null;
}
