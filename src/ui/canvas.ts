/** Logical workspace: devices, cables with link lights, placing, moving, cabling, deleting. */
import { deviceKey, renameInline, type DeviceKeyHost } from './device-keys.ts';
import { renameDevice } from '../net/device-names.ts';
import type { PcSystem } from '../net/device-apps.ts';
import { el, svg, clear, staticSvg } from './dom.ts';
import { deviceIcon, iconSystemOf, ICON_W, ICON_H, modelLabel } from './icons.ts';
import type { Topology, DeviceKind, Placed } from '../net/topology.ts';
import type { Endpoint, Link } from '../net/network.ts';
import { Viewport } from './viewport.ts';
import { placeInside } from './viewport-math.ts';
import { clamp, triangle } from './canvas-geometry.ts';
import { dragDevice } from './device-drag.ts';
import { bindDeviceMenu, type DeviceMenu } from './device-menu.ts';
import type { DeviceDragHost } from './device-drag.ts';
import { GroupSelection, spaceHeld } from './group-select.ts';
import { allowsDevice, NO_RESTRICTIONS } from '../classroom/restrictions.ts';
import type { Restrictions } from '../classroom/restrictions.ts';
import { endLabel, lineBaselines } from './link-labels.ts';
import { DrawLayer } from './draw-layer.ts';
import { DrawState } from './draw-bar.ts';
import { historyFor } from '../net/edit-history.ts';
import type { EditHistory } from '../net/edit-history.ts';
import type { ShapeKind } from '../net/annotations.ts';
import { t } from '../i18n/t.ts';
import { CAPTION_LINE, deviceCaption } from './device-caption.ts';
import { deviceActivity, type DeviceActivity } from './device-activity.ts';
import type { MessageKey } from '../i18n/catalog.ts';

/** `system`: a PC's system chosen from its pile in the palette (no question after placing it). */
export type Tool = { kind: 'select' } | { kind: 'cable' } | { kind: 'delete' } | { kind: 'place'; device: DeviceKind; system?: PcSystem } | { kind: 'draw'; shape: ShapeKind };

export interface CanvasEvents {
  open(id: string): void;
  changed(): void;
  hint(text: string): void;
  removed(id: string): void;
  placed(p: Placed, system?: PcSystem): void; // with the palette: a PC then asks for its system (unless its pile chose it)
}

export const WORLD_W = 2400;
export const WORLD_H = 1600;
const DOUBLE_TAP_MS = 350;

/** Where the ▶/⏸ goes from the device's centre: a PC's screen, a server's upper rails, a router's side (ui/icons.ts). */
const ACTIVITY_AT: Readonly<Partial<Record<DeviceKind, readonly [number, number]>>> = { pc: [0, -7.5], server: [-2, -7.5], linuxrouter: [0, 9] }; // a router's: its side, under the arrows

const HINTS: Readonly<Record<Tool['kind'], MessageKey>> = { select: 'canvas.hint.select', cable: 'canvas.hint.cable', delete: 'canvas.hint.delete', place: 'canvas.hint.place', draw: 'canvas.hint.draw' };

export class Canvas {
  readonly root: HTMLElement;
  readonly svgEl: SVGSVGElement;
  readonly packetLayer: SVGGElement;
  private readonly linkLayer: SVGGElement;
  private readonly deviceLayer: SVGGElement;
  /** 0.113.0: ▶ or ⏸ over a device running a program; kept across redraws, so the ▶ twinkles on. */
  private readonly activityLayer: SVGGElement;
  private readonly activity = new Map<string, { readonly state: DeviceActivity; readonly g: SVGGElement }>();
  private readonly menu: HTMLElement;
  private readonly deviceMenu: DeviceMenu;
  private topo: Topology;
  private tool: Tool = { kind: 'select' };
  private selected: string | null = null;
  /** False when classroom restrictions lock the topology (Del removes no device or cable). */
  editable = true;
  private policy: Restrictions = NO_RESTRICTIONS;
  /** Several devices and drawings selected together (box, Shift+click), and the clipboard. */
  readonly group: GroupSelection;
  private pendingEnd: Endpoint | null = null;
  private readonly events: CanvasEvents;
  private frame = 0;
  readonly viewport: Viewport;
  private lastTap: { id: string; time: number } | null = null;
  /** A drag or tap on a device is in progress: periodic redraws wait so its element stays in the DOM. */
  private gesture = false;
  private lastPointer = 'mouse';
  /** Areas, lines and labels drawn over the network. */
  readonly draw: DrawLayer;

