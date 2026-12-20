/**
 * Package subpath `@glopezca/netfix/syntax` (0.125.0, PUBLIC-API.md): vim's syntax highlighting alone, without the
 * simulator, for a host page's own code blocks (pure, no DOM) and an extension's filetypes. The same module as
 * `./topology`'s registerFiletype and syntaxOf, so a filetype registered through either is seen by both.
 */
export { highlight, isFiletype, registerFiletype, syntaxOf } from '../editors/vim-syntax.ts';
export type { Filetype, SynGroup, SynSpan, Syntax, SyntaxRegion, SyntaxRule } from '../editors/vim-syntax.ts';
