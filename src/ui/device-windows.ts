/** Window contents: IOS CLI for routers/switches; desktop tabs for PCs and Server. */
import { deviceTitle } from './icons.ts';
import { iosDeviceSettings } from './ios-device-settings.ts';
import { iosInterfaces } from './ios-interfaces.ts';
import { hostInterfaces } from './host-interfaces.ts';
import { t } from '../i18n/t.ts';
import { LinuxRouter } from '../devices/linux-router.ts';
import { routerInterfaces } from './router-ip.ts';
import { el } from './dom.ts';
import { Terminal } from './terminal.ts';
import type { ConsoleBackend } from './terminal.ts';
import type { WindowHandle, WindowManager } from './windows.ts';
import { Session } from '../ios/session.ts';
import type { IosDevice } from '../ios/device.ts';
import { Host } from '../devices/host.ts';
import type { HostOs } from '../devices/host.ts';
import { Pc } from '../devices/pc.ts';
import { Server } from '../devices/server.ts';
import type { Placed, DeviceKind } from '../net/topology.ts';
import { createShell } from '../shells/factory.ts';
import { registerDeviceRuns, type DeviceRun } from './device-activity.ts';
import type { Tab } from './windows.ts';
import { hostIpConfig } from './host-ip.ts';
import { hostSettings } from './host-settings.ts';
import { servicesTab } from './server-apps.ts';
import { pcServicesTab } from './pc-services.ts';
import { hostPanels } from '../net/pkg-units.ts';
import { browserApp, mailApp } from './pc-apps.ts';
import { sshApp } from './ssh-app.ts';
import { sftpApp } from './sftp-app.ts';
import { explorerApp } from './explorer-app.ts';
import { iosWebSettings } from './ios-web-settings.ts';
import { Cloud } from '../devices/cloud.ts';
import { cloudTabs } from './cloud-window.ts';
import { cloudSettings } from './cloud-device.ts';
import { isExtensionDevice } from '../net/device-kinds.ts';
import { iosOf } from '../net/device-guards.ts';
import { deviceUi } from './device-kind-ui.ts';
import { promptToggle } from './prompt-toggle.ts';
import { onTimestampPrompt } from './preferences.ts';
import { featureOn, SERVICE_IDS } from '../net/lab-features.ts';
import { appAvailable, deviceApps, onAppsChange, PC_PANELS } from '../net/device-apps.ts';
import { editCommand } from '../shells/programs.ts';
import { shownPath } from '../clients/smb-mount.ts';
import { deviceConfig } from './device-config.ts';
import type { FeatureId } from '../net/lab-features.ts';
import type { PromptToggle } from './prompt-toggle.ts';

export interface WindowHost {
  readonly windows: WindowManager;
  afterCommand(): void;
  peerLabel?(device: string, port: string): string | undefined;
  /** Classroom restrictions: whether a tab of a device kind is shown (all are, when absent). */
  allowsTab?(kind: DeviceKind, tab: string): boolean;
  /** Classroom lock of the timestamp prompt: true/false forces it; undefined lets each device decide. */
  promptLock?(): boolean | undefined;
  /** Configuración → Laboratorio actual: whether a setting of a device kind is on (the defaults, when absent). */
  feature?(kind: DeviceKind, id: FeatureId): boolean;
}

function allowed(host: WindowHost, kind: DeviceKind, tabs: readonly Tab[]): Tab[] {
  return tabs.filter((tab) => host.allowsTab?.(kind, tab.id) ?? true);
}

/** The panels of the Services tab, in its order. */
const PANEL_IDS: readonly FeatureId[] = ['sysctl', 'firewall', 'vpn', ...SERVICE_IDS];

const on = (host: WindowHost, kind: DeviceKind, id: FeatureId): boolean => host.feature?.(kind, id) ?? featureOn({}, kind, id);

const terminals = new Map<string, Terminal>();
const footers = new Map<string, PromptToggle>();

function iosBackend(device: IosDevice, session: Session): ConsoleBackend {
  return {
    prompt: () => session.prompt(),
    run: (l) => session.input(l),
    help: (l) => session.help(l),
    complete: (l) => session.complete(l),
    ctrlZ: () => session.ctrlZ(),
    secret: () => session.isSecretInput(),
    onAsync: (cb) => device.onConsole(cb),
    later: () => session.later(), interrupt: () => session.interrupt(),
  };
}

