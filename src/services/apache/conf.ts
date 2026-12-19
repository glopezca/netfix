/**
 * Apache 2.4 configuration reader: apache2.conf with Include/IncludeOptional, <IfModule>, <IfDefine>,
 * <VirtualHost>, <Directory>, Listen, ServerName/Alias, DocumentRoot, Alias, Redirect, DirectoryIndex,
 * ErrorDocument, Options and Require, with Apache's error messages (AH00526…).
 */
import { APACHE_ROOT, ENVVARS } from './defaults.ts';
import { directiveModule, argError } from './directives.ts';
import type { ApacheConfig, ConfReader, DirBlock, FileRule, VHost } from './model.ts';
import { emptyVhost } from './model.ts';
import { matchPattern } from '../../bash/glob.ts';
import { addRewrite, newRewriteSet } from './rewrite.ts';

export type { ApacheConfig, ConfReader, DirBlock, VHost } from './model.ts';

export type ParseResult = { readonly ok: true; readonly config: ApacheConfig } | { readonly ok: false; readonly error: string };

/** Modules compiled into Ubuntu's apache2 binary. */
const STATIC_MODULES = ['core', 'so', 'watchdog', 'http', 'log_config', 'logio', 'version', 'unixd', 'mpm'];
const MAX_INCLUDES = 300;
const SECTIONS = new Set(['virtualhost', 'directory', 'directorymatch', 'files', 'filesmatch', 'location', 'locationmatch', 'ifmodule', 'ifdefine', 'ifversion', 'proxy', 'limit', 'limitexcept', 'requireall', 'requireany', 'requirenone', 'if', 'else', 'elseif']);

interface Frame {
  readonly name: string;
  readonly file: string;
  readonly line: number;
  readonly skip: boolean;
  readonly dir?: DirBlock;
  readonly files?: FileRule;
}

/** AllowOverride's classes (lower case). */
export const OVERRIDE_CLASSES = ['authconfig', 'fileinfo', 'indexes', 'limit', 'options'] as const;

class SyntaxError extends Error {
  readonly file: string;
  readonly line: number;
  constructor(file: string, line: number, message: string) {
    super(message);
    this.file = file;
    this.line = line;
  }
}

/** "mod_ssl.c", "ssl_module", "!mod_x.c" → "ssl" / "x". */
export function moduleName(arg: string): string {
  return arg.replace(/^!/, '').replace(/^mod_/, '').replace(/\.c$/, '').replace(/_module$/, '');
}

