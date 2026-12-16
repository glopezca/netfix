/**
 * What applies to a directory, as Apache merges it: from / down, each level's <Directory> sections (wildcards too, as
 * /home/*\/public_html), then its .htaccess when AllowOverride lets it (each directive checked against its class:
 * «… not allowed here» is a 500, as in Apache); then Require, with Basic authentication against an AuthUserFile.
 */
import { matchPattern } from '../../bash/glob.ts';
import type { HttpRequest } from '../../web/http.ts';
import { basicAuth } from '../../web/http.ts';
import { directiveModule } from './directives.ts';
import { moduleName, serverPath, words } from './conf.ts';
import type { ApacheConfig, Auth, DirBlock, VHost } from './model.ts';
import type { WebFs } from './serve.ts';
import { verifyHash } from './htpasswd-hash.ts';

export interface Effective {
  indexes: boolean;
  denyAll: boolean;
  index: readonly string[];
  overrides: ReadonlySet<string>;
  auth: Auth;
  requires?: readonly string[][];
  readonly errorDocs: Record<number, string>;
  readonly redirects: { readonly url: string; readonly target: string; readonly status: number }[];
}

/** An error log entry: its module and level, and the message. */
export interface LogEntry { readonly module: string; readonly level: string; readonly message: string }
export type Outcome = { readonly status: 0 } | { readonly status: 401 | 403 | 404 | 500; readonly log?: LogEntry; readonly realm?: string };

/** The class AllowOverride must grant for each directive a .htaccess may hold (the rest are server configuration only). */
const CLASS: Readonly<Record<string, string>> = Object.fromEntries([
  ...['authtype', 'authname', 'authuserfile', 'authgroupfile', 'require', 'authbasicprovider', 'authbasicauthoritative', 'authmerging'].map((d) => [d, 'authconfig']),
  ...['errordocument', 'redirect', 'redirectmatch', 'redirectpermanent', 'redirecttemp', 'rewriteengine', 'rewriterule', 'rewritecond', 'rewritebase', 'rewriteoptions',
    'addtype', 'addhandler', 'addcharset', 'addencoding', 'addlanguage', 'adddefaultcharset', 'forcetype', 'sethandler', 'removetype', 'removehandler', 'header',
    'requestheader', 'setenv', 'unsetenv', 'setenvif', 'setenvifnocase', 'browsermatch', 'browsermatchnocase', 'defaultlanguage'].map((d) => [d, 'fileinfo']),
  ...['directoryindex', 'indexoptions', 'indexignore', 'indexorderdefault', 'headername', 'readmename', 'adddescription', 'addicon', 'addiconbytype', 'addiconbyencoding',
    'addalt', 'addaltbytype', 'addaltbyencoding', 'defaulticon', 'fallbackresource', 'directoryslash', 'expiresactive', 'expiresbytype', 'expiresdefault'].map((d) => [d, 'indexes']),
  ...['order', 'allow', 'deny', 'satisfy'].map((d) => [d, 'limit']),
  ...['options', 'xbithack'].map((d) => [d, 'options']),
]);
const NAMES: Readonly<Record<string, string>> = { options: 'Options', directoryindex: 'DirectoryIndex', require: 'Require', errordocument: 'ErrorDocument' };
const IGNORED_SECTIONS = ['files', 'filesmatch', 'limit', 'limitexcept', 'ifdefine', 'ifversion', 'requireall', 'requireany', 'if', 'else', 'elseif'];

