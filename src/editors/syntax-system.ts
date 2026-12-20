/**
 * The syntax of the configuration files and logs Netfix's services read and write, as vim's syntax files paint them,
 * and the filetype of a system path (vim's filetype.vim). Split from vim-syntax.ts in 0.124.0, which adds apt's
 * sources, fstab, passwd/group/shadow, hosts, resolv.conf, nsswitch.conf, services, ssh_config, smb.conf, systemd
 * units, ifupdown's interfaces, /etc/default and init scripts, and Apache's access and error logs.
 */
import { BOOL, HASH, IPV6, NUMBER, SLASHES, STRING, re, words } from './syntax-rules.ts';
import type { Filetype, Syntax, SyntaxRule } from './syntax-rules.ts';

type Rule = SyntaxRule;

const NAMED_WORDS = 'options zone type file directory forwarders forward allow-query allow-recursion allow-transfer '
  + 'allow-update recursion listen-on listen-on-v6 acl view key masters primaries also-notify notify include logging '
  + 'channel category severity response-policy dnssec-validation querylog auth-nxdomain controls server '
  + 'master slave primary secondary hint only first max-cache-ttl max-ncache-ttl version minimal-responses';

/** Keywords and builtins that vim's sh.vim highlights as Statement (longest first, as words() does). */
const SH_WORDS = 'function continue readonly declare export select return source printf break local while until shift unset elif else then done case esac exit echo read test for set if fi do in cd'.split(' ');

const IPV4: Rule = { re: re('\\d{1,3}(?:\\.\\d{1,3}){3}(?:/\\d+)?(?![\\w.])'), group: 'Constant' };
const URI: Rule = { re: re('[a-z+]+://\\S+'), group: 'Constant' };
const COMPONENTS: Rule = { re: words('main restricted universe multiverse contrib non-free non-free-firmware'), group: 'Type' };
const SECTION: Rule = { re: re('\\[[^\\]]*\\]'), group: 'Statement', bol: true };
const MACRO: Rule = { re: re('%[a-zA-Z%]'), group: 'Special' };
const COLON_FILE: Syntax = {
  rules: [{ re: re('[^:\\s]+(?=:)'), group: 'Identifier', bol: true }, { re: re(':'), group: 'Special' }, { re: re('/[^:\\s]*'), group: 'Constant' }, { re: re('\\d+(?=:|$)'), group: 'Number' }],
};

