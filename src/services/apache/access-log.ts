/**
 * mod_log_config: the access log of CustomLog/TransferLog, one line per request in a LogFormat (common, combined,
 * vhost_combined or a format written in place), as `[16/Dec/2026:10:12:01 +0100] "GET / HTTP/1.1" 200 …`.
 */
import { strftime } from '../../bash/prompt.ts';
import type { HttpRequest, HttpResponse } from '../../web/http.ts';
import { byteLength, pathOnly } from '../../web/http.ts';

/** What a log line can tell about one request. */
export interface Hit {
  readonly req: HttpRequest;
  readonly res: HttpResponse;
  readonly ip: string;
  readonly clientPort: string;
  readonly port: number;
  readonly serverName: string;
  readonly now: number;
  /** r->user: the Basic user a directory asking for one was sent (even when the password is wrong). */
  readonly user?: string;
}

const CLF = '%h %l %u %t "%r" %>s %b';
const TOKEN = /%(?:\{([^}]*)\})?[<>]?([a-zA-Z%])/g;

/** As ap_escape_logitem: quotes, backslashes and control characters cannot break the line. */
export const escapeLogItem = (v: string): string => v.replace(/["\\]/g, '\\$&').replace(/[\x00-\x1f\x7f]/g, (c) => `\\x${c.charCodeAt(0).toString(16).padStart(2, '0')}`);

/** The format a CustomLog names: a LogFormat nickname, else the text itself; TransferLog's ('') the last unnamed one. */
export function resolveFormat(formats: ReadonlyMap<string, string>, ref: string): string {
  return formats.get(ref) ?? (ref === '' ? CLF : ref);
}

function header(headers: Readonly<Record<string, string>> | undefined, name: string): string {
  const v = headers?.[name.toLowerCase()];
  return v === undefined || v === '' ? '-' : escapeLogItem(v);
}

// shortcut: %O and %b count the body only (no status line or headers); upgrade if a lab compares exact byte counts.
function field(h: Hit, name: string | undefined, code: string): string {
  const bytes = byteLength(h.res.body, h.res.contentType);
  const query = /\?.*$/.exec(h.req.path)?.[0] ?? '';
  const values: Readonly<Record<string, () => string>> = {
    h: () => h.ip, a: () => h.ip, A: () => '-', l: () => '-', u: () => (h.user ? escapeLogItem(h.user) : '-'),
    t: () => `[${strftime('%d/%b/%Y:%H:%M:%S %z', h.now)}]`, r: () => escapeLogItem(`${h.req.method} ${h.req.path} HTTP/1.1`),
    s: () => String(h.res.status), b: () => (bytes ? String(bytes) : '-'), B: () => String(bytes), O: () => String(bytes),
    v: () => h.serverName, V: () => h.serverName, p: () => String(h.port), U: () => escapeLogItem(pathOnly(h.req.path)),
    q: () => escapeLogItem(query), m: () => h.req.method, H: () => 'HTTP/1.1', P: () => '2318', T: () => '0', D: () => '0',
    i: () => header(h.req.headers, name ?? ''), o: () => header(h.res.headers, name ?? ''), '%': () => '%',
  };
  if (code === 'p' && name === 'remote') return h.clientPort;
  return values[code]?.() ?? '-';
}

export function logLine(format: string, hit: Hit): string {
  return format.replace(TOKEN, (_, name: string | undefined, code: string) => field(hit, name, code));
}
