/**
 * The syntax of programming and markup languages as vim's syntax files paint them (0.124.0, split from
 * vim-syntax.ts): HTML with CSS and JavaScript inside, CSS, JavaScript, TypeScript, Python, C, C++, Java, C#, Go,
 * Rust, Kotlin, Swift, Ruby, SQL, XML, YAML and Markdown; and the filetype of a file name's extension. Keywords are
 * Statement, types and storage classes Type, literals Constant, imports, decorators and macros PreProc.
 */
import { CODE_NUMBER, HASH, NUMBER, SLASHES, SQUOTE, STRING, STRING_BODY, kw, re } from './syntax-rules.ts';
import type { Filetype, Syntax, SyntaxRegion, SyntaxRule } from './syntax-rules.ts';

const ANNOTATION: SyntaxRule = { re: /@[A-Za-z_][\w.]*/y, group: 'PreProc' };
const TRIPLE: SyntaxRegion = { start: /"""/y, end: '"""', inner: 'string', delimiter: 'String' };
const C_PREPROC: readonly SyntaxRule[] = [{ re: /#\s*[a-z]+/y, group: 'PreProc', bol: true }, { re: /(?<=#\s*include\s*)<[^>]*>/y, group: 'String' }];

interface CLike {
  readonly statement: string;
  readonly types: string;
  readonly constants: string;
  /** Rules tried before the common ones (preprocessor, annotations, a language's own strings). */
  readonly before?: readonly SyntaxRule[];
  readonly regions?: readonly SyntaxRegion[];
  /** Single quotes: a string or char (default), or something else (Rust's lifetimes). */
  readonly quote?: SyntaxRule;
}

/** A language of C's family: // and block comments, strings, keywords, types, literals and numbers. */
const cLike = (o: CLike): Syntax => ({
  block: true,
  ...(o.regions ? { regions: o.regions } : {}),
  rules: [SLASHES, ...(o.before ?? []), STRING, o.quote ?? SQUOTE, { re: kw(o.statement), group: 'Statement' },
    { re: kw(o.types), group: 'Type' }, { re: kw(o.constants), group: 'Constant' }, CODE_NUMBER],
});

const C_STATEMENT = 'if else for while do switch case default break continue return goto sizeof';
const C_TYPES = 'int char short long float double void signed unsigned bool size_t ssize_t int8_t int16_t int32_t int64_t '
  + 'uint8_t uint16_t uint32_t uint64_t FILE struct union enum typedef static extern const volatile register inline auto';
const JS: Syntax = {
  block: true,
  regions: [{ start: /`/y, end: '`', inner: 'string', delimiter: 'String' }],
  rules: [SLASHES, STRING, SQUOTE,
    { re: kw('if else for while do return break continue switch case default try catch finally throw new delete typeof instanceof in of import export from as async await yield this super'), group: 'Statement' },
    { re: kw('var let const function class extends'), group: 'Identifier' },
    { re: kw('true false null undefined NaN Infinity'), group: 'Constant' }, CODE_NUMBER],
};
const HTML_TAG: SyntaxRegion = { start: /<\/?[A-Za-z][\w:.-]*/y, end: '>', inner: 'htmltag', delimiter: 'Statement' };
const ENTITY: SyntaxRule = { re: /&(?:#\d+|#x[\da-f]+|\w+);/iy, group: 'Special' };
const DOCTYPE: SyntaxRule = { re: /<!DOCTYPE[^>]*>/iy, group: 'PreProc' };
const CSS_NUMBER: SyntaxRule = { re: /-?(?:\d+(?:\.\d+)?|\.\d+)(?:%|[a-z]+)?(?![\w.])/y, group: 'Number' };
const CSS_BLOCK: SyntaxRegion = { start: /\{/y, end: '}', inner: 'cssblock', delimiter: null };

export const CODE_SYNTAX: Readonly<Record<string, Syntax>> = {
  string: STRING_BODY,
  // vim's syntax/html.vim: tag names Statement, attributes Type, values String, entities Special; a tag's inside is
  // its own region (attributes only there), <script> holds JavaScript and <style> CSS.
  html: {
    block: ['<!--', '-->'],
    rules: [DOCTYPE, ENTITY],
    regions: [
      { start: /<script\b[^>]*>/iy, end: '</script>', inner: 'javascript', delimiter: 'Statement' },
      { start: /<style\b[^>]*>/iy, end: '</style>', inner: 'css', delimiter: 'Statement' }, HTML_TAG,
    ],
  },
  htmltag: { rules: [{ re: /[\w:@.-]+/y, group: 'Type' }, STRING, { re: /'[^']*'?/y, group: 'String' }, { re: /\//y, group: 'Statement' }] },
  xml: {
    block: ['<!--', '-->'],
    rules: [{ re: /<\?[^>]*\?>/y, group: 'PreProc' }, DOCTYPE, ENTITY],
    regions: [{ start: /<!\[CDATA\[/y, end: ']]>', inner: 'string', delimiter: 'Special' }, HTML_TAG],
  },
  // vim's syntax/css.vim: selectors (tags Statement, .class and #id Identifier, :pseudo PreProc), @rules PreProc;
  // inside braces properties Type, colours Constant, numbers with units Number, functions Identifier.
  css: {
    block: true,
    rules: [STRING, SQUOTE, { re: /@[\w-]+/y, group: 'PreProc' }, { re: /[.#][\w-]+/y, group: 'Identifier' }, { re: /::?[\w-]+/y, group: 'PreProc' },
      CSS_NUMBER, { re: /[a-zA-Z][\w-]*|\*/y, group: 'Statement' }],
    regions: [CSS_BLOCK],
  },
  cssblock: {
    block: true,
    // A rule nested in @media: what a { follows on its line (before any ; or }) is a selector. The look ahead
    // stops at 100 characters; (?=(…))\1 is an atomic group and (?<![\w-]) starts only at a name's first character,
    // so a long line of names is not scanned again at every character.
    rules: [STRING, SQUOTE, { re: /--[\w-]+/y, group: 'Identifier' }, { re: /[.#](?=([\w-]+))\1(?=[^;{}]{0,100}\{)/y, group: 'Identifier' },
      { re: /::?(?=([\w-]+))\1(?=[^;{}]{0,100}\{)/y, group: 'PreProc' }, { re: /(?<![\w-])[a-zA-Z](?=([\w-]*))\1(?=[^;{}]{0,100}\{)/y, group: 'Statement' }, { re: /(?<![\w-])-?[a-zA-Z](?=([\w-]*))\1(?=\s*:)/y, group: 'Type' },
      { re: /#[\da-fA-F]{3,8}(?![\w-])/y, group: 'Constant' }, { re: /!important/y, group: 'Special' }, { re: /(?<![\w-])(?=([\w-]+))\1(?=\()/y, group: 'Identifier' },
      CSS_NUMBER],
    regions: [CSS_BLOCK],
  },
  javascript: JS,
  typescript: {
    ...JS,
    rules: [{ re: kw('interface type enum implements namespace declare readonly public private protected abstract keyof infer satisfies is'), group: 'Statement' },
      { re: kw('string number boolean any unknown never void object symbol bigint'), group: 'Type' }, ...JS.rules],
  },
  // vim's syntax/python.vim; """ and ''' strings span lines.
  python: {
    regions: [{ start: /[rRbBuUfF]{0,2}"""/y, end: '"""', inner: 'string', delimiter: 'String' }, { start: /[rRbBuUfF]{0,2}'''/y, end: "'''", inner: 'string', delimiter: 'String' }],
    rules: [HASH, { re: /[rRbBuUfF]{0,2}"(?:[^"\\]|\\.)*"?/y, group: 'String' }, { re: /[rRbBuUfF]{0,2}'(?:[^'\\]|\\.)*'?/y, group: 'String' },
      { re: kw('def class return pass break continue if elif else for while try except finally raise with as yield lambda global nonlocal del assert async await match case and or not in is'), group: 'Statement' },
      { re: kw('import from'), group: 'PreProc' }, { re: /@[\w.]+/y, group: 'PreProc', bol: true }, { re: kw('True False None'), group: 'Constant' },
      { re: kw('print len range open int str float list dict set tuple bool type isinstance input enumerate zip map filter sorted sum min max abs self super'), group: 'Identifier' },
      CODE_NUMBER],
  },
  c: cLike({ statement: C_STATEMENT, types: C_TYPES, constants: 'NULL true false EOF stdin stdout stderr', before: C_PREPROC }),
  cpp: cLike({
    statement: `${C_STATEMENT} class namespace template typename public private protected virtual override new delete this try catch throw using operator friend explicit constexpr noexcept`,
    types: `${C_TYPES} std string vector map`, constants: 'NULL nullptr true false', before: C_PREPROC,
  }),
  java: cLike({
    statement: 'if else for while do switch case default break continue return try catch finally throw throws new instanceof extends implements this super assert yield',
    types: 'int long short byte char float double boolean void var class interface enum record public private protected static final abstract synchronized volatile transient native String Object',
    constants: 'true false null', before: [ANNOTATION, { re: kw('import package'), group: 'PreProc' }], regions: [TRIPLE],
  }),
  cs: cLike({
    statement: 'if else for foreach while do switch case default break continue return try catch finally throw new is as in out ref using namespace this base await async yield lock',
    types: 'int long short byte char float double decimal bool void var object string dynamic class struct interface enum record public private protected internal static readonly const abstract sealed virtual override partial',
    constants: 'true false null', before: [{ re: /#\s*[a-z]+/y, group: 'PreProc', bol: true }, { re: /\$?@"(?:[^"]|"")*"?/y, group: 'String' }],
  }),
  go: cLike({
    statement: 'if else for range switch case default break continue return go defer select goto fallthrough func package import var const type struct interface map chan',
    types: 'int int8 int16 int32 int64 uint uint8 uint16 uint32 uint64 uintptr float32 float64 complex64 complex128 byte rune string bool error any',
    constants: 'true false nil iota', regions: [{ start: /`/y, end: '`', inner: 'string', delimiter: 'String' }],
  }),
  rust: cLike({
    statement: 'if else for while loop match return break continue fn let mut const static struct enum trait impl type use mod pub crate self Self super where as in ref move async await unsafe extern dyn',
    types: 'i8 i16 i32 i64 i128 isize u8 u16 u32 u64 u128 usize f32 f64 bool char str String Vec Option Result Box',
    constants: 'true false None Some Ok Err',
    before: [{ re: /#!?\[[^\]]*\]/y, group: 'PreProc' }, { re: /[a-z_]\w*!/y, group: 'PreProc' }, { re: /'(?:[^'\\]|\\.)'/y, group: 'String' }],
    quote: { re: /'[a-z_]\w*/y, group: 'Special' },
  }),
  kotlin: cLike({
    statement: 'if else when for while do return break continue try catch finally throw fun val var class interface object package import as is in out by companion data sealed open override private public protected internal abstract suspend this super',
    types: 'Int Long Short Byte Double Float Boolean Char String Unit Any Nothing Array List Map', constants: 'true false null',
    before: [ANNOTATION], regions: [TRIPLE],
  }),
  swift: cLike({
    statement: 'if else guard switch case default for in while repeat return break continue fallthrough func let var class struct enum protocol extension import init deinit self Self super throws throw try catch do defer where as is public private internal fileprivate open static override mutating async await',
    types: 'Int Double Float Bool String Character Array Dictionary Optional Void Any', constants: 'true false nil',
    before: [ANNOTATION], regions: [TRIPLE],
  }),
  // vim's syntax/dosbatch.vim (0.125.0): REM and :: comments, labels, %variables% and !delayed!, @ before a command.
  dosbatch: {
    rules: [{ re: /@?(?:rem(?![\w.])|::).*/iy, group: 'Comment', bol: true }, { re: /:\w+/y, group: 'Statement', bol: true }, { re: /@/y, group: 'Special', bol: true },
      { re: /%~?[\w$]*\d|%%~?\w|%[\w.:~,=-]+%|![\w]+!/y, group: 'Identifier' }, STRING,
      { re: kw('echo set if else for in do goto call exit pause setlocal endlocal shift not exist defined errorlevel equ neq lss leq gtr geq cls title cd md mkdir rd del copy move type dir start choice ver off on', 'i'), group: 'Statement' },
      CODE_NUMBER],
  },
  // vim's syntax/ruby.vim: symbols Constant, @instance and $global variables Identifier.
  ruby: {
    block: ['=begin', '=end'],
    rules: [HASH, STRING, SQUOTE, { re: /(?<![:\w]):[A-Za-z_]\w*[?!]?/y, group: 'Constant' }, { re: /@{1,2}\w+|\$\w+/y, group: 'Identifier' },
      { re: kw('require require_relative include extend'), group: 'PreProc' },
      { re: kw('if elsif else unless while until for in do end case when then begin rescue ensure raise return yield def class module self super and or not next break redo retry lambda proc puts attr_accessor attr_reader attr_writer private public protected'), group: 'Statement' },
      { re: kw('true false nil'), group: 'Constant' }, CODE_NUMBER],
  },
  sql: {
    block: true,
    rules: [{ re: /--.*/y, group: 'Comment' }, SQUOTE, STRING,
      { re: kw('select from where insert into values update set delete create table drop alter add primary key foreign references index view join inner left right outer full cross on group by order asc desc having limit offset as and or not is in like between distinct union all exists case when then else end begin commit rollback grant revoke to default unique check constraint database use show describe if auto_increment', 'i'), group: 'Statement' },
      { re: kw('int integer smallint bigint tinyint decimal numeric float real double char varchar text date time timestamp datetime boolean bool blob serial', 'i'), group: 'Type' },
      { re: kw('null true false', 'i'), group: 'Constant' }, CODE_NUMBER],
  },
  // vim's syntax/yaml.vim: keys Identifier, anchors and aliases Type, --- PreProc.
  yaml: {
    rules: [{ re: /(?<![^\s])#.*/y, group: 'Comment' }, { re: /---|\.\.\./y, group: 'PreProc', bol: true }, { re: /(?<![\w./-])(?=([\w./-]{1,100}))\1(?=\s*:(?:\s|$))/y, group: 'Identifier' },
      STRING, SQUOTE, { re: /[&*][\w-]+/y, group: 'Type' }, { re: kw('true false yes no on off null', 'i'), group: 'Constant' }, { re: /~/y, group: 'Constant' }, NUMBER],
  },
  markdown: {
    regions: [{ start: /```.*/y, end: '```', inner: 'string', delimiter: 'Special' }],
    rules: [{ re: /#{1,6}\s.*/y, group: 'PreProc', bol: true }, { re: />.*/y, group: 'Comment', bol: true }, { re: /(?:[-*+]|\d+\.)(?=\s)/y, group: 'Statement', bol: true },
      { re: /`[^`]+`/y, group: 'String' }, { re: /\*\*[^*]+\*\*|__[^_]+__/y, group: 'Special' }, { re: /\[[^\]]*\]\([^)]*\)/y, group: 'Identifier' }],
  },
};

const EXTENSIONS: Readonly<Record<string, Filetype>> = {
  html: 'html', htm: 'html', xhtml: 'html', xml: 'xml', svg: 'xml', xsd: 'xml', xsl: 'xml', css: 'css',
  js: 'javascript', mjs: 'javascript', cjs: 'javascript', jsx: 'javascript', ts: 'typescript', mts: 'typescript', cts: 'typescript', tsx: 'typescript',
  py: 'python', pyw: 'python', c: 'c', h: 'c', cpp: 'cpp', cc: 'cpp', cxx: 'cpp', hpp: 'cpp', hh: 'cpp', java: 'java', cs: 'cs',
  bat: 'dosbatch', cmd: 'dosbatch', go: 'go', rs: 'rust', kt: 'kotlin', kts: 'kotlin', swift: 'swift', rb: 'ruby', sql: 'sql', yaml: 'yaml', yml: 'yaml', md: 'markdown', markdown: 'markdown',
};

/** The filetype of a file name's extension (main.py → python), or null. */
export function codeFiletype(path: string): Filetype | null {
  const name = path.slice(path.lastIndexOf('/') + 1);
  const dot = name.lastIndexOf('.');
  const ext = dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
  return Object.hasOwn(EXTENSIONS, ext) ? (EXTENSIONS[ext] ?? null) : null;
}

/** The filetype a #! line names (python, ruby, node), or null. */
export function shebangFiletype(text: string): Filetype | null {
  const m = /^#!\S*?(?:\/env\s+)?\S*?\b(python[\d.]*|ruby|node)\b/.exec(text);
  if (!m) return null;
  return m[1]?.startsWith('python') ? 'python' : m[1] === 'ruby' ? 'ruby' : 'javascript';
}