function iosIntro(device: IosDevice): string[] {
  const image = device.kind === 'router' ? 'C2900-UNIVERSALK9-M' : 'C2960-LANBASEK9-M';
  return [
    `Cisco IOS Software, ${image}, RELEASE SOFTWARE (fc2)`,
    'Copyright (c) 1986-2012 by Cisco Systems, Inc.',
    '',
  ];
}

function cliTerminal(placed: Placed, host: WindowHost): Terminal {
  const device = placed.device as IosDevice;
  let term = terminals.get(placed.device.id);
  if (!term) {
    const session = new Session(device, { initialDialog: device.kind === 'router' });
    session.liveWaits = true; // this console prints a live wait's output later (0.92.0)
    const intro = [...iosIntro(device), ...session.banner()];
    if (device.kind !== 'router') intro.push('Press RETURN to get started!', '');
    term = new Terminal(iosBackend(device, session), { intro, label: t('win.console', { name: placed.label }), afterRun: () => host.afterCommand(), iosMessages: true });
    terminals.set(placed.device.id, term);
  }
  return term;
}

export function forgetDevice(id: string): void {
  for (const key of [id, `${id}:linux`, `${id}:windows`]) {
    terminals.get(key)?.dispose();
    terminals.delete(key);
    footers.delete(key);
    runs.delete(key);
  }
}

export function forgetAll(): void {
  for (const t of terminals.values()) t.dispose();
  terminals.clear();
  footers.clear();
  runs.clear();
}

export function openDeviceWindow(placed: Placed, host: WindowHost): void {
  const d = placed.device;
  if (d instanceof Host) {
    openHostWindow(placed, d, host);
    return;
  }
  if (isExtensionDevice(d)) {
    const ui = deviceUi(d.kind);
    if (!ui) return;
    host.windows.show(d.id, ui.windowTitle(placed.label), allowed(host, d.kind, ui.tabs(d, { afterCommand: () => host.afterCommand(), connected: (port) => host.peerLabel?.(d.id, port) })));
    return;
  }
  if (d instanceof Cloud) {
    let handle: { setTitle(t: string): void } | undefined;
    const equipo: Tab = { id: 'host', label: t('win.host'), render: () => cloudSettings(placed, d, { afterCommand: () => host.afterCommand(), retitle: (name) => handle?.setTitle(deviceTitle(name, d)) }) };
    handle = host.windows.show(d.id, deviceTitle(placed.label, d), allowed(host, d.kind, [equipo, ...cloudTabs(d, { afterCommand: () => host.afterCommand(), connected: (port) => host.peerLabel?.(d.id, port) })]));
    return;
  }
  if (!iosOf(d)) return;
  const term = cliTerminal(placed, host);
  let handle: { setTitle(t: string): void } | undefined;
  const device = iosDeviceSettings(placed, d, { afterCommand: () => host.afterCommand(), retitle: (title) => handle?.setTitle(title) });
  const ifaces = iosInterfaces(d, { afterCommand: () => host.afterCommand(), peer: (port) => host.peerLabel?.(d.id, port) });
  handle = host.windows.show(d.id, deviceTitle(placed.label, d), allowed(host, d.kind, [
    { id: 'host', label: t('win.host'), render: () => device.root, onShow: () => device.refresh() },
    { id: 'ifaces', label: t('win.ifaces'), render: () => ifaces.root, onShow: () => ifaces.refresh() },
    ...(on(host, d.kind, 'cli') ? [{ id: 'cli', label: 'CLI', render: () => term.root, onShow: () => term.focus() }] : []),
    ...(on(host, d.kind, 'web') ? [{ id: 'web', label: t('win.webAdmin'), render: () => iosWebSettings(d, () => host.afterCommand()) }] : []),
  ]));
}

/** Every open terminal follows the timestamp-prompt setting (and their footer boxes show it). */
function syncPrompts(): void {
  for (const [key, term] of terminals) if (key.includes(':')) term.syncPrompt();
  for (const f of footers.values()) f.refresh();
}
onTimestampPrompt(syncPrompts);

