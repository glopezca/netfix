/**
 * Access control of a request: Require (mod_authz_core: any line suffices) with all granted|denied, ip, local, user
 * and valid-user (Basic authentication against an AuthUserFile, mod_authn_file), and Deny from all (mod_access_compat).
 */
import type { HttpRequest } from '../../web/http.ts';
import { basicAuth } from '../../web/http.ts';
import { parseIp } from '../../core/ip.ts';
import type { Effective, Outcome } from './htaccess.ts';
import type { WebFs } from './serve.ts';
import { verifyHash } from './htpasswd-hash.ts';

/** The password check of mod_authn_file: the user's line of the file, its hash checked. */
function authenticate(e: Effective, req: HttpRequest, fs: WebFs, url: string): Outcome | string {
  const err = (status: 401 | 500, module: string, message?: string): Outcome => ({ status, realm: e.auth.name ?? '', log: message ? { module, level: 'error', message } : undefined });
  if (!e.auth.type) return err(500, 'authz_core', 'AH01796: AuthType not set!');
  const creds = basicAuth(req);
  if (!creds) return err(401, 'auth_basic');
  if (!e.auth.userFile) return err(500, 'authn_file', 'AH01619: AuthUserFile not specified in the configuration');
  const file = fs.read(e.auth.userFile);
  if (!file.ok) return err(500, 'authn_file', `AH01620: Could not open password file: ${e.auth.userFile}`);
  const line = file.value.split('\n').find((l) => l.startsWith(`${creds.user}:`));
  if (!line) return err(401, 'auth_basic', `AH01618: user ${creds.user} not found: ${url}`);
  if (!verifyHash(line.slice(creds.user.length + 1).trim(), creds.password)) return err(401, 'auth_basic', `AH01617: user ${creds.user}: authentication failure for "${url}": Password Mismatch`);
  return creds.user;
}

/** Require ip: a full address, a partial one (10.0.0), a network with /bits or /netmask. */
export function ipMatches(spec: string, client: string): boolean {
  const ip = parseIp(client);
  if (ip === null) return false;
  const [net = '', mask] = spec.split('/');
  const parts = net.split('.').filter(Boolean);
  const base = parseIp([...parts, '0', '0', '0', '0'].slice(0, 4).join('.'));
  if (base === null) return false;
  const bits = mask === undefined ? parts.length * 8 : /^\d+$/.test(mask) ? Number(mask) : null;
  const m = bits === null ? parseIp(mask ?? '') : bits === 0 ? 0 : (0xffffffff << (32 - Math.min(bits, 32))) >>> 0;
  if (m === null) return false;
  return ((ip & m) >>> 0) === ((base & m) >>> 0);
}

/** Whether one Require line (lower case) lets the client in without a user: true, false, or 'user' when it needs one. */
function lineGrants(l: readonly string[], ip: string): boolean | 'user' {
  const [kind, ...args] = l;
  if (kind === 'all') return args[0] === 'granted';
  if (kind === 'ip') return args.some((a) => ipMatches(a, ip));
  if (kind === 'local') return ip.startsWith('127.');
  if (kind === 'user' || kind === 'valid-user') return 'user';
  return false; // host, env, expr, group: not simulated
}

export function authorize(e: Effective, req: HttpRequest, fs: WebFs, url: string, path: string, ip: string): Outcome {
  const denied = (module: string): Outcome => ({ status: 403, log: { module, level: 'error', message: `AH01630: client denied by server configuration: ${path}` } });
  if (e.denyAll) return denied('access_compat');
  const lines = (e.requires ?? []).map((l) => l.map((w) => w.toLowerCase()));
  if (lines.length === 0) return { status: 0 };
  const grants = lines.map((l) => lineGrants(l, ip));
  if (grants.includes(true)) return { status: 0 };
  if (!grants.includes('user')) return denied('authz_core');
  const who = authenticate(e, req, fs, url);
  if (typeof who !== 'string') return who;
  const allowed = (e.requires ?? []).some((l) => l[0]?.toLowerCase() === 'valid-user' || (l[0]?.toLowerCase() === 'user' && l.slice(1).includes(who)));
  if (allowed) return { status: 0 };
  return { status: 401, realm: e.auth.name ?? '', log: { module: 'authz_core', level: 'error', message: `AH01631: user ${who}: authorization failure for "${url}": ` } };
}
