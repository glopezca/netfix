/** A workspace: devices with positions and labels, links, and JSON persistence. */
import { t } from '../i18n/t.ts';
import { registerPlaced, renameDevice, savedLabel, syncDeviceName } from './device-names.ts';
import type { NicRecord, RouteRecord } from './topology-nics.ts';
import { bootLinked, hostRecord, restoreHost } from './topology-host.ts';
import { LinuxRouter } from '../devices/linux-router.ts';
import { bootWireguard } from '../shells/wg-boot.ts';
import { preinstallBase } from '../shells/apt-auto.ts';
import type { FileRecord } from '../bash/vfs-persist.ts';
import { Network } from './network.ts';
import { drawable, makeAnnotation, MAX_ANNOTATIONS } from './annotations.ts';
import { FILE_VERSION, validateFile } from './topology-file.ts';
import { FEATURES_V, fileFeatures } from './lab-features.ts';
import type { LabFeatures } from './lab-features.ts';
import { parseMissionState } from '../labs/mission-state.ts';
import type { MissionState } from '../labs/mission-state.ts';
import { bindLab, notifyAppsChange } from './device-apps.ts';
import { parsePkgsOff } from './lab-packages.ts';
import { registerMdns, setMdnsResponder } from './mdns.ts';
import { registerLlmnr, setLlmnrResponder } from './llmnr.ts';
import { attachNetbios, registerSmbServer, registerWinsHandler } from './netbios.ts';
import { attachWindowsWins } from './win-wins.ts';
import { winsTake } from './wins.ts';
import { smbServe } from '../services/smb-server.ts';
import { attachFtp } from '../services/ftp-server.ts';
import { resolvedAnswers } from '../shells/resolved.ts';

registerMdns();
registerLlmnr();
// GNU/Linux hosts answer LLMNR and mDNS through systemd-resolved, when it runs and the link says yes.
setLlmnrResponder((h, iface) => resolvedAnswers(h, iface, 'llmnr'));
setMdnsResponder((h, iface) => resolvedAnswers(h, iface, 'mdns'));
registerSmbServer(smbServe);
registerWinsHandler(winsTake);
import type { Annotation, AnnotationInit } from './annotations.ts';
import type { CableKind, Endpoint, Link } from './network.ts';
import { SimClock } from '../core/clock.ts';
import { Router } from '../devices/router.ts';
import { Switch } from '../devices/switch.ts';
import { Pc } from '../devices/pc.ts';
import { Host } from '../devices/host.ts';
import type { IpMode, HostOs } from '../devices/host.ts';
import { Server } from '../devices/server.ts';
import { servicesToJson } from '../services/persist.ts';
import type { ServicesJson } from '../services/persist.ts';
import type { UnitId } from '../services/units.ts';
import type { MailMessage } from './packets.ts';
import type { MailAccount } from '../clients/mail-client.ts';
import { applyConfig } from '../ios/session.ts';
import { registerWebApps } from '../web/apps.ts';
import { Cloud } from '../devices/cloud.ts';
import { deviceKindDef, isBuiltinKind, isExtensionDevice, type BuiltinDeviceKind, type DeviceKind as Kind, type ExtensionDevice } from './device-kinds.ts';
import { LEGACY_CLOUD_PORTS, cloudFromJson, cloudToJson } from '../devices/cloud-config.ts';
import { InternetCore } from './internet.ts';
import { populateInternet } from './internet-hosts.ts';

registerWebApps();

/** A built-in kind or one registered from outside the core (net/device-kinds.ts). */
export type DeviceKind = Kind;
export type AnyDevice = Router | Switch | Pc | Server | Cloud | ExtensionDevice;

export interface Placed {
  readonly device: AnyDevice;
  label: string;
  x: number;
  y: number;
}