function shellTerminal(placed: Placed, h: Host, os: HostOs, app: WindowHost): Terminal {
  const key = `${h.id}:${os}`;
  let term = terminals.get(key);
  if (!term) {
    const shell = createShell(h, os);
    shell.liveWaits = true; // this terminal prints a live wait's output later (0.92.0)
    const intro = os === 'windows'
      ? [t('win.windowsIntro'), t('win.windowsHelp'), '']
      : [t('win.linuxIntro'), t('win.linuxHelp'), ''];
    const backend: ConsoleBackend = {
      prompt: () => shell.prompt(), run: (l) => shell.run(l), secret: () => shell.secret(),
      complete: (l) => shell.complete?.(l) ?? null, interrupt: () => shell.interrupt?.() ?? [], eof: () => shell.eof?.() ?? [],
      editRequest: () => shell.editRequest?.() ?? null, saveEdit: (p, c) => (shell.saveEdit ? shell.saveEdit(p, c) : t('common.unavailable')),
      closeEdit: () => shell.closeEdit?.() ?? [],
      screenFrame: (w, h) => shell.screenFrame?.(w, h) ?? null, screenKey: (k) => shell.screenKey?.(k) ?? [],
      applyPrompt: () => shell.applyTimestampPrompt?.(), later: () => shell.later?.() ?? null,
      setPaused: (on) => shell.setPaused?.(on), takeExit: () => shell.takeExit?.() ?? false,
    };
    const footer = promptToggle(app.promptLock?.());
    footers.set(key, footer);
    term = new Terminal(backend, {
      intro, label: t(os === 'windows' ? 'win.cmdOf' : 'win.termOf', { name: placed.label }), afterRun: () => app.afterCommand(), footer: footer.root,
      onExit: () => app.windows.close(h.id),
    });
    terminals.set(key, term);
    const mine = term;
    runs.set(key, {
      state: () => (shell.running?.() ? (shell.paused?.() ? 'paused' : 'running') : null),
      ...(shell.setPaused ? { setPaused: (on: boolean) => mine.setPaused(on), canPause: () => shell.canPause?.() ?? false } : {}),
      stop: () => mine.interrupt(),
    });
  }
  return term;
}

/** 0.114.0: a command left running in a device's terminal (its window closed or not): marked on the canvas, in its menu. */
const runs = new Map<string, DeviceRun>();
registerDeviceRuns((device) => [`${device.id}:linux`, `${device.id}:windows`].flatMap((k) => runs.get(k) ?? []));

function openHostWindow(placed: Placed, h: Host, app: WindowHost, again?: { initial: string; like?: HTMLElement }): void {
  const disposers: (() => void)[] = [];
  const terminal = (os: HostOs): Tab => ({
    id: os, label: os === 'windows' ? t('win.cmd') : t('win.linuxTerm'),
    render: () => shellTerminal(placed, h, os, app).root,
    onShow: () => { syncPrompts(); shellTerminal(placed, h, os, app).focus(); },
  });
  const view = (make: () => { root: HTMLElement; dispose: () => void }) => (): HTMLElement => { const v = make(); disposers.push(v.dispose); return v.root; };
  const peer = (port: string): string | undefined => app.peerLabel?.(h.id, port);
  const ipTab: Tab = { id: 'ip', label: t('win.ip'), render: view(() => hostIpConfig(h, app)) };
  const order: HostOs[] = h.os === 'linux' ? ['linux', 'windows'] : ['windows', 'linux'];
  let handle: WindowHandle | undefined;
  const settingsTab: Tab = { id: 'host', label: t('win.host'), render: view(() => hostSettings(placed, h, { afterCommand: () => app.afterCommand(), retitle: (name) => handle?.setTitle(deviceTitle(name, h)) })) };
  // «Equipo», «Interfaces» and «Configuración» always; the rest as the lab allows and the device's own tab says.
  const has = (id: FeatureId): boolean => appAvailable(h, id);
  const ifTab: Tab = { id: 'ifaces', label: t('win.ifaces'), render: view(() => (h instanceof LinuxRouter ? routerInterfaces(h, app, peer) : hostInterfaces(h, app, peer))) };
  // A Server: the panels the lab leaves on, and what apt added (samba). A GNU/Linux PC: what its packages bring.
  const found = h instanceof Server ? [...PANEL_IDS.filter(has), ...hostPanels(h)] : hostPanels(h);
  // 0.134.0: a PC's kernel parameters, firewall, configuration files and logs show when their box is ticked.
  const panels = h instanceof Pc ? found.filter((p) => !PC_PANELS.some((id) => id === p) || deviceApps(h).some((id) => id === p)) : found;
  const svcTab = (render: () => HTMLElement): Tab[] => (panels.length ? [{ id: 'svc', label: t('win.services'), render }] : []);
  const svc: Tab[] = h instanceof Server ? svcTab(() => servicesTab(h, app, panels)) : svcTab(() => pcServicesTab(h, app, panels));
  const edit = (path: string): void => editInTerminal(placed, h, app, () => handle, path);
  const pcTab = (id: string, label: string, render: () => HTMLElement): Tab[] => (h instanceof Pc && has(id === 'web' ? 'browser' : id as FeatureId) ? [{ id, label, render }] : []);
  const pc = h instanceof Pc ? h : null;
  const files = pc ? [...pcTab('explorer', t('exp.tab'), () => explorerApp(pc, app, edit)), ...pcTab('sftp', t('sftp.tab'), () => sftpApp(pc, app, edit))] : [];
  const web = pc ? [...pcTab('web', t('win.browser'), () => browserApp(pc, app)), ...pcTab('mail', t('win.mail'), () => mailApp(pc, app))] : [];
  const ssh = pc ? pcTab('ssh', t('ssh.tab'), () => sshApp(pc, app)) : [];
  const config: Tab = { id: 'apps', label: t('dev.tab'), render: () => deviceConfig(h, () => app.afterCommand()) };
  const terminals = order.filter(has).map(terminal);
  const ip = has('ip') ? [ipTab] : [];
  // 0.134.0: a PC as its user meets it: the device, its network, its files, the web, the terminals, then the rest.
  const tabs: Tab[] = h instanceof LinuxRouter ? [settingsTab, ifTab, ...svc, ...terminals, config]
    : pc ? [settingsTab, ifTab, ...ip, ...files, ...web, ...terminals, ...ssh, ...svc, config]
      : [settingsTab, ifTab, ...svc, ...ip, ...terminals, config];
  openHosts.set(h.id, { placed, app });
  handle = app.windows.show(h.id, deviceTitle(placed.label, h), allowed(app, h.kind, tabs), () => { openHosts.delete(h.id); disposers.forEach((f) => f()); }, again ?? {});
  // hostnamectl set-hostname renames the device from its terminal: the title follows at once.
  disposers.push(h.onChange(() => handle?.setTitle(deviceTitle(placed.label, h))));
}

