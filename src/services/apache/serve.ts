/**
 * Answers a request from an Apache configuration: virtual host, Redirect, Alias, UserDir (~user), DocumentRoot, the
 * directory's settings with its .htaccess files (htaccess.ts), Require and Basic authentication, mod_rewrite (in the
 * server and per directory, with internal redirects), index, autoindex, ErrorDocument (text, a local page or another
 * URL), the error log (ErrorLog, LogLevel) and the access log (CustomLog).
 */
import { wallMs } from '../../core/clock.ts';
import { strftime } from '../../bash/prompt.ts';
import type { HttpRequest, HttpResponse } from '../../web/http.ts';
import { basicAuth, pathOnly, respond, forMethod } from '../../web/http.ts';
import { logLine, resolveFormat } from './access-log.ts';
import type { Hit } from './access-log.ts';
import { h, page } from '../../web/html.ts';
import { mimeOf } from '../../web/mime.ts';
import type { ApacheConfig, Redirect, VHost } from './model.ts';
import { resolveDir } from './htaccess.ts';
import { authorize } from './authz.ts';
import { runRewrite, withInherited } from './rewrite.ts';
import type { RewriteEnv, RewriteResult, RewriteSet } from './rewrite.ts';
import type { Effective, LogEntry, Outcome } from './htaccess.ts';
import { callFastCgi, handlerOf, handlerTarget, noProtocol, proxyTarget } from './fcgi.ts';
import type { FastCgiAnswer, FastCgiRequest, FastCgiTarget } from './fcgi.ts';

export type FsResult<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly code: 'ENOENT' | 'EACCES' | 'ENOTDIR' };

export interface WebEntry {
  readonly name: string;
  readonly dir: boolean;
  readonly size: number;
  readonly mtime: number;
}

/** The server's file system as www-data sees it (and the accounts' home directories, for ~user). */
export interface WebFs {
  kind(path: string): FsResult<'file' | 'dir'>;
  read(path: string): FsResult<string>;
  list(dir: string): FsResult<WebEntry[]>;
  home?(user: string): string | null;
}

/** Who asked and when, and where the error log goes (as root). */
export interface ServeContext {
  readonly client: string;
  /** The server's address the request came to (IP-based virtual hosts, %{SERVER_ADDR}). */
  readonly local?: string;
  readonly now: number;
  readonly log: (file: string, line: string) => void;
  /** 0.121.0: the host's FastCGI servers (mod_proxy_fcgi); none answers when absent. */
  readonly fastCgi?: (r: FastCgiRequest) => FastCgiAnswer | null;
}

const DEFAULT_ROOT = '/var/www/html';
const DEFAULT_ERROR_LOG = '/var/log/apache2/error.log';

/** The log files Apache writes (ErrorLog, CustomLog/TransferLog of the main server and the virtual hosts), as it would. */
export function apacheLogFiles(cfg: ApacheConfig): { readonly directive: 'ErrorLog' | 'CustomLog'; readonly file: string }[] {
  const seen = new Set<string>();
  const out: { directive: 'ErrorLog' | 'CustomLog'; file: string }[] = [];
  const add = (directive: 'ErrorLog' | 'CustomLog', file: string): void => {
    if (file.startsWith('|') || file.startsWith('syslog:') || seen.has(file)) return; // piped and syslog: no file
    seen.add(file);
    out.push({ directive, file });
  };
  for (const v of [cfg.main, ...cfg.vhosts]) add('ErrorLog', v.errorLog ?? cfg.main.errorLog ?? DEFAULT_ERROR_LOG);
  for (const v of [cfg.main, ...cfg.vhosts]) for (const l of v.customLogs ?? cfg.main.customLogs ?? []) add('CustomLog', l.file);
  return out;
}
const LEVELS = ['emerg', 'alert', 'crit', 'error', 'warn', 'notice', 'info', 'debug'];
const contentType = mimeOf;

function hostOf(req: HttpRequest): string {
  return (req.headers?.host ?? req.host).toLowerCase().replace(/:\d+$/, '');
}

