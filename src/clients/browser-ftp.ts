/**
 * 0.130.0: the browser as an FTP client, as browsers were until 2021 (Chrome 88, Firefox 90 removed it):
 * ftp://[user[:password]@]host[:port]/path. Anonymous unless the URL or a login gives a user (530 asks for one);
 * passive mode only, as Chrome (Firefox's network.ftp.passive was on too); the path is relative to the login folder
 * (RFC 1738). A folder is an «Index of» page with links, a file is shown as the browser would.
 */
import type { Host } from '../devices/host.ts';
import type { Steps } from '../net/live-wait.ts';
import type { SftpEntry } from '../net/packets.ts';
import { ftpLoginSteps } from './ftp-client.ts';
import type { FtpSession } from './ftp-client.ts';
import { respond } from '../web/http.ts';
import type { HttpResponse } from '../web/http.ts';
import { escapeHtml } from '../web/html.ts';
import { t } from '../i18n/t.ts';

export interface FtpLoginData {
  readonly user: string;
  readonly password: string;
}

export type FtpBrowse =
  | { readonly kind: 'page'; readonly url: string; readonly response: HttpResponse; readonly ip: number }
  | { readonly kind: 'auth'; readonly url: string; readonly realm: string; readonly failed: boolean }
  | { readonly kind: 'error'; readonly url: string; readonly code: number; readonly message: string };

