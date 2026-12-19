/** What Netfix keeps from an Apache configuration. */
import type { RewriteSet } from './rewrite.ts';

export interface ConfReader {
  /** File text (symbolic links followed), or null when it does not exist. */
  read(path: string): string | null;
  /** Files matching a pattern with wildcards in its last component, sorted. */
  glob(pattern: string): string[];
}

export interface DirBlock {
  readonly path: string;
  readonly regex: boolean;
  readonly options: { indexes?: boolean; symlinks?: boolean };
  access?: 'granted' | 'denied';
  directoryIndex?: readonly string[];
  /** AllowOverride: the classes a .htaccess may use here (authconfig, fileinfo, indexes, limit, options); empty = None. */
  overrides?: ReadonlySet<string>;
  /** Basic authentication (mod_auth_basic, mod_authn_file) and its Require lines (each line's words). */
  auth?: Auth;
  requires?: string[][];
  /** mod_rewrite per directory (<Directory> with RewriteEngine, RewriteRule…). */
  rewrite?: RewriteSet;
}

/** <Files>/<FilesMatch>: the file names it applies to, its Require lines and its SetHandler (mod_proxy_fcgi, fcgi.ts). */
export interface FileRule {
  readonly match: (name: string) => boolean;
  readonly requires: string[][];
  handler?: string;
}

/** ProxyPass (a URL prefix) or ProxyPassMatch (a regex, the target with $1…): where mod_proxy sends the request. */
export interface ProxyRule {
  readonly url: string;
  readonly target: string;
  readonly regex?: RegExp;
}

export interface Auth {
  type?: string;
  name?: string;
  userFile?: string;
}

/** mod_userdir: `UserDir public_html`, `UserDir disabled [users]`, `UserDir enabled users`. */
export interface UserDir {
  readonly dirs: string[];
  disabledAll: boolean;
  readonly disabled: Set<string>;
  readonly enabled: Set<string>;
}

export interface VHost {
  readonly file: string;
  readonly line: number;
  readonly addr: string;
  /** 0 = any port (`<VirtualHost *>`). */
  readonly port: number;
  serverName?: string;
  readonly serverAliases: string[];
  documentRoot?: string;
  /** Alias, and AliasMatch (regex: the target with $1…). */
  readonly aliases: { readonly url: string; readonly path: string; readonly regex?: RegExp }[];
  /** Redirect, and RedirectMatch (regex); target '' for a status without one (410 Gone). */
  readonly redirects: Redirect[];
  readonly errorDocs: Record<number, string>;
  readonly directories: DirBlock[];
  directoryIndex?: readonly string[];
  errorLog?: string;
  serverAdmin?: string;
  /** CustomLog/TransferLog: the file and its format (a LogFormat nickname or the format itself; '' for TransferLog). */
  customLogs?: { readonly file: string; readonly format: string }[];
  /** mod_rewrite in the server or the virtual host (the virtual hosts take the server's only with RewriteOptions, rewrite.ts). */
  rewrite?: RewriteSet;
  /** ProxyPass/ProxyPassMatch (0.121.0: fcgi:// targets are served, fcgi.ts). */
  proxies?: ProxyRule[];
}

export interface Redirect { readonly url: string; readonly target: string; readonly status: number; readonly regex?: RegExp }

export interface ApacheConfig {
  readonly listens: { readonly addr?: string; readonly port: number }[];
  readonly modules: Set<string>;
  readonly vhosts: VHost[];
  /** Directives outside any <VirtualHost> (the main server). */
  readonly main: VHost;
  readonly directories: DirBlock[];
  directoryIndex: readonly string[];
  serverName?: string;
  serverTokens: string;
  serverSignature: boolean;
  readonly warnings: string[];
  readonly defines: Set<string>;
  accessFileName: string;
  logLevel: string;
  userDir?: UserDir;
  /** <Files>/<FilesMatch> sections with their Require lines (Ubuntu's "^\.ht": all denied). */
  readonly fileRules: FileRule[];
  /** LogFormat nicknames (combined, common…); '' is the one without a nickname, for TransferLog. */
  readonly logFormats: Map<string, string>;
}

export function emptyVhost(file: string, line: number, addr = '*', port = 0): VHost {
  return { file, line, addr, port, serverAliases: [], aliases: [], redirects: [], errorDocs: {}, directories: [] };
}