function nameMatches(pattern: string, host: string): boolean {
  if (!pattern.includes('*')) return pattern === host;
  return new RegExp(`^${pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^.]*')}$`).test(host);
}

/**
 * Virtual hosting: the vhosts of the address and port the request came to (<VirtualHost 10.0.0.2:80> before
 * <VirtualHost *:80>), then by name the one whose ServerName/ServerAlias matches, else the first of them.
 */
export function selectVhost(cfg: ApacheConfig, port: number, host: string, local?: string): VHost {
  const forPort = cfg.vhosts.filter((v) => v.port === port || v.port === 0);
  const exact = forPort.filter((v) => local !== undefined && v.addr === local);
  const pool = exact.length ? exact : forPort.filter((v) => v.addr === '*' || v.addr === '_default_');
  return pool.find((v) => (v.serverName && nameMatches(v.serverName, host)) || v.serverAliases.some((a) => nameMatches(a, host))) ?? pool[0] ?? cfg.main;
}

/** Joins a URL path to a directory, refusing to climb above it. */
function under(root: string, rest: string): string | null {
  const parts: string[] = [];
  for (const seg of rest.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') { if (!parts.pop()) return null; continue; }
    parts.push(seg);
  }
  return `${root.replace(/\/+$/, '')}/${parts.join('/')}`.replace(/\/+$/, '') || '/';
}

/** mod_userdir: /~ana/x → /home/ana/public_html/x (undefined: not a user's URL, or not one served). */
function userPath(cfg: ApacheConfig, fs: WebFs, url: string): string | null | undefined {
  const m = /^\/~([^/]+)(.*)$/.exec(url);
  const u = cfg.userDir;
  if (!m || !u || !cfg.modules.has('userdir') || u.dirs.length === 0) return undefined;
  const [, user = '', rest = ''] = m;
  if (u.disabledAll ? !u.enabled.has(user) : u.disabled.has(user)) return undefined;
  const home = fs.home?.(user);
  if (!home) return undefined;
  const dir = u.dirs[0] ?? 'public_html';
  const base = !dir.startsWith('/') ? `${home}/${dir}` : dir.includes('*') ? dir.replace('*', user) : `${dir}/${user}`;
  return under(base, rest);
}

/**
 * mod_alias's alias_matches: how much of the URL an Alias's url-path takes (0: it does not apply). Each «/» matches one
 * or more, a trailing «/» must be in the URL, and the last segment must end where the URL's does.
 */
export function aliasMatches(url: string, alias: string): number {
  let a = 0;
  let u = 0;
  while (a < alias.length) {
    if (alias[a] === '/') {
      if (url[u] !== '/') return 0;
      while (alias[a] === '/') a++;
      while (url[u] === '/') u++;
    } else if (url[u++] !== alias[a++]) return 0;
  }
  if (alias[a - 1] !== '/' && u < url.length && url[u] !== '/') return 0;
  return u;
}

function mapPath(v: VHost, main: VHost, url: string): string | null {
  const all = [...v.aliases, ...main.aliases];
  for (const a of all) {
    const m = a.regex?.exec(url);
    if (m) return under('/', a.path.replace(/\$(\d)/g, (_, n: string) => m[Number(n)] ?? ''));
  }
  const aliases = all.filter((a) => !a.regex).sort((a, b) => b.url.length - a.url.length);
  for (const a of aliases) {
    const n = aliasMatches(url, a.url);
    // the rest glued to the path as written: «Alias /wiki/ /var/www/wiki» sends /wiki/a.png to /var/www/wikia.png
    if (n > 0) return under('/', `${a.path}${url.slice(n)}`);
  }
  return under(v.documentRoot ?? main.documentRoot ?? DEFAULT_ROOT, url);
}

const parentOf = (path: string): string => path.replace(/\/[^/]*$/, '') || '/';

function signature(cfg: ApacheConfig, banner: string, host: string, port: number): string {
  return cfg.serverSignature ? `${banner} Server at ${host} Port ${port}` : '';
}