  constructor(topo: Topology, events: CanvasEvents, drawState = new DrawState()) {
    this.topo = topo;
    this.events = events;
    this.linkLayer = svg('g', { class: 'links' });
    this.deviceLayer = svg('g', { class: 'devices' });
    this.packetLayer = svg('g', { class: 'packets' });
    this.activityLayer = svg('g', { class: 'activity', 'aria-hidden': 'true' });
    this.svgEl = svg('svg', { class: 'world', width: WORLD_W, height: WORLD_H, viewBox: `0 0 ${WORLD_W} ${WORLD_H}`, role: 'application', 'aria-label': t('canvas.label') },
      svg('rect', { class: 'world-bg', x: 0, y: 0, width: WORLD_W, height: WORLD_H }), this.linkLayer, this.deviceLayer, this.activityLayer, this.packetLayer);
    this.menu = el('div', { class: 'port-menu', role: 'menu', hidden: true });
    this.root = el('div', { class: 'workspace', tabindex: '0' }, this.svgEl, this.menu);
    this.draw = new DrawLayer({
      topo: () => this.topo, toWorld: (e) => this.toWorld(e), toScreen: (p) => this.toScreen(p), changed: () => this.events.changed(),
      deleting: () => this.tool.kind === 'delete', selectedDrawing: () => { this.selected = null; this.markSelection(); }, pinching: () => this.viewport.pinching(), overlay: this.root,
      grouped: (id) => this.group.drawings.has(id), grab: (e, id) => this.group.grab(e, { drawing: id }),
    }, drawState);
    this.linkLayer.before(this.draw.layer);
    this.group = new GroupSelection({
      topo: () => this.topo, edits: () => this.edits(), toWorld: (e) => this.toWorld(e), svgEl: this.svgEl, world: { w: WORLD_W, h: WORLD_H },
      single: () => ({ device: this.selected && this.topo.get(this.selected) ? this.selected : undefined, drawing: this.draw.selection() ?? undefined }),
      clearSingle: () => { this.selected = null; this.draw.deselect(); }, deleteSingle: () => this.deleteSingle(),
      tapped: (item, ev) => { if (item.device !== undefined) this.tapped(item.device, ev); }, marked: () => { this.markSelection(); this.draw.render(true); }, redraw: () => this.render(),
      gesture: (on) => { this.gesture = on; }, scale: () => this.viewport.scale, pinching: () => this.viewport.pinching(),
      changed: () => this.events.changed(), removed: (id) => this.events.removed(id), hint: (text) => this.events.hint(text),
      editable: () => this.editable, drawingLocked: () => this.draw.locked, allows: (k) => allowsDevice(this.policy, k),
    });
    this.svgEl.appendChild(this.group.layer);
    this.deviceMenu = bindDeviceMenu(this.svgEl, this.root, { placed: (id) => this.topo.get(id), editable: () => this.editable, open: (id) => this.events.open(id), rename: (id) => this.rename(id), remove: (id) => { this.selected = id; this.deleteSingle(); } });
    this.svgEl.addEventListener('pointerdown', (e) => { this.lastPointer = e.pointerType; }, { capture: true });
    this.svgEl.addEventListener('pointerdown', (e) => this.onBackground(e));
    this.root.addEventListener('keydown', (e) => this.handleKey(e));
    this.viewport = new Viewport(this.root, this.svgEl, WORLD_W, WORLD_H);
  }

  /** Classroom restrictions: editing the topology, and the device kinds a paste may add. */
  restrict(policy: Restrictions): void {
    this.policy = policy;
    this.editable = policy.editTopology;
  }