export const SYSTEM_SYNTAX: Readonly<Record<string, Syntax>> = {
  sshdconfig: { rules: [HASH, { re: re('[A-Za-z]\\w*'), group: 'Statement', bol: true }, BOOL('prohibit-password without-password forced-commands-only any none'), NUMBER] },
  json: {
    block: true,
    rules: [SLASHES, HASH, { re: re('"(?:[^"\\\\]|\\\\.)*"(?=\\s*:)'), group: 'Statement' }, STRING, { re: words('true false null'), group: 'Constant' },
      { re: re('-?\\d+(?:\\.\\d+)?(?:[eE][+-]?\\d+)?(?![\\w.])'), group: 'Number' }],
  },
  named: { block: true, rules: [SLASHES, HASH, STRING, { re: words(NAMED_WORDS), group: 'Statement' }, BOOL('none any localhost localnets auto'), NUMBER] },
  bindzone: {
    rules: [{ re: re(';.*'), group: 'Comment' }, { re: re('\\$(?:TTL|ORIGIN|INCLUDE|GENERATE)(?![\\w])'), group: 'PreProc' },
      { re: words('IN CH HS'), group: 'Statement' }, { re: words('SOA NS A AAAA MX CNAME TXT PTR SRV CAA DNAME SPF NAPTR DS DNSKEY'), group: 'Type' },
      // (?=(…))\\1 is an atomic group: no backtracking over the labels of a long name.
      { re: re('(?=((?:[\\w-]+\\.)+))\\1(?![\\w-])'), group: 'Identifier' }, { re: re('@'), group: 'Special' }, STRING, NUMBER],
  },
  apache: {
    rules: [HASH, { re: re('</?[A-Za-z]+'), group: 'Type' }, { re: re('>'), group: 'Type' }, { re: re('[A-Za-z]\\w*'), group: 'Identifier', bol: true },
      { re: re('\\$\\{\\w+\\}'), group: 'Special' }, STRING, BOOL('all none granted denied')],
  },
  pfmain: { rules: [HASH, { re: re('\\w+(?=\\s*=)'), group: 'Statement', bol: true }, { re: re('\\$(?:\\{\\w+\\}|\\w+)'), group: 'Identifier' }, BOOL()] },
  dovecot: {
    rules: [HASH, { re: re('(?=([a-z_]+))\\1(?=[^={]*\\{)'), group: 'Type', bol: true }, { re: re('[\\w-]+(?=\\s*=)'), group: 'Statement', bol: true },
      STRING, BOOL(), NUMBER],
  },
  sysctl: { rules: [HASH, { re: re(';.*'), group: 'Comment' }, { re: re('[\\w./-]+(?=\\s*=)'), group: 'Identifier', bol: true }, NUMBER] },
  nftables: {
    rules: [HASH, STRING, { re: words('inet ip ip6 arp bridge netdev'), group: 'Type' },
      { re: words('table chain type hook priority policy accept drop reject counter log prefix ct state established related '
        + 'invalid new iifname oifname iif oif saddr daddr tcp udp icmp icmpv6 dport sport flush ruleset define masquerade snat dnat '
        + 'to jump goto return comment filter nat route input output forward prerouting postrouting limit rate set map elements '
        + 'meta l4proto th echo-request echo-reply'), group: 'Statement' },
      { re: re('\\$\\w+'), group: 'Identifier' }, { re: re('@\\w+'), group: 'Special' }, NUMBER],
  },
  dosini: { rules: [HASH, { re: re(';.*'), group: 'Comment' }, { re: re('\\[[^\\]]*\\]'), group: 'Special', bol: true }, { re: re('[\\w.-]+(?=\\s*=)'), group: 'Identifier', bol: true }, NUMBER] },
  // vim's syntax/messages.vim (syslog, journalctl): date, time, host, program and PID; a line with an error word is
  // ErrorMsg from its text on. The time and the program also match the web GUI's «HH:MM:SS unit: text».
  messages: {
    rules: [
      { re: re(String.raw`[A-Z][a-z]{2} [ \d]\d(?= \d\d:)`), group: 'Constant', bol: true },
      { re: re(String.raw`(?<=^(?:[A-Z][a-z]{2} [ \d]\d )?)\d\d:\d\d:\d\d(?:\.\d+)?`), group: 'Type' },
      { re: re(String.raw`(?<=^[A-Z][a-z]{2} [ \d]\d \d\d:\d\d:\d\d(?:\.\d+)? )[\w.-]+(?= [\w./@-]+(?:\[\d+\])?: )`), group: 'Identifier' },
      { re: re(String.raw`(?<=^(?:[A-Z][a-z]{2} [ \d]\d )?\d\d:\d\d:\d\d(?:\.\d+)? (?:[\w.-]+ )?)[\w./@-]+(?=(?:\[\d+\])?: )`), group: 'Statement' },
      { re: re(String.raw`\[\d+\](?=: )`), group: 'Constant' },
      { re: re(String.raw`(?<=: )(?=.*\b(?:fatal|errors?|failed|failure)\b).*`, 'i'), group: 'Error' },
      { re: re(String.raw`\d{1,3}(?:\.\d{1,3}){3}(?![\w.])`), group: 'Constant' },
    ],
  },
  // vim's syntax/sh.vim: $var and ${…} (shDeref → PreProc) before #, so `$#` is not a comment; keywords and builtins
  // (Conditional, Repeat, shStatement → Statement), test operators like -d, quotes (String) and numbers.
  sh: {
    rules: [
      { re: re(String.raw`\$(?:\{[^}]*\}|[A-Za-z_]\w*|[0-9#@*?$!-])`), group: 'PreProc' },
      // A comment starts only at the beginning of a word (foo#bar is one word).
      { re: re(String.raw`(?<![^\s;&|()])#.*`), group: 'Comment' },
      { re: re(String.raw`'[^']*'?`), group: 'String' }, STRING,
      // Keywords and builtins as whole words, not inside paths or hyphenated words (/usr/bin/test, my-test).
      { re: re(String.raw`(?<![\w./-])(?:${SH_WORDS.join('|')})(?![\w.-])`), group: 'Statement' },
      // Test operators of test, [ and [[ (shTestOpr), after a blank or a bracket: not the options of ls -la.
      { re: re(String.raw`(?<=[\s[(])-(?:eq|ne|lt|le|gt|ge|ef|nt|ot|[abcdefghknoprstuvwxzGLNOS])(?![\w-])`), group: 'Statement' }, NUMBER,
    ],
  },
  conf: { rules: [HASH, STRING, NUMBER] },

  // 0.124.0
  sshconfig: { rules: [HASH, { re: words('Host Match', 'i'), group: 'Type', bol: true }, { re: re('[A-Za-z]\\w*'), group: 'Statement', bol: true }, BOOL('ask accept-new any none'), NUMBER] },
  debsources: { rules: [HASH, { re: words('deb deb-src'), group: 'Statement', bol: true }, { re: re('\\[[^\\]]*\\]'), group: 'Special' }, URI, COMPONENTS] },
  deb822sources: { rules: [HASH, { re: re('[A-Za-z][\\w-]*(?=:)'), group: 'Statement', bol: true }, URI, { re: words('deb deb-src'), group: 'Type' }, COMPONENTS, BOOL()] },
  fstab: {
    rules: [HASH, { re: re('(?:UUID|LABEL|PARTUUID|PARTLABEL)=\\S+|/dev/\\S+'), group: 'Constant' },
      { re: words('ext2 ext3 ext4 xfs btrfs vfat ntfs exfat swap tmpfs proc sysfs devpts nfs nfs4 cifs iso9660 none'), group: 'Type' },
      { re: re('(?:defaults|rw|ro|noatime|relatime|nofail|noauto|auto|user|nouser|exec|noexec|suid|nosuid|dev|nodev|sync|async|sw|_netdev|(?:errors|uid|gid|umask|mode|size|x-systemd\\.[\\w.-]+)=[^,\\s]*)(?=[,\\s]|$)'), group: 'Statement' }, NUMBER],
  },
  // passwd, shadow, group, gshadow: the account Identifier, the colons, uids and gids, and the home and shell.
  passwd: COLON_FILE,
  group: COLON_FILE,
  hosts: { rules: [HASH, IPV4, IPV6] },
  resolv: { rules: [HASH, { re: re(';.*'), group: 'Comment' }, { re: words('nameserver search domain options sortlist'), group: 'Statement', bol: true }, IPV4, IPV6] },
  nsswitch: {
    rules: [HASH, { re: re('[a-z_]+(?=:)'), group: 'Statement', bol: true }, { re: re('\\[[^\\]]*\\]'), group: 'Special' },
      { re: words('files dns mdns4_minimal mdns4 mdns myhostname systemd compat nis db sss resolve winbind ldap'), group: 'Type' }],
  },
  services: { rules: [HASH, { re: re('[\\w.+-]+'), group: 'Identifier', bol: true }, { re: re('\\d+/(?:tcp|udp|sctp|ddp)'), group: 'Number' }] },
  // smb.conf and systemd's units: [section], key = value, %-macros.
  samba: { rules: [HASH, { re: re(';.*'), group: 'Comment' }, SECTION, { re: re('\\w[\\w .:-]*(?==)'), group: 'Identifier', bol: true }, MACRO, BOOL(), NUMBER] },
  systemd: { rules: [{ re: re('[#;].*'), group: 'Comment', bol: true }, SECTION, { re: re('\\w+(?==)'), group: 'Identifier', bol: true }, MACRO, BOOL(), NUMBER] },
  interfaces: {
    rules: [HASH, { re: words('auto allow-hotplug iface mapping source source-directory'), group: 'Statement', bol: true },
      { re: words('inet inet6 static dhcp loopback manual'), group: 'Type' },
      { re: words('address netmask gateway broadcast network dns-nameservers dns-search mtu hwaddress up down pre-up post-up pre-down post-down bridge_ports bridge_stp'), group: 'Identifier', bol: true },
      IPV6, NUMBER],
  },
  // Apache's error log ([date] [module:level] [pid N] [client IP:port] AHnnnnn: …) and access log (IP - - [date] "GET …" 200 512 …).
  httplog: {
    rules: [
      { re: re('\\[[a-z_]+:(?:error|crit|alert|emerg)\\]'), group: 'Error' },
      { re: re('\\[[a-z_]+:\\w+\\]'), group: 'Statement' },
      { re: re('\\[(?:pid|client|remote) [^\\]]*\\]'), group: 'Identifier' },
      { re: re('\\[[^\\]]*\\d\\d:\\d\\d:\\d\\d[^\\]]*\\]'), group: 'Type' },
      { re: re('AH\\d{5}'), group: 'Special' },
      { re: re('"(?:[^"\\\\]|\\\\.)*"'), group: 'String' },
      { re: re('(?<=" )[45]\\d\\d(?= )'), group: 'Error' },
      { re: re('(?<=" )[123]\\d\\d(?= )'), group: 'Number' },
      IPV4,
    ],
  },
};

