/**
 * PC app «Explorador de archivos» (0.133.0), as Ubuntu's Files or Windows' File Explorer: the PC's folders as its user,
 * an address bar and the network shares. On GNU/Linux smb://srv/share (or //srv/share) mounts the share as gvfs does,
 * under /run/user/UID/gvfs; on Windows \\srv\share maps it to a drive letter, the same connection `net use` lists.
 */
import { el } from './dom.ts';
import { button, iconButton, input, select } from './forms.ts';
import type { AfterChange } from './host-ip.ts';
import type { Pc } from '../devices/pc.ts';
import type { Host } from '../devices/host.ts';
import type { SftpEntry } from '../net/packets.ts';
import type { UserInfo } from '../bash/types.ts';
import type { Vfs } from '../bash/vfs.ts';
import { defaultLinuxUser, hostSystem, hostUsers } from '../shells/host-system.ts';
import { usersDir, windowsAccount } from '../shells/win-system.ts';
import { windowsConsoleUser } from '../shells/console-account.ts';
import { drive, type Steps } from '../net/live-wait.ts';
import { t } from '../i18n/t.ts';
import { pane } from './sftp-app.ts';
import { ANONYMOUS, type SmbLogin } from '../clients/smb-client.ts';
import { driveDir, gvfsMount, gvfsMounts, parseAddress, shownPath, smbDirMount, smbShareSteps, type MountFailure } from '../clients/smb-mount.ts';
import { freeDrives, mapDriveSteps, mappedDrives, onDrivesChange, unmapDrive } from '../shells/win-smb.ts';

type Os = 'linux' | 'windows';
/** A share the address bar asked for that is not mounted yet: the form asks how to connect. */
interface Want { readonly server: string; readonly share: string; readonly rest: string }
interface State { dir: string; sel: string | null; msg: string; want: Want | null; busy: boolean }
const states = new WeakMap<Pc, State>();

interface Ctx {
  readonly pc: Pc;
  readonly os: Os;
  readonly fs: Vfs;
  readonly user: UserInfo;
  readonly home: string;
  readonly s: State;
  redraw(): void;
  go(dir: string): void;
}

const join = (dir: string, name: string): string => (dir === '/' ? `/${name}` : `${dir}/${name}`);
const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();
const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** The drives net use maps are folders of the disk (Z: is /mnt/z, as C: is /mnt/c), mounted again whenever they change. */
function syncDrives(host: Host): void {
  const fs = hostSystem(host).fs;
  const user = account(host, fs)?.user;
  if (!user) return;
  const maps = mappedDrives(host).filter((m) => m.local);
  const mnt = fs.tryLookup('/mnt')?.kind === 'dir' ? fs.readdir('/mnt') : [];
  for (const name of mnt) if (!maps.some((m) => driveDir(m.local) === `/mnt/${name}`)) fs.unmount(`/mnt/${name}`); // only remote trees go
  for (const m of maps) {
    try { fs.mountRemote(driveDir(m.local), smbDirMount({ host, ip: m.ip, login: m.login, share: m.share }, user)); } catch { /* a real folder there stays */ }
  }
}
onDrivesChange(syncDrives);

function failure(f: MountFailure, w: Want): string {
  switch (f) {
    case 'NAME_NOT_FOUND': return t('exp.errName', { server: w.server });
    case 'NT_STATUS_LOGON_FAILURE': case 'NT_STATUS_ACCOUNT_DISABLED': return t('exp.errLogin');
    case 'NT_STATUS_ACCESS_DENIED': return t('exp.errDenied');
    case 'NT_STATUS_BAD_NETWORK_NAME': return t('exp.errShare', { share: w.share });
    case 'NT_STATUS_CONNECTION_REFUSED': case 'NT_STATUS_IO_TIMEOUT': case 'NT_STATUS_HOST_UNREACHABLE': return t('exp.errServer');
    default: return t('exp.errOther', { status: f });
  }
}

/** Where a share is mounted already (its gvfs folder, its drive's), or null. */
function mountedAt(c: Ctx, w: Want): string | null {
  if (c.os === 'windows') {
    const m = mappedDrives(c.pc).find((x) => x.local && same(x.server, w.server) && same(x.share, w.share));
    return m ? driveDir(m.local) : null;
  }
  return gvfsMounts(c.fs, c.user.uid).find((m) => same(m.server, w.server) && same(m.share, w.share))?.path ?? null;
}

type Mounted = { readonly path: string; readonly done: string } | { readonly fail: string };

function* mountSteps(c: Ctx, w: Want, login: SmbLogin, letter: string): Steps<Mounted> {
  if (c.os === 'windows') {
    const s = yield* mapDriveSteps(c.pc, letter, w.server, w.share, login);
    if (s !== 'NT_STATUS_OK') return { fail: failure(s, w) };
    return { path: driveDir(letter), done: t('exp.mapped', { drive: letter, unc: `\\\\${w.server}\\${w.share}` }) };
  }
  const ref = yield* smbShareSteps(c.pc, w.server, w.share, login);
  if (typeof ref === 'string') return { fail: failure(ref, w) };
  const path = gvfsMount(c.fs, c.user, w.server, w.share, ref);
  return { path, done: t('exp.mounted', { path }) };
}

