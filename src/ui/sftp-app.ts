/**
 * PC app «Transferencia de archivos» (FileZilla-like): quick connect bar (protocol, host…), message log, local and remote
 * panes. 0.134.0: Copiar / Mover send the selected file to the other card; a double click opens a file in the editor
 * (one on the server: downloaded first, as FileZilla's View/Edit).
 */
import { el } from './dom.ts';
import { button, iconButton, input, select } from './forms.ts';
import type { AfterChange } from './host-ip.ts';
import type { Pc } from '../devices/pc.ts';
import type { SftpEntry } from '../net/packets.ts';
import { hostSystem, hostUsers } from '../shells/host-system.ts';
import { FileTransfer } from '../clients/file-transfer.ts';
import type { FtpDataMode } from '../clients/ftp-client.ts';
import { drive, type Steps } from '../net/live-wait.ts';
import { t } from '../i18n/t.ts';
import { ftpClientSecurities } from '../services/ftp-security.ts';

const USER = 'alumno';
const engines = new WeakMap<Pc, FileTransfer>();
const KIB = 1024;

function engineFor(pc: Pc): FileTransfer | null {
  const found = engines.get(pc);
  if (found) return found;
  const acct = hostUsers(pc).find((u) => u.name === USER);
  if (!acct) return null;
  const e = new FileTransfer(pc, hostSystem(pc).fs, acct);
  engines.set(pc, e);
  return e;
}

const size = (e: SftpEntry): string => (e.kind === 'dir' ? '' : e.size < KIB ? `${e.size} B` : `${(e.size / KIB).toFixed(1)} KiB`);
const perms = (e: SftpEntry): string => `${e.kind === 'dir' ? 'd' : '-'}${'rwxrwxrwx'.split('').map((c, i) => ((e.mode >> (8 - i)) & 1 ? c : '-')).join('')}`;
const date = (ms: number): string => new Date(ms).toISOString().replace('T', ' ').slice(0, 16);

export interface PaneOpts {
  readonly title: string;
  readonly path: string;
  readonly entries: readonly SftpEntry[];
  readonly selected: string | null;
  /** 0.130.0: the card the footer's actions work on. */
  readonly active: boolean;
  activate(): void;
  select(name: string): void;
  open(name: string): void;
  /** 0.134.0: a double click on a file (not a folder): the editor. */
  edit?(name: string): void;
}

export function pane(o: PaneOpts): HTMLElement {
  const sorted = [...o.entries].sort((a, b) => Number(b.kind === 'dir') - Number(a.kind === 'dir') || a.name.localeCompare(b.name));
  const row = (e: SftpEntry): HTMLElement => {
    const tr = el('tr', { class: e.name === o.selected ? 'is-current' : '', tabindex: '0', 'aria-selected': String(e.name === o.selected) },
      el('td', {}, `${e.kind === 'dir' ? '📁 ' : '📄 '}${e.name}`), el('td', { class: 'num' }, size(e)), el('td', { class: 'mono' }, perms(e)), el('td', {}, date(e.mtime)));
    tr.addEventListener('click', () => o.select(e.name));
    tr.addEventListener('dblclick', () => { if (e.kind === 'dir') o.open(e.name); else o.edit?.(e.name); });
    tr.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { if (e.kind === 'dir') o.open(e.name); else o.select(e.name); } });
    return tr;
  };
  const up = el('tr', { tabindex: '0' }, el('td', { colspan: '4' }, `⬑ .. (${t('sftp.up')})`));
  up.addEventListener('click', () => o.open('..'));
  up.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') o.open('..'); });
  const card = el('section', { class: o.active ? 'ft-pane is-active' : 'ft-pane', 'aria-label': o.title, 'aria-current': String(o.active) },
    el('div', { class: 'ft-path' }, el('strong', {}, o.title), el('code', { class: 'mono' }, o.path)),
    el('div', { class: 'table-wrap' }, el('table', { class: 'grid-table ft-list' },
      el('thead', {}, el('tr', {}, el('th', {}, t('sftp.name')), el('th', {}, t('sftp.size')), el('th', {}, t('sftp.perms')), el('th', {}, t('sftp.modified')))),
      el('tbody', {}, ...(o.path !== '/' ? [up] : []), ...sorted.map(row)))));
  // A click on the card, its border or a row makes it the one the actions use (capture: before the row redraws).
  card.addEventListener('click', () => { if (!o.active) o.activate(); }, { capture: true });
  return card;
}

/** A file of that name at the destination is only replaced when the user says so (it may be a link to another file). */
const keep = (there: readonly SftpEntry[], n: string): boolean => !there.some((e) => e.name === n) || globalThis.confirm(t('sftp.overwrite', { name: n }));