/** Files at a fixed path. */
const AT_PATH: Readonly<Record<string, Filetype>> = {
  '/etc/fstab': 'fstab', '/etc/passwd': 'passwd', '/etc/shadow': 'passwd', '/etc/group': 'group', '/etc/gshadow': 'group',
  '/etc/hosts': 'hosts', '/etc/resolv.conf': 'resolv', '/etc/nsswitch.conf': 'nsswitch', '/etc/services': 'services',
  '/etc/samba/smb.conf': 'samba', '/etc/network/interfaces': 'interfaces', '/etc/os-release': 'sh', '/etc/profile': 'sh',
  '/etc/avahi/avahi-daemon.conf': 'dosini', '/etc/apt/sources.list': 'debsources',
};
const SH_NAMES = new Set(['.bashrc', '.bash_profile', '.bash_logout', '.bash_aliases', '.profile', 'bash.bashrc']);

/** vim's filetype for a system file (from its path, as filetype.vim does), or null. */
export function systemFiletype(path: string): Filetype | null {
  const name = path.slice(path.lastIndexOf('/') + 1);
  if (Object.hasOwn(AT_PATH, path)) return AT_PATH[path] ?? null;
  if (path.startsWith('/etc/ssh/sshd_config')) return 'sshdconfig';
  if (path.startsWith('/etc/ssh/ssh_config') || path.endsWith('/.ssh/config')) return 'sshconfig';
  if (path.startsWith('/etc/kea/') || name.endsWith('.json')) return 'json';
  if (path.startsWith('/etc/bind/')) return name.startsWith('named.conf') ? 'named' : 'bindzone';
  if (path.startsWith('/etc/apache2/')) return 'apache';
  if (name === 'main.cf') return 'pfmain';
  if (path.startsWith('/etc/dovecot/')) return 'dovecot';
  if (name === 'sysctl.conf' || path.startsWith('/etc/sysctl.d/')) return 'sysctl';
  if (name === 'nftables.conf' || name.endsWith('.nft')) return 'nftables';
  if (path.startsWith('/etc/wireguard/') || name.endsWith('.ini')) return 'dosini';
  if (path.startsWith('/etc/apt/sources.list.d/')) return name.endsWith('.sources') ? 'deb822sources' : 'debsources';
  if (path.startsWith('/etc/network/interfaces.d/')) return 'interfaces';
  if (path.startsWith('/etc/systemd/') || /\.(?:service|socket|timer|target|mount|path|network|netdev|link)$/.test(name)) return 'systemd';
  if (path.startsWith('/var/log/apache2/')) return 'httplog';
  if (path.startsWith('/var/log/')) return 'messages';
  if (path.startsWith('/etc/default/') || path.startsWith('/etc/init.d/') || /\.(?:sh|bash)$/.test(name) || SH_NAMES.has(name)) return 'sh';
  return null;
}