function addressBar(c: Ctx): HTMLElement {
  const addr = input({ value: shownPath(c.os, c.s.dir, c.user.uid), class: 'mono exp-address', 'aria-label': t('exp.address'), spellcheck: 'false' });
  const go = (): void => {
    const a = parseAddress(c.os, addr.value, c.home);
    if (a.kind === 'bad') { c.s.msg = t(c.os === 'windows' ? 'exp.hintWindows' : 'exp.hintLinux'); c.redraw(); return; }
    if (a.kind === 'path') { c.go(a.path); return; }
    const at = mountedAt(c, a);
    if (at) { c.go(a.rest ? join(at, a.rest) : at); return; }
    c.s.want = a;
    c.s.msg = '';
    c.redraw();
  };
  addr.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
  return el('div', { class: 'ft-bar' }, el('label', { class: 'ft-field exp-field' }, el('span', {}, t('exp.address')), addr), button(t('exp.go'), go));
}

/** Nautilus's «Conectar» / Explorer's «Conectar a unidad de red»: user (empty: the guest), password and, on Windows, the letter. */
function connectForm(c: Ctx, w: Want): HTMLElement {
  const user = input({ autocomplete: 'off', 'aria-label': t('exp.user') });
  const pass = input({ type: 'password', autocomplete: 'off', 'aria-label': t('sftp.password') });
  const letters = freeDrives(c.pc);
  const letter = select(letters.map((l) => [l, l]), letters[0]);
  letter.setAttribute('aria-label', t('exp.letter'));
  const connect = (): void => {
    if (c.s.busy) return;
    if (c.os === 'windows' && !letter.value) { c.s.msg = t('exp.noLetter'); c.redraw(); return; }
    const login = user.value.trim() ? { user: user.value.trim(), password: pass.value } : ANONYMOUS;
    pass.value = '';
    c.s.busy = true;
    void drive(c.pc.hooks, mountSteps(c, w, login, letter.value)).then((r) => {
      c.s.busy = false;
      if ('fail' in r) { c.s.msg = r.fail; c.redraw(); return; }
      c.s.want = null;
      c.go(w.rest ? join(r.path, w.rest) : r.path);
      c.s.msg = r.done;
      c.redraw();
    });
  };
  pass.addEventListener('keydown', (e) => { if (e.key === 'Enter') connect(); });
  const field = (text: string, ctrl: HTMLElement): HTMLElement => el('label', { class: 'ft-field' }, el('span', {}, text), ctrl);
  const unc = c.os === 'windows' ? `\\\\${w.server}\\${w.share}` : `smb://${w.server}/${w.share}`;
  return el('div', { class: 'ft-bar exp-connect', role: 'group', 'aria-label': t('exp.connectTo', { addr: unc }) },
    el('strong', {}, t('exp.connectTo', { addr: unc })), field(t('exp.user'), user), field(t('sftp.password'), pass),
    ...(c.os === 'windows' ? [field(t('exp.letter'), letter)] : []),
    button(t('exp.connect'), connect), button(t('exp.cancel'), () => { c.s.want = null; c.redraw(); }, 'btn btn-small'));
}

/** The side bar: the home and the disk, then the mounted shares (each with its way to unmount or disconnect). */
function places(c: Ctx): HTMLElement {
  const place = (label: string, dir: string): HTMLElement => {
    const b = button(label, () => c.go(dir), 'btn btn-small exp-place');
    if (c.s.dir === dir) b.setAttribute('aria-current', 'true');
    return b;
  };
  const leave = (path: string): void => { if (c.s.dir === path || c.s.dir.startsWith(`${path}/`)) c.s.dir = c.home; };
  const share = (label: string, dir: string, off: () => void): HTMLElement =>
    el('div', { class: 'exp-share' }, place(label, dir), button(t(c.os === 'windows' ? 'exp.disconnect' : 'exp.eject'), () => { off(); leave(dir); c.redraw(); }, 'btn btn-small'));
  const shares = c.os === 'windows'
    ? mappedDrives(c.pc).filter((m) => m.local).map((m) => share(`${m.share} (\\\\${m.server}) (${m.local})`, driveDir(m.local), () => unmapDrive(c.pc, m.local)))
    : gvfsMounts(c.fs, c.user.uid).map((m) => share(t('exp.shareOn', { share: m.share, server: m.server }), m.path, () => c.fs.unmount(m.path)));
  const disk = c.os === 'windows' ? place(t('exp.localDisk'), '/mnt/c') : place(t('exp.computer'), '/');
  return el('nav', { class: 'exp-places', 'aria-label': t('exp.places') }, place(t('exp.home'), c.home), disk,
    el('div', { class: 'exp-heading' }, t(c.os === 'windows' ? 'exp.network' : 'exp.other')), ...(shares.length ? shares : [el('p', { class: 'muted' }, t('exp.noShares'))]));
}

