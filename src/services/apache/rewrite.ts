/**
 * mod_rewrite: RewriteEngine, RewriteBase, RewriteCond and RewriteRule, in the server or a virtual host (the URL path)
 * and per directory (<Directory>, .htaccess: the path below the directory, RewriteBase or the directory's URL put back).
 * Back-references $N (the rule) and %N (the last matched condition), %{VARIABLES}, the flags L, END, R[=code], NC, QSA,
 * QSD, F, G, NE, PT and DPI, and the condition tests -f, -d, -s, -l, =, <, > and regular expressions.
 * shortcut: JavaScript regular expressions stand in for PCRE (the same for the usual patterns); the flags C, S, E, CO,
 * T and H are not simulated, upgrade if a lab needs them.
 */

export interface RewriteCond {
  readonly test: string;
  readonly negate: boolean;
  readonly op: 'regex' | 'eq' | 'lt' | 'gt' | 'file' | 'dir' | 'size' | 'link';
  readonly arg: string;
  readonly re?: RegExp;
  readonly or: boolean;
}

export interface RewriteFlags {
  readonly last: boolean;
  readonly end: boolean;
  readonly redirect?: number;
  readonly qsa: boolean;
  readonly qsd: boolean;
  readonly status?: 403 | 410;
}

export interface RewriteRule { readonly re: RegExp; readonly negate: boolean; readonly subst: string; readonly flags: RewriteFlags; readonly conds: readonly RewriteCond[] }

export interface RewriteSet {
  engine: boolean;
  /** RewriteEngine was written here (an inheriting virtual host keeps its own, else takes the server's). */
  engineSet?: boolean;
  base?: string;
  readonly rules: RewriteRule[];
  conds: RewriteCond[];
  /** RewriteOptions: Inherit[Before] (a virtual host takes the server's rules), InheritDown[Before] (the server gives them), IgnoreInherit. */
  inherit?: 'after' | 'before';
  inheritDown?: 'after' | 'before';
  ignoreInherit?: boolean;
  /** RewriteOptions was written here (per directory, a section without it keeps its parent's). */
  optionsSet?: boolean;
}

export interface RewriteEnv {
  /** %{NAME}: HTTP_HOST, REQUEST_URI, QUERY_STRING, REQUEST_FILENAME, HTTP:Header… ('' when unknown). */
  readonly vars: (name: string) => string;
  readonly kind: (path: string) => 'file' | 'dir' | null;
  readonly size: (path: string) => number;
}

export type RewriteResult =
  | { readonly kind: 'none' }
  | { readonly kind: 'url'; readonly path: string; readonly query: string; readonly end: boolean }
  | { readonly kind: 'redirect'; readonly status: number; readonly location: string }
  | { readonly kind: 'status'; readonly status: 403 | 410 };

export const newRewriteSet = (): RewriteSet => ({ engine: false, rules: [], conds: [] });

/** The options Apache accepts but that change nothing here (URL checks and per-directory merging). */
const OTHER_OPTIONS = new Set(['allownoslash', 'allowanyuri', 'mergebase', 'ignorecontextinfo', 'legacyprefixdocroot', 'longurloptimization']);

function addOptions(set: RewriteSet, args: readonly string[]): string | null {
  set.optionsSet = true;
  for (const arg of args) {
    const o = arg.toLowerCase();
    if (o === 'inherit' || o === 'inheritbefore') set.inherit = o === 'inherit' ? 'after' : 'before';
    else if (o === 'inheritdown' || o === 'inheritdownbefore') set.inheritDown = o === 'inheritdown' ? 'after' : 'before';
    else if (o === 'ignoreinherit') set.ignoreInherit = true;
    else if (!OTHER_OPTIONS.has(o) && !o.startsWith('maxredirects=')) return `RewriteOptions: unknown option '${arg}'`;
  }
  return null;
}

/**
 * A virtual host's rules, merged with the server's as mod_rewrite does: only with RewriteOptions Inherit[Before] in the
 * host, or InheritDown[Before] in the server unless the host says IgnoreInherit; the host's rules first, or the
 * server's with *Before.
 */
export function withInherited(server: RewriteSet | undefined, host: RewriteSet | undefined): RewriteSet | undefined {
  if (!server || server === host) return host;
  const order = host?.inherit ?? (host?.ignoreInherit ? undefined : server.inheritDown);
  if (!order) return host;
  const own = host?.rules ?? [];
  return { ...(host ?? newRewriteSet()), engine: host?.engineSet ? host.engine : server.engine, rules: order === 'before' ? [...server.rules, ...own] : [...own, ...server.rules] };
}

/**
 * Per directory, a section with rewrite lines (a <Directory> or a .htaccess) over its parent's, as mod_rewrite's
 * config_perdir_merge: RewriteEngine, RewriteOptions and RewriteBase carry on unless written again; the rules are the
 * section's alone, or followed by the parent's (Inherit) or after them (InheritBefore). They all see the path below the
 * section's directory. A section without rewrite lines leaves its parent's as they are (the caller keeps them).
 */
