/**
 * mod_proxy_fcgi (0.121.0): Apache hands a request to a FastCGI server instead of serving the file, through
 * `SetHandler "proxy:unix:/run/app/app.sock|fcgi://localhost"` in a <FilesMatch>,
 * `ProxyPassMatch "^/(.*\.fcgi)$" "fcgi://127.0.0.1:9000/var/www/html/$1"` or `ProxyPass`. Netfix has no FastCGI server:
 * an extension registers one (registerFastCgi, devices/server-web.ts) and answers with the CGI output (headers, a blank
 * line, the body) and what it wrote to stderr; with nothing listening at the address, Apache answers 503 and logs why.
 */
import type { HttpRequest, HttpResponse } from '../../web/http.ts';
import { pathOnly, respond } from '../../web/http.ts';
import type { ApacheConfig, ProxyRule, VHost } from './model.ts';
import type { LogEntry } from './htaccess.ts';

export interface FastCgiRequest {
  /** Where Apache connects: `unix:/run/app/app.sock` or `127.0.0.1:9000`. */
  readonly address: string;
  /** The CGI variables: SCRIPT_FILENAME, SCRIPT_NAME, QUERY_STRING, REQUEST_METHOD, REMOTE_ADDR, HTTP_*… */
  readonly params: Readonly<Record<string, string>>;
  /** The request's body (FastCGI's stdin). */
  readonly body: string;
}

/** What the FastCGI server wrote: CGI output on stdout, messages on stderr (Apache logs them). */
export interface FastCgiAnswer {
  readonly stdout: string;
  readonly stderr?: string;
}

/** The FastCGI server listening at `r.address` on `host` answers, or null when none does. */
export type FastCgiBackend = (host: object, r: FastCgiRequest) => FastCgiAnswer | null;

/** Where a request goes: the backend's address and the script it runs. */
export interface FastCgiTarget {
  readonly address: string;
  readonly script: string;
  /** The URL that maps to the script (SCRIPT_NAME). */
  readonly scriptName: string;
}

const DEFAULT_FCGI_PORT = 8000; // mod_proxy_fcgi's, when the URL has none

/** `unix:/path|fcgi://host/rest` or `fcgi://host:port/rest`: the address and the rest; null when it is not a URL. */
function parseUrl(url: string): { address: string; rest: string; scheme: string } | null {
  const unix = /^unix:([^|]+)\|(\w+):\/\/[^/]*(.*)$/i.exec(url);
  if (unix) return { address: `unix:${unix[1] ?? ''}`, rest: unix[3] ?? '', scheme: (unix[2] ?? '').toLowerCase() };
  const tcp = /^(\w+):\/\/([^/:]+)(?::(\d+))?(.*)$/.exec(url);
  if (!tcp) return null;
  return { address: `${tcp[2] ?? ''}:${tcp[3] ?? DEFAULT_FCGI_PORT}`, rest: tcp[4] ?? '', scheme: (tcp[1] ?? '').toLowerCase() };
}

/** The handler of the last <Files>/<FilesMatch> that sets one for this file's name. */
export function handlerOf(cfg: ApacheConfig, path: string): string | undefined {
  const name = path.slice(path.lastIndexOf('/') + 1);
  return cfg.fileRules.filter((r) => r.handler !== undefined && r.match(name)).at(-1)?.handler;
}

/** SetHandler "proxy:…" for a file Apache found: the backend, or null when the handler is not FastCGI. */
export function handlerTarget(handler: string | undefined, path: string, url: string): FastCgiTarget | null {
  if (!handler?.toLowerCase().startsWith('proxy:')) return null;
  const p = parseUrl(handler.slice('proxy:'.length));
  return p?.scheme === 'fcgi' ? { address: p.address, script: path, scriptName: url } : null;
}

/** ProxyPass / ProxyPassMatch of the virtual host (then the server) for this URL, as mod_proxy maps it. */
export function proxyTarget(v: VHost, main: VHost, url: string): (FastCgiTarget & { readonly scheme: string; readonly url: string }) | null {
  for (const rule of [...(v.proxies ?? []), ...(v === main ? [] : main.proxies ?? [])]) {
    const mapped = mapProxy(rule, url);
    if (mapped === null) continue;
    const p = parseUrl(mapped);
    if (!p) return null;
    return { address: p.address, script: decodeURIComponent(pathOnly(p.rest)), scriptName: url, scheme: p.scheme, url: mapped };
  }
  return null;
}

function mapProxy(rule: ProxyRule, url: string): string | null {
  if (rule.regex) {
    const m = rule.regex.exec(url);
    return m ? rule.target.replace(/\$(\d)/g, (_, n: string) => m[Number(n)] ?? '') : null;
  }
  if (url !== rule.url && !url.startsWith(rule.url.endsWith('/') ? rule.url : `${rule.url}/`)) return null;
  return rule.target + url.slice(rule.url.length);
}

