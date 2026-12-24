/**
 * PC app «Explorador de archivos» (0.133.0), as Ubuntu's Files or Windows' File Explorer: the PC's folders as its user,
 * an address bar and the network shares. On GNU/Linux smb://srv/share (or //srv/share) mounts the share as gvfs does,
 * under /run/user/UID/gvfs; on Windows \\srv\share maps it to a drive letter, the same connection `net use` lists.
 * 0.134.0: «Conectar a servidor» and «Nuevo archivo» as Codefix's file browser, Copiar / Mover and Pegar, and a double
 * click opens a file in the editor (the page's `edit`: the terminal's editor).
 */
import { el } from './dom.ts';
import { button, iconButton, input, select } from './forms.ts';
import type { AfterChange } from './host-ip.ts';
import type { Pc } from '../devices/pc.ts';
import type { SftpEntry } from '../net/packets.ts';
import type { UserInfo } from '../bash/types.ts';
import { FsError, type Vfs } from '../bash/vfs.ts';
import { hostSystem } from '../shells/host-system.ts';
import { t } from '../i18n/t.ts';
import { pane } from './sftp-app.ts';
import { ANONYMOUS, type SmbLogin } from '../clients/smb-client.ts';
import { parseAddress, shownPath, type MountFailure } from '../clients/smb-mount.ts';
import { closeShare, connectShare, openShares, shareMountedAt, terminalAccount } from '../clients/smb-shares.ts';
import { freeDrives } from '../shells/win-smb.ts';

type Os = 'linux' | 'windows';
/** A share to connect to: server, share and the folder in it. */
interface Want { readonly server: string; readonly share: string; readonly rest: string }
/** `connecting`: the address in the connect form when it is open; `clip`: what Copiar or Mover took. */
interface State { dir: string; sel: string | null; msg: string; connecting: string | null; busy: boolean; clip: { readonly path: string; readonly move: boolean } | null }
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
  edit(path: string): void;
}

const join = (dir: string, name: string): string => (dir === '/' ? `/${name}` : `${dir}/${name}`);
const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));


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

/** Opens the share: a message of where it went, or why not. */
async function mount(c: Ctx, w: Want, login: SmbLogin, letter: string): Promise<{ readonly path: string; readonly done: string } | { readonly fail: string }> {
  const r = await connectShare(c.pc, w.server, w.share, login, letter);
  if ('fail' in r) return { fail: failure(r.fail, w) };
  return { path: r.path, done: c.os === 'windows' ? t('exp.mapped', { drive: letter, unc: `\\\\${w.server}\\${w.share}` }) : t('exp.mounted', { path: r.path }) };
}

function addressBar(c: Ctx): HTMLElement {
  const addr = input({ value: shownPath(c.os, c.s.dir, c.user.uid), class: 'mono exp-address', 'aria-label': t('exp.address'), spellcheck: 'false' });
  const go = (): void => {
    const a = parseAddress(c.os, addr.value, c.home);
    if (a.kind === 'bad') { c.s.msg = t(c.os === 'windows' ? 'exp.hintWindows' : 'exp.hintLinux'); c.redraw(); return; }
    if (a.kind === 'path') { c.go(a.path); return; }
    const at = shareMountedAt(c.pc, a.server, a.share);
    if (at) { c.go(a.rest ? join(at, a.rest) : at); return; }
    c.s.connecting = addr.value;
    c.s.msg = '';
    c.redraw();
  };
  addr.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
  return el('div', { class: 'ft-bar' }, el('label', { class: 'ft-field exp-field' }, el('span', {}, t('exp.address')), addr), button(t('exp.go'), go));
}

/** The share the form's address names, or the hint of how to write one (a path is not a server). */
function wanted(c: Ctx, text: string): Want | string {
  const a = parseAddress(c.os, text, c.home);
  return a.kind === 'share' ? a : t(c.os === 'windows' ? 'exp.hintWindows' : 'exp.hintLinux');
}