const localPath = (ft: FileTransfer, n: string): string => (ft.localDir === '/' ? `/${n}` : `${ft.localDir}/${n}`);

/** Copiar or Mover from the selected card to the other: an upload or a download, then (Mover) the original goes. */
function* toOther(ft: FileTransfer, fromServer: boolean, n: string, move: boolean): Steps<void> {
  const ok = fromServer ? yield* ft.downloadSteps(n) : yield* ft.uploadSteps(n);
  if (!ok || !move) return;
  if (fromServer) yield* ft.remoteSteps('delete', n);
  else ft.local('delete', n);
}

function* editRemote(ft: FileTransfer, n: string, edit: (path: string) => void): Steps<void> {
  if (yield* ft.downloadSteps(n)) edit(localPath(ft, n));
}

/** 0.132.0: what was last typed in each app's bar (not the password), so a redraw does not put SFTP, 22 and admin back. */
interface BarValues { readonly proto: string; readonly host: string; readonly user: string; readonly port: string; readonly mode: string }
const typed = new WeakMap<FileTransfer, BarValues>();

function connectBar(ft: FileTransfer, redraw: () => void, run: (steps: Steps<unknown>) => void): HTMLElement {
  const last = typed.get(ft);
  const host = input({ placeholder: '10.0.0.2', value: last?.host ?? '', 'aria-label': t('ssh.host') });
  const user = input({ value: last?.user ?? 'admin', 'aria-label': t('ssh.user') });
  const pass = input({ type: 'password', autocomplete: 'off', 'aria-label': t('sftp.password') });
  const port = input({ value: last?.port ?? '22', inputmode: 'numeric', class: 'ft-port', 'aria-label': t('ssh.port') });
  // 0.127.0: SFTP or FTP, as FileZilla's site protocol; changing it moves an untouched port to its default.
  // 0.128.0: and each FTP security mechanism an extension registers (services/ftp-security.ts), on FTP's port.
  const proto = select([['sftp', 'SFTP'], ['ftp', 'FTP'], ...ftpClientSecurities().map((c): [string, string] => [c.id, c.label])], last?.proto ?? 'sftp');
  proto.setAttribute('aria-label', t('sftp.protocol'));
  // 0.129.0: FTP's transfer mode, as FileZilla's site settings (Default: passive, active if the server refuses it).
  const mode = select([['', t('sftp.modeDefault')], ['active', t('sftp.modeActive')], ['passive', t('sftp.modePassive')]], last?.mode ?? '');
  mode.setAttribute('aria-label', t('sftp.mode'));
  mode.disabled = proto.value === 'sftp';
  proto.addEventListener('change', () => {
    if (port.value === '22' || port.value === '21') port.value = proto.value === 'sftp' ? '22' : '21';
    mode.disabled = proto.value === 'sftp';
  });
  const go = (): void => {
    const protocol = proto.value;
    const m = mode.value;
    typed.set(ft, { proto: protocol, host: host.value, user: user.value, port: port.value, mode: m });
    const transferMode: { transferMode?: FtpDataMode } = m === 'active' || m === 'passive' ? { transferMode: m } : {};
    run(ft.connectSteps({ host: host.value.trim(), port: Number(port.value) || (protocol === 'sftp' ? 22 : 21), user: user.value.trim(), password: pass.value, protocol, ...transferMode }, {
      hostKey: (h, fp) => globalThis.confirm(t('sftp.hostKey', { host: h, fp })),
      passphrase: (prompt) => globalThis.prompt(prompt) ?? null,
      confirm: (text) => globalThis.confirm(text),
    }));
    pass.value = '';
  };
  pass.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
  const labelled = (text: string, ctrl: HTMLElement): HTMLElement => el('label', { class: 'ft-field' }, el('span', {}, text), ctrl);
  return el('div', { class: 'ft-bar' }, labelled(t('sftp.protocol'), proto), labelled(t('ssh.host'), host), labelled(t('ssh.user'), user), labelled(t('sftp.password'), pass), labelled(t('ssh.port'), port), labelled(t('sftp.mode'), mode),
    button(t('sftp.connect'), go), ...(ft.session ? [button(t('sftp.disconnect'), () => { ft.disconnect(); redraw(); }, 'btn btn-small')] : []));
}