  setTopology(topo: Topology): void {
    this.topo = topo;
    this.selected = null;
    this.group.reset();
    this.pendingEnd = null;
    this.draw.reset();
    this.render();
    this.frameContent();
  }

  /** Undo and redo of this workspace's edits. */
  edits(): EditHistory {
    return historyFor(this.topo);
  }

  /** After an undo or redo: what was selected may be gone. */
  clearSelection(): void {
    this.selected = null;
    this.group.reset();
    this.pendingEnd = null;
    this.draw.reset();
  }

  setTool(tool: Tool): void {
    this.tool = tool;
    this.pendingEnd = null;
    this.hideMenu();
    this.root.dataset.tool = tool.kind;
    this.events.hint(t(HINTS[tool.kind]));
    this.render();
  }

  currentTool(): Tool {
    return this.tool;
  }

  centerOf(id: string): { x: number; y: number } | undefined {
    const p = this.topo.get(id);
    return p ? { x: p.x, y: p.y } : undefined;
  }

  zoom(action: 'in' | 'out' | 'fit'): void {
    this.viewport.zoom(action, this.contentPoints());
  }

  /** Devices and drawings: what «fit» and the first view must show. */
  private contentPoints(): { x: number; y: number }[] {
    return [...this.topo.placed.values(), ...this.topo.annotations.flatMap((a) => a.points)];
  }

  /** Shows the whole network if it does not fit (after the layout has a size). */
  frameContent(): void {
    requestAnimationFrame(() => this.viewport.fitIfNeeded(this.contentPoints()));
  }