export interface PcRecord {
  readonly mode: IpMode;
  readonly ip?: string;
  readonly mask?: string;
  readonly gateway?: string;
  readonly dns?: string;
  /** Windows: the WINS server of the TCP/IP tab (v0.36); untrusted until validWins. */
  readonly wins?: string;
  readonly sendClientId?: boolean;
  /** Custom option 61 (hex), when it is not 01 + MAC. */
  readonly clientId?: string;
  readonly os?: HostOs;
  /** Static host name (when it differs from the label) and hostnamectl's pretty name. */
  readonly hostname?: string;
  readonly prettyHostname?: string;
  /** A PC's console account in place of alumno and user (0.103.0, shells/console-account.ts). */
  readonly console?: { readonly user?: unknown; readonly password?: unknown };
  /** Before v0.24.1 the timestamp prompt was saved per device; it is global now and the field is ignored. */
  readonly timestampPrompt?: boolean;
  /** PC apps: e-mail account, inbox and last browser URL. */
  readonly apps?: { readonly mail?: MailAccount; readonly inbox?: readonly MailMessage[]; readonly url?: string };
  /** Files created or changed from the Linux terminal (home directories, /etc, /var/www…). */
  readonly files?: readonly FileRecord[];
  /** Further NICs (Linux router) and static routes. */
  readonly nics?: readonly NicRecord[];
  readonly routes?: readonly RouteRecord[];
  /** netplan's nameservers.search (omitted when empty). */
  readonly search?: readonly string[];
  /** The device's Configuración tab (v0.25), when it differs from the defaults; untrusted until parseApps. */
  readonly enabled?: unknown;
  /** Packages installed with apt that are not a service panel (v0.27: network-manager, avahi-daemon…). */
  readonly packages?: unknown;
  /** Those of `packages` apt brought as dependencies (v0.33: `apt autoremove` takes them). */
  readonly autoPackages?: unknown;
  /** The units those packages bring (v0.33: smbd, nmbd, nftables), when not as installed; untrusted. */
  readonly units?: unknown;
  /** Windows file and printer sharing (v0.37: the box and the shares); untrusted. */
  readonly winShare?: unknown;
}

export interface ServerRecord {
  readonly services: ServicesJson;
  readonly autostart?: Partial<Record<UnitId, boolean>>;
  readonly mailboxes?: Readonly<Record<string, readonly MailMessage[]>>;
}

export interface DeviceRecord {
  readonly id: string;
  readonly kind: DeviceKind;
  readonly label: string;
  readonly x: number;
  readonly y: number;
  readonly seed: number;
  readonly config?: readonly string[];
  readonly startup?: readonly string[] | null;
  readonly pc?: PcRecord;
  readonly server?: ServerRecord;
  /** ISP cloud settings (lines, public block, registered domains). */
  readonly cloud?: unknown;
  /** A registered kind's settings, under its key (`field`, default the kind). */
  readonly [extension: string]: unknown;
}

export interface TopologyFile {
  /** 'netsim' in files saved before the rename to Netfix (v0.4.0 and earlier). */
  readonly format: 'netfix' | 'netsim';
  readonly version: 1 | 2;
  readonly devices: readonly DeviceRecord[];
  readonly links: readonly { readonly a: Endpoint; readonly b: Endpoint; readonly cable: CableKind }[];
  /** Drawings of the workspace (areas, lines, labels); missing in files before v0.8. */
  readonly annotations?: readonly Annotation[];
  /** Device settings of the lab that differ from the defaults (v0.24); untrusted until parseFeatures. */
  readonly features?: unknown;
  /** Configuración → Laboratorio actual, only when true: the web GUI leaves out what is off (v0.25). */
  readonly webHideOff?: unknown;
  /** v0.34 only: no samba in the lab (now the Samba feature of each kind). */
  readonly sambaOff?: unknown;
  /** 2 from v0.35, when the feature lists gained Samba. */
  readonly featuresV?: unknown;
  /** Catalogue packages taken away from the lab's archive (v0.37); untrusted until parsePkgsOff. */
  readonly pkgsOff?: unknown;
  /** Guided lab and hints shown (v0.30); untrusted until parseMissionState. */
  readonly mission?: unknown;
}

const PREFIX: Readonly<Record<BuiltinDeviceKind, string>> = { router: 'Router', switch: 'Switch', pc: 'PC', server: 'Server', linuxrouter: 'LinuxRouter', cloud: 'ISP' };
const prefixOf = (kind: DeviceKind): string => (isBuiltinKind(kind) ? PREFIX[kind] : deviceKindDef(kind)?.prefix ?? kind);
/** Drawing ids stay short (aN) even after a crafted file. */
const MAX_DRAWING_ID = 999_999_999;
const SETTLE_MS = 30_000;

