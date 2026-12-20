/**
 * Midnight Commander's option boxes (the Options menu's dialogs, Sort order, Listing format…), laid out as mc 4.8's
 * quick dialogs: columns side by side, each with group boxes ("┌ File operations ───┐"), checkboxes, radio buttons,
 * labelled input lines, buttons with a value ("Skin: [ < Default > ]"), learnable keys (Learn keys) and full-width
 * separators between parts. Keys: Tab and the arrows move, Space toggles or presses, a hotkey toggles, Enter is OK.
 */
import type { KeyInput, Span } from './buffer.ts';
import { fit } from './buffer.ts';
import { hotLabel, mcQ } from './mc-i18n.ts';

/** A line of an options box. `column` starts the next column, `heading` a group box, `rule` a separator across. */
export interface McOption {
  /** mc's msgid, with & before its hotkey (`text`: the text itself, in mc's words). */
  readonly label: string;
  readonly kind: 'check' | 'radio' | 'heading' | 'input' | 'button' | 'key' | 'text' | 'column' | 'rule';
  readonly group?: string;
  on: boolean;
  /** input: its text; button: the value shown on it. */
  value?: string;
  /** button: what pressing it does (a list to pick from, which sets `value`). */
  readonly press?: () => void;
  /** key (Learn keys): the key it learns, as KeyInput names it; `on` once pressed. */
  readonly key?: string;
  /** button: drawn at the right end of its line (Appearance's skin). */
  readonly right?: boolean;
}

export interface OptionBox {
  readonly options: McOption[];
  cursor: number;
  /** The dialog's width, as mc sizes it (wider when the texts need it). */
  readonly width?: number;
}

type Row = Span[] | 'rule';

const pickable = (o: McOption | undefined): boolean => o !== undefined && ['check', 'radio', 'input', 'button', 'key'].includes(o.kind);
const KEY_CELL = 18;

export const firstPick = (options: readonly McOption[]): number => Math.max(0, options.findIndex(pickable));

function toggle(d: OptionBox, i: number): void {
  const o = d.options[i];
  if (!o) return;
  if (o.kind === 'check') o.on = !o.on;
  else if (o.kind === 'button') o.press?.();
  else if (o.kind === 'radio') { for (const x of d.options) if (x.kind === 'radio' && x.group === o.group) x.on = x === o; }
}

function move(d: OptionBox, by: number): void {
  const n = d.options.length;
  let i = d.cursor;
  do i = (i + by + n) % n; while (!pickable(d.options[i]) && i !== d.cursor);
  d.cursor = i;
}

/** A key in an options box: true when it is answered (Enter: OK); Esc and Cancel are the caller's. */
export function optionKey(d: OptionBox, k: KeyInput): boolean {
  const learnt = d.options.findIndex((o) => o.kind === 'key' && o.key === k.key);
  if (learnt >= 0) { const o = d.options[learnt]; if (o) o.on = true; d.cursor = learnt; return false; }
  const cur = d.options[d.cursor];
  if (cur?.kind === 'input' && !k.ctrl && !k.alt) {
    if (k.key.length === 1) { cur.value = (cur.value ?? '') + k.key; return false; }
    if (k.key === 'Backspace') { cur.value = (cur.value ?? '').slice(0, -1); return false; }
  }
  if (k.key === 'Tab' || k.key === 'ArrowDown') move(d, k.shift ? -1 : 1);
  else if (k.key === 'ArrowUp') move(d, -1);
  else if (k.key === ' ') toggle(d, d.cursor);
  else if (k.key === 'Enter') {
    if (cur?.kind !== 'button') return true;
    toggle(d, d.cursor);
  } else {
    const hit = d.options.findIndex((o) => { const h = hotLabel(mcQ(o.label)); return pickable(o) && h.hot >= 0 && h.text[h.hot]?.toLowerCase() === k.key.toLowerCase(); });
    if (hit >= 0) { d.cursor = hit; if (d.options[hit]?.kind !== 'input') toggle(d, hit); }
  }
  return false;
}

/** An item's text: its mark and label, an input's text, a button's value, a key's OK. */
function itemText(o: McOption): string {
  const text = o.kind === 'text' ? o.label : hotLabel(mcQ(o.label)).text;
  switch (o.kind) {
    case 'check': return `${o.on ? '[x]' : '[ ]'} ${text}`;
    case 'radio': return `${o.on ? '(*)' : '( )'} ${text}`;
    case 'input': return text ? `${text} ${o.value ?? ''}` : o.value ?? '';
    case 'button': return `${text} [ ${o.value ?? ''} ]`;
    case 'key': return `[${text.padEnd(KEY_CELL - 2).slice(0, KEY_CELL - 2)}]${o.on ? ` ${mcQ('OK')}` : ''}`;
    default: return text;
  }
}