function entries(c: Ctx): SftpEntry[] {
  try {
    return c.fs.readdir(c.s.dir, c.user).flatMap((name) => {
      try {
        const st = c.fs.stat(join(c.s.dir, name), c.user, false);
        const kind = st.kind === 'file' || st.kind === 'dir' || st.kind === 'link' ? st.kind : 'other';
        return [{ name, kind, size: st.size, mode: st.mode, mtime: st.mtime, owner: String(st.uid), group: String(st.gid) }];
      } catch { return []; }
    });
  } catch (e) {
    c.s.msg = `${shownPath(c.os, c.s.dir, c.user.uid)}: ${message(e)}`;
    return [];
  }
}

/** New folder, Rename, Delete and Refresh on the folder shown, as the PC's user (on a share: the server decides). */
function actions(c: Ctx): HTMLElement {
  const run = (fn: () => void): void => {
    try { fn(); c.s.msg = ''; } catch (e) { c.s.msg = message(e); }
    c.redraw();
  };
  const need = (fn: (n: string) => void): void => { if (c.s.sel) fn(c.s.sel); else globalThis.alert(t('sftp.select')); };
  const path = (n: string): string => join(c.s.dir, n);
  return el('div', { class: 'row-actions ft-actions' },
    iconButton(t('sftp.mkdir'), 'folderNew', () => { const n = globalThis.prompt(t('sftp.askName')); if (n) run(() => c.fs.mkdir(path(n), c.user)); }),
    iconButton(t('sftp.rename'), 'rename', () => need((n) => { const to = globalThis.prompt(t('sftp.askName'), n); if (to) run(() => { c.fs.rename(path(n), path(to), c.user); c.s.sel = null; }); })),
    iconButton(t('sftp.delete'), 'remove', () => need((n) => {
      if (globalThis.confirm(t('exp.confirmDelete', { name: n }))) run(() => { c.fs.remove(path(n), c.user, false, c.fs.tryLookup(path(n), c.user, false)?.kind === 'dir'); c.s.sel = null; });
    }), true),
    iconButton(t('sftp.refresh'), 'refresh', () => run(() => undefined)));
}

/** Who the explorer works as: the terminal's user (C:\Users\NAME on Windows, ~ on GNU/Linux). */
function account(pc: Host, fs: Vfs): { readonly user: UserInfo; readonly home: string } | null {
  const users = hostUsers(pc);
  if (pc.os !== 'windows') {
    const u = users.find((x) => x.name === defaultLinuxUser(pc));
    return u ? { user: u, home: u.home } : null;
  }
  const name = windowsConsoleUser(pc);
  const u = windowsAccount(users, name, defaultLinuxUser(pc));
  return u ? { user: u, home: fs.tryLookup(usersDir(name))?.kind === 'dir' ? usersDir(name) : u.home } : null;
}

export function explorerApp(pc: Pc, app: AfterChange): HTMLElement {
  const root = el('div', { class: 'pane ft explorer' });
  const fs = hostSystem(pc).fs;
  const acct = account(pc, fs);
  if (!acct) return root;
  const { user, home } = acct;
  const os: Os = pc.os;
  const s = states.get(pc) ?? { dir: home, sel: null, msg: '', want: null, busy: false };
  states.set(pc, s);
  const c: Ctx = {
    pc, os, fs, user, home, s,
    redraw: () => draw(c, root, app),
    go(dir) {
      if (fs.tryLookup(dir, user)?.kind !== 'dir') { s.msg = t('exp.notFound', { path: shownPath(os, dir, user.uid) }); draw(c, root, app); return; }
      Object.assign(s, { dir, sel: null, msg: '' });
      draw(c, root, app);
    },
  };
  draw(c, root, app);
  return root;
}

function draw(c: Ctx, root: HTMLElement, app: AfterChange): void {
  app.afterCommand();
  const list = entries(c);
  const top = c.os === 'windows' ? /^\/mnt\/[a-z]$/.test(c.s.dir) : c.s.dir === '/';
  const card = pane({
    title: t('exp.folder'), path: shownPath(c.os, c.s.dir, c.user.uid), entries: list, selected: c.s.sel, active: true, activate: () => undefined,
    select: (n) => { c.s.sel = n; c.redraw(); },
    open: (n) => { if (n !== '..') c.go(join(c.s.dir, n)); else if (!top) c.go(c.s.dir.slice(0, c.s.dir.lastIndexOf('/')) || '/'); },
  });
  const msg = c.s.msg ? [el('p', { class: 'exp-msg', role: 'status' }, c.s.msg)] : [];
  root.replaceChildren(addressBar(c), ...(c.s.want ? [connectForm(c, c.s.want)] : []), ...msg, el('div', { class: 'exp-body' }, places(c), card), actions(c));
}