const TEXTS: Readonly<Record<number, readonly [string, ...string[]]>> = {
  401: ['Unauthorized', "This server could not verify that you are authorized to access the document requested.  Either you supplied the wrong credentials (e.g., bad password), or your browser doesn't understand how to supply the credentials required."],
  403: ['Forbidden', "You don't have permission to access this resource."],
  404: ['Not Found', 'The requested URL was not found on this server.'],
  410: ['Gone', 'The requested resource is no longer available on this server and there is no forwarding address. Please remove all references to this resource.'],
  500: ['Internal Server Error', 'The server encountered an internal error or misconfiguration and was unable to complete your request.',
    'Please contact the server administrator at ADMIN to inform them of the time this error occurred, and the actions you performed just before this error.',
    'More information about this error may be available in the server error log.'],
  503: ['Service Unavailable', 'The server is temporarily unable to service your request due to maintenance downtime or capacity problems. Please try again later.'],
};

interface Site { readonly cfg: ApacheConfig; readonly v: VHost; readonly fs: WebFs; readonly banner: string; readonly host: string; readonly port: number; readonly req: HttpRequest; readonly ip: string }

function defaultPage(s: Site, status: number, extra = ''): string {
  const [title = 'Error', ...msgs] = TEXTS[status] ?? [];
  const admin = s.v.serverAdmin ?? s.cfg.main.serverAdmin ?? 'webmaster@localhost';
  const sig = signature(s.cfg, s.banner, s.host, s.port);
  return page(`${status} ${title}`, '', h('h1', {}, title), ...msgs.map((m) => h('p', {}, m.replace('ADMIN', admin))), extra ? h('p', {}, extra) : null, sig ? h('hr') : null, sig ? h('address', {}, sig) : null);
}

/** Apache serves a local ErrorDocument through an internal redirect: its access rules (Require, .ht files) apply too. */
function localAllowed(s: Site, url: string, path: string): boolean {
  const r = resolveDir(s.cfg, s.v, parentOf(path), s.fs);
  return r.ok && authorize(withFiles(s.cfg, r.e, path), s.req, s.fs, url, path, s.ip).status === 0;
}

/** <Files>/<FilesMatch> naming the file: their Require lines (the last section that has some) replace the directory's. */
function withFiles(cfg: ApacheConfig, e: Effective, path: string): Effective {
  const name = path.slice(path.lastIndexOf('/') + 1);
  const rule = [...cfg.fileRules, ...e.fileRules].filter((r) => r.requires.length && r.match(name)).at(-1);
  return rule ? { ...e, requires: rule.requires } : e;
}

