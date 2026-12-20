/**
 * Midnight Commander's viewer (F3, help, a command's output, comparisons) and its key bar, as mc draws them.
 */
import type { Frame, KeyInput, Span } from './buffer.ts';
import { expandTabs, fit } from './buffer.ts';
import { mcCredits } from './mc-credits.ts';
import { mcQ, mcT } from './mc-i18n.ts';
import { t } from '../i18n/t.ts';
import { aboutInfo } from '../docs/about.ts';

const KEYS: readonly [string, string][] = [['1', 'Help'], ['2', 'Menu'], ['3', 'View'], ['4', 'Edit'], ['5', 'Copy'], ['6', 'RenMov'], ['7', 'Mkdir'], ['8', 'Delete'], ['9', 'PullDn'], ['10', 'Quit']];

export /** F1: Netfix's help, then the credits of Netfix and GNU Midnight Commander. */
function help(): string[] {
  const a = aboutInfo();
  return [t('mc.help.1'), t('mc.help.2'), t('mc.help.3'), t('mc.help.4'), t('mc.help.5'), t('mc.help.about'), '', t('mc.footer', { version: a.version, author: a.author }), '', ...mcCredits()];
}

export interface Viewer {
  readonly name: string;
  readonly lines: readonly string[];
  top: number;
}

/** A key in the viewer (`rows` high); true when it closes it. */
export function viewerKey(v: Viewer, k: KeyInput, rows: number): boolean {
  const page = Math.max(1, rows - 2);
  const max = Math.max(0, v.lines.length - page);
  if (['F3', 'F10', 'Escape', 'q'].includes(k.key)) return true;
  else if (k.key === 'ArrowDown' || k.key === 'Enter') v.top = Math.min(max, v.top + 1);
  else if (k.key === 'ArrowUp') v.top = Math.max(0, v.top - 1);
  else if (k.key === 'PageDown' || k.key === ' ') v.top = Math.min(max, v.top + page);
  else if (k.key === 'PageUp' || k.key === 'b') v.top = Math.max(0, v.top - page);
  else if (k.key === 'Home') v.top = 0;
  else if (k.key === 'End') v.top = max;
  return false;
}

export function keyBar(width: number, labels: (key: string) => string = (k) => mcQ(`ButtonBar|${k}`)): Span[] {
  const cell = Math.max(4, Math.floor(width / KEYS.length));
  const spans: Span[] = [];
  for (const [n, label] of KEYS) spans.push({ text: n, style: 'keynum' }, { text: fit(labels(label), cell - n.length), style: 'keylabel' });
  return spans;
}

/** The output of a command-line line, as the terminal shows it, until a key brings the panels back. */
export function outputFrame(lines: readonly string[], width: number, height: number): Frame {
  const shown = [...lines.flatMap((l) => expandTabs(l).split('\n')), mcT('Press any key to continue...')].slice(-height);
  return { rows: shown.map((l) => [{ text: l.slice(0, width) }]), cursor: null };
}

export function viewerFrame(v: Viewer, width: number, height: number): Frame {
  const body = height - 2;
  const pct = v.lines.length <= body ? 100 : Math.round(((v.top + body) * 100) / v.lines.length);
  const head = `${v.name}`.slice(0, width - 22);
  const rows: Span[][] = [[{ text: fit(`${head}  Line: ${v.top + 1}/${v.lines.length}  ${Math.min(100, pct)}%`, width), style: 'menu' }]];
  for (let i = 0; i < body; i++) rows.push([{ text: fit(v.lines[v.top + i] ?? '', width), style: 'viewer' }]);
  rows.push(keyBar(width, (k) => mcQ(`ButtonBar|${k === 'View' ? 'Quit' : k}`)));
  return { rows, cursor: null };
}
