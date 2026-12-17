/**
 * The context menu of a device on the workspace (extension SDK, PUBLIC-API.md §3.4b): right click (released without
 * moving: a right drag still pans), the ContextMenu key or Shift+F10 on a focused device, and a long press on touch
 * screens. Abrir first, then the entries extensions register for that device, Cambiar nombre, its programs' Pausar,
 * Reanudar and Detener, then Eliminar when the lab is editable. 0.119.0: each entry shows its key on a focused device
 * (device-keys.ts); an extension's action may declare one (`shortcut`, a modifier with Enter, a letter or a digit, or F3-F12).
 */
import type { Placed } from '../net/topology.ts';
import { deviceRuns, type DeviceRun } from './device-activity.ts';
import type { Locale } from '../i18n/locale.ts';
import { getLocale } from '../i18n/locale.ts';
import { t } from '../i18n/t.ts';
import { el } from './dom.ts';
import { placeInside } from './viewport-math.ts';

export interface DeviceAction {
  readonly id: string;
  readonly label: { readonly es: string; readonly en: string };
  readonly applies: (placed: Placed) => boolean;
  readonly run: (placed: Placed) => void;
  /** Its key on a focused device: «Shift+Enter», «Alt+Enter», «Ctrl+Alt+K», «F7»… (none taken by the core). */
  readonly shortcut?: string;
}

export interface MenuEntry {
  readonly id: string;
  readonly label: string;
  /** Absent for the core's entries (the canvas runs them). */
  readonly run?: (placed: Placed) => void;
  /** Its key on a focused device, as shown. */
  readonly keys?: string;
  /** The key's combination (keyCombo), for the canvas. */
  readonly shortcut?: string;
}

const ID_RE = /^[a-z][a-z0-9-]{0,31}$/;
const CORE = new Set(['open', 'rename', 'delete', 'pause', 'resume', 'stop']);
/** A modifier and Enter, a letter or a digit; or a function key the core leaves free (F2 renames, F10 is the menu's). */
const SHORTCUT_RE = /^(?:(?:Ctrl\+)?(?:Alt\+)?(?:Shift\+)?(?:Enter|[A-Z0-9])|F(?:[3-9]|1[12]))$/;
/** Combinations taken by the core or the browser on a focused device. */
const TAKEN = new Set(['Enter', 'Shift+F10', 'Ctrl+C', 'Ctrl+V', 'Ctrl+D', 'Ctrl+Z', 'Ctrl+Y', 'Ctrl+S', 'Ctrl+Shift+Z']);
const actions = new Map<string, DeviceAction>();

export function registerDeviceAction(a: DeviceAction): void {
  if (!ID_RE.test(a.id)) throw new Error(`netfix: acción de equipo con id no válido «${a.id}»`);
  if (actions.has(a.id) || CORE.has(a.id)) throw new Error(`netfix: la acción de equipo «${a.id}» ya existe`);
  if (!a.label.es.trim() || !a.label.en.trim()) throw new Error(`netfix: la acción «${a.id}» necesita su texto en español y en inglés`);
  const k = a.shortcut;
  if (k !== undefined && (!SHORTCUT_RE.test(k) || TAKEN.has(k) || !/[+]|^F/.test(k) || [...actions.values()].some((x) => x.shortcut === k))) {
    throw new Error(`netfix: la tecla «${k}» de la acción «${a.id}» no está libre o no es válida`);
  }
  actions.set(a.id, a);
}

/** What the menu of `placed` lists, in order. */
export function menuEntries(placed: Placed, editable: boolean, locale: Locale = getLocale()): MenuEntry[] {
  const ext = [...actions.values()].filter((a) => a.applies(placed)).map((a) => ({
    id: a.id, label: locale === 'en-GB' ? a.label.en : a.label.es, run: a.run, ...(a.shortcut ? { shortcut: a.shortcut, keys: keysLabel(a.shortcut, locale) } : {}),
  }));
  const core = (id: 'open' | 'rename' | 'delete', key: string): MenuEntry => ({ id, label: t(`canvas.menu.${id}`, undefined, locale), keys: keysLabel(key, locale) });
  return [core('open', 'Enter'), ...ext, core('rename', 'F2'), ...runEntries(placed, locale), ...(editable ? [core('delete', 'Delete')] : [])];
}

/** 0.114.0: its programs (device-activity.ts): Pausar while one runs, Reanudar while one is paused, Detener while any is. */
function runEntries(placed: Placed, locale: Locale): MenuEntry[] {
  const runs = deviceRuns(placed.device);
  const pausable = (r: DeviceRun): boolean => r.state() === 'running' && !!r.setPaused && (r.canPause?.() ?? true);
  const paused = (r: DeviceRun): boolean => r.state() === 'paused';
  const entry = (id: 'pause' | 'resume' | 'stop', act: () => void): MenuEntry => ({ id, label: t(`canvas.menu.${id}`, undefined, locale), run: act, keys: keysLabel(id === 'stop' ? 'Escape' : 'Space', locale) });
  // Each entry looks again when chosen: a program may have ended while the menu was open (no stray ^C).
  return [
    ...(runs.some(pausable) ? [entry('pause', () => { for (const r of runs.filter(pausable)) r.setPaused?.(true); })] : []),
    ...(runs.some(paused) ? [entry('resume', () => { for (const r of runs.filter(paused)) r.setPaused?.(false); })] : []),
    ...(runs.length ? [entry('stop', () => { for (const r of runs) if (r.state() !== null) r.stop(); })] : []),
  ];
}