/** Whether a <Directory> path (wildcards in its components) names exactly `dir`. */
function names(block: DirBlock, dir: string): boolean {
  if (block.regex) return false;
  if (!/[*?[]/.test(block.path)) return block.path === dir;
  const a = block.path.split('/');
  const b = dir.split('/');
  return a.length === b.length && a.every((seg, i) => matchPattern(seg, b[i] ?? ''));
}

function applyOptions(e: Effective, args: readonly string[]): void {
  if (args.every((a) => !/^[+-]/.test(a))) e.indexes = false;
  for (const a of args) {
    const n = a.replace(/^[+-]/, '').toLowerCase();
    if (n === 'none') e.indexes = false;
    else if (n === 'all' || n === 'indexes') e.indexes = !a.startsWith('-');
  }
}

function applyBlock(e: Effective, b: DirBlock): void {
  if (b.options.indexes !== undefined) e.indexes = b.options.indexes;
  if (b.access) e.denyAll = b.access === 'denied';
  if (b.directoryIndex) e.index = b.directoryIndex;
  if (b.overrides) e.overrides = b.overrides;
  if (b.auth) e.auth = { ...e.auth, ...b.auth };
  if (b.requires) e.requires = b.requires;
}

function redirectOf(name: string, args: readonly string[]): Effective['redirects'][number] {
  const three = args.length === 3;
  const first = args[0]?.toLowerCase() ?? '';
  const status = name === 'redirectpermanent' || (three && first === 'permanent') ? 301 : three && /^\d{3}$/.test(first) ? Number(first) : 302;
  const [url = '', target = ''] = three ? args.slice(1) : args;
  return { url, target, status };
}

/** One .htaccess directive, already allowed. */
function applyDirective(e: Effective, name: string, args: readonly string[], requires: string[][]): void {
  switch (name) {
    case 'options': applyOptions(e, args); break;
    case 'directoryindex': e.index = args; break;
    case 'require': requires.push([...args]); break;
    case 'deny': if (args.join(' ').toLowerCase() === 'from all') e.denyAll = true; break;
    case 'allow': if (args.join(' ').toLowerCase() === 'from all') e.denyAll = false; break;
    case 'authtype': e.auth = { ...e.auth, type: args[0] }; break;
    case 'authname': e.auth = { ...e.auth, name: args[0] }; break;
    case 'authuserfile': e.auth = { ...e.auth, userFile: serverPath(args[0] ?? '') }; break;
    case 'errordocument': e.errorDocs[Number(args[0])] = args.slice(1).join(' '); break;
    case 'redirect': case 'redirectpermanent': case 'redirecttemp': e.redirects.push(redirectOf(name, args)); break;
    default: break;
  }
}

/** A section line of a .htaccess: whether what follows is skipped, or the error of an unknown one. */
function section(cfg: ApacheConfig, line: string, skip: boolean[]): string | null {
  const [sec = '', arg = ''] = words(line.slice(1).replace(/>\s*$/, ''));
  const lower = sec.toLowerCase();
  if (lower === 'ifmodule') {
    const on = cfg.modules.has(moduleName(arg));
    skip.push((skip.at(-1) ?? false) || (arg.startsWith('!') ? on : !on));
    return null;
  }
  if (IGNORED_SECTIONS.includes(lower)) { skip.push(true); return null; }
  return `Invalid command '<${sec}', perhaps misspelled or defined by a module not included in the server configuration`;
}

/** Reads one .htaccess into `e`; the error Apache logs (core:alert) when a line is not allowed or not known. */
function readHtaccess(cfg: ApacheConfig, e: Effective, text: string): string | null {
  const requires: string[][] = [];
  const skip: boolean[] = [];
  for (const raw of text.replace(/\\\n/g, ' ').split('\n')) {
    const t = raw.trim();
    if (t === '' || t.startsWith('#')) continue;
    if (t.startsWith('</')) { skip.pop(); continue; }
    if (t.startsWith('<')) {
      const bad = section(cfg, t, skip);
      if (bad) return bad;
      continue;
    }
    if (skip.at(-1)) continue;
    const [name = '', ...args] = words(t);
    const lower = name.toLowerCase();
    const mod = directiveModule(lower);
    if (mod === undefined || !cfg.modules.has(mod)) return `Invalid command '${name}', perhaps misspelled or defined by a module not included in the server configuration`;
    const cls = CLASS[lower];
    if (!cls || !e.overrides.has(cls)) return `${NAMES[lower] ?? name} not allowed here`;
    applyDirective(e, lower, args, requires);
  }
  if (requires.length) e.requires = requires;
  return null;
}

export type Resolved = { readonly ok: true; readonly e: Effective } | { readonly ok: false; readonly outcome: Outcome };

/** Everything that applies to `dir` (a directory, after Alias/UserDir mapping). */
export function resolveDir(cfg: ApacheConfig, v: VHost, dir: string, fs: WebFs): Resolved {
  const e: Effective = { indexes: false, denyAll: false, index: v.directoryIndex ?? cfg.directoryIndex, overrides: new Set(), auth: {}, errorDocs: {}, redirects: [] };
  const parts = dir.split('/').filter(Boolean);
  for (let i = 0; i <= parts.length; i++) {
    const level = `/${parts.slice(0, i).join('/')}`;
    for (const b of [...cfg.directories, ...v.directories]) if (names(b, level)) applyBlock(e, b);
    if (e.overrides.size === 0) continue;
    const file = `${level === '/' ? '' : level}/${cfg.accessFileName}`;
    const read = fs.read(file);
    if (!read.ok) {
      if (read.code !== 'EACCES') continue;
      const message = `AH00529: ${file} pcfg_openfile: unable to check htaccess file, ensure it is readable and that '${level === '/' ? '/' : `${level}/`}' is executable`;
      return { ok: false, outcome: { status: 403, log: { module: 'core', level: 'crit', message } } };
    }
    const bad = readHtaccess(cfg, e, read.value);
    if (bad) return { ok: false, outcome: { status: 500, log: { module: 'core', level: 'alert', message: `${file}: ${bad}` } } };
  }
  e.indexes &&= cfg.modules.has('autoindex');
  return { ok: true, e };
}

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

/** Require (mod_authz_core: any line suffices) and Deny from all (mod_access_compat). */
export function authorize(e: Effective, req: HttpRequest, fs: WebFs, url: string, path: string): Outcome {
  const denied = (module: string): Outcome => ({ status: 403, log: { module, level: 'error', message: `AH01630: client denied by server configuration: ${path}` } });
  if (e.denyAll) return denied('access_compat');
  const lines = (e.requires ?? []).map((l) => l.map((w) => w.toLowerCase()));
  const needsUser = (l: readonly string[]): boolean => l[0] === 'user' || l[0] === 'valid-user';
  if (lines.length === 0 || lines.some((l) => !needsUser(l) && !(l[0] === 'all' && l[1] === 'denied'))) return { status: 0 };
  if (!lines.some(needsUser)) return denied('authz_core');
  const who = authenticate(e, req, fs, url);
  if (typeof who !== 'string') return who;
  const allowed = (e.requires ?? []).some((l) => l[0]?.toLowerCase() === 'valid-user' || (l[0]?.toLowerCase() === 'user' && l.slice(1).includes(who)));
  if (allowed) return { status: 0 };
  return { status: 401, realm: e.auth.name ?? '', log: { module: 'authz_core', level: 'error', message: `AH01631: user ${who}: authorization failure for "${url}": ` } };
}
