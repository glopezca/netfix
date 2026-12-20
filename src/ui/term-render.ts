/** DOM rendering for the terminal: ANSI-coloured rows and full-screen editor frames (text only, via textContent). */
import { el } from './dom.ts';
import { parseAnsi } from '../core/ansi.ts';
import type { AnsiRun, AnsiStyle } from '../core/ansi.ts';
import type { Frame, KeyInput } from '../editors/index.ts';

const PALETTE_SIZE = 16;
const CUBE_START = 16;
const GRAY_START = 232;
const CUBE_LEVELS = [0, 95, 135, 175, 215, 255] as const;

/** xterm 256-colour palette entry (16-231 colour cube, 232-255 grey ramp) as #rrggbb, computed from the number. */
export function xterm256(n: number): string {
  const hex = (v: number): string => Math.max(0, Math.min(255, v)).toString(16).padStart(2, '0');
  if (n >= GRAY_START) {
    const g = 8 + (Math.min(n, 255) - GRAY_START) * 10;
    return `#${hex(g)}${hex(g)}${hex(g)}`;
  }
  const i = Math.max(0, n - CUBE_START);
  const level = (k: number): number => CUBE_LEVELS[k] ?? 0;
  return `#${hex(level(Math.floor(i / 36) % 6))}${hex(level(Math.floor(i / 6) % 6))}${hex(level(i % 6))}`;
}

function runClasses(r: AnsiStyle): string {
  const c: string[] = [];
  const fg = r.inverse ? r.bg ?? 'bg' : r.fg;
  const bg = r.inverse ? r.fg ?? 'fg' : r.bg;
  if (fg !== undefined) c.push(typeof fg === 'number' ? (fg < PALETTE_SIZE ? `ansi-fg${fg}` : 'ansi-fgx') : 'ansi-fg-bg');
  if (bg !== undefined) c.push(typeof bg === 'number' ? (bg < PALETTE_SIZE ? `ansi-bg${bg}` : 'ansi-bgx') : 'ansi-bg-fg');
  if (r.bold) c.push('ansi-bold');
  if (r.dim) c.push('ansi-dim');
  if (r.italic) c.push('ansi-italic');
  if (r.underline) c.push('ansi-underline');
  return c.join(' ');
}

function runNode(r: AnsiRun): Node {
  const cls = runClasses(r);
  const fg = r.inverse ? r.bg : r.fg;
  const bg = r.inverse ? r.fg : r.bg;
  const fgx = fg !== undefined && fg >= PALETTE_SIZE ? xterm256(fg) : '';
  const bgx = bg !== undefined && bg >= PALETTE_SIZE ? xterm256(bg) : '';
  if (!cls && !fgx && !bgx) return document.createTextNode(r.text);
  const span = el('span', { class: cls || undefined }, r.text);
  // Through the CSSOM, not a style="" attribute: a host page whose CSP has no 'unsafe-inline' for styles blocks the
  // attribute (and with it every 256-colour, such as batcat's), but not element.style.
  if (fgx) span.style.color = fgx;
  if (bgx) span.style.background = bgx;
  return span;
}

/** One output row; returns the SGR state for the next row (colours may span lines). */
export function ansiRow(text: string, style: AnsiStyle, className: string): { row: HTMLElement; style: AnsiStyle } {
  const parsed = parseAnsi(text, style);
  const row = el('div', { class: className });
  if (!parsed.runs.some((r) => r.text !== '')) row.textContent = ' ';
  else for (const r of parsed.runs) row.appendChild(runNode(r));
  return { row, style: parsed.style };
}

/** Prompt text (may contain colours) inside an existing element. */
export function fillAnsi(target: HTMLElement, text: string): void {
  target.textContent = '';
  for (const r of parseAnsi(text).runs) target.appendChild(runNode(r));
}

/** Box drawing and block elements (U+2500–U+259F): mc's frames, nano's and vim's bars. */
const BOX = /[\u2500-\u259f]/;

/** A text cut where box characters start and end: each box character alone, the rest in runs (0.120.1). */
export function boxRuns(text: string): readonly { readonly text: string; readonly box: boolean }[] {
  const out: { text: string; box: boolean }[] = [];
  for (const ch of text) {
    const box = BOX.test(ch);
    const last = out[out.length - 1];
    if (last && !box && !last.box) last.text += ch;
    else out.push({ text: ch, box });
  }
  return out;
}

/**
 * 0.120.1: a frame's text, its box characters one cell wide each (.ed-box, 1ch): a font without them (a latin subset, as a
 * host page's) takes them from another one, wider or narrower, and mc's borders drifted off the grid.
 */
function cells(cls: string, text: string): Node[] {
  return boxRuns(text).map((r) => (r.box ? el('span', { class: `ed-box ${cls}`.trim() }, r.text) : cls ? el('span', { class: cls }, r.text) : document.createTextNode(r.text)));
}

/** Draws an editor frame; the character under the cursor gets the `ed-cursor` class. */
export function drawFrame(target: HTMLElement, f: Frame): void {
  target.textContent = '';
  f.rows.forEach((spans, i) => {
    const row = el('div', { class: 'ed-row' });
    let col = 0;
    for (const s of spans) {
      const cls = s.style ? `ed-${s.style}` : '';
      const cursorHere = f.cursor?.row === i && f.cursor.col >= col && f.cursor.col < col + s.text.length;
      if (cursorHere && f.cursor) {
        const at = f.cursor.col - col;
        row.append(...cells(cls, s.text.slice(0, at)), el('span', { class: `ed-cursor ${cls}`.trim() }, s.text[at] ?? ' '), ...cells(cls, s.text.slice(at + 1)));
      } else row.append(...cells(cls, s.text));
      col += s.text.length;
    }
    if (f.cursor?.row === i && f.cursor.col >= col) row.append(' '.repeat(f.cursor.col - col), el('span', { class: 'ed-cursor' }, ' '));
    target.appendChild(row);
  });
}

/** KeyboardEvent → editor key (null for modifier-only presses). */
export function editorKey(e: KeyboardEvent): KeyInput | null {
  if (['Shift', 'Control', 'Alt', 'Meta', 'CapsLock'].includes(e.key)) return null;
  return { key: e.key, ctrl: e.ctrlKey, alt: e.altKey || e.metaKey, shift: e.shiftKey, meta: e.metaKey, code: e.code };
}

/** Lays out completion candidates in columns, like bash after a second Tab. */
export function columns(items: readonly string[], width = 80): string[] {
  const w = Math.max(...items.map((s) => s.length)) + 2;
  const per = Math.max(1, Math.floor(width / w));
  const rows = Math.ceil(items.length / per);
  return Array.from({ length: rows }, (_, r) => Array.from({ length: per }, (_, c) => items[c * rows + r] ?? '').map((s, c, a) => (c === a.length - 1 ? s : s.padEnd(w))).join('').trimEnd());
}