/** What Firefox sent as the anonymous password. */
const ANON_PASSWORD = 'mozilla@example.com';
const FTP_URL = /^ftp:\/\/(?:([^:@/]*)(?::([^@/]*))?@)?([^/:?#]+)(?::(\d{1,5}))?(\/[^?#]*)?/i;

export interface FtpUrl {
  readonly user?: string;
  readonly password?: string;
  readonly host: string;
  readonly port: number;
  /** Decoded, '' for the login folder. */
  readonly path: string;
}

const decode = (s: string): string => {
  try { return decodeURIComponent(s); } catch { return s; }
};

export function parseFtpUrl(url: string): FtpUrl | null {
  const m = FTP_URL.exec(url.trim());
  if (!m?.[3]) return null;
  const port = Number(m[4] ?? 21);
  if (port < 1 || port > 65535) return null;
  return {
    ...(m[1] ? { user: decode(m[1]) } : {}), ...(m[2] !== undefined ? { password: decode(m[2]) } : {}),
    host: m[3].toLowerCase(), port, path: decode((m[5] ?? '/').slice(1)),
  };
}

/** "host:port", the key of a saved FTP login. */
export const ftpOrigin = (u: FtpUrl): string => `${u.host}:${u.port}`;

/** The URL of an entry, without the password (the browser keeps it per site). */
function entryUrl(u: FtpUrl, user: string, path: string): string {
  const who = user === 'anonymous' ? '' : `${encodeURIComponent(user)}@`;
  const port = u.port === 21 ? '' : `:${u.port}`;
  return `ftp://${who}${u.host}${port}/${path.split('/').map(encodeURIComponent).join('/')}`;
}

const SIZE_UNITS = ['B', 'KB', 'MB', 'GB'];
function size(n: number): string {
  let v = n;
  let i = 0;
  while (v >= 1024 && i < SIZE_UNITS.length - 1) { v /= 1024; i++; }
  return `${i === 0 ? v : v.toFixed(1)} ${SIZE_UNITS[i]}`;
}

export function indexPage(u: FtpUrl, user: string, shown: string, entries: readonly SftpEntry[], banner: string): HttpResponse {
  const dir = u.path.replace(/\/?$/, '/').replace(/^\/$/, '');
  const row = (e: SftpEntry): string => {
    const name = e.kind === 'dir' ? `${e.name}/` : e.name;
    // A listing from outside the page may carry anything: only finite numbers are drawn (review).
    const when = new Date(Number(e.mtime));
    const date = Number.isNaN(when.getTime()) ? '' : when.toISOString().slice(0, 16).replace('T', ' ');
    return `<tr><td><a href="${escapeHtml(entryUrl(u, user, `${dir}${name}`))}">${escapeHtml(name)}</a></td><td>${e.kind === 'dir' || !Number.isFinite(e.size) ? '' : escapeHtml(size(e.size))}</td><td>${date}</td></tr>`;
  };
  const up = dir ? `<p><a href="${escapeHtml(entryUrl(u, user, dir.replace(/[^/]*\/$/, '')))}">${escapeHtml(t('ftpb.up'))}</a></p>` : '';
  const sorted = [...entries].sort((a, b) => Number(b.kind === 'dir') - Number(a.kind === 'dir') || a.name.localeCompare(b.name));
  const title = t('ftpb.index', { path: shown });
  return respond(banner, 200, `<!DOCTYPE html><html><head><title>${escapeHtml(title)}</title></head><body><h1>${escapeHtml(title)}</h1>${up}`
    + `<table><thead><tr><th>${escapeHtml(t('ftpb.name'))}</th><th>${escapeHtml(t('ftpb.size'))}</th><th>${escapeHtml(t('ftpb.date'))}</th></tr></thead><tbody>${sorted.map(row).join('')}</tbody></table></body></html>`);
}

/** shortcut: only .html/.htm is rendered, any other file is shown as text (no images or downloads over FTP). */
const typeOf = (path: string): string => (/\.html?$/i.test(path) ? 'text/html; charset=UTF-8' : 'text/plain; charset=UTF-8');

/** What the session answers for the path: a folder's listing or a file's content. */
function* fetchSteps(s: FtpSession, url: string, u: FtpUrl, user: string, banner: string): Steps<FtpBrowse> {
  const target = s.abs(u.path);
  const cd = u.path === '' ? { status: 'ok' as const } : yield* s.cdSteps(target);
  if (cd.status === 'ok') {
    const list = yield* s.requestSteps({ op: 'list', path: s.cwd });
    if (list.status !== 'ok') return { kind: 'error', url, code: 7, message: list.message ?? 'Failed to list the directory.' };
    return { kind: 'page', url, response: indexPage(u, user, s.cwd, list.entries ?? [], banner), ip: s.ip };
  }
  const file = yield* s.requestSteps({ op: 'read', path: target });
  if (file.status !== 'ok') return { kind: 'error', url, code: 7, message: file.message ?? `550 Failed to open file.` };
  return { kind: 'page', url, response: respond(banner, 200, file.data ?? '', {}, typeOf(target)), ip: s.ip };
}

/** Opens an ftp:// URL: logs in (the URL's user, a saved one, or anonymous), then lists or reads in passive mode. */
export function* ftpBrowseSteps(host: Host, url: string, saved?: FtpLoginData): Steps<FtpBrowse> {
  const u = parseFtpUrl(url);
  if (!u) return { kind: 'error', url, code: 3, message: t('ftpb.badUrl') };
  const user = u.user ?? saved?.user ?? 'anonymous';
  const password = u.password ?? (saved && saved.user === user ? saved.password : user === 'anonymous' ? ANON_PASSWORD : '');
  const login = yield* ftpLoginSteps(host, u.host, u.port, user, password);
  const last = login.lines[login.lines.length - 1] ?? '';
  if (!login.session) {
    if (/^530 /.test(last)) return { kind: 'auth', url, realm: `FTP ${u.host}`, failed: user !== 'anonymous' || saved !== undefined };
    return { kind: 'error', url, code: last.startsWith('ftp:') && /Name or service|resolve/i.test(last) ? 6 : 7, message: last };
  }
  const s = login.session;
  s.dataMode = 'passive';
  s.fallback = false;
  let refused = '';
  s.onExchange = (command, reply) => { if (/^(PASV|EPSV)/.test(command) && /^[45]/.test(reply)) refused = reply; };
  yield* s.startSteps();
  const banner = (login.lines[0] ?? '').replace(/^220 /, '') || 'FTP';
  const r = yield* fetchSteps(s, url, u, user, banner);
  return refused && r.kind === 'error' ? { ...r, message: `${refused} ${t('ftpb.passiveOnly')}` } : r;
}
