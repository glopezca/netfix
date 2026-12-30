/** tar's command line: `tar czf x.tgz d` (no dash), `tar -czf x.tgz d` and the long options. */
import { matchPattern } from '../glob.ts';

export type TarMode = 'c' | 'x' | 't' | 'r' | 'u';
/** A name given, and the folder -C had changed to then. */
export interface TarName { readonly dir: string; readonly name: string }
export interface TarOptions {
  mode?: TarMode;
  file: string;
  /** -z, or a compressor this terminal does not have. */
  filter?: 'gzip' | 'bzip2' | 'xz' | 'zstd';
  autoFilter: boolean;
  verbose: number;
  /** -C's folders, in order: each from the one before. */
  dirs: string[];
  names: TarName[];
  exclude: string[];
  strip: number;
  flags: Set<string>;
}

const FLAGS: Readonly<Record<string, string>> = {
  'preserve-permissions': 'p', 'same-permissions': 'p', 'keep-old-files': 'k', 'to-stdout': 'O', dereference: 'h', 'absolute-names': 'P', wildcards: 'wildcards',
  'no-recursion': 'no-recursion', 'numeric-owner': 'numeric-owner', 'remove-files': 'remove-files', 'no-same-owner': 'o', 'same-owner': 'same-owner', 'no-same-permissions': 'no-same-permissions', overwrite: 'overwrite', totals: 'totals', help: 'help', usage: 'usage', version: 'version',
};
const LETTERS: Readonly<Record<string, string>> = {
  create: 'c', extract: 'x', get: 'x', list: 't', append: 'r', update: 'u', gzip: 'z', gunzip: 'z', ungzip: 'z', bzip2: 'j', xz: 'J', zstd: 'zstd', verbose: 'v', 'auto-compress': 'a', 'file=': 'f', 'directory=': 'C', 'exclude=': 'exclude', 'strip-components=': 'strip',
};
const FILTERS: Readonly<Record<string, TarOptions['filter']>> = { z: 'gzip', j: 'bzip2', J: 'xz', zstd: 'zstd' };

export class TarUsage extends Error {
  readonly status: number;
  constructor(message: string, status = 2) { super(message); this.status = status; }
}

function set(o: TarOptions, key: string, value = ''): void {
  if ('cxtru'.includes(key)) {
    if (o.mode && o.mode !== key) throw new TarUsage("You may not specify more than one '-Acdtrux', '--delete' or  '--test-label' option");
    o.mode = key as TarMode;
  } else if (key in FILTERS) o.filter = FILTERS[key];
  else if (key === 'v') o.verbose++;
  else if (key === 'a') o.autoFilter = true;
  else if (key === 'f') o.file = value;
  else if (key === 'C') o.dirs.push(value);
  else if (key === 'exclude') o.exclude.push(value);
  else if (key === 'strip') {
    if (!/^\d+$/.test(value)) throw new TarUsage(`${value}: Invalid number of elements`);
    o.strip = Number(value);
  } else o.flags.add(key);
}

const SHORT = 'cxtruzjJvapkOhPo';
const SHORT_WITH_VALUE = 'fC';

function longOption(o: TarOptions, arg: string, take: () => string | undefined): void {
  const [name = '', inline] = arg.slice(2).split(/=(.*)/s);
  const all = [...Object.keys(LETTERS), ...Object.keys(FLAGS)];
  const plain = (k: string): string => k.replace(/=$/, '');
  const found = all.filter((k) => plain(k).startsWith(name));
  const key = found.find((k) => plain(k) === name) ?? (found.length === 1 ? found[0] : undefined);
  if (!key) throw new TarUsage(found.length ? `option '--${name}' is ambiguous; possibilities:${found.map((k) => ` '--${plain(k)}'`).join('')}` : `unrecognized option '--${name}'`, 64);
  const value = key.endsWith('=') ? inline ?? take() : undefined;
  if (key.endsWith('=') && value === undefined) throw new TarUsage(`option '--${plain(key)}' requires an argument`, 64);
  set(o, LETTERS[key] ?? FLAGS[key] ?? key, value);
}

export function tarOptions(args: readonly string[]): TarOptions {
  const o: TarOptions = { file: '-', autoFilter: false, verbose: 0, dirs: [], names: [], exclude: [], strip: 0, flags: new Set() };
  const rest = [...args];
  const take = (): string | undefined => rest.shift();
  const letters = (cluster: string, joined: boolean): void => {
    for (let i = 0; i < cluster.length; i++) {
      const c = cluster[i] ?? '';
      if (SHORT_WITH_VALUE.includes(c)) {
        const value = joined && i + 1 < cluster.length ? cluster.slice(i + 1) : take();
        if (value === undefined) throw new TarUsage(joined ? `option requires an argument -- '${c}'` : `Old option '${c}' requires an argument.`, joined ? 64 : 2);
        set(o, c, value);
        if (joined) return;
      } else if (SHORT.includes(c)) set(o, c);
      else throw new TarUsage(`invalid option -- '${c}'`, 64);
    }
  };
  const dir = (): string => o.dirs.reduce((from, d) => (d.startsWith('/') ? d : `${from}${d}/`), '');
  if (rest[0] && !rest[0].startsWith('-')) letters(rest.shift() ?? '', false);
  for (let a = take(); a !== undefined; a = take()) {
    if (a === '--') { o.names.push(...rest.splice(0).map((name) => ({ dir: dir(), name }))); break; }
    if (a.startsWith('--')) longOption(o, a, take);
    else if (a.startsWith('-') && a.length > 1) letters(a.slice(1), true);
    else o.names.push({ dir: dir(), name: a });
  }
  return o;
}

/** --exclude: the pattern anywhere in the name, `*` crossing folders; a folder left out takes what it holds with it. */
export function excluder(patterns: readonly string[]): (name: string) => boolean {
  const all = patterns.map((p) => p.replace(/(.)\/+$/, '$1'));
  return (name) => {
    const parts = name.replace(/\/+$/, '').split('/');
    return all.some((p) => parts.some((_, i) => parts.some((_p, j) => j >= i && matchPattern(p, parts.slice(i, j + 1).join('/')))));
  };
}
/** Whether a member is one of the names asked for, or inside one. */
export function selector(names: readonly string[], wildcards: boolean): { wants(name: string): boolean; missing(): string[] } {
  const seen = new Set<string>();
  const tests = names.map((n) => {
    const plain = n.replace(/(.)\/+$/, '$1');
    return [n, (name: string): boolean => { const m = name.replace(/(.)\/+$/, '$1'); return m === plain || m.startsWith(`${plain}/`) || (wildcards && matchPattern(plain, m)); }] as const;
  });
  return {
    wants: (name) => { const hits = tests.filter(([, t]) => t(name)); for (const [n] of hits) seen.add(n); return !names.length || hits.length > 0; },
    missing: () => names.filter((n) => !seen.has(n)),
  };
}