/** The error answer: ErrorDocument (text, a local page, another URL) or Apache's own page. */
function errorPage(s: Site, status: number, docs: Readonly<Record<number, string>>, realm?: string): HttpResponse {
  const headers: Record<string, string> = realm === undefined ? {} : { 'www-authenticate': `Basic realm="${realm.replace(/"/g, '')}"` };
  const custom = docs[status] ?? s.v.errorDocs[status] ?? s.cfg.main.errorDocs[status];
  if (custom && /^\w+:\/\//.test(custom)) return respond(s.banner, 302, '', { location: custom });
  if (custom && custom.startsWith('/')) {
    const path = mapPath(s.v, s.cfg.main, custom);
    const body = path && localAllowed(s, custom, path) ? s.fs.read(path) : null;
    if (body?.ok) return respond(s.banner, status, body.value, headers, contentType(path ?? ''));
    return respond(s.banner, status, defaultPage(s, status, 'Additionally, a 404 Not Found error was encountered while trying to use an ErrorDocument to handle the request.'), headers, 'text/html; charset=iso-8859-1');
  }
  if (custom) return respond(s.banner, status, `${custom.replace(/^"|"$/g, '')}\n`, headers);
  return respond(s.banner, status, defaultPage(s, status), headers, 'text/html; charset=iso-8859-1');
}

/** ap_escape_logitem: a URL or user name cannot add lines to the log. */
const escapeLog = (m: string): string => m.replace(/[\x00-\x1f\x7f]/g, (c) => `\\x${c.charCodeAt(0).toString(16).padStart(2, '0')}`);

/** "[Tue Dec 15 10:12:01.123456 2026] [core:alert] [pid 2318:tid 140245170644864] [client 10.0.0.2:51234] …" when LogLevel lets it. */
/** mod_proxy_fcgi: the backend's answer (its stderr to the error log), or 503 when nothing listens (fcgi.ts). */
function viaFastCgi(s: Site, ctx: ServeContext | undefined, t: FastCgiTarget, fail: (o: Outcome) => HttpResponse): HttpResponse {
  const root = s.v.documentRoot ?? s.cfg.main.documentRoot ?? DEFAULT_ROOT;
  const r = callFastCgi(ctx?.fastCgi, s.req, t, { client: ctx?.client ?? '', local: ctx?.local, port: s.port, host: s.host, root, banner: s.banner });
  const last = r.log.at(-1);
  for (const entry of 'res' in r ? r.log : r.log.slice(0, -1)) writeLog(s, ctx, entry);
  return 'res' in r ? r.res : fail({ status: r.status, ...(last ? { log: last } : {}) });
}

function writeLog(s: Site, ctx: ServeContext | undefined, entry: LogEntry | undefined): void {
  if (!ctx || !entry) return;
  const limit = LEVELS.indexOf(s.cfg.logLevel);
  if (LEVELS.indexOf(entry.level) > (limit < 0 ? LEVELS.indexOf('warn') : limit)) return;
  const micro = String((ctx.now % 1000) * 1000).padStart(6, '0');
  const stamp = `${strftime('%a %b %d %H:%M:%S', ctx.now)}.${micro} ${strftime('%Y', ctx.now)}`;
  ctx.log(s.v.errorLog ?? s.cfg.main.errorLog ?? DEFAULT_ERROR_LOG, `[${stamp}] [${entry.module}:${entry.level}] [pid 2318:tid 140245170644864] [client ${ctx.client}] ${escapeLog(entry.message)}`);
}

function autoindex(url: string, entries: readonly WebEntry[], sig: string): string {
  const stamp = (ms: number): string => new Date(wallMs(ms)).toISOString().slice(0, 16).replace('T', ' ');
  const rows = [...entries].filter((e) => !e.name.startsWith('.')).sort((a, b) => a.name.localeCompare(b.name)).map((e) =>
    h('tr', {}, h('td', {}, h('a', { href: `${encodeURIComponent(e.name)}${e.dir ? '/' : ''}` }, `${e.name}${e.dir ? '/' : ''}`)), h('td', {}, stamp(e.mtime)), h('td', {}, e.dir ? '-' : String(e.size))));
  const parent = url === '/' ? null : h('tr', {}, h('td', {}, h('a', { href: '../' }, 'Parent Directory')), h('td', {}, ''), h('td', {}, '-'));
  return page(`Index of ${url}`, '', h('h1', {}, `Index of ${url}`), h('table', {}, h('tr', {}, h('th', {}, 'Name'), h('th', {}, 'Last modified'), h('th', {}, 'Size')), parent, rows), sig ? h('hr') : null, sig ? h('address', {}, sig) : null);
}

/** mod_alias: the first Redirect (a prefix, the rest kept) or RedirectMatch ($1…) that applies; the query string goes along. */
function redirectFor(list: readonly Redirect[], url: string, query: string): { status: number; location: string } | null {
  for (const r of list) {
    let location: string;
    if (r.regex) {
      const m = r.regex.exec(url);
      if (!m) continue;
      location = r.target.replace(/\$(\d)/g, (_, n: string) => m[Number(n)] ?? '');
    } else {
      const base = r.url.replace(/\/+$/, '');
      if (url !== base && !url.startsWith(`${base}/`) && !(base === '' && url.startsWith('/'))) continue;
      location = r.target && `${r.target.replace(/\/+$/, '')}${url.slice(base.length)}`;
    }
    return { status: r.status, location: query && location && !location.includes('?') ? `${location}?${query}` : location };
  }
  return null;
}

function moved(s: Site, status: number, location: string): HttpResponse {
  return respond(s.banner, status, page(`${status} Moved`, '', h('h1', {}, 'Moved'), h('p', {}, 'The document has moved ', h('a', { href: location }, 'here'), '.')), { location });
}

function decodePath(raw: string): string {
  try { return decodeURIComponent(raw); } catch { return raw; }
}

/** The directory's contents: its index, the autoindex listing or 403. */
function serveDir(s: Site, req: HttpRequest, url: string, path: string, e: Effective, fail: (o: Outcome) => HttpResponse, ctx?: ServeContext): HttpResponse {
  if (!url.endsWith('/')) return respond(s.banner, 301, '', { location: `http://${req.headers?.host ?? req.host}${url}/` });
  for (const name of e.index) {
    const full = `${path === '/' ? '' : path}/${name}`;
    const file = s.fs.read(full);
    const fcgi = file.ok && s.cfg.modules.has('proxy_fcgi') ? handlerTarget(handlerOf(s.cfg, full), full, url + name) : null;
    if (fcgi) return viaFastCgi(s, ctx, fcgi, fail);
    if (file.ok) return respond(s.banner, 200, file.value, {}, contentType(name));
  }
  const noIndex: Outcome = { status: 403, log: { module: 'autoindex', level: 'error', message: `AH01276: Cannot serve directory ${path}/: No matching DirectoryIndex (${e.index.join(',')}) found, and server-generated directory index forbidden by Options directive` } };
  if (!e.indexes) return fail(noIndex);
  const list = s.fs.list(path);
  return list.ok ? respond(s.banner, 200, autoindex(url, list.value, signature(s.cfg, s.banner, s.host, s.port))) : fail({ status: 403 });
}

/** The answer, then its line in the access log (CustomLog of the vhost, else of the main server). */
export function serveApache(cfg: ApacheConfig, fs: WebFs, req: HttpRequest, port: number, banner: string, ctx?: ServeContext): HttpResponse {
  const seen: { user?: string } = {};
  const res = forMethod(req, answer({ cfg, fs, port, banner, ctx, seen }, req, 0, false));
  if (!ctx) return res;
  const v = selectVhost(cfg, port, hostOf(req), ctx.local);
  const [ip = '', clientPort = ''] = ctx.client.split(/:(?=\d+$)/);
  const hit: Hit = { req, res, ip, clientPort, port, serverName: v.serverName ?? cfg.serverName ?? '127.0.1.1', now: ctx.now, user: seen.user };
  for (const log of v.customLogs ?? cfg.main.customLogs ?? []) ctx.log(log.file, logLine(resolveFormat(cfg.logFormats, log.format), hit));
  return res;
}


interface Run { readonly cfg: ApacheConfig; readonly fs: WebFs; readonly port: number; readonly banner: string; readonly ctx?: ServeContext; readonly seen: { user?: string } }

/** LimitInternalRecursion's default: more internal redirects (a rewrite loop) is a 500. */
const MAX_INTERNAL_REDIRECTS = 10;

/** mod_rewrite's %{VARIABLES} for this request; REQUEST_FILENAME is the file once mapped (the URL path before it). */
function rewriteEnv(s: Site, url: string, query: string, filename: string, ctx: ServeContext | undefined): RewriteEnv {
  const req = s.req;
  const header = (n: string): string => req.headers?.[n.toLowerCase()] ?? '';
  const fixed: Readonly<Record<string, string>> = {
    HTTP_HOST: req.headers?.host ?? req.host, REQUEST_URI: url, QUERY_STRING: query, REQUEST_FILENAME: filename, SCRIPT_FILENAME: filename,
    HTTPS: 'off', REQUEST_SCHEME: 'http', REQUEST_METHOD: req.method, THE_REQUEST: `${req.method} ${req.path} HTTP/1.1`, SERVER_PROTOCOL: 'HTTP/1.1',
    REMOTE_ADDR: s.ip, REMOTE_PORT: ctx?.client.split(':').at(-1) ?? '', SERVER_ADDR: ctx?.local ?? '', SERVER_PORT: String(s.port), SERVER_NAME: s.host,
    DOCUMENT_ROOT: s.v.documentRoot ?? s.cfg.main.documentRoot ?? DEFAULT_ROOT,
  };
  return {
    vars: (name) => fixed[name] ?? (name.startsWith('HTTP:') ? header(name.slice(5)) : name.startsWith('HTTP_') ? header(name.slice(5).replace(/_/g, '-')) : ''),
    kind: (p) => { const k = s.fs.kind(p); return k.ok ? k.value : null; },
    size: (p) => { const r = s.fs.read(p); return r.ok ? r.value.length : 0; },
  };
}

/** Per-directory rewriting (<Directory>, .htaccess): the rules see the path below their directory. */
function perDirRewrite(s: Site, e: Effective, url: string, query: string, path: string, ctx: ServeContext | undefined): RewriteResult | Outcome {
  const set: RewriteSet | undefined = e.rewrite;
  const dir = e.rewriteDir;
  if (!set?.engine || dir === undefined || !s.cfg.modules.has('rewrite') || !set.rules.length) return { kind: 'none' };
  if (!e.symlinks) {
    const message = `AH00670: Options FollowSymLinks and SymLinksIfOwnerMatch are both off, so the RewriteRule directive is also forbidden due to its similar ability to circumvent directory restrictions : ${path}`;
    return { status: 403, log: { module: 'rewrite', level: 'error', message } };
  }
  const rel = path.startsWith(dir) ? path.slice(dir.length).replace(/^\//, '') : null;
  const urlRel = rel && url.endsWith('/') ? `${rel}/` : rel;
  if (urlRel === null || !url.endsWith(urlRel)) return { kind: 'none' };
  const prefix = url.slice(0, url.length - urlRel.length);
  return runRewrite(set, url, query, rewriteEnv(s, url, query, path, ctx), prefix, s.req.headers?.host ?? s.req.host);
}

/** A rewrite's answer when it ends the request (a redirect, F or G); null when the request goes on. */
function rewriteAnswer(s: Site, r: RewriteResult | Outcome, fail: (o: Outcome) => HttpResponse): HttpResponse | null {
  if ('status' in r && !('kind' in r)) return r.status === 0 ? null : fail(r);
  if (!('kind' in r)) return null;
  if (r.kind === 'redirect') return moved(s, r.status, r.location);
  if (r.kind === 'status') return fail({ status: r.status });
  return null;
}

function answer(run: Run, req: HttpRequest, depth: number, noRewrite: boolean): HttpResponse {
  const { cfg, fs, ctx } = run;
  const v = selectVhost(cfg, run.port, hostOf(req), ctx?.local);
  const s: Site = { cfg, v, fs, banner: run.banner, host: v.serverName ?? hostOf(req), port: run.port, req, ip: ctx?.client.replace(/:\d+$/, '') ?? '' };
  let docs: Readonly<Record<number, string>> = {};
  const fail = (o: Outcome): HttpResponse => {
    writeLog(s, ctx, o.status === 0 ? undefined : o.log);
    return errorPage(s, o.status, docs, o.status === 401 ? o.realm ?? '' : undefined);
  };
  if (depth > MAX_INTERNAL_REDIRECTS) return fail({ status: 500, log: { module: 'core', level: 'error', message: "AH00124: Request exceeded the limit of 10 internal redirects due to probable configuration error. Use 'LimitInternalRecursion' to increase the limit if necessary. Use 'LogLevel debug' to get a backtrace." } });
  let url = decodePath(pathOnly(req.path));
  let query = /\?(.*)$/s.exec(req.path)?.[1] ?? '';
  let file: string | undefined;
  const rewrite = withInherited(cfg.main.rewrite, v.rewrite);
  if (!noRewrite && rewrite && cfg.modules.has('rewrite')) {
    const r = runRewrite(rewrite, url, query, rewriteEnv(s, url, query, url, ctx), null, req.headers?.host ?? req.host);
    const done = rewriteAnswer(s, r, fail);
    if (done) return done;
    // A substitution whose first component exists on disk is a file path, else a URL path (as mod_rewrite).
    if (r.kind === 'url') { url = r.path; query = r.query; if (/^\/[^/]+/.test(url) && fs.kind(/^\/[^/]+/.exec(url)?.[0] ?? '').ok) file = under('/', url) ?? undefined; }
  }
  const proxied = proxyTarget(v, cfg.main, url);
  if (proxied?.scheme === 'fcgi') {
    return cfg.modules.has('proxy_fcgi') ? viaFastCgi(s, ctx, proxied, fail) : fail({ status: 500, log: noProtocol(proxied.url) });
  }
  const redirect = redirectFor([...v.redirects, ...cfg.main.redirects], url, query);
  if (redirect) return redirect.location ? moved(s, redirect.status, redirect.location) : errorPage(s, redirect.status, docs);
  const path = file ?? userPath(cfg, fs, url) ?? mapPath(v, cfg.main, url);
  if (path === null) return fail({ status: 403 });
  return serveFile(run, s, url, query, path, depth, noRewrite, fail, (d) => { docs = d; });
}

/** The mapped file: its directory's settings, redirects, access, per-directory rewriting (an internal redirect), then the file. */
function serveFile(run: Run, s: Site, url: string, query: string, path: string, depth: number, noRewrite: boolean, fail: (o: Outcome) => HttpResponse, setDocs: (d: Readonly<Record<number, string>>) => void): HttpResponse {
  const { cfg, fs, ctx } = run;
  const req = s.req;
  const kind = fs.kind(path);
  // A path that does not exist is walked whole, so its <Directory> sections (/home/*/public_html) apply: 404, not 403.
  const resolved = resolveDir(cfg, s.v, kind.ok && kind.value === 'file' ? parentOf(path) : path, fs);
  if (!resolved.ok) return fail(resolved.outcome);
  const e = withFiles(cfg, resolved.e, path);
  setDocs(e.errorDocs);
  if (e.requires?.some((l) => /^(valid-)?user$/i.test(l[0] ?? ''))) run.seen.user = basicAuth(req)?.user;
  const local = redirectFor(e.redirects, url, query);
  if (local) return local.location ? moved(s, local.status, local.location) : errorPage(s, local.status, e.errorDocs);
  const allowed = authorize(e, req, fs, url, path, s.ip);
  if (allowed.status !== 0) return fail(allowed);
  const r = noRewrite ? ({ kind: 'none' } as const) : perDirRewrite(s, e, url, query, path, ctx);
  const done = rewriteAnswer(s, r, fail);
  if (done) return done;
  if ('kind' in r && r.kind === 'url' && (r.path !== url || r.query !== query)) {
    return answer(run, { ...req, path: r.query ? `${r.path}?${r.query}` : r.path }, depth + 1, r.end);
  }
  if (!kind.ok) {
    if (kind.code === 'EACCES') return fail({ status: 403, log: { module: 'core', level: 'error', message: `AH00035: access to ${url} denied (filesystem path '${path}') because search permissions are missing on a component of the path` } });
    return fail({ status: 404, log: { module: 'core', level: 'info', message: `AH00128: File does not exist: ${path}` } });
  }
  if (kind.value === 'dir') return serveDir(s, req, url, path, e, fail, ctx);
  const fcgi = cfg.modules.has('proxy_fcgi') ? handlerTarget(handlerOf(cfg, path), path, url) : null;
  if (fcgi) return viaFastCgi(s, ctx, fcgi, fail);
  const body = fs.read(path);
  return body.ok ? respond(s.banner, 200, body.value, {}, contentType(path)) : fail({ status: body.code === 'EACCES' ? 403 : 404 });
}