export function mergePerDir(parent: RewriteSet | undefined, child: RewriteSet): RewriteSet {
  if (!parent) return child;
  const opts = child.optionsSet ? child : parent;
  const own = child.rules;
  const rules = opts.inherit === 'before' ? [...parent.rules, ...own] : opts.inherit === 'after' ? [...own, ...parent.rules] : own;
  return {
    ...child, rules, engine: child.engineSet ? child.engine : parent.engine, engineSet: child.engineSet || parent.engineSet, base: child.base ?? parent.base,
    optionsSet: opts.optionsSet, inherit: opts.inherit, inheritDown: opts.inheritDown, ignoreInherit: opts.ignoreInherit,
  };
}

const REDIRECTS: Readonly<Record<string, number>> = { permanent: 301, temp: 302, seeother: 303 };

function compile(pattern: string, nocase: boolean, who: string): RegExp | string {
  try { return new RegExp(pattern, nocase ? 'i' : ''); } catch { return `${who}: cannot compile regular expression '${pattern}'`; }
}

/** "[L,R=301,NC]": the flags, or Apache's complaint. */
function flagList(who: string, text: string | undefined): string[] | string {
  if (text === undefined) return [];
  if (!/^\[.*\]$/.test(text)) return `${who}: bad flag delimiters`;
  return text.slice(1, -1).split(',').map((f) => f.trim()).filter(Boolean);
}

function ruleFlags(list: readonly string[]): RewriteFlags | string {
  let f: { -readonly [K in keyof RewriteFlags]: RewriteFlags[K] } = { last: false, end: false, qsa: false, qsd: false };
  for (const raw of list) {
    const [name = '', value] = raw.split('=');
    const n = name.toLowerCase();
    if (n === 'l' || n === 'last') f.last = true;
    else if (n === 'end') f = { ...f, end: true, last: true };
    else if (n === 'r' || n === 'redirect') {
      const code = value === undefined ? 302 : REDIRECTS[value.toLowerCase()] ?? Number(value);
      if (!(code >= 300 && code < 400)) return `RewriteRule: invalid HTTP response code '${value ?? ''}' for flag 'R'`;
      f.redirect = code;
    } else if (n === 'qsa' || n === 'qsappend') f.qsa = true;
    else if (n === 'qsd' || n === 'qsdiscard') f.qsd = true;
    else if (n === 'f' || n === 'forbidden') f.status = 403;
    else if (n === 'g' || n === 'gone') f.status = 410;
    else if (!['nc', 'nocase', 'ne', 'noescape', 'pt', 'passthrough', 'dpi', 'discardpath', 'b', 'bnp'].includes(n)) return `RewriteRule: unknown flag '${raw}'`;
  }
  return f;
}

function condOf(args: readonly string[]): RewriteCond | string {
  const [test, pattern, flagText] = args;
  if (test === undefined || pattern === undefined || args.length > 3) return 'RewriteCond: bad argument line';
  const flags = flagList('RewriteCond', flagText);
  if (typeof flags === 'string') return flags;
  const bad = flags.find((x) => !['nc', 'nocase', 'or', 'ornext', 'nv', 'novary'].includes(x.toLowerCase()));
  if (bad) return `RewriteCond: unknown flag '${bad}'`;
  const nc = flags.some((x) => /^(nc|nocase)$/i.test(x));
  const or = flags.some((x) => /^(or|ornext)$/i.test(x));
  const negate = pattern.startsWith('!');
  const p = negate ? pattern.slice(1) : pattern;
  const base = { test, negate, or };
  const tests: Readonly<Record<string, RewriteCond['op']>> = { '-f': 'file', '-F': 'file', '-d': 'dir', '-s': 'size', '-l': 'link', '-L': 'link', '-h': 'link' };
  const op = tests[p];
  if (op) return { ...base, op, arg: '' };
  if (/^[=<>]/.test(p)) return { ...base, op: p[0] === '=' ? 'eq' : p[0] === '<' ? 'lt' : 'gt', arg: p.slice(1).replace(/^""$/, '') };
  const re = compile(p, nc, 'RewriteCond');
  return typeof re === 'string' ? re : { ...base, op: 'regex', arg: p, re };
}