export class Topology {
  readonly clock: SimClock;
  readonly net: Network;
  readonly placed = new Map<string, Placed>();
  /** The emulated Internet shared by every ISP cloud of this workspace. */
  readonly internet: InternetCore;
  private nextSeed = 1;
  private nextId = 1;
  /** Drawings of the workspace (replaced, never mutated). */
  annotations: readonly Annotation[] = [];
  /** Configuración → Laboratorio actual: the device settings shown (only the differences from the defaults). */
  features: LabFeatures = {};
  /** The web GUI of servers and Linux routers leaves out (instead of greying) what is off. */
  webHideOff = false;
  /** Catalogue packages taken away from the lab's archive (lab-packages.ts), in catalogue order. */
  pkgsOff: readonly string[] = [];
  /** The guided lab this workspace is, with the hints already shown. */
  mission: MissionState | undefined;
  /** The host page's context for each registered kind (setKindContext), handed to its devices. */
  private readonly contexts = new Map<string, unknown>();
  private nextDrawing = 1;

  /** `baseMs` pins the simulated wall-clock start (deterministic marking); omitted = Date.now(), as before. */
  constructor(baseMs?: number) {
    this.clock = new SimClock(baseMs);
    this.net = new Network(this.clock);
    this.internet = makeInternet(this.net);
  }

  /** Configuración → Laboratorio actual changed: every host re-reads what its lab offers (sharing sends its release). */
  setFeatures(next: LabFeatures): void {
    this.features = next;
    for (const d of this.net.devices.values()) if (d instanceof Host) notifyAppsChange(d);
  }

  add(kind: DeviceKind, x: number, y: number, opts: { id?: string; seed?: number; label?: string } = {}): Placed {
    const id = opts.id ?? `d${this.nextId++}`;
    const seed = opts.seed ?? this.nextSeed++;
    this.nextSeed = Math.max(this.nextSeed, seed + 1);
    // A registered kind may take its label from the host's context; else Router0, ISP0…
    const def = isBuiltinKind(kind) ? undefined : deviceKindDef(kind);
    if (!isBuiltinKind(kind) && !def) throw new Error(`Tipo de equipo sin registrar «${kind}»`);
    const label = opts.label ?? def?.label?.(this.contexts.get(kind) ?? null) ?? this.nextLabel(kind);
    const device = def ? def.create({ id, name: label, clock: this.clock, seed }) : kind === 'cloud' ? this.newCloud(id, seed, label) : createDevice(kind as Exclude<BuiltinDeviceKind, 'cloud'>, id, seed, this.clock, label);
    if (def && isExtensionDevice(device)) def.connect?.(device, this.contexts.get(kind) ?? null);
    seeds.set(device, seed);
    if (device instanceof Host) {
      bindLab(device, () => ({ features: this.features, webHideOff: this.webHideOff, pkgsOff: this.pkgsOff }));
      attachNetbios(device);
      attachFtp(device);
      attachWindowsWins(device);
      if (device instanceof Pc) preinstallBase(device);
    }
    this.net.addDevice(device);
    const placed: Placed = { device, label, x, y };
    this.placed.set(id, placed);
    registerPlaced(placed, () => this.placed.values());
    syncDeviceName(placed);
    return placed;
  }

  /** The host page's context for a registered kind (a link, a session…; null: none): every device of it takes it now, new ones later. */
  setKindContext(kind: string, context: unknown): void {
    this.contexts.set(kind, context);
    const connect = deviceKindDef(kind)?.connect;
    if (connect) for (const p of this.placed.values()) if (p.device.kind === kind && isExtensionDevice(p.device)) connect(p.device, context);
  }


  private newCloud(id: string, seed: number, label: string): Cloud {
    const used = [...this.placed.values()].flatMap((p) => (p.device instanceof Cloud ? [p.device.settings.block] : []));
    return new Cloud({ id, name: label, clock: this.clock, seed, core: this.internet, block: this.internet.freeBlock(used) });
  }

  /** A file may give two clouds the same public block: the later ones move to a free block. */
  separateClouds(): void {
    const seen: number[] = [];
    for (const p of this.placed.values()) {
      const c = p.device;
      if (!(c instanceof Cloud)) continue;
      if (seen.includes(c.settings.block)) c.setSettings({ ...c.settings, block: this.internet.freeBlock([...seen, ...c.otherBlocks()]) });
      seen.push(c.settings.block);
    }
  }

