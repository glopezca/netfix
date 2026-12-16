/**
 * Answers a request from an Apache configuration: virtual host, Redirect, Alias, UserDir (~user), DocumentRoot, the
 * directory's settings with its .htaccess files (htaccess.ts), Require and Basic authentication, index, autoindex,
 * ErrorDocument (text, a local page or another URL) and the error log (ErrorLog, LogLevel).
 */
import { wallMs } from '../../core/clock.ts';
import { strftime } from '../../bash/prompt.ts';
import type { HttpRequest, HttpResponse } from '../../web/http.ts';
import { basicAuth, pathOnly, respond, forMethod } from '../../web/http.ts';
import { logLine, resolveFormat } from './access-log.ts';
import type { Hit } from './access-log.ts';
import { h, page } from '../../web/html.ts';
import type { ApacheConfig, VHost } from './model.ts';
import { authorize, resolveDir } from './htaccess.ts';
import type { Effective, LogEntry, Outcome } from './htaccess.ts';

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
  readonly now: number;
  readonly log: (file: string, line: string) => void;
}

const DEFAULT_ROOT = '/var/www/html';
const DEFAULT_ERROR_LOG = '/var/log/apache2/error.log';
const LEVELS = ['emerg', 'alert', 'crit', 'error', 'warn', 'notice', 'info', 'debug'];
const TYPES: Readonly<Record<string, string>> = {
  html: 'text/html; charset=UTF-8', htm: 'text/html; charset=UTF-8', css: 'text/css', js: 'text/javascript', json: 'application/json',
  txt: 'text/plain; charset=UTF-8', xml: 'text/xml', svg: 'image/svg+xml', md: 'text/markdown', csv: 'text/csv',
};

function contentType(path: string): string {
  return TYPES[/\.(\w+)$/.exec(path)?.[1]?.toLowerCase() ?? ''] ?? 'text/plain; charset=UTF-8';
}

function hostOf(req: HttpRequest): string {
  return (req.headers?.host ?? req.host).toLowerCase().replace(/:\d+$/, '');
}

function nameMatches(pattern: string, host: string): boolean {
  if (!pattern.includes('*')) return pattern === host;
  return new RegExp(`^${pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^.]*')}$`).test(host);
}