/** One mod_rewrite directive into `set`: null, or the error Apache gives for it. */
export function addRewrite(set: RewriteSet, name: string, args: readonly string[], perDir: boolean): string | null {
  if (name === 'rewriteengine') { set.engine = (args[0] ?? '').toLowerCase() === 'on'; set.engineSet = true; return null; }
  if (name === 'rewriteoptions') return addOptions(set, args);
  if (name === 'rewritebase') {
    if (!perDir) return 'RewriteBase: only valid in per-directory config files';
    if (!(args[0] ?? '').startsWith('/')) return 'RewriteBase: argument is not a valid URL';
    set.base = args[0];
    return null;
  }
  if (name === 'rewritecond') {
    const c = condOf(args);
    if (typeof c === 'string') return c;
    set.conds.push(c);
    return null;
  }
  if (name !== 'rewriterule') return null; // RewriteMap: accepted
  const [pattern, subst] = args;
  if (pattern === undefined || subst === undefined || args.length > 3) return `RewriteRule: bad argument line '${args.join(' ')}'`;
  const list = flagList('RewriteRule', args[2]);
  if (typeof list === 'string') return list;
  const flags = ruleFlags(list);
  if (typeof flags === 'string') return flags;
  const negate = pattern.startsWith('!');
  const re = compile(negate ? pattern.slice(1) : pattern, list.some((x) => /^(nc|nocase)$/i.test(x)), 'RewriteRule');
  if (typeof re === 'string') return re;
  set.rules.push({ re, negate, subst, flags, conds: set.conds });
  set.conds = [];
  return null;
}

/** %{VAR}, $N and %N in a substitution or a condition's test string. */
function expand(text: string, env: RewriteEnv, rule: readonly string[], cond: readonly string[]): string {
  return text
    .replace(/%\{([^}]+)\}/g, (_, v: string) => env.vars(v))
    .replace(/\$(\d)/g, (_, n: string) => rule[Number(n)] ?? '')
    .replace(/%(\d)/g, (_, n: string) => cond[Number(n)] ?? '');
}

function holds(c: RewriteCond, value: string, env: RewriteEnv): { ok: boolean; groups?: string[] } {
  const m = c.op === 'regex' ? c.re?.exec(value) ?? null : null;
  const kind = c.op === 'file' || c.op === 'dir' || c.op === 'size' ? env.kind(value) : null;
  const plain: Readonly<Record<RewriteCond['op'], boolean>> = {
    regex: m !== null, eq: value === c.arg, lt: value < c.arg, gt: value > c.arg,
    file: kind === 'file', dir: kind === 'dir', size: kind === 'file' && env.size(value) > 0, link: false,
  };
  const ok = plain[c.op] !== c.negate;
  return m && !c.negate ? { ok, groups: [...m].map((g) => g ?? '') } : { ok };
}

/** The conditions of a rule, as Apache chains them ([OR] joins one with the next); the groups of the last regex match. */
function conditions(rule: RewriteRule, env: RewriteEnv, groups: readonly string[]): string[] | null {
  let last: string[] = [];
  let all = true;
  let any: boolean | null = null;
  for (const c of rule.conds) {
    const r = holds(c, expand(c.test, env, groups, last), env);
    if (r.groups) last = r.groups;
    any = (any ?? false) || r.ok;
    if (c.or) continue;
    all &&= any;
    any = null;
  }
  if (any !== null) all &&= any;
  return all ? last : null;
}

/**
 * The rules on a URL path. `prefix`: per directory, the URL of the directory (or RewriteBase), which the rules do not
 * see and a relative substitution gets back; null in the server and virtual hosts.
 */
export function runRewrite(set: RewriteSet, path: string, query: string, env: RewriteEnv, prefix: string | null, host: string): RewriteResult {
  if (!set.engine) return { kind: 'none' };
  const base = prefix === null ? null : set.base ? set.base.replace(/\/?$/, '/') : prefix;
  let subject = prefix === null ? path : path.slice(prefix.length);
  let url = path;
  let q = query;
  let changed = false;
  let end = false;
  for (const rule of set.rules) {
    const m = rule.re.exec(subject);
    if ((m !== null) === rule.negate) continue;
    const groups = m && !rule.negate ? [...m].map((g) => g ?? '') : [];
    const cond = conditions(rule, env, groups);
    if (cond === null) continue;
    if (rule.flags.status) return { kind: 'status', status: rule.flags.status };
    if (rule.subst !== '-') {
      const [target = '', newQuery] = expand(rule.subst, env, groups, cond).split(/\?(.*)$/s, 2);
      if (rule.flags.qsd) q = '';
      if (newQuery !== undefined) q = rule.flags.qsa && q ? `${newQuery}&${q}` : newQuery;
      const absolute = /^[a-z][a-z0-9+.-]*:\/\//i.test(target);
      url = absolute || target.startsWith('/') || base === null ? target : `${base}${target}`;
      if (absolute || rule.flags.redirect !== undefined) {
        const location = absolute ? url : `http://${host}${url.startsWith('/') ? url : `/${url}`}`;
        return { kind: 'redirect', status: rule.flags.redirect ?? 302, location: q ? `${location}?${q}` : location };
      }
      subject = prefix === null ? url : url.startsWith(prefix) ? url.slice(prefix.length) : url;
      changed = true;
    }
    end = rule.flags.end;
    if (rule.flags.last) break;
  }
  return changed ? { kind: 'url', path: url, query: q, end } : { kind: 'none' };
}
