/**
 * The Configuración tab of a PC, Server or Linux router: which applications, service panels and terminals the device
 * shows, among what its lab allows, whether Samba is installed, and the catalogue of apt packages (service packages
 * and tools, lab-packages.ts).
 * A change redraws the window with the new tabs (device-windows.ts).
 */
import { el } from './dom.ts';
import { t, tDynamic } from '../i18n/t.ts';
import type { MessageKey } from '../i18n/catalog.ts';
import { APPS_BY_KIND, PC_APPS, PC_PANELS, deviceApps, labAllows, labViewOf } from '../net/device-apps.ts';
import type { FeatureId } from '../net/lab-features.ts';
import type { Host } from '../devices/host.ts';
import { hostPanels, linuxSide, sambaOffered } from '../net/pkg-units.ts';
import { runsServices } from '../devices/kinds.ts';
import { hasPackage } from '../net/host-packages.ts';
import { setSambaInstalled } from '../shells/samba-install.ts';
import { setAptInstalled } from '../shells/apt-install.ts';
import { labHasPackage } from '../net/lab-packages.ts';
import { listedPackages, serviceOffered, setServiceBox } from '../shells/apt-offer.ts';
import type { ListedPackage } from '../shells/apt-offer.ts';
import { setWinShareOn, winShareOffered, winShareOn } from '../net/win-shares.ts';

const TERMINALS: readonly FeatureId[] = ['linux', 'windows'];

/** The PC applications and terminals are named as their tabs; the service panels as in Laboratorio actual. */
const TAB_NAMES: Readonly<Partial<Record<FeatureId, MessageKey>>> = {
  ip: 'win.ip', browser: 'win.browser', mail: 'win.mail', ssh: 'ssh.tab', sftp: 'sftp.tab', explorer: 'exp.tab', linux: 'win.linuxTerm', windows: 'win.cmd',
};

function appName(h: Host, id: FeatureId): string {
  const tab = TAB_NAMES[id];
  return tab && (h.kind === 'pc' || TERMINALS.includes(id) || id === 'ip') ? t(tab) : tDynamic(`set.feat.${id}`);
}

/** Samba (when the lab allows it and the device has a GNU/Linux terminal): installs or removes the package, as apt. */
function sambaBox(h: Host, changed: () => void): HTMLElement[] {
  if (!sambaOffered(h) || (!hasPackage(h, 'samba') && !labHasPackage(h, 'samba'))) return [];
  const input = el('input', { type: 'checkbox', name: 'dev-samba', checked: hasPackage(h, 'samba') });
  input.addEventListener('change', () => { setSambaInstalled(h, input.checked); changed(); });
  return [el('label', { class: 'set-choice' }, input, t('smb.tab'))];
}

/** 0.129.0: Servicio FTP on a Server or Linux router with its GNU/Linux terminal: apt install / remove vsftpd. */
function ftpBox(h: Host, changed: () => void): HTMLElement[] {
  if (!runsServices(h.kind) || !linuxSide(h) || (!hasPackage(h, 'vsftpd') && !labHasPackage(h, 'vsftpd'))) return [];
  const input = el('input', { type: 'checkbox', name: 'dev-ftp', checked: hasPackage(h, 'vsftpd') });
  input.addEventListener('change', () => { setAptInstalled(h, 'vsftpd', input.checked); changed(); });
  return [el('label', { class: 'set-choice' }, input, t('ftp.box'))];
}

/** File and printer sharing for Microsoft networks (a Windows device whose lab offers it): SMB/NetBIOS on or off. */
function winShareBox(h: Host, changed: () => void): HTMLElement[] {
  if (!winShareOffered(h)) return [];
  const input = el('input', { type: 'checkbox', name: 'dev-winshare', checked: winShareOn(h) });
  input.addEventListener('change', () => { setWinShareOn(h, input.checked); changed(); });
  return [el('label', { class: 'set-choice' }, input, t('dev.winshare'))];
}

/**
 * The catalogue packages of the device that its lab keeps, or that it has installed (so they can be removed): each box
 * is apt install / apt remove; a service package's box and its service box always agree (both read apt's state).
 */