  private nextLabel(kind: DeviceKind): string {
    const used = new Set([...this.placed.values()].map((p) => p.label));
    const prefix = prefixOf(kind);
    for (let i = 0; ; i++) if (!used.has(`${prefix}${i}`)) return `${prefix}${i}`;
  }

  remove(id: string): void {
    const d = this.placed.get(id)?.device;
    if (d instanceof Cloud) d.detach();
    if (d && isExtensionDevice(d)) deviceKindDef(d.kind)?.connect?.(d, null);
    this.net.removeDevice(id);
    this.placed.delete(id);
  }

  /** Puts back a device taken off with remove() (undo): the same object, so its configuration, files and tunnels
   * return (its timers kept running meanwhile). A name or public block given since to another device is not shared:
   * the restored one takes a free one. */
  restorePlaced(id: string, placed: Placed): void {
    if (this.placed.has(id)) return;
    const d = placed.device;
    if ([...this.placed.values()].some((p) => p.label === placed.label)) renameDevice(placed, this.nextLabel(d.kind));
    if (d instanceof Cloud) {
      const used = [...this.placed.values()].flatMap((p) => (p.device instanceof Cloud ? [p.device.settings.block] : []));
      if (used.includes(d.settings.block)) d.setSettings({ ...d.settings, block: this.internet.freeBlock([...used, ...d.otherBlocks()]) });
      d.attach();
    }
    if (isExtensionDevice(d)) deviceKindDef(d.kind)?.connect?.(d, this.contexts.get(d.kind) ?? null);
    this.net.addDevice(d);
    this.placed.set(id, placed);
    registerPlaced(placed, () => this.placed.values());
    syncDeviceName(placed); // a device added meanwhile may have taken its host name
  }

  get(id: string): Placed | undefined {
    return this.placed.get(id);
  }

  byLabel(label: string): AnyDevice | undefined {
    return [...this.placed.values()].find((p) => p.label === label)?.device;
  }

  connect(a: Endpoint, b: Endpoint, cable: CableKind = 'auto'): Link {
    return this.net.connect(a, b, cable);
  }

  /** First free port of a device (PT-like auto-connect). */
  freePort(id: string): string | undefined {
    const dev = this.net.devices.get(id);
    return dev?.portNames().find((p) => !this.net.linkAt({ device: id, port: p }));
  }

  /** Adds a drawing; undefined when it cannot be shown (a freehand dot) or the workspace already has MAX_ANNOTATIONS. */
  addAnnotation(init: AnnotationInit): Annotation | undefined {
    if (this.annotations.length >= MAX_ANNOTATIONS) return undefined;
    const a = makeAnnotation(`a${this.nextDrawing}`, init);
    if (!drawable(a)) return undefined;
    this.nextDrawing++;
    this.annotations = [...this.annotations, a];
    return a;
  }

  updateAnnotation(id: string, change: (a: Annotation) => Annotation): void {
    this.annotations = this.annotations.map((a) => (a.id === id ? { ...change(a), id } : a));
  }

  removeAnnotation(id: string): void {
    this.annotations = this.annotations.filter((a) => a.id !== id);
  }

  /** Removes every drawing (the lab areas too); returns how many there were. */
  clearAnnotations(): number {
    const n = this.annotations.length;
    if (n) this.annotations = [];
    return n;
  }

  settle(ms = SETTLE_MS): void {
    this.net.runFor(ms);
  }

  toJSON(): TopologyFile {
    const devices = [...this.placed.entries()].map(([id, p]) => record(id, p));
    const links = this.net.links.map((l) => ({ a: l.a, b: l.b, cable: l.cable }));
    const features = Object.keys(this.features).length ? { features: this.features, featuresV: FEATURES_V } : {};
    const web = { ...(this.webHideOff ? { webHideOff: true } : {}), ...(this.pkgsOff.length ? { pkgsOff: this.pkgsOff } : {}), ...(this.mission ? { mission: this.mission } : {}) };
    return { format: 'netfix', version: FILE_VERSION, devices, links, ...(this.annotations.length ? { annotations: this.annotations } : {}), ...features, ...web };
  }

