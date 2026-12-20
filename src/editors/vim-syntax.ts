/**
 * Syntax highlighting of configuration files as vim shows them: the filetype vim detects from the path and the
 * highlight groups of its syntax files (Comment, Constant, String, Number, Identifier, Statement, PreProc, Type,
 * Special, and ErrorMsg as Error). Pure: the interface paints the groups with vim's default colours. A small rule set
 * per filetype, not a port of vim's syntax engine: enough for the configuration files and logs the interface shows.
 */

import { CODE_SYNTAX, codeFiletype, shebangFiletype } from './syntax-code.ts';
import type { Filetype, SynGroup, Syntax } from './syntax-rules.ts';
import { SYSTEM_SYNTAX, systemFiletype } from './syntax-system.ts';

export type { Filetype, SynGroup, Syntax, SyntaxRegion, SyntaxRule } from './syntax-rules.ts';

export interface SynSpan {
  readonly text: string;
  /** null: normal text. */
  readonly group: SynGroup | null;
}

/** Like vim's 'synmaxcol': columns beyond this are not highlighted (a hostile one-line file stays fast). */
export const SYNMAXCOL = 1000;

/** Netfix's filetypes (0.124.0: from syntax-system.ts and syntax-code.ts). */
const SYNTAX: Readonly<Record<string, Syntax>> = { ...SYSTEM_SYNTAX, ...CODE_SYNTAX };

/** vim's filetype for a file (from its path, as filetype.vim does): a system file's, its extension's, or `conf`. */
export function filetypeOf(path: string): Filetype {
  return systemFiletype(path) ?? codeFiletype(path) ?? 'conf';
}

interface Registered {
  readonly syntax: Syntax;
  readonly matches: (path: string) => boolean;
}
const REGISTERED = new Map<string, Registered>();

/**
 * 0.123.0: an extension's filetype: its syntax (rules, block comments, regions of other filetypes, which may be
 * Netfix's: syntaxOf('html')) and the paths it is for. vim, batcat and `:set syntax=` use it like Netfix's own;
 * a registered filetype is tried before Netfix's. Rules must be sticky (flag y). Registering a name again does nothing.
 */
export function registerFiletype(name: string, syntax: Syntax, matches: (path: string) => boolean): void {
  if (Object.hasOwn(SYNTAX, name) || REGISTERED.has(name)) return;
  const res = [...syntax.rules.map((r) => r.re), ...(syntax.regions ?? []).map((r) => r.start)];
  if (res.some((r) => !r.sticky)) throw new Error(`registerFiletype(${name}): rules and region starts must be sticky (flag y)`);
  REGISTERED.set(name, { syntax, matches });
}

/** A filetype's syntax, Netfix's or registered (to build on, as an extension does with html). */
export function syntaxOf(name: Filetype): Syntax | undefined {
  return REGISTERED.get(name)?.syntax ?? (Object.hasOwn(SYNTAX, name) ? SYNTAX[name] : undefined);
}

/** Whether vim knows this filetype (`:set syntax=…` takes these names). */
export const isFiletype = (name: string): boolean => syntaxOf(name) !== undefined;

/**
 * The filetype vim (and bat) gives a file it opens, or null for plain text: the path as filetypeOf says, except that
 * vim's last resort, `conf`, is only for a file whose first lines start with a `#` comment (vim's filetype.vim).
 */
export function detectFiletype(path: string, text: string): Filetype | null {
  for (const [name, r] of REGISTERED) if (r.matches(path)) return name;
  const ft = filetypeOf(path);
  if (ft !== 'conf') return ft;
  const shebang = shebangFiletype(text);
  if (shebang) return shebang;
  if (/^#!\S*\b(?:ba|da|z)?sh\b/.test(text) || /^#!\S*\/env\s+(?:ba|da|z)?sh\b/.test(text)) return 'sh';
  return text.split('\n', 5).some((l) => l.startsWith('#')) ? 'conf' : null;
}

const WORD = /[A-Za-z0-9_]+/y;

/** Appends a span, joining it to the previous one when it has the same group. */
function push(out: SynSpan[], text: string, group: SynGroup | null): void {
  if (!text) return;
  const last = out[out.length - 1];
  if (last && last.group === group) out[out.length - 1] = { text: last.text + text, group };
  else out.push({ text, group });
}

function ruleAt(syntax: Syntax, line: string, i: number, bol: boolean): { text: string; group: SynGroup } | null {
  for (const r of syntax.rules) {
    if (r.bol && !bol) continue;
    r.re.lastIndex = i;
    const m = r.re.exec(line);
    if (m && m[0]) return { text: m[0], group: r.group };
  }
  return null;
}

/** Where the scan is: the open regions (innermost last) and, in the innermost, an open block comment's end. */
interface Frame {
  readonly syntax: Syntax;
  /** What closes this region (none for the file's own syntax). */
  readonly end?: string;
  readonly delimiter?: SynGroup | null;
  /** The end of a block comment still open, or null. */
  comment: string | null;
}

const PLAIN: Syntax = { rules: [] };
const blockOf = (s: Syntax): readonly [string, string] | null => (s.block === true ? ['/*', '*/'] : s.block ?? null);

/** The next token of the innermost region at `i`: a comment, a region's end or start, a rule, or a plain word. */
function token(stack: Frame[], text: string, i: number, bol: boolean): { text: string; group: SynGroup | null } {
  const f = stack[stack.length - 1] as Frame;
  const block = blockOf(f.syntax);
  if (f.comment !== null || (block && text.startsWith(block[0], i))) {
    const close = f.comment ?? (block as readonly [string, string])[1];
    const end = text.indexOf(close, f.comment !== null ? i : i + (block?.[0].length ?? 0));
    f.comment = end < 0 ? close : null;
    return { text: text.slice(i, end < 0 ? text.length : end + close.length), group: 'Comment' };
  }
  if (f.end !== undefined && text.startsWith(f.end, i)) {
    stack.pop();
    return { text: f.end, group: f.delimiter ?? null };
  }
  for (const r of f.syntax.regions ?? []) {
    r.start.lastIndex = i;
    const m = r.start.exec(text);
    if (!m?.[0]) continue;
    stack.push({ syntax: syntaxOf(r.inner) ?? PLAIN, end: r.end, delimiter: r.delimiter, comment: null });
    return { text: m[0], group: r.delimiter };
  }
  const hit = ruleAt(f.syntax, text, i, bol);
  if (hit) return hit;
  // Normal text: a whole word at once, so no rule matches inside a word («no» in «nothing»).
  WORD.lastIndex = i;
  return { text: WORD.exec(text)?.[0] ?? text[i] ?? '', group: f.syntax.plain ?? null };
}

/** One line, from and to the state `stack` (regions and comments go on across lines). */
function line(stack: Frame[], text: string, out: SynSpan[]): void {
  let i = 0;
  /** Only blanks so far (kept as the scan goes: slicing the line at every token would be quadratic). */
  let bol = true;
  while (i < text.length) {
    const t = token(stack, text, i, bol);
    push(out, t.text, t.group);
    if (bol && t.text.trim() !== '') bol = false;
    i += t.text.length;
  }
}

/** The spans of each line of `text` (the lines of `text.split('\n')`, every character kept). */
export function highlight(text: string, filetype: Filetype): SynSpan[][] {
  const stack: Frame[] = [{ syntax: syntaxOf(filetype) ?? PLAIN, comment: null }];
  return text.split('\n').map((l) => {
    const out: SynSpan[] = [];
    line(stack, l.slice(0, SYNMAXCOL), out);
    push(out, l.slice(SYNMAXCOL), null);
    return out;
  });
}