function packageBoxes(h: Host, list: readonly ListedPackage[], changed: () => void): HTMLElement[] {
  return list.map(({ name, installed }) => {
    const input = el('input', { type: 'checkbox', name: `dev-pkg-${name}`, checked: installed, 'data-pkg': name });
    input.addEventListener('change', () => { setAptInstalled(h, name, input.checked); changed(); });
    return el('label', { class: 'set-choice' }, input, el('code', {}, name));
  });
}

/** The catalogue packages: collapsed at first, like «Ver la solución» (a long list the device's settings rarely need). */
function collapsed(title: string, boxes: readonly HTMLElement[]): HTMLElement[] {
  return boxes.length ? [el('details', { class: 'set-group dev-group dev-collapse' }, el('summary', {}, title), ...boxes)] : [];
}

function group(title: string, boxes: readonly HTMLElement[]): HTMLElement[] {
  return boxes.length ? [el('fieldset', { class: 'set-group dev-group' }, el('legend', {}, title), ...boxes)] : [];
}

/** 0.130.0: the order of the service boxes: similar services together, the files and the logs last. */
const BOX_ORDER: readonly string[] = ['sysctl', 'firewall', 'vpn', 'ssh', 'dhcp', 'dns', 'http', 'mail', 'ftp', 'samba', 'winshare', 'files', 'log'];

function serviceBoxes(h: Host, services: readonly FeatureId[], box: (id: FeatureId) => HTMLElement, changed: () => void): HTMLElement[] {
  const all: [string, HTMLElement[]][] = [
    ...services.map((id): [string, HTMLElement[]] => [id, [box(id)]]),
    ['ftp', ftpBox(h, changed)], ['samba', sambaBox(h, changed)], ['winshare', winShareBox(h, changed)],
  ];
  const rank = (id: string): number => { const i = BOX_ORDER.indexOf(id); return i < 0 ? BOX_ORDER.length : i; };
  return all.sort(([a], [b]) => rank(a) - rank(b)).flatMap(([, els]) => els);
}

export function deviceConfig(h: Host, changed: () => void): HTMLElement {
  const allowed = APPS_BY_KIND[h.kind].filter((id) => labAllows(labViewOf(h).features, h.kind, id));
  const box = (id: FeatureId): HTMLElement => {
    const on = deviceApps(h).includes(id);
    // The only system left cannot be taken away (device-apps.ts keeps it anyway).
    const last = on && TERMINALS.includes(id) && !TERMINALS.some((o) => o !== id && deviceApps(h).includes(o));
    const input = el('input', { type: 'checkbox', name: `dev-${id}`, checked: on, disabled: last });
    input.addEventListener('change', () => { setServiceBox(h, id, input.checked); changed(); });
    return el('label', { class: 'set-choice', ...(last ? { title: t('dev.lastSystem') } : {}) }, input, appName(h, id));
  };
  const apps = h.kind === 'pc' ? allowed.filter((id) => id === 'ip' || PC_APPS.includes(id)) : allowed.filter((id) => id === 'ip');
  // 0.134.0: a PC's service panels that its system and packages have (the firewall with nftables), each a box.
  const services = h.kind === 'pc' ? allowed.filter((id) => PC_PANELS.includes(id) && hostPanels(h).includes(id)) : allowed.filter((id) => id !== 'ip' && !TERMINALS.includes(id) && serviceOffered(h, id));
  const packages = listedPackages(h);
  return el('section', { class: 'dev-config', 'aria-label': t('dev.tab') },
    el('p', { class: 'muted' }, t('dev.intro')),
    ...group(t('dev.apps'), apps.map(box)),
    ...group(t('dev.services'), serviceBoxes(h, services, box, changed)),
    ...group(t('dev.terminals'), allowed.filter((id) => TERMINALS.includes(id)).map(box)),
    ...collapsed(t('dev.svcPackages'), packageBoxes(h, packages.filter((p) => p.service), changed)),
    ...collapsed(t('dev.packages'), packageBoxes(h, packages.filter((p) => !p.service), changed)));
}