/** Nautilus's «Conectar a servidor» / Explorer's «Conectar a unidad de red»: address, user (empty: the guest), password and, on Windows, the letter. */
function connectForm(c: Ctx, text: string): HTMLElement {
  const addr = input({ value: text, class: 'mono', 'aria-label': t('exp.address'), spellcheck: 'false', placeholder: c.os === 'windows' ? '\\\\srv\\share' : 'smb://srv/share' });
  const user = input({ autocomplete: 'off', 'aria-label': t('exp.user') });
  const pass = input({ type: 'password', autocomplete: 'off', 'aria-label': t('sftp.password') });
  const letters = freeDrives(c.pc);
  const letter = select(letters.map((l) => [l, l]), letters[0]);
  letter.setAttribute('aria-label', t('exp.letter'));
  const connect = (): void => {
    if (c.s.busy) return;
    const w = wanted(c, addr.value);
    if (typeof w === 'string') { c.s.msg = w; c.s.connecting = addr.value; c.redraw(); return; }
    const at = shareMountedAt(c.pc, w.server, w.share);
    if (at) { c.s.connecting = null; c.go(w.rest ? join(at, w.rest) : at); return; }
    if (c.os === 'windows' && !letter.value) { c.s.msg = t('exp.noLetter'); c.redraw(); return; }
    const login = user.value.trim() ? { user: user.value.trim(), password: pass.value } : ANONYMOUS;
    pass.value = '';
    c.s.busy = true;
    void mount(c, w, login, letter.value).then((r) => {
      c.s.busy = false;
      if ('fail' in r) { c.s.msg = r.fail; c.s.connecting = addr.value; c.redraw(); return; }
      c.s.connecting = null;
      c.go(w.rest ? join(r.path, w.rest) : r.path);
      c.s.msg = r.done;
      c.redraw();
    });
  };
  pass.addEventListener('keydown', (e) => { if (e.key === 'Enter') connect(); });
  const field = (text: string, ctrl: HTMLElement): HTMLElement => el('label', { class: 'ft-field' }, el('span', {}, text), ctrl);
  return el('div', { class: 'ft-bar exp-connect', role: 'group', 'aria-label': t('exp.connectServer') },
    el('strong', {}, t('exp.connectServer')), field(t('exp.address'), addr), field(t('exp.user'), user), field(t('sftp.password'), pass),
    ...(c.os === 'windows' ? [field(t('exp.letter'), letter)] : []),
    button(t('exp.connect'), connect), button(t('exp.cancel'), () => { c.s.connecting = null; c.redraw(); }, 'btn btn-small'));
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
  const shares = openShares(c.pc).map((m) => share(m.drive ? `${m.share} (\\\\${m.server}) (${m.drive})` : t('exp.shareOn', { share: m.share, server: m.server }), m.path, () => closeShare(c.pc, m.path)));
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

/** A copy as the PC's user (a link stays a link, as cp -r: following it could loop back into the folder). */
function copyTree(c: Ctx, from: string, to: string): void {
  const node = c.fs.tryLookup(from, c.user, false);
  if (node?.kind === 'link') { c.fs.symlink(node.target, to, c.user); return; }
  const st = c.fs.stat(from, c.user);
  if (st.kind === 'dev') return; // a device is not a file to copy
  // The original's permissions, as cp: a private file stays private in a shared folder.
  if (st.kind !== 'dir') { c.fs.writeFile(to, c.fs.readFile(from, c.user), c.user, false, st.mode & 0o777); return; }
  c.fs.mkdir(to, c.user, false, st.mode & 0o777);
  for (const n of c.fs.readdir(from, c.user)) copyTree(c, join(from, n), join(to, n));
}

/** Pegar: what Copiar or Mover took, into the folder shown (a move between a share and the disk: a copy, then the original goes). */
function paste(c: Ctx): void {
  const clip = c.s.clip;
  if (!clip) return;
  const name = clip.path.slice(clip.path.lastIndexOf('/') + 1);
  const to = join(c.s.dir, name);
  // Into itself through a link too (~/l → ~/a): compared as real paths, else the copy never ends.
  const real = c.fs.tryLookup(clip.path, c.user, false)?.kind === 'dir' ? c.fs.realpath(clip.path) : null;
  const here = c.fs.realpath(c.s.dir);
  if (real && (here === real || here.startsWith(`${real}/`))) throw new Error(t('exp.intoItself'));
  if (c.fs.tryLookup(to, c.user, false)) throw new Error(t('exp.exists', { name }));
  if (clip.move) {
    try { c.fs.rename(clip.path, to, c.user); } catch (e) {
      if (!(e instanceof FsError && e.code === 'EPERM')) throw e; // only between a share and the disk: copy, then remove
      copyTree(c, clip.path, to);
      c.fs.remove(clip.path, c.user, false, c.fs.tryLookup(clip.path, c.user, false)?.kind === 'dir');
    }
    c.s.clip = null;
  } else copyTree(c, clip.path, to);
  c.s.sel = name;
}

/** A name typed for a new file or folder: one in the folder shown, never a path. */
function checkName(name: string): void {
  if (name.includes('/') || name === '.' || name === '..') throw new Error(t('exp.badNew'));
}

/** A new empty file, as the PC's user; never over one that is there. */
function newFile(c: Ctx, name: string): void {
  checkName(name);
  const path = join(c.s.dir, name);
  if (c.fs.tryLookup(path, c.user, false)) throw new Error(t('exp.exists', { name }));
  c.fs.writeFile(path, '', c.user);
  c.s.sel = name;
}

/** The folder shown's actions as the PC's user (on a share: the server decides), as Codefix's file browser and Nautilus. */
function actions(c: Ctx): HTMLElement {
  const run = (fn: () => void): void => {
    try { fn(); c.s.msg = ''; } catch (e) { c.s.msg = message(e); }
    c.redraw();
  };
  const need = (fn: (n: string) => void): void => { if (c.s.sel) fn(c.s.sel); else globalThis.alert(t('sftp.select')); };
  const path = (n: string): string => join(c.s.dir, n);
  const take = (move: boolean) => (): void => need((n) => { c.s.clip = { path: path(n), move }; c.s.msg = t('exp.held', { name: n }); c.redraw(); });
  const pasteBtn = iconButton(t('exp.paste'), 'paste', () => run(() => paste(c)));
  pasteBtn.disabled = c.s.clip === null;
  return el('div', { class: 'row-actions ft-actions' },
    iconButton(t('exp.connectServer'), 'network', () => { c.s.connecting = ''; c.s.msg = ''; c.redraw(); }),
    iconButton(t('sftp.mkdir'), 'folderNew', () => { const n = globalThis.prompt(t('sftp.askName')); if (n) run(() => { checkName(n); c.fs.mkdir(path(n), c.user); }); }),
    iconButton(t('exp.newFile'), 'fileNew', () => { const n = globalThis.prompt(t('exp.askFile')); if (n) run(() => newFile(c, n)); }),
    iconButton(t('exp.copy'), 'copy', take(false)), iconButton(t('exp.move'), 'move', take(true)), pasteBtn,
    iconButton(t('sftp.rename'), 'rename', () => need((n) => { const to = globalThis.prompt(t('sftp.askName'), n); if (to) run(() => { c.fs.rename(path(n), path(to), c.user); c.s.sel = null; }); })),
    iconButton(t('sftp.delete'), 'remove', () => need((n) => {
      if (globalThis.confirm(t('exp.confirmDelete', { name: n }))) run(() => { c.fs.remove(path(n), c.user, false, c.fs.tryLookup(path(n), c.user, false)?.kind === 'dir'); c.s.sel = null; });
    }), true),
    iconButton(t('sftp.refresh'), 'refresh', () => run(() => undefined)));
}

export function explorerApp(pc: Pc, app: AfterChange, edit: (path: string) => void): HTMLElement {
  const root = el('div', { class: 'pane ft explorer' });
  const fs = hostSystem(pc).fs;
  const acct = terminalAccount(pc);
  if (!acct) return root;
  const { user, home } = acct;
  const os: Os = pc.os;
  const s = states.get(pc) ?? { dir: home, sel: null, msg: '', connecting: null, busy: false, clip: null };
  states.set(pc, s);
  const c: Ctx = {
    pc, os, fs, user, home, s,
    redraw: () => draw(c, root, app),
    edit,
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
    // A double click on a file: the editor; on a link to a folder, the folder.
    edit: (n) => { const p = join(c.s.dir, n); if (c.fs.tryLookup(p, c.user)?.kind === 'dir') c.go(p); else c.edit(p); },
    open: (n) => { if (n !== '..') c.go(join(c.s.dir, n)); else if (!top) c.go(c.s.dir.slice(0, c.s.dir.lastIndexOf('/')) || '/'); },
  });
  const msg = c.s.msg ? [el('p', { class: 'exp-msg', role: 'status' }, c.s.msg)] : [];
  root.replaceChildren(addressBar(c), ...(c.s.connecting !== null ? [connectForm(c, c.s.connecting)] : []), ...msg, el('div', { class: 'exp-body' }, places(c), card), actions(c));
}