/** Who asked, and the site that answers (for the CGI variables). */
export interface CgiSite {
  readonly client: string;
  readonly local?: string;
  readonly port: number;
  readonly host: string;
  readonly root: string;
  readonly banner: string;
}

/** The CGI variables Apache sends (RFC 3875, plus SCRIPT_FILENAME and REQUEST_URI). */
export function fastCgiParams(req: HttpRequest, t: FastCgiTarget, site: CgiSite): Record<string, string> {
  const [ip = '', clientPort = ''] = site.client.split(/:(?=\d+$)/);
  const params: Record<string, string> = {
    GATEWAY_INTERFACE: 'CGI/1.1', SERVER_SOFTWARE: site.banner, SERVER_PROTOCOL: 'HTTP/1.1', REQUEST_METHOD: req.method,
    REQUEST_URI: req.path, QUERY_STRING: /\?(.*)$/s.exec(req.path)?.[1] ?? '', SCRIPT_FILENAME: t.script, SCRIPT_NAME: t.scriptName,
    DOCUMENT_ROOT: site.root, REMOTE_ADDR: ip, REMOTE_PORT: clientPort, SERVER_ADDR: site.local ?? '', SERVER_PORT: String(site.port),
    SERVER_NAME: site.host, REQUEST_SCHEME: 'http', CONTENT_LENGTH: String(req.body?.length ?? 0),
  };
  for (const [k, v] of Object.entries(req.headers ?? {})) params[`HTTP_${k.toUpperCase().replace(/-/g, '_')}`] = v;
  if (req.headers?.['content-type']) params['CONTENT_TYPE'] = req.headers['content-type'];
  return params;
}

/** Apache's answer from the CGI output: Status, Content-Type and Location headers, the rest passed on. */
export function fromCgi(banner: string, stdout: string): HttpResponse {
  const split = /\r?\n\r?\n/.exec(stdout);
  const head = split ? stdout.slice(0, split.index) : '';
  const body = split ? stdout.slice(split.index + split[0].length) : stdout;
  let status = 200;
  let type = 'text/html; charset=UTF-8';
  const headers: Record<string, string> = {};
  for (const line of head.split(/\r?\n/)) {
    const m = /^([^:]+):\s*(.*)$/.exec(line);
    if (!m) continue;
    const name = (m[1] ?? '').toLowerCase();
    const value = m[2] ?? '';
    if (name === 'status') status = Number(/^\d{3}/.exec(value)?.[0] ?? 200);
    else if (name === 'content-type') type = value;
    else headers[name] = value;
  }
  if (headers['location'] && status === 200) status = 302;
  return respond(banner, status, body, headers, type);
}

/** What Apache logs when nothing listens at the backend's address (then 503). */
export function noBackend(address: string): LogEntry {
  return address.startsWith('unix:')
    ? { module: 'proxy', level: 'error', message: `(2)No such file or directory: AH02454: FCGI: attempt to connect to Unix domain socket ${address.slice(5)} (localhost:${DEFAULT_FCGI_PORT}) failed` }
    : { module: 'proxy', level: 'error', message: `(111)Connection refused: AH00957: FCGI: attempt to connect to ${address} (${address}) failed` };
}

/** proxy_fcgi is not loaded for an fcgi:// URL (ProxyPass to it, mod_proxy alone): a 500. */
export function noProtocol(url: string): LogEntry {
  return { module: 'proxy', level: 'warn', message: `AH01144: No protocol handler was valid for the URL ${url} (scheme 'fcgi'). If you are using a DSO version of mod_proxy, make sure the proxy submodules are included in the configuration using LoadModule.` };
}

/** What the FastCGI server wrote to stderr, as Apache logs it. */
export function stderrEntry(text: string): LogEntry {
  return { module: 'proxy_fcgi', level: 'error', message: `AH01071: Got error '${text.trim().replace(/\n/g, '\\n')}'` };
}

/** Apache's side of a FastCGI request: the backend's answer, or the 503 and what goes to the error log. */
export function callFastCgi(backend: ((r: FastCgiRequest) => FastCgiAnswer | null) | undefined, req: HttpRequest, t: FastCgiTarget, site: CgiSite):
  { readonly res: HttpResponse; readonly log: readonly LogEntry[] } | { readonly status: 503; readonly log: readonly LogEntry[] } {
  const answer = backend?.({ address: t.address, params: fastCgiParams(req, t, site), body: req.body ?? '' }) ?? null;
  if (!answer) {
    const peer = t.address.startsWith('unix:') ? 'httpd-UDS:0' : t.address.split(':')[0] ?? '';
    return { status: 503, log: [noBackend(t.address), { module: 'proxy_fcgi', level: 'error', message: `AH01079: failed to make connection to backend: ${peer}` }] };
  }
  return { res: fromCgi(site.banner, answer.stdout), log: answer.stderr ? [stderrEntry(answer.stderr)] : [] };
}