  static fromJSON(data: unknown, baseMs?: number): Topology {
    const file = validateFile(data);
    const topo = new Topology(baseMs);
    const labels = new Set(file.devices.map((d) => d.label));
    for (const d of file.devices) {
      const placed = topo.add(d.kind, d.x, d.y, { id: d.id, seed: d.seed, label: savedLabel(d, labels) });
      restore(placed.device, d);
      const n = Number(/^d(\d+)$/.exec(d.id)?.[1] ?? 0);
      topo.nextId = Math.max(topo.nextId, n + 1);
    }
    topo.separateClouds();
    topo.annotations = file.annotations ?? [];
    topo.features = fileFeatures(file.features, file.featuresV, file.sambaOff);
    topo.webHideOff = file.webHideOff === true;
    topo.pkgsOff = parsePkgsOff(file.pkgsOff);
    topo.mission = parseMissionState(file.mission);
    topo.nextDrawing = topo.annotations.reduce((n, a) => Math.max(n, Math.min(MAX_DRAWING_ID, Number(/^a(\d{1,9})$/.exec(a.id)?.[1] ?? 0)) + 1), 1);
    // A cloud's ports before 0.96.0 were named after their access (Fibra0…): each link goes to the same line now.
    const end = (e: { device: string; port: string }): { device: string; port: string } =>
      (topo.get(e.device)?.device.kind === 'cloud' && LEGACY_CLOUD_PORTS[e.port] ? { ...e, port: LEGACY_CLOUD_PORTS[e.port] ?? e.port } : e);
    for (const l of file.links) topo.connect(end(l.a), end(l.b), l.cable);
    for (const p of topo.placed.values()) if (p.device instanceof Host) bootLinked(p.device);
    for (const p of topo.placed.values()) if (p.device instanceof LinuxRouter) bootWireguard(p.device);
    topo.settle();
    return topo;
  }
}

function makeInternet(net: Network): InternetCore {
  const core = new InternetCore((ms, fn) => net.schedule(ms, fn));
  populateInternet(core);
  const VIRTUAL_MAC = '000000000000';
  core.observer = (a, b, ip) => net.recordVirtual({ device: a, port: 'Internet' }, { device: b, port: 'Internet' }, { src: VIRTUAL_MAC, dst: VIRTUAL_MAC, ip });
  return core;
}

function createDevice(kind: Exclude<BuiltinDeviceKind, 'cloud'>, id: string, seed: number, clock: SimClock, label: string): AnyDevice {
  if (kind === 'router') return new Router({ id, clock, seed });
  if (kind === 'switch') return new Switch({ id, clock, seed });
  if (kind === 'server') return new Server(id, label, clock, seed);
  if (kind === 'linuxrouter') return new LinuxRouter(id, label, clock, seed);
  return new Pc(id, label, clock, seed);
}

export function record(id: string, p: Placed): DeviceRecord {
  const d = p.device;
  const seed = deviceSeed(d);
  const base = { id, kind: d.kind, label: p.label, x: Math.round(p.x), y: Math.round(p.y), seed };
  if (d instanceof Cloud) return { ...base, cloud: cloudToJson(d.settings) };
  if (isExtensionDevice(d)) {
    const def = deviceKindDef(d.kind);
    return def ? { ...base, [def.field ?? d.kind]: def.save(d) } : base;
  }
  if (d instanceof Host) {
    const pc = hostRecord(d);
    if (d instanceof Pc) return { ...base, pc: { ...pc, apps: { mail: d.mailAccount, inbox: d.inbox, url: d.browserUrl || undefined } } };
    if (!(d instanceof Server)) return { ...base, pc };
    return { ...base, pc, server: { services: servicesToJson(d.services), autostart: d.autostart, mailboxes: d.mailboxes.toJSON() } };
  }
  return { ...base, config: d.runningConfig(), startup: d.startupConfig };
}

const seeds = new WeakMap<object, number>();
function deviceSeed(d: AnyDevice): number {
  return seeds.get(d) ?? 0;
}

export function restore(device: AnyDevice, rec: DeviceRecord): void {
  if (device instanceof Cloud) {
    device.setSettings(cloudFromJson(rec.cloud, device.settings));
    return;
  }
  if (isExtensionDevice(device)) {
    const def = deviceKindDef(device.kind);
    def?.load(device, rec[def.field ?? device.kind]);
    return;
  }
  if (device instanceof Host) {
    restoreHost(device, rec.pc ?? { mode: 'static' }, rec.server);
    return;
  }
  if (rec.config) applyConfig(device, rec.config);
  device.startupConfig = rec.startup ?? null;
}