/**
 * 0.134.0: a file opened from the explorer or File transfer: the terminal of the PC's own system (else its other one)
 * comes to the front and runs its editor on it (editCommand: the editor program, nano or edit).
 */
function editInTerminal(placed: Placed, h: Host, app: WindowHost, win: () => WindowHandle | undefined, path: string): void {
  const tabOf = (os: HostOs): HTMLElement | null | undefined => (appAvailable(h, os) ? win()?.root.querySelector<HTMLElement>(`.win-tab[data-tab="${os}"]`) : null);
  const os = ([h.os, h.os === 'linux' ? 'windows' : 'linux'] as const).find((o) => tabOf(o));
  const tab = os && tabOf(os);
  if (!os || !tab) { globalThis.alert(t('exp.noTerminal')); return; }
  const line = editCommand(h, os, os === 'windows' ? shownPath('windows', path, 0) : path);
  if (line === null) { globalThis.alert(t('exp.badName')); return; }
  // Only at its own prompt: not inside a command (ssh to another host, a program reading its input) or an editor.
  const term = shellTerminal(placed, h, os, app);
  if (!term.atPrompt() || runs.get(`${h.id}:${os}`)?.state()) { tab.click(); globalThis.alert(t('exp.busy')); return; }
  tab.click();
  term.type(line);
}

/** Host windows open now, to redraw them when their boxes change. */
const openHosts = new Map<string, { placed: Placed; app: WindowHost }>();
const reopening = new Set<string>();

/**
 * The boxes of a device changed (its Configuración tab, apt, a lab): its open window is drawn again with the new tabs,
 * in the same place and on the same tab (a terminal keeps its session). After the current command, not during it.
 */
onAppsChange((d) => {
  if (!(d instanceof Host) || !openHosts.has(d.id) || reopening.has(d.id)) return;
  reopening.add(d.id);
  setTimeout(() => {
    reopening.delete(d.id);
    const open = openHosts.get(d.id);
    if (!open) return;
    const initial = open.app.windows.selectedTab(d.id) ?? 'apps';
    const like = open.app.windows.element(d.id);
    open.app.windows.close(d.id);
    openHostWindow(open.placed, d, open.app, { initial, like });
  }, 0);
});
