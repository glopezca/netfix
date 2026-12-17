/**
 * 0.119.0: the workspace by keyboard. Tab goes through the devices and the arrows to the nearest one that way; on a
 * focused (and so selected) device, Intro opens it, F2 renames it in place, Espacio pauses or resumes what runs on it, Esc
 * stops it, Mayús+F10 opens its menu (device-menu.ts) and an extension's action runs with its own key (`shortcut`).
 */
import type { Placed } from '../net/topology.ts';
import { t } from '../i18n/t.ts';
import { controlRuns, shortcutAction } from './device-menu.ts';
import { el } from './dom.ts';

/** «Ctrl+Alt+Shift+K», «Enter», «Space», «F2»: the event's combination (⌘ counts as Ctrl). */
export function keyCombo(e: { readonly key: string; readonly ctrlKey: boolean; readonly metaKey: boolean; readonly altKey: boolean; readonly shiftKey: boolean }): string {
  const key = e.key === ' ' ? 'Space' : e.key.length === 1 ? e.key.toUpperCase() : e.key;
  return [e.ctrlKey || e.metaKey ? 'Ctrl' : '', e.altKey ? 'Alt' : '', e.shiftKey ? 'Shift' : '', key].filter(Boolean).join('+');
}

export type Direction = 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown';
export const isDirection = (k: string): k is Direction => k === 'ArrowLeft' || k === 'ArrowRight' || k === 'ArrowUp' || k === 'ArrowDown';

interface At { readonly id: string; readonly x: number; readonly y: number }

const UNIT: Readonly<Record<Direction, readonly [number, number]>> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

/** The nearest device that way, within 45° of it (what is to the side counts double); null: none. */
export function nearestInDirection(from: At, others: readonly At[], dir: Direction): string | null {
  const [ux, uy] = UNIT[dir];
  let best: { id: string; score: number } | null = null;
  for (const o of others) {
    if (o.id === from.id) continue;
    const dx = o.x - from.x;
    const dy = o.y - from.y;
    const ahead = dx * ux + dy * uy;
    const side = Math.abs(dx * uy - dy * ux);
    if (ahead <= 0 || side > ahead) continue;
    const score = ahead + 2 * side;
    if (!best || score < best.score) best = { id: o.id, score };
  }
  return best?.id ?? null;
}

const MAX_LABEL = 40;

/** F2: a box over the device's name; Intro or leaving it saves, Esc keeps the name. `done` runs either way. */
export function renameInline(root: HTMLElement, g: Element, current: string, commit: (name: string) => void, done: () => void): void {
  const r = g.getBoundingClientRect();
  const host = root.getBoundingClientRect();
  const box = el('input', { type: 'text', class: 'device-rename', maxlength: String(MAX_LABEL), 'aria-label': t('canvas.renameLabel', { name: current }) });
  box.value = current;
  box.style.left = `${r.left - host.left + root.scrollLeft + r.width / 2}px`;
  box.style.top = `${r.bottom - host.top + root.scrollTop - 28}px`;
  root.append(box);
  let over = false;
  const end = (save: boolean): void => {
    if (over) return;
    over = true;
    const name = box.value.trim().slice(0, MAX_LABEL);
    box.remove();
    if (save && name && name !== current) commit(name);
    done();
  };
  box.addEventListener('keydown', (e) => {
    e.stopPropagation(); // the workspace's keys (Supr, Esc, the arrows) are the box's while it is open
    if (e.key === 'Enter') { e.preventDefault(); end(true); } else if (e.key === 'Escape') { e.preventDefault(); end(false); }
  });
  box.addEventListener('blur', () => end(true));
  box.focus();
  box.select();
}

export interface DeviceKeyHost {
  open(id: string): void;
  rename(id: string): void;
  /** Moves the focus (and the selection) to that device. */
  focus(id: string): void;
}

/** A key on the focused device `id`: true when it did something (the event is then the device's alone). */
export function deviceKey(e: KeyboardEvent, id: string, placed: Placed, all: ReadonlyMap<string, Placed>, host: DeviceKeyHost): boolean {
  const combo = keyCombo(e);
  if (isDirection(combo)) {
    const next = nearestInDirection({ id, x: placed.x, y: placed.y }, [...all].map(([k, p]) => ({ id: k, x: p.x, y: p.y })), combo);
    if (next) host.focus(next);
    return true; // the arrows never scroll the workspace from a device
  }
  if (combo === 'Enter') host.open(id);
  else if (combo === 'F2') host.rename(id);
  else if (combo === 'Space') controlRuns(placed, 'toggle');
  else if (combo === 'Escape') return controlRuns(placed, 'stop'); // nothing running: Esc goes back to Select
  else {
    const action = shortcutAction(placed, combo);
    if (!action) return false;
    action.run(placed);
  }
  return true;
}
