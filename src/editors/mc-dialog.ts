/**
 * Midnight Commander dialogs: an input line (copy, move, mkdir…), a yes/no question, a message, a box of checkboxes and
 * radio buttons (Options › Layout, Sort order…) and a list to pick from (history, hotlist). Buttons in mc's words.
 */
import type { KeyInput, Span } from './buffer.ts';
import { fit } from './buffer.ts';
import { hotLabel, mcT } from './mc-i18n.ts';
import { optionInner, optionKey, optionRows, type McOption } from './mc-option-box.ts';

export type Dialog =
  /** `secret`: a password, drawn as asterisks (mc's password dialog). */
  | { readonly kind: 'input'; readonly title: string; readonly label: string; value: string; readonly onOk: (value: string) => void; readonly secret?: boolean }
  | { readonly kind: 'confirm'; readonly title: string; readonly text: string; yes: boolean; readonly onYes: () => void }
  | { readonly kind: 'message'; readonly title: string; readonly lines: readonly string[]; readonly error: boolean }
  | { readonly kind: 'options'; readonly title: string; readonly options: McOption[]; cursor: number; readonly width?: number; readonly ok?: string;
      readonly onOk: (on: readonly boolean[], values: readonly string[]) => void }
  | { readonly kind: 'list'; readonly title: string; items: string[]; cursor: number; readonly onPick: (index: number) => void; readonly onDelete?: (index: number) => void };

type List = Extract<Dialog, { kind: 'list' }>;

function listKey(d: List, k: KeyInput): boolean {
  const n = d.items.length;
  if (k.key === 'ArrowDown') d.cursor = Math.min(n - 1, d.cursor + 1);
  else if (k.key === 'ArrowUp') d.cursor = Math.max(0, d.cursor - 1);
  else if (k.key === 'Home') d.cursor = 0;
  else if (k.key === 'End') d.cursor = Math.max(0, n - 1);
  else if (k.key === 'Delete' && d.onDelete && n > 0) { d.onDelete(d.cursor); d.cursor = Math.max(0, Math.min(d.cursor, d.items.length - 1)); }
  else if (k.key === 'Enter') { if (n > 0) d.onPick(d.cursor); return true; }
  return false;
}

/** Handles a key; returns true when the dialog is finished (closed). */
export function dialogKey(d: Dialog, k: KeyInput): boolean {
  if (k.key === 'Escape' || (k.ctrl && k.key.toLowerCase() === 'c') || k.key === 'F10') return true;
  if (d.kind === 'message') return k.key === 'Enter' || k.key === ' ';
  if (d.kind === 'options') {
    if (!optionKey(d, k)) return false;
    d.onOk(d.options.map((o) => o.on), d.options.map((o) => o.value ?? ''));
    return true;
  }
  if (d.kind === 'list') return listKey(d, k);
  if (d.kind === 'confirm') {
    if (['ArrowLeft', 'ArrowRight', 'Tab'].includes(k.key)) { d.yes = !d.yes; return false; }
    const c = k.key.toLowerCase();
    if (c === 'y' || c === 's' || (k.key === 'Enter' && d.yes)) { d.onYes(); return true; }
    return c === 'n' || k.key === 'Enter';
  }
  if (k.key === 'Enter') { d.onOk(d.value); return true; }
  if (k.key === 'Backspace') d.value = d.value.slice(0, -1);
  else if (k.ctrl && k.key.toLowerCase() === 'u') d.value = '';
  else if (k.key.length === 1 && !k.ctrl && !k.alt) d.value += k.key;
  return false;
}

/** Splits a message into lines of at most `width` characters (at spaces when possible). */
function wrap(text: string, width: number): string[] {
  const out: string[] = [];
  let rest = text;
  while (rest.length > width) {
    const cut = rest.lastIndexOf(' ', width);
    const at = cut > width / 3 ? cut : width;
    out.push(rest.slice(0, at));
    rest = rest.slice(at).trimStart();
  }
  out.push(rest);
  return out;
}