/** Splits a directive line into words, keeping quoted strings together. */
export function words(line: string): string[] {
  const out: string[] = [];
  const re = /"((?:[^"\\]|\\.)*)"|(\S+)/g;
  for (const m of line.matchAll(re)) out.push(m[1] !== undefined ? m[1].replace(/\\"/g, '"') : m[2] ?? '');
  return out;
}

class Reader {
  readonly config: ApacheConfig = { listens: [], modules: new Set(STATIC_MODULES), vhosts: [], main: emptyVhost('', 0), directories: [], directoryIndex: ['index.html'], warnings: [], defines: new Set(), serverTokens: 'OS', serverSignature: true, accessFileName: '.htaccess', logLevel: 'warn', fileRules: [], logFormats: new Map() };
  private readonly io: ConfReader;
  private includes = 0;
  private vhost: VHost | null = null;

  constructor(io: ConfReader) {
    this.io = io;
  }

  private expand(text: string, file: string, line: number): string {
    return text.replace(/\$\{(\w+)\}/g, (m, name: string) => {
      const v = ENVVARS[name] ?? (this.config.defines.has(name) ? '' : undefined);
      if (v === undefined) {
        this.config.warnings.push(`AH00111: Config variable \${${name}} is not defined`);
        void file; void line;
        return m;
      }
      return v;
    });
  }

  readFile(path: string, optional: boolean): void {
    const text = this.io.read(path);
    if (text === null) {
      if (optional) return;
      throw new SyntaxError(path, 0, `Could not open configuration file ${path}: No such file or directory`);
    }
    if (++this.includes > MAX_INCLUDES) throw new SyntaxError(path, 0, 'AH00532: Too many levels of Include');
    const stack: Frame[] = [];
    const lines = text.split('\n');
    for (let i = 0; i < lines.length; i++) {
      let raw = lines[i] ?? '';
      const first = i + 1;
      while (raw.endsWith('\\') && i + 1 < lines.length) raw = `${raw.slice(0, -1)} ${lines[++i] ?? ''}`;
      const trimmed = raw.trim();
      if (trimmed === '' || trimmed.startsWith('#')) continue;
      this.line(this.expand(trimmed, path, first), path, first, stack);
    }
    const open = stack[stack.length - 1];
    if (open) throw new SyntaxError(open.file, open.line, `${open.file}:${open.line}: <${open.name}> was not closed.`);
  }

  private line(text: string, file: string, line: number, stack: Frame[]): void {
    const top = stack[stack.length - 1];
    if (text.startsWith('</')) {
      const name = text.slice(2).replace(/>\s*$/, '').trim();
      if (!top) throw new SyntaxError(file, line, `</${name}> without matching <${name}> section`);
      if (top.name.toLowerCase() !== name.toLowerCase()) throw new SyntaxError(file, line, `Expected </${top.name}> but saw </${name}>`);
      stack.pop();
      if (name.toLowerCase() === 'virtualhost' && !top.skip) this.vhost = null;
      return;
    }
    if (text.startsWith('<')) {
      const body = text.slice(1).replace(/>\s*$/, '');
      const [name = '', ...args] = words(body);
      if (!SECTIONS.has(name.toLowerCase())) throw new SyntaxError(file, line, `Invalid command '<${name}', perhaps misspelled or defined by a module not included in the server configuration`);
      stack.push(this.openSection(name, args, file, line, top?.skip ?? false));
      return;
    }
    if (top?.skip) return;
    const [name = '', ...args] = words(text);
    this.directive(name, args, file, line, top);
  }

  private openSection(name: string, args: string[], file: string, line: number, skipping: boolean): Frame {
    const lower = name.toLowerCase();
    if (skipping) return { name, file, line, skip: true };
    if (args.length === 0 && lower !== 'else') throw new SyntaxError(file, line, `<${name}> directive requires additional arguments`);
    if (lower === 'ifmodule') {
      const loaded = this.config.modules.has(moduleName(args[0] ?? ''));
      return { name, file, line, skip: (args[0] ?? '').startsWith('!') ? loaded : !loaded };
    }
    if (lower === 'ifdefine') {
      const def = this.config.defines.has((args[0] ?? '').replace(/^!/, ''));
      return { name, file, line, skip: (args[0] ?? '').startsWith('!') ? def : !def };
    }
    if (lower === 'virtualhost') {
      if (this.vhost) throw new SyntaxError(file, line, '<VirtualHost> cannot occur within <VirtualHost> section');
      const [addr = '*', port = '*'] = (args[0] ?? '*').split(':');
      this.vhost = emptyVhost(file, line, addr, port === '*' ? 0 : Number(port));
      this.config.vhosts.push(this.vhost);
      return { name, file, line, skip: false };
    }
    if (lower === 'directory' || lower === 'directorymatch') {
      const regex = lower === 'directorymatch' || args[0] === '~';
      const path = (regex && args[0] === '~' ? args[1] : args[0]) ?? '';
      if (regex) compileOrThrow(path, file, line);
      const dir: DirBlock = { path: regex ? path : path.replace(/\/+$/, '') || '/', regex, options: {} };
      (this.vhost?.directories ?? this.config.directories).push(dir);
      return { name, file, line, skip: false, dir };
    }
    if (lower === 'files' || lower === 'filesmatch') {
      // shortcut: a <Files> section applies to the whole server, not only to the <Directory> or vhost around it.
      const rule = { match: fileMatcher(lower, args, file, line), requires: [] };
      this.config.fileRules.push(rule);
      return { name, file, line, skip: false, files: rule };
    }
    return { name, file, line, skip: false };
  }

  /** ProxyPass URL TARGET / ProxyPassMatch REGEX TARGET (`!` excludes: not kept, nothing is proxied there). */
  private proxy(match: boolean, args: string[], scope: VHost, file: string, line: number): void {
    const [url = '', target = ''] = args;
    if (target === '!' || !target) return;
    (scope.proxies ??= []).push(match ? { url, target, regex: compileOrThrow(url, file, line) } : { url, target });
  }

  private directive(name: string, args: string[], file: string, line: number, top: Frame | undefined): void {
    const lower = name.toLowerCase();
    const mod = directiveModule(lower);
    if (mod === undefined || !this.config.modules.has(mod)) {
      throw new SyntaxError(file, line, `Invalid command '${name}', perhaps misspelled or defined by a module not included in the server configuration`);
    }
    const bad = argError(lower, args);
    if (bad) throw new SyntaxError(file, line, bad);
    const scope = this.vhost ?? this.config.main;
    switch (lower) {
      case 'loadmodule': this.config.modules.add(moduleName(args[0] ?? '')); break;
      case 'include': case 'includeoptional': this.include(args[0] ?? '', lower === 'includeoptional', file, line); break;
      case 'define': this.config.defines.add(args[0] ?? ''); break;
      case 'listen': this.listen(args, file, line); break;
      case 'servername': if (this.vhost) this.vhost.serverName = (args[0] ?? '').toLowerCase().replace(/:\d+$/, ''); else this.config.serverName = args[0]; break;
      case 'serveralias': if (this.vhost) this.vhost.serverAliases.push(...args.map((a) => a.toLowerCase())); break;
      case 'documentroot': scope.documentRoot = (args[0] ?? '').replace(/\/+$/, '') || '/'; break;
      case 'alias': scope.aliases.push({ url: args[0] ?? '', path: args[1] ?? '' }); break;
      case 'aliasmatch': scope.aliases.push({ url: args[0] ?? '', path: args[1] ?? '', regex: compileOrThrow(args[0] ?? '', file, line) }); break;
      case 'redirect': case 'redirectpermanent': case 'redirecttemp': case 'redirectmatch': {
        const r = redirectOf(lower, args);
        if (typeof r === 'string') throw new SyntaxError(file, line, r);
        scope.redirects.push(r);
        break;
      }
      case 'rewriteengine': case 'rewriterule': case 'rewritecond': case 'rewritebase': case 'rewriteoptions': case 'rewritemap': {
        const set = top?.dir ? (top.dir.rewrite ??= newRewriteSet()) : (scope.rewrite ??= newRewriteSet());
        const bad = addRewrite(set, lower, args, top?.dir !== undefined);
        if (bad) throw new SyntaxError(file, line, bad);
        break;
      }
      case 'directoryindex': if (top?.dir) top.dir.directoryIndex = args; else if (this.vhost) this.vhost.directoryIndex = args; else this.config.directoryIndex = args; break;
      case 'errordocument': scope.errorDocs[Number(args[0])] = args.slice(1).join(' '); break;
      case 'options': if (top?.dir) applyOptions(top.dir, args); break;
      case 'require': this.require(args, top); break;
      // shortcut: SetHandler counts inside <Files>/<FilesMatch> (the usual way to hand files to FastCGI), not on a whole <Directory>.
      case 'sethandler': if (top?.files) top.files.handler = args[0]; break;
      case 'proxypass': case 'proxypassmatch': this.proxy(lower === 'proxypassmatch', args, scope, file, line); break;
      case 'allowoverride': if (!top?.dir) throw new SyntaxError(file, line, 'AllowOverride not allowed here'); top.dir.overrides = overridesOf(args, file, line); break;
      case 'accessfilename': this.config.accessFileName = args[0] ?? '.htaccess'; break;
      case 'authtype': case 'authname': case 'authuserfile': if (top?.dir) setAuth(top.dir, lower, args[0] ?? ''); break;
      case 'errorlog': scope.errorLog = serverPath(args[0] ?? ''); break;
      case 'logformat': this.config.logFormats.set(args[1] ?? '', args[0] ?? ''); break;
      case 'customlog': case 'transferlog': (scope.customLogs ??= []).push({ file: serverPath(args[0] ?? ''), format: lower === 'customlog' ? args[1] ?? '' : '' }); break;
      case 'loglevel': this.config.logLevel = (args[args.length - 1] ?? 'warn').toLowerCase(); break;
      case 'serveradmin': scope.serverAdmin = args[0]; break;
      case 'userdir': this.userDir(args); break;
      case 'deny': if (top?.files && args.join(' ').toLowerCase() === 'from all') top.files.requires.push(['all', 'denied']); else if (top?.dir && args.join(' ').toLowerCase() === 'from all') top.dir.access = 'denied'; break;
      case 'allow': if (top?.dir && args.join(' ').toLowerCase() === 'from all') top.dir.access = 'granted'; break;
      case 'servertokens': this.config.serverTokens = args[0] ?? 'OS'; break;
      case 'serversignature': this.config.serverSignature = (args[0] ?? '').toLowerCase() !== 'off'; break;
      default: break;
    }
  }

  private require(args: string[], top: Frame | undefined): void {
    if (top?.files) top.files.requires.push(args);
    else if (top?.dir) (top.dir.requires ??= []).push(args);
  }

  private userDir(args: string[]): void {
    const u = (this.config.userDir ??= { dirs: [], disabledAll: false, disabled: new Set(), enabled: new Set() });
    const [first = '', ...users] = args;
    if (first.toLowerCase() === 'disabled') { if (users.length) users.forEach((x) => u.disabled.add(x)); else u.disabledAll = true; return; }
    if (first.toLowerCase() === 'enabled') { users.forEach((x) => u.enabled.add(x)); return; }
    u.dirs.splice(0, u.dirs.length, ...args);
  }

  private include(pattern: string, optional: boolean, file: string, line: number): void {
    const abs = pattern.startsWith('/') ? pattern : `${APACHE_ROOT}/${pattern}`;
    const files = /[*?[]/.test(abs) ? this.io.glob(abs) : [abs];
    if (!files.length && !optional && !/[*?[]/.test(abs)) throw new SyntaxError(file, line, `Could not open configuration file ${abs}: No such file or directory`);
    for (const f of files) {
      try {
        this.readFile(f, optional);
      } catch (e) {
        if (e instanceof SyntaxError && e.line === 0) throw new SyntaxError(file, line, e.message);
        throw e;
      }
    }
  }

  private listen(args: string[], file: string, line: number): void {
    const spec = args[0] ?? '';
    const m = /^(?:(\[[^\]]+\]|[\d.]+|\*):)?(\d{1,5})$/.exec(spec);
    const port = Number(m?.[2]);
    if (!m || port < 1 || port > 65535) throw new SyntaxError(file, line, 'Invalid address or port');
    if (!this.config.listens.some((l) => l.port === port)) this.config.listens.push({ addr: m[1], port });
  }

}

/** A path relative to ServerRoot (ErrorLog, AuthUserFile), as Apache resolves it. */
export function serverPath(path: string): string {
  return path.startsWith('/') || path.includes(':') ? path : `${APACHE_ROOT}/${path}`;
}

function setAuth(dir: DirBlock, directive: string, value: string): void {
  const auth = (dir.auth = { ...dir.auth });
  if (directive === 'authtype') auth.type = value;
  else if (directive === 'authname') auth.name = value;
  else auth.userFile = serverPath(value);
}

/** AllowOverride's arguments: None, All or classes (`Options=Indexes,…` counts as Options). */
export function overridesOf(args: readonly string[], file: string, line: number): Set<string> {
  const out = new Set<string>();
  for (const a of args) {
    const name = a.toLowerCase().replace(/=.*$/, '');
    if (name === 'none') continue;
    if (name === 'all') OVERRIDE_CLASSES.forEach((c) => out.add(c));
    else if ((OVERRIDE_CLASSES as readonly string[]).includes(name) || name === 'nonfatal') { if (name !== 'nonfatal') out.add(name); }
    else throw new SyntaxError(file, line, `Illegal override option ${a}`);
  }
  return out;
}

const STATUS_WORDS: Readonly<Record<string, number>> = { permanent: 301, temp: 302, seeother: 303, gone: 410 };

function compileOrThrow(pattern: string, file: string, line: number): RegExp {
  try { return new RegExp(pattern); } catch { throw new SyntaxError(file, line, 'Regular expression could not be compiled.'); }
}

/** <Files "glob">, <Files ~ "regex"> or <FilesMatch "regex">: the names they apply to. */
export function fileMatcher(section: string, args: readonly string[], file: string, line: number): (name: string) => boolean {
  if (section === 'filesmatch' || args[0] === '~') {
    const re = compileOrThrow((section === 'filesmatch' ? args[0] : args[1]) ?? '', file, line);
    return (name) => re.test(name);
  }
  const glob = args[0] ?? '';
  return (name) => matchPattern(glob, name);
}

/** Redirect [status] URL-path [URL], RedirectMatch [status] regex [URL]: a 3xx needs the URL, other statuses take none. */
export function redirectOf(kind: string, args: readonly string[]): { url: string; target: string; status: number; regex?: RegExp } | string {
  const name = kind === 'redirectmatch' ? 'RedirectMatch' : 'Redirect';
  const first = (args[0] ?? '').toLowerCase();
  const explicit = STATUS_WORDS[first] ?? (/^\d{3}$/.test(first) ? Number(first) : undefined);
  const status = kind === 'redirectpermanent' ? 301 : kind === 'redirecttemp' ? 302 : explicit ?? 302;
  const [url = '', target = ''] = explicit === undefined ? args : args.slice(1);
  const redirect = status >= 300 && status < 400;
  if (redirect && !target) return `${name} to non-URL`;
  if (!redirect && target) return `${name} URL not valid for this status`;
  if (kind !== 'redirectmatch') return { url, target, status };
  try { return { url, target, status, regex: new RegExp(url) }; } catch { return 'Regular expression could not be compiled.'; }
}

function applyOptions(dir: DirBlock, args: string[]): void {
  if (args.every((a) => !/^[+-]/.test(a))) { dir.options.indexes = false; dir.options.symlinks = false; }
  for (const a of args) {
    const name = a.replace(/^[+-]/, '').toLowerCase();
    const on = !a.startsWith('-');
    if (name === 'none') { dir.options.indexes = false; dir.options.symlinks = false; }
    if (name === 'all' || name === 'indexes') dir.options.indexes = on;
    if (name === 'all' || name === 'followsymlinks' || name === 'symlinksifownermatch') dir.options.symlinks = on;
  }
}

/** Reads /etc/apache2/apache2.conf and everything it includes. */
export function loadApacheConfig(io: ConfReader): ParseResult {
  const r = new Reader(io);
  try {
    r.readFile(`${APACHE_ROOT}/apache2.conf`, false);
  } catch (e) {
    if (!(e instanceof SyntaxError)) throw e;
    const msg = e.line > 0 ? `AH00526: Syntax error on line ${e.line} of ${e.file}:\n${e.message}` : e.message;
    return { ok: false, error: msg };
  }
  if (!r.config.serverName) r.config.warnings.push("AH00558: apache2: Could not reliably determine the server's fully qualified domain name, using 127.0.1.1. Set the 'ServerName' directive globally to suppress this message");
  return { ok: true, config: r.config };
}
