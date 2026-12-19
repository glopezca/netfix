/**
 * What applies to a directory, as Apache merges it: from / down, each level's <Directory> sections (wildcards too, as
 * /home/*\/public_html), then its .htaccess when AllowOverride lets it (each directive checked against its class:
 * «… not allowed here» is a 500, as in Apache); <DirectoryMatch> and <Directory ~> last. A .htaccess may hold
 * <Files>/<FilesMatch> with Require, RedirectMatch and mod_rewrite (merged per directory as Apache, rewrite.ts mergePerDir).
 */
import { matchPattern } from '../../bash/glob.ts';
import { directiveModule } from './directives.ts';
import { fileMatcher, moduleName, redirectOf, serverPath, words } from './conf.ts';
import type { ApacheConfig, Auth, DirBlock, FileRule, Redirect, VHost } from './model.ts';
import type { WebFs } from './serve.ts';
import { addRewrite, mergePerDir, newRewriteSet } from './rewrite.ts';
import type { RewriteSet } from './rewrite.ts';

export interface Effective {
  indexes: boolean;
  /** Options FollowSymLinks (or SymLinksIfOwnerMatch): per-directory RewriteRule needs it. */
  symlinks: boolean;
  denyAll: boolean;
  index: readonly string[];
  overrides: ReadonlySet<string>;
  auth: Auth;
  requires?: readonly string[][];
  readonly errorDocs: Record<number, string>;
  readonly redirects: Redirect[];
  readonly fileRules: FileRule[];
  rewrite?: RewriteSet;
  /** The directory the rewrite rules belong to (their paths are relative to it). */
  rewriteDir?: string;
}

/** An error log entry: its module and level, and the message. */
export interface LogEntry { readonly module: string; readonly level: string; readonly message: string }
export type Outcome = { readonly status: 0 } | { readonly status: 401 | 403 | 404 | 410 | 500 | 503; readonly log?: LogEntry; readonly realm?: string };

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
const NAMES: Readonly<Record<string, string>> = { options: 'Options', directoryindex: 'DirectoryIndex', require: 'Require', errordocument: 'ErrorDocument', rewriterule: 'RewriteRule' };
const IGNORED_SECTIONS = ['limit', 'limitexcept', 'ifdefine', 'ifversion', 'requireall', 'requireany', 'if', 'else', 'elseif'];
const REWRITE = new Set(['rewriteengine', 'rewriterule', 'rewritecond', 'rewritebase', 'rewriteoptions']);

/** Whether a <Directory> path (wildcards in its components) names exactly `dir`. */
function names(block: DirBlock, dir: string): boolean {
  if (block.regex) return false;
  if (!/[*?[]/.test(block.path)) return block.path === dir;
  const a = block.path.split('/');
  const b = dir.split('/');
  return a.length === b.length && a.every((seg, i) => matchPattern(seg, b[i] ?? ''));
}

function applyOptions(e: Effective, args: readonly string[]): void {
  if (args.every((a) => !/^[+-]/.test(a))) { e.indexes = false; e.symlinks = false; }
  for (const a of args) {
    const n = a.replace(/^[+-]/, '').toLowerCase();
    const on = !a.startsWith('-');
    if (n === 'none') { e.indexes = false; e.symlinks = false; }
    if (n === 'all' || n === 'indexes') e.indexes = on;
    if (n === 'all' || n === 'followsymlinks' || n === 'symlinksifownermatch') e.symlinks = on;
  }
}

function applyBlock(e: Effective, b: DirBlock, level: string): void {
  if (b.options.indexes !== undefined) e.indexes = b.options.indexes;
  if (b.options.symlinks !== undefined) e.symlinks = b.options.symlinks;
  if (b.access) e.denyAll = b.access === 'denied';
  if (b.directoryIndex) e.index = b.directoryIndex;
  if (b.overrides) e.overrides = b.overrides;
  if (b.auth) e.auth = { ...e.auth, ...b.auth };
  if (b.requires) e.requires = b.requires;
  if (b.rewrite) { e.rewrite = mergePerDir(e.rewrite, b.rewrite); e.rewriteDir = level; }
}

/** One .htaccess directive, already allowed: null, or the error Apache gives for it. */
function applyDirective(e: Effective, name: string, args: readonly string[], requires: string[][]): string | null {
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
    case 'redirect': case 'redirectpermanent': case 'redirecttemp': case 'redirectmatch': {
      const r = redirectOf(name, args);
      if (typeof r === 'string') return r;
      e.redirects.push(r);
      break;
    }
    default: break;
  }
  return null;
}

interface Frame { readonly skip: boolean; readonly files?: FileRule }