  /** Coalesces renders to one per animation frame. */
  requestRender(): void {
    if (this.frame || this.gesture) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.render();
    });
  }

  render(): void {
    this.draw.render();
    this.renderLinks();
    // The redraw replaces the device elements: the focused one gets its focus back, or Supr would stop working.
    const active = document.activeElement;
    const focused = active instanceof Element && this.deviceLayer.contains(active) ? active.getAttribute('data-id') : null;
    clear(this.deviceLayer);
    for (const [id, p] of this.topo.placed) {
      const g = this.drawDevice(id, p);
      this.deviceLayer.appendChild(g);
      if (id === focused) g.focus({ preventScroll: true });
    }
    this.renderActivity();
  }

  /** Each device's ▶/⏸ where its program shows: a PC's screen, a server's upper rails. */
  private renderActivity(): void {
    for (const [id, p] of this.topo.placed) {
      const state = deviceActivity(p.device);
      const had = this.activity.get(id);
      if (had && had.state !== state) { had.g.remove(); this.activity.delete(id); }
      if (!state) continue;
      const mark = this.activity.get(id)?.g ?? this.addActivity(id, state);
      const [dx, dy] = ACTIVITY_AT[p.device.kind] ?? [0, -6];
      mark.setAttribute('transform', `translate(${p.x + dx} ${p.y + dy})`);
    }
    for (const [id, a] of this.activity) if (!this.topo.get(id)) { a.g.remove(); this.activity.delete(id); }
  }

  private addActivity(id: string, state: DeviceActivity): SVGGElement {
    const g = svg('g', { class: `activity-mark activity-${state}`, 'data-activity': id },
      ...(state === 'running' ? [svg('path', { d: 'M-4 -5.5 L5.5 0 L-4 5.5 Z' })] : [svg('rect', { x: -4.5, y: -5, width: 3, height: 10, rx: 0.8 }), svg('rect', { x: 1.5, y: -5, width: 3, height: 10, rx: 0.8 })]));
    this.activityLayer.appendChild(g);
    this.activity.set(id, { state, g });
    return g;
  }

  private markSelection(): void {
    for (const node of this.svgEl.querySelectorAll<SVGGElement>('[data-id], [data-link]')) {
      const key = node.getAttribute('data-id') ?? node.getAttribute('data-link');
      node.classList.toggle('is-selected', key === this.selected || this.group.devices.has(key ?? ''));
    }
  }

  private renderLinks(): void {
    clear(this.linkLayer);
    for (const link of this.topo.net.links) this.linkLayer.appendChild(this.drawLink(link));
  }

  private endState(ep: Endpoint): 'up' | 'down' | 'blocked' {
    if (!this.topo.net.linkUp(ep)) return 'down';
    return this.topo.net.devices.get(ep.device)?.portBlocked?.(ep.port) ? 'blocked' : 'up';
  }

  /** A port with a cable: its address goes at the cable end, not under the device. */
  private readonly linked = (p: Placed, port: string): boolean => this.topo.net.linkAt({ device: p.device.id, port }) !== undefined;
  private drawLink(link: Link): SVGGElement {
    const a = this.topo.get(link.a.device);
    const b = this.topo.get(link.b.device);
    const g = svg('g', { class: `link${this.selected === link.id ? ' is-selected' : ''}`, 'data-link': link.id });
    if (!a || !b) return g;
    const line = svg('line', { class: 'cable', x1: a.x, y1: a.y, x2: b.x, y2: b.y });
    const hit = svg('line', { class: 'cable-hit', x1: a.x, y1: a.y, x2: b.x, y2: b.y });
    g.append(hit, line);
    for (const [from, to, ep] of [[a, b, link.a], [b, a, link.b]] as const) {
      const end = endLabel(from, to, ep.port, this.linked);
      g.appendChild(svg('path', { class: `light light-${this.endState(ep)}`, d: triangle(end.light, from, to) }));
      const block = svg('g', { class: 'port-end' });
      lineBaselines(end).forEach((y, i) => block.appendChild(svg('text', { class: i === 0 ? 'port-label' : 'port-label port-addr', x: end.at.x, y, 'text-anchor': 'middle' }, end.lines[i] ?? '')));
      g.appendChild(block);
    }
    g.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      if (this.tool.kind === 'delete') {
        this.edits().disconnect(link.id);
        this.events.changed();
        return;
      }
      this.selected = link.id;
      this.markSelection();
    });
    return g;
  }

  private drawDevice(id: string, p: Placed): SVGGElement {
    const d = p.device;
    const g = svg('g', {
      class: `device device-${d.kind}${this.selected === id || this.group.devices.has(id) ? ' is-selected' : ''}${this.pendingEnd?.device === id ? ' is-pending' : ''}`,
      transform: `translate(${p.x} ${p.y})`, tabindex: '0', 'data-id': id, role: 'button', 'aria-label': `${p.label} (${modelLabel(d.kind)})`,
    });
    g.appendChild(svg('rect', { class: 'device-halo', x: -ICON_W / 2 - 8, y: -ICON_H / 2 - 8, width: ICON_W + 16, height: ICON_H + 16, rx: 10 }));
    const icon = staticSvg(deviceIcon(d.kind, iconSystemOf(d as { kind: typeof d.kind; os?: unknown })));
    icon.setAttribute('x', String(-ICON_W / 2));
    icon.setAttribute('y', String(-ICON_H / 2));
    g.appendChild(icon);
    g.appendChild(svg('text', { class: 'device-model', x: 0, y: -ICON_H / 2 - 12 }, modelLabel(d.kind)));
    const caption = deviceCaption(p, (port) => this.linked(p, port));
    g.appendChild(svg('text', { class: 'device-label', x: 0, y: ICON_H / 2 + 18 }, caption.name));
    caption.extra.forEach((line, i) => g.appendChild(svg('text', { class: 'device-host', x: 0, y: ICON_H / 2 + 33 + i * CAPTION_LINE }, line)));
    g.addEventListener('pointerdown', (e) => this.onDevicePointer(e, id, g));
    // Touch double-taps are handled in tapped(): browsers also synthesise dblclick from any two quick taps.
    g.addEventListener('dblclick', () => { if (this.lastPointer === 'mouse') this.events.open(id); });
    g.addEventListener('keydown', (e) => {
      const placed = this.topo.get(id);
      if (e.target !== g || !placed || !deviceKey(e, id, placed, this.topo.placed, this.keyHost)) return;
      e.preventDefault();
      e.stopPropagation();
    });
    // 0.119.0: focused by keyboard (Tab, the arrows) is selected, as a click would; 0.119.1: only by keyboard, a finger's
    // or the mouse's focus would undo the group a long press or a box has just selected.
    g.addEventListener('focus', () => { if (g.matches(':focus-visible') && this.selected !== id) { this.selected = id; this.group.clear(); this.markSelection(); } });
    return g;
  }

  // ------------------------------------------------------------ interaction

  private toWorld(e: { clientX: number; clientY: number }): { x: number; y: number } {
    const r = this.svgEl.getBoundingClientRect();
    return { x: ((e.clientX - r.left) * WORLD_W) / r.width, y: ((e.clientY - r.top) * WORLD_H) / r.height };
  }

  /** Position of a workspace point inside the (scrolling) workspace element. */
  private toScreen(p: { x: number; y: number }): { x: number; y: number } {
    const r = this.svgEl.getBoundingClientRect();
    const host = this.root.getBoundingClientRect();
    return { x: r.left - host.left + this.root.scrollLeft + (p.x * r.width) / WORLD_W, y: r.top - host.top + this.root.scrollTop + (p.y * r.height) / WORLD_H };
  }

  private onBackground(e: PointerEvent): void {
    this.group.remember();
    this.hideMenu();
    this.draw.deselect();
    if (this.tool.kind === 'draw') {
      this.draw.begin(e, this.tool.shape);
      return;
    }
    if (this.tool.kind === 'place') {
      const { x, y } = this.toWorld(e);
      const { device, system } = this.tool;
      const placed = this.edits().addDevice(device, clamp(x, 40, WORLD_W - 40), clamp(y, 40, WORLD_H - 40));
      this.setTool({ kind: 'select' });
      this.events.placed(placed, system);
      // 0.120.1: the new device selected, and focused for the keyboard (after the press moved the focus), unless
      // something it opened (a PC's system dialog) has it
      const id = placed.device.id;
      setTimeout(() => {
        const now = document.activeElement;
        if (now && now !== document.body && !this.root.contains(now)) return;
        this.selected = id;
        this.group.clear();
        this.markSelection();
        this.focusDevice(id);
      }, 0);
      return;
    }
    this.pendingEnd = null;
    if (this.selected !== null) {
      this.selected = null;
      this.markSelection();
    }
    if (this.tool.kind === 'select' && e.pointerType === 'mouse' && e.button === 0 && !spaceHeld()) this.group.marquee(e);
    else if (this.tool.kind === 'select' && e.pointerType !== 'mouse') this.group.touchBackground(e, (ev) => this.viewport.beginPan(ev));
    else this.viewport.beginPan(e);
  }

  private onDevicePointer(e: PointerEvent, id: string, g: SVGGElement): void {
    e.stopPropagation();
    this.hideMenu();
    this.draw.deselect();
    if (e.button === 2) return; // the device menu (device-menu.ts), not a drag
    if (this.tool.kind === 'delete') {
      this.edits().removeDevice(id);
      this.events.removed(id);
      this.events.changed();
      return;
    }
    if (this.tool.kind === 'cable') {
      this.showPortMenu(id, e);
      return;
    }
    if (this.group.grab(e, { device: id })) return;
    const placed = this.topo.get(id);
    this.selected = id;
    if (placed) dragDevice(this.dragHost, e, placed, g);
  }

  private readonly dragHost: DeviceDragHost = {
    toWorld: (e) => this.toWorld(e), world: { w: WORLD_W, h: WORLD_H }, scale: () => this.viewport.scale, pinching: () => this.viewport.pinching(),
    gesture: (on) => { this.gesture = on; }, renderLinks: () => this.renderLinks(), open: (id) => this.deviceMenu.show(id),
    done: (id, moved, origin, ev) => {
      if (moved) { this.edits().moved(id, origin); this.events.changed(); } else { this.markSelection(); if (ev.type === 'pointerup') this.tapped(id, ev); }
    },
  };

  /** Touch and pen: a second tap within DOUBLE_TAP_MS opens the device (dblclick is unreliable on phones). */
  private tapped(id: string, e: PointerEvent): void {
    if (e.pointerType === 'mouse') return;
    const now = performance.now();
    if (this.lastTap?.id === id && now - this.lastTap.time < DOUBLE_TAP_MS) {
      this.lastTap = null;
      this.events.open(id);
      return;
    }
    this.lastTap = { id, time: now };
  }

  private showPortMenu(id: string, e: PointerEvent): void {
    const placed = this.topo.get(id);
    if (!placed) return;
    if (this.pendingEnd?.device === id) return;
    const ports = placed.device.portNames();
    const items = ports.map((port) => {
      const used = this.topo.net.linkAt({ device: id, port }) !== undefined;
      const b = el('button', { type: 'button', role: 'menuitem', class: 'port-item', disabled: used }, port);
      b.addEventListener('click', () => this.pickPort({ device: id, port }));
      return b;
    });
    const title = t(this.pendingEnd ? 'canvas.connectTo' : 'canvas.from', { name: placed.label });
    this.menu.replaceChildren(el('p', { class: 'port-menu-title' }, title), ...items);
    this.menu.hidden = false;
    const host = this.root.getBoundingClientRect();
    const pos = placeInside(e.clientX - host.left + 8, e.clientY - host.top + 8, this.menu.offsetWidth, this.menu.offsetHeight, this.root.clientWidth, this.root.clientHeight);
    this.menu.style.left = `${pos.x + this.root.scrollLeft}px`;
    this.menu.style.top = `${pos.y + this.root.scrollTop}px`;
    (items.find((b) => !b.disabled) ?? items[0])?.focus();
  }

  private pickPort(ep: Endpoint): void {
    this.hideMenu();
    if (!this.pendingEnd) {
      this.pendingEnd = ep;
      this.events.hint(t('canvas.cableFrom', { name: this.topo.get(ep.device)?.label ?? ep.device, port: ep.port }));
      this.render();
      return;
    }
    try {
      this.edits().connect(this.pendingEnd, ep);
      this.events.hint(t(HINTS.cable));
    } catch (err) {
      this.events.hint(t('canvas.connectFailed', { error: err instanceof Error ? err.message : t('canvas.unknownError') }));
    }
    this.pendingEnd = null;
    this.events.changed();
  }

  private hideMenu(): void { this.menu.hidden = true; }

  private readonly keyHost: DeviceKeyHost = {
    open: (id) => this.events.open(id),
    rename: (id) => this.rename(id),
    focus: (id) => this.focusDevice(id),
  };

  /** Focuses a device's node (drawn again since, maybe). */
  focusDevice(id: string): void {
    this.svgEl.querySelector<SVGGElement>(`g[data-id="${CSS.escape(id)}"]`)?.focus();
  }

  /** F2 or the menu's Cambiar nombre: its name edited in place, then the device focused again. */
  rename(id: string): void {
    const placed = this.topo.get(id);
    const g = this.svgEl.querySelector(`g[data-id="${CSS.escape(id)}"]`);
    if (!placed || !g) return;
    renameInline(this.root, g, placed.label, (name) => { renameDevice(placed, name); this.events.changed(); }, () => this.focusDevice(id));
  }

  /** Escape: back to Select; Supr or Backspace: delete the selected drawing, device (with its cables) or cable. */
  handleKey(e: KeyboardEvent): void {
    const target = e.target;
    const typing = target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement;
    if (typing || (target instanceof HTMLElement && target.isContentEditable)) return;
    if (e.key === 'Escape') {
      this.group.clear();
      this.setTool({ kind: 'select' });
      return;
    }
    if ((e.key === 'Delete' || e.key === 'Backspace') && (this.group.remove() || this.deleteSingle())) e.preventDefault();
  }

  /** Deletes the drawing, device (with its cables) or cable selected on its own; false if there is none. */
  private deleteSingle(): boolean {
    if (this.draw.deleteSelected()) return true;
    const id = this.selected;
    if (!id || !this.editable) return false;
    if (this.topo.get(id)) { this.edits().removeDevice(id); this.events.removed(id); } else this.edits().disconnect(id);
    this.selected = null;
    this.events.changed();
    return true;
  }
}