/** Name-based virtual hosting: the vhost whose ServerName/ServerAlias matches, else the first for the port. */
export function selectVhost(cfg: ApacheConfig, port: number, host: string): VHost {
  const forPort = cfg.vhosts.filter((v) => v.port === port || v.port === 0);
  return forPort.find((v) => (v.serverName && nameMatches(v.serverName, host)) || v.serverAliases.some((a) => nameMatches(a, host))) ?? forPort[0] ?? cfg.main;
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

function mapPath(v: VHost, main: VHost, url: string): string | null {
  const aliases = [...v.aliases, ...main.aliases].sort((a, b) => b.url.length - a.url.length);
  for (const a of aliases) {
    const base = a.url.replace(/\/+$/, '');
    if (url === base || url.startsWith(`${base}/`) || (a.url.endsWith('/') && url.startsWith(a.url))) return under(a.path, url.slice(base.length));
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
  500: ['Internal Server Error', 'The server encountered an internal error or misconfiguration and was unable to complete your request.',
    'Please contact the server administrator at ADMIN to inform them of the time this error occurred, and the actions you performed just before this error.',
    'More information about this error may be available in the server error log.'],
};

interface Site { readonly cfg: ApacheConfig; readonly v: VHost; readonly fs: WebFs; readonly banner: string; readonly host: string; readonly port: number; readonly req: HttpRequest }

function defaultPage(s: Site, status: number, extra = ''): string {
  const [title = 'Error', ...msgs] = TEXTS[status] ?? [];
  const admin = s.v.serverAdmin ?? s.cfg.main.serverAdmin ?? 'webmaster@localhost';
  const sig = signature(s.cfg, s.banner, s.host, s.port);
  return page(`${status} ${title}`, '', h('h1', {}, title), ...msgs.map((m) => h('p', {}, m.replace('ADMIN', admin))), extra ? h('p', {}, extra) : null, sig ? h('hr') : null, sig ? h('address', {}, sig) : null);
}

/** Apache serves a local ErrorDocument through an internal redirect: its access rules (Require, .ht files) apply too. */
function localAllowed(s: Site, url: string, path: string): boolean {
  if (s.cfg.deniedFiles.some((re) => re.test(path.slice(path.lastIndexOf('/') + 1)))) return false;
  const r = resolveDir(s.cfg, s.v, parentOf(path), s.fs);
  return r.ok && authorize(r.e, s.req, s.fs, url, path).status === 0;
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

function redirectFor(list: readonly VHost['redirects'][number][], url: string, banner: string): HttpResponse | null {
  for (const r of list) {
    const base = r.url.replace(/\/+$/, '');
    if (url !== base && !url.startsWith(`${base}/`) && !(base === '' && url.startsWith('/'))) continue;
    const location = `${r.target.replace(/\/+$/, '')}${url.slice(base.length)}`;
    return respond(banner, r.status, page(`${r.status} Moved`, '', h('h1', {}, 'Moved'), h('p', {}, 'The document has moved ', h('a', { href: location }, 'here'), '.')), { location });
  }
  return null;
}

function decodePath(raw: string): string {
  try { return decodeURIComponent(raw); } catch { return raw; }
}

/** The directory's contents: its index, the autoindex listing or 403. */
function serveDir(s: Site, req: HttpRequest, url: string, path: string, e: Effective, fail: (o: Outcome) => HttpResponse): HttpResponse {
  if (!url.endsWith('/')) return respond(s.banner, 301, '', { location: `http://${req.headers?.host ?? req.host}${url}/` });
  for (const name of e.index) {
    const file = s.fs.read(`${path === '/' ? '' : path}/${name}`);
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
  const res = answer(cfg, fs, req, port, banner, ctx, seen);
  if (!ctx) return res;
  const v = selectVhost(cfg, port, hostOf(req));
  const [ip = '', clientPort = ''] = ctx.client.split(/:(?=\d+$)/);
  const hit: Hit = { req, res, ip, clientPort, port, serverName: v.serverName ?? cfg.serverName ?? '127.0.1.1', now: ctx.now, user: seen.user };
  for (const log of v.customLogs ?? cfg.main.customLogs ?? []) ctx.log(log.file, logLine(resolveFormat(cfg.logFormats, log.format), hit));
  return res;
}

function answer(cfg: ApacheConfig, fs: WebFs, req: HttpRequest, port: number, banner: string, ctx: ServeContext | undefined, seen: { user?: string }): HttpResponse {
  const v = selectVhost(cfg, port, hostOf(req));
  const s: Site = { cfg, v, fs, banner, host: v.serverName ?? hostOf(req), port, req };
  const url = decodePath(pathOnly(req.path));
  const moved = redirectFor([...v.redirects, ...cfg.main.redirects], url, banner);
  if (moved) return forMethod(req, moved);
  let docs: Readonly<Record<number, string>> = {};
  const fail = (o: Outcome): HttpResponse => {
    writeLog(s, ctx, o.status === 0 ? undefined : o.log);
    return errorPage(s, o.status, docs, o.status === 401 ? o.realm ?? '' : undefined);
  };
  const path = userPath(cfg, fs, url) ?? mapPath(v, cfg.main, url);
  if (path === null) return forMethod(req, fail({ status: 403 }));
  const kind = fs.kind(path);
  // A path that does not exist is walked whole, so its <Directory> sections (/home/*/public_html) apply: 404, not 403.
  const resolved = resolveDir(cfg, v, kind.ok && kind.value === 'file' ? parentOf(path) : path, fs);
  if (!resolved.ok) return forMethod(req, fail(resolved.outcome));
  const e = resolved.e;
  docs = e.errorDocs;
  if (e.requires?.some((l) => /^(valid-)?user$/i.test(l[0] ?? ''))) seen.user = basicAuth(req)?.user;
  const local = redirectFor(e.redirects, url, banner);
  if (local) return forMethod(req, local);
  const name = path.slice(path.lastIndexOf('/') + 1);
  if (cfg.deniedFiles.some((re) => re.test(name))) return forMethod(req, fail({ status: 403, log: { module: 'authz_core', level: 'error', message: `AH01630: client denied by server configuration: ${path}` } }));
  const allowed = authorize(e, req, fs, url, path);
  if (allowed.status !== 0) return forMethod(req, fail(allowed));
  if (!kind.ok) {
    if (kind.code === 'EACCES') return forMethod(req, fail({ status: 403, log: { module: 'core', level: 'error', message: `AH00035: access to ${url} denied (filesystem path '${path}') because search permissions are missing on a component of the path` } }));
    return forMethod(req, fail({ status: 404, log: { module: 'core', level: 'info', message: `AH00128: File does not exist: ${path}` } }));
  }
  if (kind.value === 'dir') return forMethod(req, serveDir(s, req, url, path, e, fail));
  const body = fs.read(path);
  return forMethod(req, body.ok ? respond(banner, 200, body.value, {}, contentType(path)) : fail({ status: body.code === 'EACCES' ? 403 : 404 }));
}