const itemWidth = (o: McOption): number => (o.kind === 'key' ? KEY_CELL + 4 : Math.max(...itemText(o).split('\n').map((l) => l.length)));

function item(o: McOption, focus: boolean, w: number): Span[][] {
  if (o.kind === 'button' && o.right) {
    const button = `[ ${o.value ?? ''} ]`;
    return [[{ text: fit(hotLabel(mcQ(o.label)).text, Math.max(0, w - button.length)), style: 'dialog' }, { text: button, style: focus ? 'dialogFocus' : 'dialog' }]];
  }
  // Learn keys: each key one column in from its cell, as mc places them.
  const text = o.kind === 'key' ? ` ${itemText(o)}` : itemText(o);
  return text.split('\n').map((line) => [{ text: fit(line, w), style: focus ? 'dialogFocus' : 'dialog' }]);
}

interface Column { readonly rows: Span[][]; readonly padAt: number; readonly boxed: boolean }

/** A column `w` wide: its group boxes and loose items; `padAt` is where blank lines go to match a taller column. */
function column(d: OptionBox, items: readonly McOption[], w: number): Column {
  const rows: Span[][] = [];
  let open = false;
  const close = (): void => { if (open) rows.push([{ text: `└${'─'.repeat(w - 2)}┘`, style: 'dialog' }]); open = false; };
  for (const o of items) {
    if (o.kind === 'heading') {
      close();
      const title = mcQ(o.label);
      rows.push([{ text: `┌ ${title} ${'─'.repeat(Math.max(0, w - 4 - title.length))}┐`.slice(0, w), style: 'dialog' }]);
      open = true;
      continue;
    }
    const focus = d.options[d.cursor] === o;
    for (const line of item(o, focus, open ? w - 4 : w)) rows.push(open ? [{ text: '│ ', style: 'dialog' }, ...line, { text: ' │', style: 'dialog' }] : line);
  }
  const boxed = open;
  close();
  return { rows, padAt: boxed ? rows.length - 1 : rows.length, boxed };
}

/** The rows of an options box `inner` columns wide (between the dialog's borders). */
export function optionRows(d: OptionBox, inner: number): Row[] {
  const out: Row[] = [];
  const sections: McOption[][] = [[]];
  for (const o of d.options) if (o.kind === 'rule') sections.push([]); else sections[sections.length - 1]?.push(o);
  sections.forEach((section, si) => {
    if (si > 0) out.push('rule');
    const cols: McOption[][] = [[]];
    for (const o of section) if (o.kind === 'column') cols.push([]); else cols[cols.length - 1]?.push(o);
    // Learn keys' grid: cells side by side with no gap between them.
    const keys = section.every((o) => o.kind === 'key' || o.kind === 'column');
    const gap = keys ? 0 : 1;
    const w = keys ? KEY_CELL + 5 : Math.floor((inner - (cols.length - 1)) / cols.length);
    const drawn = cols.map((c) => column(d, c, w));
    const height = Math.max(...drawn.map((c) => c.rows.length));
    for (const c of drawn) {
      const blank: Span[] = c.boxed ? [{ text: `│${' '.repeat(w - 2)}│`, style: 'dialog' }] : [{ text: ' '.repeat(w), style: 'dialog' }];
      c.rows.splice(c.padAt, 0, ...Array.from({ length: height - c.rows.length }, () => blank));
    }
    for (let r = 0; r < height; r++) {
      const row = drawn.flatMap((c, i) => [...(i && gap ? [{ text: ' ', style: 'dialog' as const }] : []), ...(c.rows[r] ?? [])]);
      const used = row.reduce((n, s) => n + s.text.length, 0);
      out.push([...row, { text: ' '.repeat(Math.max(0, inner - used)), style: 'dialog' }]);
    }
  });
  return out;
}

/** The width between the borders the box needs: mc's width for it, or more for longer texts (Spanish). */
export function optionInner(d: OptionBox, max: number): number {
  const sections: McOption[][] = [[]];
  for (const o of d.options) if (o.kind === 'rule') sections.push([]); else sections[sections.length - 1]?.push(o);
  const need = Math.max(...sections.map((s) => {
    const cols = s.filter((o) => o.kind === 'column').length + 1;
    const boxed = s.some((o) => o.kind === 'heading') ? 4 : 0;
    const widest = Math.max(0, ...s.filter((o) => o.kind !== 'column').map((o) => (o.kind === 'heading' ? mcQ(o.label).length + 2 : itemWidth(o))));
    return cols * (widest + boxed) + cols - 1;
  }));
  return Math.min(max, Math.max(need, (d.width ?? 0) - 4));
}