type KeyName = 'Enter' | 'Shift' | 'Space' | 'Delete' | 'Escape';
const KEY_NAMES: ReadonlySet<string> = new Set<KeyName>(['Enter', 'Shift', 'Space', 'Delete', 'Escape']);

/** A combination as the keyboard says it: «Mayús+Intro», «Espacio» in Spanish; «Shift+Enter», «Space» in English. */
export function keysLabel(combo: string, locale: Locale = getLocale()): string {
  const named = (k: string): string => (KEY_NAMES.has(k) ? t(`canvas.key.${k as KeyName}`, undefined, locale) : k);
  return combo.split('+').map(named).join('+');
}

/** What Espacio and Esc do on a focused device: pause what runs (or resume what is paused), or stop it; false: nothing ran. */
export function controlRuns(placed: Placed, what: 'toggle' | 'stop'): boolean {
  const entries = runEntries(placed, getLocale());
  const pick = what === 'stop' ? entries.find((e) => e.id === 'stop') : entries.find((e) => e.id === 'pause') ?? entries.find((e) => e.id === 'resume');
  pick?.run?.(placed);
  return pick !== undefined;
}

/** The extension action whose key `combo` is, for `placed`. */
export function shortcutAction(placed: Placed, combo: string): DeviceAction | undefined {
  return [...actions.values()].find((a) => a.shortcut === combo && a.applies(placed));
}

export interface DeviceMenuHost {
  placed(id: string): Placed | undefined;
  editable(): boolean;
  open(id: string): void;
  rename(id: string): void;
  remove(id: string): void;
}

export interface DeviceMenu {
  /** Shows the menu of `id` at a point of the page (default: beside the device). */
  show(id: string, at?: { readonly clientX: number; readonly clientY: number }): void;
  hide(): void;
}

const MOVE_PX = 6;

function deviceOf(target: EventTarget | null): SVGGElement | null {
  return target instanceof Element ? target.closest<SVGGElement>('g[data-id]') : null;
}

/** Binds the menu to the workspace's SVG (one listener for every device) and returns it. */
export function bindDeviceMenu(svgEl: SVGSVGElement, root: HTMLElement, host: DeviceMenuHost): DeviceMenu {
  const box = el('div', { class: 'port-menu device-menu', role: 'menu', hidden: true });
  root.append(box);
  let owner: SVGGElement | null = null;
  const hide = (): void => { box.hidden = true; owner = null; };
  const run = (id: string, e: MenuEntry): void => {
    const placed = host.placed(id);
    hide();
    if (!placed) return;
    if (e.id === 'open') host.open(id);
    else if (e.id === 'rename') host.rename(id);
    else if (e.id === 'delete') host.remove(id);
    else e.run?.(placed);
  };
  const show = (id: string, at?: { readonly clientX: number; readonly clientY: number }): void => {
    const placed = host.placed(id);
    if (!placed) return;
    const items = menuEntries(placed, host.editable()).map((e) => {
      const b = el('button', { type: 'button', role: 'menuitem', class: 'port-item', 'data-action': e.id }, e.label, e.keys ? el('kbd', { class: 'menu-keys' }, e.keys) : '');
      b.addEventListener('click', () => run(id, e));
      return b;
    });
    owner = svgEl.querySelector<SVGGElement>(`g[data-id="${CSS.escape(id)}"]`);
    box.setAttribute('aria-label', t('canvas.menu.label', { name: placed.label }));
    box.replaceChildren(...items);
    box.hidden = false;
    const r = (owner ?? svgEl).getBoundingClientRect();
    const point = at ?? { clientX: r.right, clientY: r.top };
    const hostBox = root.getBoundingClientRect();
    const pos = placeInside(point.clientX - hostBox.left + 4, point.clientY - hostBox.top + 4, box.offsetWidth, box.offsetHeight, root.clientWidth, root.clientHeight);
    box.style.left = `${pos.x + root.scrollLeft}px`;
    box.style.top = `${pos.y + root.scrollTop}px`;
    items[0]?.focus();
  };
  box.addEventListener('keydown', (e) => {
    const items = [...box.querySelectorAll<HTMLButtonElement>('button')];
    const i = items.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'Escape') { const back = owner; hide(); back?.focus(); e.preventDefault(); }
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      items[(i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus();
      e.preventDefault();
    }
  });
  // Right button: on release without moving (a right drag pans; Linux fires contextmenu already on press).
  let down: { readonly id: string; readonly x: number; readonly y: number } | null = null;
  svgEl.addEventListener('contextmenu', (e) => e.preventDefault());
  svgEl.addEventListener('pointerdown', (e) => {
    const g = deviceOf(e.target);
    down = e.button === 2 && g ? { id: g.getAttribute('data-id') ?? '', x: e.clientX, y: e.clientY } : null;
  }, { capture: true });
  svgEl.addEventListener('pointerup', (e) => {
    const d = down;
    down = null;
    if (e.button === 2 && d && Math.hypot(e.clientX - d.x, e.clientY - d.y) < MOVE_PX) show(d.id, e);
  });
  svgEl.addEventListener('keydown', (e) => {
    const g = deviceOf(e.target);
    if (!g || !(e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey))) return;
    e.preventDefault();
    show(g.getAttribute('data-id') ?? '');
  });
  document.addEventListener('pointerdown', (e) => { if (!box.hidden && !box.contains(e.target as Node)) hide(); }, { capture: true });
  return { show, hide };
}