/** The part of a row of spans between two columns, keeping each span's style. */
export function sliceSpans(row: readonly Span[], from: number, to: number): Span[] {
  const out: Span[] = [];
  let col = 0;
  for (const s of row) {
    const a = Math.max(from, col);
    const b = Math.min(to, col + s.text.length);
    if (b > a) out.push({ text: s.text.slice(a - col, b - col), style: s.style });
    col += s.text.length;
  }
  return out;
}

const button = (msgid: string, focus: boolean): string => {
  const text = hotLabel(mcT(msgid)).text;
  return focus ? `[< ${text} >]` : `[ ${text} ]`;
};

type Line = Span[] | 'rule';

const LIST_ROWS = 12;
const plain = (text: string, style: Span['style'] = 'dialog'): Line => [{ text, style }];
const centred = (text: string, w: number): Line => plain(`${' '.repeat(Math.max(0, Math.floor((w - text.length) / 2)))}${text}`);

function body(d: Dialog, w: number): Line[] {
  const okCancel = plain(`${button('&OK', true)}  ${button('&Cancel', false)}`);
  switch (d.kind) {
    case 'input': return [plain(d.label), plain(d.secret ? '*'.repeat(d.value.length) : d.value, 'dialogFocus'), plain(''), okCancel];
    case 'confirm': return [...wrap(d.text, w - 4).map((t) => plain(t)), plain(''), plain(`${button('&Yes', d.yes)}   ${button('&No', !d.yes)}`)];
    case 'message': return [...d.lines.flatMap((l) => wrap(l, w - 4)).map((t) => plain(t, d.error ? 'error' : 'dialog')), plain(''), plain(button('&OK', true))];
    // mc's quick dialogs: the options, a separator and the buttons centred (Learn keys: Save).
    case 'options': return [...optionRows(d, w - 4), 'rule', centred(`${button(d.ok ?? '&OK', true)} ${button('&Cancel', false)}`, w - 4)];
    case 'list': {
      const top = Math.max(0, Math.min(d.cursor - LIST_ROWS + 1, d.items.length - LIST_ROWS));
      const shown = d.items.slice(top, top + LIST_ROWS).map((t, i) => plain(t, top + i === d.cursor ? 'dialogFocus' : 'dialog'));
      return [...(shown.length ? shown : [plain('')]), plain(''), okCancel];
    }
  }
}

/** Draws the dialog centred over `rows` (a screen `width` wide); returns the cursor cell. */
export function drawDialog(d: Dialog, rows: Span[][], width: number): { row: number; col: number } | null {
  const w = d.kind === 'options' ? optionInner(d, width - 6) + 4 : Math.min(width - 4, 60);
  const lines = body(d, w);
  const top = Math.max(1, Math.floor((rows.length - lines.length - 2) / 2));
  const left = Math.max(0, Math.floor((width - w) / 2));
  const title = ` ${d.title} `;
  const put = (r: number, spans: Span[]): void => {
    const row = rows[r];
    if (row) rows[r] = [...sliceSpans(row, 0, left), ...spans, ...sliceSpans(row, left + w, Number.MAX_SAFE_INTEGER)];
  };
  const pad = Math.max(0, Math.floor((w - 2 - title.length) / 2));
  put(top, [{ text: `┌${'─'.repeat(pad)}${title}${'─'.repeat(Math.max(0, w - 2 - pad - title.length))}┐`, style: d.kind === 'message' && d.error ? 'error' : 'dialog' }]);
  lines.forEach((b, i) => put(top + 1 + i, b === 'rule' ? [{ text: `├${'─'.repeat(w - 2)}┤`, style: 'dialog' }]
    : [{ text: '│ ', style: 'dialog' }, ...sliceSpans([...b, { text: ' '.repeat(w), style: 'dialog' }], 0, w - 4), { text: ' │', style: 'dialog' }]));
  put(top + 1 + lines.length, [{ text: `└${'─'.repeat(w - 2)}┘`, style: 'dialog' }]);
  return d.kind === 'input' ? { row: top + 2, col: left + 2 + Math.min(d.value.length, w - 5) } : null;
}
