/**
 * The pieces of a filetype's syntax (vim's highlight groups, rules, regions) and the rules several filetypes share.
 * Split from vim-syntax.ts in 0.124.0; vim-syntax.ts re-exports the types.
 */

export type SynGroup = 'Comment' | 'Constant' | 'String' | 'Number' | 'Identifier' | 'Statement' | 'PreProc' | 'Type' | 'Special' | 'Error';
/** A filetype's name: one of Netfix's or one an extension registered (registerFiletype, 0.123.0). */
export type Filetype = string;

/** A token: a sticky regular expression (it must match exactly where the scan is) and its highlight group. */
export interface SyntaxRule {
  readonly re: RegExp;
  readonly group: SynGroup;
  /** Only as the first word of the line. */
  readonly bol?: boolean;
}

/** 0.123.0: another filetype inside this one (JavaScript in <script>, a language's code between its tags). */
export interface SyntaxRegion {
  /** Sticky: what opens it, painted with `delimiter`. */
  readonly start: RegExp;
  /** The text that closes it (checked before the inner rules), painted with `delimiter`. */
  readonly end: string;
  readonly inner: Filetype;
  /** null (0.124.0): the delimiters are normal text (CSS's braces). */
  readonly delimiter: SynGroup | null;
}

export interface Syntax {
  readonly rules: readonly SyntaxRule[];
  /** Comments that may span lines: C's /* *\/ (true) or other delimiters (HTML's <!-- -->). */
  readonly block?: true | readonly [string, string];
  readonly regions?: readonly SyntaxRegion[];
  /** 0.124.0: the group of the text no rule matches (the inside of a string or code block that spans lines). */
  readonly plain?: SynGroup;
}

/** A sticky regular expression (it must match exactly where the scan is). */
export const re = (source: string, flags = ''): RegExp => new RegExp(source, `y${flags}`);
const alternatives = (list: string): string => list.trim().split(/\s+/).sort((a, b) => b.length - a.length).map((w) => w.replace(/[.$]/g, '\\$&')).join('|');
/** Whole words of a configuration file (longest first, so «allow-query» wins over «allow»). */
export const words = (list: string, flags = ''): RegExp => re(`(?:${alternatives(list)})(?![\\w.-])`, flags);
/** A language's keywords: whole identifiers, not a property after a dot (x.new). */
export const kw = (list: string, flags = ''): RegExp => re(`(?<![\\w$.])(?:${alternatives(list)})(?![\\w$])`, flags);

export const HASH: SyntaxRule = { re: re('#.*'), group: 'Comment' };
export const SLASHES: SyntaxRule = { re: re('//.*'), group: 'Comment' };
export const STRING: SyntaxRule = { re: re('"(?:[^"\\\\]|\\\\.)*"?'), group: 'String' };
export const SQUOTE: SyntaxRule = { re: /'(?:[^'\\]|\\.)*'?/y, group: 'String' };
/** Numbers, IPv4 addresses and prefixes (10, 8.8.8.8, 192.168.1.0/24). */
export const NUMBER: SyntaxRule = { re: re('\\d+(?:\\.\\d+){0,3}(?:/\\d+)?(?![\\w.])'), group: 'Number' };
/** A programming language's numbers: 0x1F, 0b101, 1_000, 3.14, 1e-9, with a type suffix (10L, 1.5f, 7u8). */
export const CODE_NUMBER: SyntaxRule = { re: /(?:0[xX][\da-fA-F_]+|0[bB][01_]+|\d[\d_]*(?:\.\d+)?(?:[eE][+-]?\d+)?)(?:[a-zA-Z]+\d*)?(?![\w.])/y, group: 'Number' };
export const BOOL = (extra = ''): SyntaxRule => ({ re: words(`yes no on off true false ${extra}`, 'i'), group: 'Constant' });
/** An IPv6 address (::1, fe80::1, 2001:db8::/32). */
export const IPV6: SyntaxRule = { re: /[\da-fA-F]*::?[\da-fA-F:.]*[\da-fA-F](?:\/\d+)?(?![\w:])/y, group: 'Constant' };

/** The inside of a string that spans lines (Python's """, Go's `…`): a region's `inner`. */
export const STRING_BODY: Syntax = { rules: [], plain: 'String' };
