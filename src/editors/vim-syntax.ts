/**
 * Syntax highlighting of configuration files as vim shows them: the filetype vim detects from the path and the
 * highlight groups of its syntax files (Comment, Constant, String, Number, Identifier, Statement, PreProc, Type,
 * Special, and ErrorMsg as Error). Pure: the interface paints the groups with vim's default colours. A small rule set
 * per filetype, not a port of vim's syntax engine: enough for the configuration files and logs the interface shows.
 */

export type SynGroup = 'Comment' | 'Constant' | 'String' | 'Number' | 'Identifier' | 'Statement' | 'PreProc' | 'Type' | 'Special' | 'Error';
type BuiltinFiletype = 'sshdconfig' | 'json' | 'named' | 'bindzone' | 'apache' | 'pfmain' | 'dovecot' | 'sysctl' | 'nftables' | 'dosini' | 'messages' | 'sh' | 'conf'
  | 'html' | 'javascript' | 'htmltag';
/** A filetype's name: one of Netfix's or one an extension registered (registerFiletype, 0.123.0). */
export type Filetype = string;

export interface SynSpan {
  readonly text: string;
  /** null: normal text. */
  readonly group: SynGroup | null;
}

/** A token: a sticky regular expression (it must match exactly where the scan is) and its highlight group. */
export interface SyntaxRule {
  readonly re: RegExp;
  readonly group: SynGroup;
  /** Only as the first word of the line. */
  readonly bol?: boolean;
}
type Rule = SyntaxRule;

/** 0.123.0: another filetype inside this one (JavaScript in <script>, a language's code between its tags). */
export interface SyntaxRegion {
  /** Sticky: what opens it, painted with `delimiter`. */
  readonly start: RegExp;
  /** The text that closes it (checked before the inner rules), painted with `delimiter`. */
  readonly end: string;
  readonly inner: Filetype;
  readonly delimiter: SynGroup;
}

export interface Syntax {
  readonly rules: readonly SyntaxRule[];
  /** Comments that may span lines: C's /* *\/ (true) or other delimiters (HTML's <!-- -->). */
  readonly block?: true | readonly [string, string];
  readonly regions?: readonly SyntaxRegion[];
}

/** A sticky regular expression (it must match exactly where the scan is). */
const re = (source: string, flags = ''): RegExp => new RegExp(source, `y${flags}`);
/** Whole words of a list (longest first, so «allow-query» wins over «allow»). */
const words = (list: string, flags = ''): RegExp => re(`(?:${list.split(/\s+/).sort((a, b) => b.length - a.length).map((w) => w.replace(/[.$]/g, '\\$&')).join('|')})(?![\\w.-])`, flags);
/** Like vim's 'synmaxcol': columns beyond this are not highlighted (a hostile one-line file stays fast). */
export const SYNMAXCOL = 1000;

const HASH: Rule = { re: re('#.*'), group: 'Comment' };
const SLASHES: Rule = { re: re('//.*'), group: 'Comment' };
const STRING: Rule = { re: re('"(?:[^"\\\\]|\\\\.)*"?'), group: 'String' };
/** Numbers, IPv4 addresses and prefixes (10, 8.8.8.8, 192.168.1.0/24). */
const NUMBER: Rule = { re: re('\\d+(?:\\.\\d+){0,3}(?:/\\d+)?(?![\\w.])'), group: 'Number' };
const BOOL = (extra = ''): Rule => ({ re: words(`yes no on off true false ${extra}`.trim(), 'i'), group: 'Constant' });

const NAMED_WORDS = 'options zone type file directory forwarders forward allow-query allow-recursion allow-transfer '
  + 'allow-update recursion listen-on listen-on-v6 acl view key masters primaries also-notify notify include logging '
  + 'channel category severity response-policy dnssec-validation querylog auth-nxdomain controls server '
  + 'master slave primary secondary hint only first max-cache-ttl max-ncache-ttl version minimal-responses';

/** Keywords and builtins that vim's sh.vim highlights as Statement (longest first, as words() does). */
const SH_WORDS = 'function continue readonly declare export select return source printf break local while until shift unset elif else then done case esac exit echo read test for set if fi do in cd'.split(' ');