/** A section line of a .htaccess: what follows it, or the error of an unknown one. */
function section(cfg: ApacheConfig, e: Effective, line: string, stack: Frame[]): string | null {
  const [sec = '', ...args] = words(line.slice(1).replace(/>\s*$/, ''));
  const lower = sec.toLowerCase();
  const outer = stack.at(-1)?.skip ?? false;
  if (lower === 'ifmodule') {
    const arg = args[0] ?? '';
    const on = cfg.modules.has(moduleName(arg));
    stack.push({ skip: outer || (arg.startsWith('!') ? on : !on) });
    return null;
  }
  if (lower === 'files' || lower === 'filesmatch') {
    let match: (name: string) => boolean;
    try { match = fileMatcher(lower, args, '', 0); } catch (err) { return err instanceof Error ? err.message : String(err); }
    const files: FileRule = { match, requires: [] };
    if (!outer) e.fileRules.push(files);
    stack.push({ skip: outer, files });
    return null;
  }
  if (IGNORED_SECTIONS.includes(lower)) { stack.push({ skip: true }); return null; }
  return `Invalid command '<${sec}', perhaps misspelled or defined by a module not included in the server configuration`;
}

/** A line inside <Files>: Require and Deny from all are the section's; anything else applies as outside. */
function inFiles(files: FileRule, name: string, args: readonly string[]): boolean {
  if (name === 'require') { files.requires.push([...args]); return true; }
  if (name === 'deny' && args.join(' ').toLowerCase() === 'from all') { files.requires.push(['all', 'denied']); return true; }
  return false;
}

/** Reads one .htaccess (in `level`) into `e`; the error Apache logs (core:alert) when a line is not allowed or not known. */
function readHtaccess(cfg: ApacheConfig, e: Effective, text: string, level: string): string | null {
  const requires: string[][] = [];
  const stack: Frame[] = [];
  let rewrite: RewriteSet | undefined;
  for (const raw of text.replace(/\\\n/g, ' ').split('\n')) {
    const t = raw.trim();
    if (t === '' || t.startsWith('#')) continue;
    if (t.startsWith('</')) { stack.pop(); continue; }
    if (t.startsWith('<')) {
      const bad = section(cfg, e, t, stack);
      if (bad) return bad;
      continue;
    }
    const top = stack.at(-1);
    if (top?.skip) continue;
    const [name = '', ...args] = words(t);
    const lower = name.toLowerCase();
    const mod = directiveModule(lower);
    if (mod === undefined || !cfg.modules.has(mod)) return `Invalid command '${name}', perhaps misspelled or defined by a module not included in the server configuration`;
    const cls = CLASS[lower];
    if (!cls || !e.overrides.has(cls)) return `${NAMES[lower] ?? name} not allowed here`;
    if (top?.files && inFiles(top.files, lower, args)) continue;
    const bad = REWRITE.has(lower) ? addRewrite((rewrite ??= newRewriteSet()), lower, args, true) : applyDirective(e, lower, args, requires);
    if (bad) return bad;
  }
  if (requires.length) e.requires = requires;
  if (rewrite) { e.rewrite = mergePerDir(e.rewrite, rewrite); e.rewriteDir = level; }
  return null;
}

export type Resolved = { readonly ok: true; readonly e: Effective } | { readonly ok: false; readonly outcome: Outcome };

/** Everything that applies to `dir` (a directory, after Alias/UserDir mapping). */
export function resolveDir(cfg: ApacheConfig, v: VHost, dir: string, fs: WebFs): Resolved {
  const e: Effective = { indexes: false, symlinks: true, denyAll: false, index: v.directoryIndex ?? cfg.directoryIndex, overrides: new Set(), auth: {}, errorDocs: {}, redirects: [], fileRules: [] };
  const parts = dir.split('/').filter(Boolean);
  const blocks = [...cfg.directories, ...v.directories];
  for (let i = 0; i <= parts.length; i++) {
    const level = `/${parts.slice(0, i).join('/')}`;
    for (const b of blocks) if (names(b, level)) applyBlock(e, b, level);
    if (e.overrides.size === 0) continue;
    const file = `${level === '/' ? '' : level}/${cfg.accessFileName}`;
    const read = fs.read(file);
    if (!read.ok) {
      if (read.code !== 'EACCES') continue;
      const message = `AH00529: ${file} pcfg_openfile: unable to check htaccess file, ensure it is readable and that '${level === '/' ? '/' : `${level}/`}' is executable`;
      return { ok: false, outcome: { status: 403, log: { module: 'core', level: 'crit', message } } };
    }
    const bad = readHtaccess(cfg, e, read.value, level);
    if (bad) return { ok: false, outcome: { status: 500, log: { module: 'core', level: 'alert', message: `${file}: ${bad}` } } };
  }
  // <DirectoryMatch> and <Directory ~>: after all the others, as Apache.
  for (const b of blocks) if (b.regex && new RegExp(b.path).test(dir)) applyBlock(e, b, dir);
  e.indexes &&= cfg.modules.has('autoindex');
  return { ok: true, e };
}