export function sftpApp(pc: Pc, app: AfterChange, edit: (path: string) => void): HTMLElement {
  const ft = engineFor(pc);
  const root = el('div', { class: 'pane ft' });
  if (!ft) return root;
  let localSel: string | null = null;
  let remoteSel: string | null = null;
  let side: 'local' | 'remote' = 'local';
  let shown: unknown = null; // the session the selection was last set for
  // The remote listing is kept and asked again after each remote action: a server outside the page answers later (0.94.0).
  let remoteEntries: readonly SftpEntry[] = [];
  let asked = 0; // only the last listing asked is drawn, and only for the session it was asked of (review)
  let busy = false; // one remote action at a time: a second click waits for the first to finish
  const refresh = (): void => {
    const session = ft.session;
    if (!session) { remoteEntries = []; redraw(); return; }
    const n = ++asked;
    void drive(pc.hooks, ft.remoteListSteps()).then((entries) => {
      if (n !== asked || ft.session !== session) return;
      remoteEntries = entries;
      redraw();
    });
  };
  const run = (steps: Steps<unknown>): void => {
    if (busy) return;
    busy = true;
    void drive(pc.hooks, steps).finally(() => { busy = false; refresh(); });
  };
  const redraw = (): void => {
    app.afterCommand();
    const need = (sel: string | null, fn: (n: string) => void): void => { if (sel) fn(sel); else globalThis.alert(t('sftp.select')); };
    const log = el('div', { class: 'ft-log', role: 'log', 'aria-label': t('sftp.log') }, ...ft.log.slice(-60).map((l) => el('div', { class: `ft-${l.kind}` }, l.text)));
    // Before connecting the local card is the selected one; a new session selects the remote card.
    if (ft.session !== shown) { shown = ft.session; side = ft.session ? 'remote' : 'local'; }
    const onRemote = side === 'remote' && ft.session !== null;
    const activate = (s: 'local' | 'remote') => (): void => { side = s; redraw(); };
    const local = pane({ title: t('sftp.local'), path: ft.localDir, entries: ft.localList(), selected: localSel, active: !onRemote, activate: activate('local'), select: (n) => { localSel = n; redraw(); }, open: (n) => { ft.localCd(n); localSel = null; redraw(); }, edit: (n) => edit(localPath(ft, n)) });
    const remote = ft.session
      ? pane({ title: `${t('sftp.remote')} · ${ft.target}`, path: ft.session.cwd, entries: remoteEntries, selected: remoteSel, active: onRemote, activate: activate('remote'), select: (n) => { remoteSel = n; redraw(); }, open: (n) => { remoteSel = null; run(ft.remoteCdSteps(n)); }, edit: (n) => { if (keep(ft.localList(), n)) run(editRemote(ft, n, edit)); } })
      : el('section', { class: 'ft-pane' }, el('p', { class: 'muted' }, t('sftp.notConnected')));
    const sel = (): string | null => (onRemote ? remoteSel : localSel);
    // The footer works on the selected card: the server's (as steps) or the PC's own files.
    const act = (op: 'mkdir' | 'delete' | 'rename', n: string, to?: string): void => {
      if (onRemote) { run(ft.remoteSteps(op, n, to)); return; }
      ft.local(op, n, to);
      if (op !== 'mkdir') localSel = null;
      redraw();
    };
    // Upload and download need the server: greyed out until a connection is made.
    const offline = (b: HTMLButtonElement): HTMLButtonElement => { b.disabled = ft.session === null; return b; };
    const actions = el('div', { class: 'row-actions ft-actions' },
      offline(iconButton(t('sftp.upload'), 'upload', () => need(localSel, (n) => run(ft.uploadSteps(n))))), offline(iconButton(t('sftp.download'), 'download', () => need(remoteSel, (n) => run(ft.downloadSteps(n))))),
      ...[false, true].map((move) => offline(iconButton(t(move ? 'sftp.move' : 'sftp.copy'), move ? 'move' : 'copy', () => need(sel(), (n) => {
        if (!keep(onRemote ? ft.localList() : remoteEntries, n)) return;
        if (!onRemote) localSel = null;
        run(toOther(ft, onRemote, n, move));
      })))),
      iconButton(t('sftp.mkdir'), 'folderNew', () => { const n = globalThis.prompt(t('sftp.askName')); if (n) act('mkdir', n); }),
      iconButton(t('sftp.rename'), 'rename', () => need(sel(), (n) => { const to = globalThis.prompt(t('sftp.askName'), n); if (to) act('rename', n, to); })),
      // 0.132.0: Borrar's glyph is a red X; its text keeps the usual colour.
      iconButton(t('sftp.delete'), 'remove', () => need(sel(), (n) => { if (globalThis.confirm(t(onRemote ? 'sftp.confirmDelete' : 'sftp.confirmDeleteLocal', { name: n }))) act('delete', n); }), true),
      iconButton(t('sftp.refresh'), 'refresh', refresh));
    root.replaceChildren(connectBar(ft, redraw, run), log, el('div', { class: 'ft-panes' }, local, remote), actions);
    log.scrollTop = log.scrollHeight;
  };
  refresh();
  return root;
}