const SYNTAX: Readonly<Record<BuiltinFiletype, Syntax>> = {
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
  // vim's syntax/html.vim: tag names Statement, attributes Type, values String, entities Special; a tag's inside is
  // its own region (attributes only there), <script> holds JavaScript.
  html: {
    block: ['<!--', '-->'],
    rules: [{ re: re('<!DOCTYPE[^>]*>', 'i'), group: 'PreProc' }, { re: re('&(?:#\\d+|#x[\\da-f]+|\\w+);', 'i'), group: 'Special' }],
    regions: [
      { start: re('<script\\b[^>]*>', 'i'), end: '</script>', inner: 'javascript', delimiter: 'Statement' },
      { start: re('</?[A-Za-z][\\w-]*'), end: '>', inner: 'htmltag', delimiter: 'Statement' },
    ],
  },
  htmltag: { rules: [{ re: re('[\\w:@.-]+'), group: 'Type' }, STRING, { re: re("'[^']*'?"), group: 'String' }, { re: re('/'), group: 'Statement' }] },
  // vim's syntax/javascript.vim: keywords Statement, declarations Identifier, literals Constant, strings and numbers.
  javascript: {
    block: true,
    rules: [SLASHES, STRING, { re: re("'(?:[^'\\\\]|\\\\.)*'?"), group: 'String' }, { re: re('`(?:[^`\\\\]|\\\\.)*`?'), group: 'String' },
      { re: words('if else for while do return break continue switch case default try catch finally throw new delete typeof instanceof in of import export from as async await yield this super'), group: 'Statement' },
      { re: words('var let const function class extends'), group: 'Identifier' },
      { re: words('true false null undefined NaN Infinity'), group: 'Constant' },
      { re: re('(?:0[xX][\\da-fA-F]+|\\d+(?:\\.\\d+)?(?:[eE][+-]?\\d+)?)(?![\\w.])'), group: 'Number' }],
  },
};

/** vim's filetype for a configuration file (from its path, as filetype.vim does). */
export function filetypeOf(path: string): Filetype {
  const name = path.slice(path.lastIndexOf('/') + 1);
  if (path.startsWith('/etc/ssh/sshd_config')) return 'sshdconfig';
  if (path.startsWith('/etc/kea/') || name.endsWith('.json')) return 'json';
  if (path.startsWith('/etc/bind/')) return name.startsWith('named.conf') ? 'named' : 'bindzone';
  if (path.startsWith('/etc/apache2/')) return 'apache';
  if (name === 'main.cf') return 'pfmain';
  if (path.startsWith('/etc/dovecot/')) return 'dovecot';
  if (name === 'sysctl.conf' || path.startsWith('/etc/sysctl.d/')) return 'sysctl';
  if (name === 'nftables.conf' || name.endsWith('.nft')) return 'nftables';
  if (path.startsWith('/etc/wireguard/') || name.endsWith('.ini')) return 'dosini';
  if (path.startsWith('/var/log/')) return 'messages';
  if (/\.html?$/.test(name)) return 'html';
  if (/\.[mc]?js$/.test(name)) return 'javascript';
  if (/\.(?:sh|bash)$/.test(name) || ['.bashrc', '.bash_profile', '.bash_logout', '.bash_aliases', '.profile', 'bash.bashrc'].includes(name) || path === '/etc/profile') return 'sh';
  return 'conf';
}

interface Registered {
  readonly syntax: Syntax;
  readonly matches: (path: string) => boolean;
}
const REGISTERED = new Map<string, Registered>();

/**
 * 0.123.0: an extension's filetype: its syntax (rules, block comments, regions of other filetypes, which may be
 * Netfix's: syntaxOf('html')) and the paths it is for. vim, batcat and `:set syntax=` use it like Netfix's own;
 * a registered filetype is tried before Netfix's. Rules must be sticky (flag y). Registering a name again does nothing.
 */
export function registerFiletype(name: string, syntax: Syntax, matches: (path: string) => boolean): void {
  if (name in SYNTAX || REGISTERED.has(name)) return;
  const rules = [...syntax.rules, ...(syntax.regions ?? []).map((r) => ({ re: r.start, group: r.delimiter }))];
  if (rules.some((r) => !r.re.sticky)) throw new Error(`registerFiletype(${name}): rules and region starts must be sticky (flag y)`);
  REGISTERED.set(name, { syntax, matches });
}

/** A filetype's syntax, Netfix's or registered (to build on, as an extension does with html). */
export function syntaxOf(name: Filetype): Syntax | undefined {
  return REGISTERED.get(name)?.syntax ?? (name in SYNTAX ? SYNTAX[name as BuiltinFiletype] : undefined);
}

/** Whether vim knows this filetype (`:set syntax=…` takes these names). */
export const isFiletype = (name: string): boolean => syntaxOf(name) !== undefined;

/**
 * The filetype vim (and bat) gives a file it opens, or null for plain text: the path as filetypeOf says, except that
 * vim's last resort, `conf`, is only for a file whose first lines start with a `#` comment (vim's filetype.vim).
 */
export function detectFiletype(path: string, text: string): Filetype | null {
  for (const [name, r] of REGISTERED) if (r.matches(path)) return name;
  const ft = filetypeOf(path);
  if (ft !== 'conf') return ft;
  if (/^#!\S*\b(?:ba|da|z)?sh\b/.test(text) || /^#!\S*\/env\s+(?:ba|da|z)?sh\b/.test(text)) return 'sh';
  return text.split('\n', 5).some((l) => l.startsWith('#')) ? 'conf' : null;
}

const WORD = /[A-Za-z0-9_]+/y;

/** Appends a span, joining it to the previous one when it has the same group. */
function push(out: SynSpan[], text: string, group: SynGroup | null): void {
  if (!text) return;
  const last = out[out.length - 1];
  if (last && last.group === group) out[out.length - 1] = { text: last.text + text, group };
  else out.push({ text, group });
}

function ruleAt(syntax: Syntax, line: string, i: number, bol: boolean): { text: string; group: SynGroup } | null {
  for (const r of syntax.rules) {
    if (r.bol && !bol) continue;
    r.re.lastIndex = i;
    const m = r.re.exec(line);
    if (m && m[0]) return { text: m[0], group: r.group };
  }
  return null;
}

/** Where the scan is: the open regions (innermost last) and, in the innermost, an open block comment's end. */
interface Frame {
  readonly syntax: Syntax;
  /** What closes this region (none for the file's own syntax). */
  readonly end?: string;
  readonly delimiter?: SynGroup;
  /** The end of a block comment still open, or null. */
  comment: string | null;
}

const PLAIN: Syntax = { rules: [] };
const blockOf = (s: Syntax): readonly [string, string] | null => (s.block === true ? ['/*', '*/'] : s.block ?? null);

/** The next token of the innermost region at `i`: a comment, a region's end or start, a rule, or a plain word. */
function token(stack: Frame[], text: string, i: number, bol: boolean): { text: string; group: SynGroup | null } {
  const f = stack[stack.length - 1] as Frame;
  const block = blockOf(f.syntax);
  if (f.comment !== null || (block && text.startsWith(block[0], i))) {
    const close = f.comment ?? (block as readonly [string, string])[1];
    const end = text.indexOf(close, f.comment !== null ? i : i + (block?.[0].length ?? 0));
    f.comment = end < 0 ? close : null;
    return { text: text.slice(i, end < 0 ? text.length : end + close.length), group: 'Comment' };
  }
  if (f.end !== undefined && text.startsWith(f.end, i)) {
    stack.pop();
    return { text: f.end, group: f.delimiter ?? null };
  }
  for (const r of f.syntax.regions ?? []) {
    r.start.lastIndex = i;
    const m = r.start.exec(text);
    if (!m?.[0]) continue;
    stack.push({ syntax: syntaxOf(r.inner) ?? PLAIN, end: r.end, delimiter: r.delimiter, comment: null });
    return { text: m[0], group: r.delimiter };
  }
  const hit = ruleAt(f.syntax, text, i, bol);
  if (hit) return hit;
  // Normal text: a whole word at once, so no rule matches inside a word («no» in «nothing»).
  WORD.lastIndex = i;
  return { text: WORD.exec(text)?.[0] ?? text[i] ?? '', group: null };
}

/** One line, from and to the state `stack` (regions and comments go on across lines). */
function line(stack: Frame[], text: string, out: SynSpan[]): void {
  let i = 0;
  /** Only blanks so far (kept as the scan goes: slicing the line at every token would be quadratic). */
  let bol = true;
  while (i < text.length) {
    const t = token(stack, text, i, bol);
    push(out, t.text, t.group);
    if (bol && t.text.trim() !== '') bol = false;
    i += t.text.length;
  }
}

/** The spans of each line of `text` (the lines of `text.split('\n')`, every character kept). */
export function highlight(text: string, filetype: Filetype): SynSpan[][] {
  const stack: Frame[] = [{ syntax: syntaxOf(filetype) ?? PLAIN, comment: null }];
  return text.split('\n').map((l) => {
    const out: SynSpan[] = [];
    line(stack, l.slice(0, SYNMAXCOL), out);
    push(out, l.slice(SYNMAXCOL), null);
    return out;
  });
}
