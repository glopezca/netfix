/**
 * GNU Midnight Commander 4.8: two panels, the menu bar (F9: Left, File, Command, Options, Right; mc-menu.ts, what each
 * item does in mc-commands.ts) and the key bar (F1 help, F2 user menu, F3 viewer, F4 editor — nano, or the host's
 * editor program as with $EDITOR, which also opens a text file on Enter —, F5 copy, F6 rename/move, F7 mkdir, F8
 * delete, F9 menus, F10 quit), with mc's shortcuts (C-x c, M-c…; Esc + key = Alt + key, Esc + digit = F-key) and
 * texts (Spanish when Netfix is). Alt+, splits the panels top and bottom or side by side, as Options › Layout does. What
 * is typed goes to the command line under the panels, and Enter runs it in the shell from the active panel's folder.
 */
import type { Editor, Frame, KeyInput, Span } from './buffer.ts';
import { fit, expandTabs } from './buffer.ts';
import type { McFs } from './mc-fs.ts';
import { joinPath } from './mc-fs.ts';
import { Panel } from './mc-panel.ts';
import { dialogKey, drawDialog } from './mc-dialog.ts';
import type { Dialog } from './mc-dialog.ts';
import { drawMenu, menuBar, menuKey, type McAction, type MenuState } from './mc-menu.ts';
import { asideLines, ctrlXAction, keyAction, runAction } from './mc-commands.ts';
import { loadSetup, saveSetup, type McSetup } from './mc-setup.ts';
import { mcFormat, mcT } from './mc-i18n.ts';
import { NanoEditor } from './nano.ts';
import { t } from '../i18n/t.ts';

import { help, keyBar, outputFrame, viewerFrame, viewerKey, type Viewer } from './mc-viewer.ts';
import { NO_DRIVE, copyOrMove, makeDir, removePicked } from './mc-ops.ts';

export class McApp implements Editor {
  closed = false;
  /** The local system; a panel on an FTP, SFTP or Shell link has its own (fsOf). */
  readonly local: McFs;
  panels: [Panel, Panel];
  active: 0 | 1 = 0;
  dialog: Dialog | null = null;
  viewer: Viewer | null = null;
  menu: MenuState | null = null;
  setup: McSetup;
  /** The setup changed since mc started: Auto save setup writes it on quitting. */
  dirty = false;
  /** The command line's text, and the output of the line it ran (shown until a key is pressed). */
  line = '';
  output: readonly string[] | null = null;
  lastOutput: readonly string[] = [];
  readonly history: string[] = [];
  readonly fileHistory: string[] = [];
  readonly hotlist: string[] = [];
  private editor: NanoEditor | null = null;
  private escPending = false;
  private ctrlXPending = false;
  /** The screen's size at the last frame (Options › Layout shows the panels' widths). */
  rows = 24;
  columns = 80;

  /** `tree`: mc opened with no folder named — the left (top) panel is the tree, the other one that folder's files. */
  constructor(fs: McFs, left: string, right: string, tree = false) {
    this.local = fs;
    this.setup = loadSetup(fs);
    this.panels = [new Panel(left), new Panel(right)];
    this.applyPanelOptions();
    if (tree) this.setTree(0, true);
  }

  /** Left/Right › Tree: that panel shows the folders, the other one the files of the folder under its cursor. */
  setTree(side: 0 | 1, on: boolean): void {
    const p = this.panels[side];
    const o = this.panels[side === 0 ? 1 : 0];
    p.showTree(this.fsOf(p), on);
    o.filesOnly = on;
    o.go(this.fsOf(o), on ? p.dir : o.dir);
  }

  /** After the tree's cursor moved: the other panel shows that folder. */
  private follow(): void {
    const p = this.panel;
    if (!p.tree) return;
    p.dir = p.tree.selected;
    if (this.other.dir !== p.dir) this.other.go(this.fsOf(this.other), p.dir);
  }

  get panel(): Panel {
    return this.panels[this.active];
  }

  /** The active panel's file system: what the keys and dialogs act on. */
  get fs(): McFs {
    return this.fsOf(this.panel);
  }

  fsOf(p: Panel): McFs {
    return p.remote ?? this.local;
  }

  /** A panel opens a link: the machine's login folder; ".." at its top comes back here. */
  setRemote(p: Panel, fs: McFs): void {
    if (!p.remote) p.back = p.dir;
    p.remote = fs;
    if (p.tree) { p.tree = null; p.mode = 'list'; }
    p.go(fs, fs.home);
  }

  /** Leaves the link: the panel shows the local folder it came from. */
  leaveRemote(p: Panel): void {
    p.remote = null;
    p.go(this.local, p.back);
  }

  /** The active panel's folder (0.103.0: a host page, Codefix, follows it). */
  get folder(): string {
    return this.panel.dir;
  }

  /** Moves the active panel to `dir`; false when it cannot be listed (not there, or not this user's to read). */
  goToFolder(dir: string): boolean {
    if (typeof this.fs.list(dir) === 'string') return false;
    this.panel.go(this.fs, dir);
    this.follow(); // a tree panel: the files panel shows that folder, as when its cursor moves
    return true;
  }

  get other(): Panel {
    return this.panels[this.active === 0 ? 1 : 0];
  }

  /** Options › Panel options reach both panels; then both are read again. */
  applyPanelOptions(): void {
    for (const p of this.panels) { p.hidden = this.setup.showDotFiles; p.backups = this.setup.showBackups; p.mix = this.setup.mixAllFiles; }
    this.reload();
  }

  changeSetup(next: Partial<McSetup>): void {
    this.setup = { ...this.setup, ...next };
    this.dirty = true;
    this.applyPanelOptions();
  }

  // ------------------------------------------------------------ keys

  key(k: KeyInput): void {
    if (this.editor) { this.editorKey(k); return; }
    if (this.viewer) { if (viewerKey(this.viewer, k, this.rows)) this.viewer = null; return; }
    if (this.output) { this.output = null; return; }
    const open = this.dialog;
    if (open) {
      // a dialog's action may open another one (an error after a copy): close only the one answered
      if (dialogKey(open, k) && this.dialog === open) this.dialog = null;
      return;
    }
    if (this.menu) { this.menuKey(this.menu, k); return; }
    if (this.prefixKey(k)) return;
    const f = /^F(\d{1,2})$/.exec(k.key);
    if (f) { this.fkey(Number(f[1])); return; }
    const action = keyAction(k, this.line === '' && this.panel.mode !== 'tree'); // + and - open and close the tree's folders
    if (action) { this.act(action); return; }
    this.navKey(k);
  }

  /** Esc then a key (= Alt + it; a digit = an F-key) and C-x then a key. */
  private prefixKey(k: KeyInput): boolean {
    if (this.ctrlXPending) {
      this.ctrlXPending = false;
      const a = ctrlXAction(k);
      // C-x q / C-x i: the other panel shows the active panel's entry (the menus name their own panel)
      if (a) this.act(a, a === 'quickView' || a === 'info' ? (this.active === 0 ? 1 : 0) : this.active);
      return true;
    }
    if (this.escPending) {
      this.escPending = false;
      if (/^[0-9]$/.test(k.key)) { this.fkey(k.key === '0' ? 10 : Number(k.key)); return true; }
      if (k.key !== 'Escape') this.key({ ...k, alt: true });
      return true;
    }
    if (k.key === 'Escape') { this.escPending = true; return true; }
    if (k.ctrl && !k.alt && k.key.toLowerCase() === 'x') { this.ctrlXPending = true; return true; }
    return false;
  }

  private menuKey(st: MenuState, k: KeyInput): void {
    const r = menuKey(st, k, this.setup.horizontalSplit);
    this.menu = r.state;
    if (r.item) this.act(r.item.action, st.menu === 4 ? 1 : st.menu === 0 ? 0 : this.active);
  }

  /** What a menu item or shortcut does, on the active panel or (Left/Right menus) the one named. */
  act(action: McAction, side: 0 | 1 = this.active): void {
    runAction(this, action, side);
  }

  private navKey(k: KeyInput): void {
    const tree = this.panel.tree;
    if (tree && !k.ctrl && !k.alt) {
      if (k.key === 'Enter' && this.other.mode === 'list') { this.active = this.active === 0 ? 1 : 0; return; }
      const treeKey = k.key.length > 1 || (this.line === '' && (k.key === '+' || k.key === '-'));
      if (treeKey && tree.key(k, this.fs, this.setup.showDotFiles, Math.max(1, this.rows - 8))) { this.follow(); return; }
    }
    if (this.commandKey(k)) return;
    const p = this.panel;
    const page = Math.max(1, this.rows - 8);
    const c = k.key.toLowerCase();
    if (k.ctrl && c === 't') { p.toggleMark(this.setup.markMovesDown); return; }
    if (k.ctrl && (c === 'c' || c === 'g')) return;
    if (this.setup.lynxMotion && this.line === '' && (k.key === 'ArrowRight' || k.key === 'ArrowLeft')) { this.lynx(k.key === 'ArrowRight'); return; }
    switch (k.key) {
      case 'ArrowUp': p.move(-1); break;
      case 'ArrowDown': p.move(1); break;
      case 'PageUp': p.move(-page); break;
      case 'PageDown': p.move(page); break;
      case 'Home': p.cursor = 0; break;
      case 'End': p.cursor = p.entries.length - 1; break;
      case 'Tab': if (this.other.mode === 'list' || this.other.mode === 'tree') this.active = this.active === 0 ? 1 : 0; break;
      case 'Insert': p.toggleMark(this.setup.markMovesDown); break;
      case 'Enter':
        if (p.remote && p.dir === '/' && p.current()?.name === '..') this.leaveRemote(p);
        else if (!p.enter(this.fs)) this.open();
        break;
      default: break;
    }
  }

  /** Lynx-like motion: → enters the folder under the cursor, ← goes up (to ..). */
  private lynx(right: boolean): void {
    const p = this.panel;
    if (right) { if (p.current()?.dir) p.enter(this.fs); return; }
    p.cursor = 0;
    if (p.current()?.name === '..') p.enter(this.fs);
  }

  /**
   * Enter on a file, as mc: an executable runs in the shell (Confirmation › Execute asks first); any other file opens in
   * the host's editor program (as mc's external viewer or editor) unless Use internal view or edit is on, else in mc's
   * own viewer, or its editor when only Use internal edit is on.
   */
  private open(): void {
    const p = this.panel;
    const cur = p.current();
    if (!cur || cur.dir) return;
    const path = joinPath(p.dir, cur.name);
    const run = this.fs.run;
    if (cur.exec && run && !this.fs.windows) { this.execute(run, `./${cur.name.replace(/[^\w.+-]/g, (c) => `\\${c}`)}`); return; }
    const { useInternalView: view, useInternalEdit: edit } = this.setup;
    if (this.fs.edit && !view && !edit) this.external(this.fs.edit, path);
    else if (edit && !view) this.edit(path);
    else this.view(path);
  }

  private execute(run: NonNullable<McFs['run']>, line: string): void {
    const go = (): void => { this.line = line; this.runLine(run); };
    if (!this.setup.confirmExecute) { go(); return; }
    this.dialog = { kind: 'confirm', title: mcT('The Midnight Commander'), text: mcT('Do you really want to execute?'), yes: true, onYes: go };
  }

  /** F3: mc's viewer, or with Use internal view off the host's editor program (as $VIEWER). */
  private viewer3(path: string): void {
    if (this.fs.edit && !this.setup.useInternalView) this.external(this.fs.edit, path);
    else this.view(path);
  }

  /** The host's editor program takes the file; mc stays on its panels. */
  private external(edit: NonNullable<McFs['edit']>, path: string): void {
    const err = edit(path);
    if (err) this.fail(err);
    else this.remember(path);
  }

  /** Typing, Backspace and Enter on the command line (only where the shell can run it and the line shows). */
  private commandKey(k: KeyInput): boolean {
    const run = this.local.run;
    if (!run || !this.setup.commandPrompt || k.ctrl || k.alt) return false;
    if (k.key.length === 1) this.line += k.key;
    else if (k.key === 'Backspace' && this.line) this.line = this.line.slice(0, -1);
    else if (k.key === 'Enter' && this.line.trim() && this.panel.remote) this.fail(mcT('Cannot execute commands on non-local filesystems'));
    else if (k.key === 'Enter' && this.line.trim()) this.runLine(run);
    else return false;
    return true;
  }

  private runLine(run: NonNullable<McFs['run']>): void {
    const echo = `${this.fs.prompt(this.panel.dir)}${this.line}`;
    this.history.push(this.line);
    const r = run(this.line, this.panel.dir);
    this.line = '';
    this.panel.dir = r.dir;
    this.reload();
    this.lastOutput = [echo, ...r.lines];
    if (r.lines.length > 0) this.output = this.lastOutput;
  }

  fkey(n: number): void {
    const p = this.panel;
    const cur = p.current();
    switch (n) {
      case 1: this.viewer = { name: t('mc.help.title'), lines: help(), top: 0 }; break;
      case 2: this.act('userMenu'); break;
      case 3: if (cur && !cur.dir) this.viewer3(joinPath(p.dir, cur.name)); break;
      case 4: if (cur && !cur.dir) this.edit(joinPath(p.dir, cur.name)); break;
      case 5: copyOrMove(this, 'copy'); break;
      case 6: copyOrMove(this, 'move'); break;
      case 7: this.dialog = { kind: 'input', title: mcT('Create a new Directory'), label: mcT('Enter directory name:'), value: '', onOk: (v) => makeDir(this, v) }; break;
      case 8: removePicked(this); break;
      case 9: this.menu = { menu: this.active === 0 ? 0 : 4, item: 0, dropped: this.setup.dropMenus }; break; // Drop down menus: off, as mc
      case 10: this.quit(); break;
      default: break;
    }
  }

  private quit(): void {
    const done = (): void => {
      if (this.dirty && this.setup.autoSaveSetup) saveSetup(this.local, this.setup);
      this.closed = true;
    };
    if (!this.setup.confirmExit) { done(); return; }
    this.dialog = { kind: 'confirm', title: mcT('The Midnight Commander'), text: mcT('Do you really want to quit the Midnight Commander?'), yes: true, onYes: done };
  }

  // ------------------------------------------------------------ operations

  reload(): void {
    for (const p of this.panels) p.reload(this.fsOf(p), p.current()?.name);
  }

  fail(err: string | null, title = mcT('Error')): void {
    this.reload();
    if (err) this.dialog = { kind: 'message', title, lines: err.split('\n'), error: true };
  }

  shown(path: string): string {
    return this.fs.show ? this.fs.show(path) : path;
  }

  /** A folder as typed in a dialog, ending in its separator (/ or \\); `fs`: its panel's (a remote one: its URL first). */
  folderText(dir: string, fs: McFs = this.fs): string {
    const shown = fs.show ? fs.show(dir) : dir;
    return fs.windows ? (shown.endsWith('\\') ? shown : `${shown}\\`) : shown.replace(/\/?$/, '/');
  }

  /** The path typed in a dialog, as the file system takes it (GNU/Linux: ~ is the home, relative from the panel). */
  typed(text: string): string | null {
    const s = text.trim();
    if (this.fs.parse) return this.fs.parse(s, this.panel.dir);
    if (s === '~' || s.startsWith('~/')) return this.fs.home + s.slice(1);
    return s.startsWith('/') ? s : joinPath(this.panel.dir, s);
  }

  private remember(path: string): void {
    const i = this.fileHistory.indexOf(path);
    if (i >= 0) this.fileHistory.splice(i, 1);
    this.fileHistory.push(path);
  }

  private cannotOpen(path: string, error: string): void {
    this.fail(`${mcFormat(mcT('Cannot open %s for reading'), `"${this.shown(path)}"`)}\n${error}`);
  }

  view(path: string): void {
    const r = this.fs.read(path);
    if (typeof r !== 'string') { this.cannotOpen(path, r.error); return; }
    this.remember(path);
    this.viewer = { name: this.shown(path), lines: r.split('\n').map(expandTabs), top: 0 };
  }

  /** A text in the viewer (a command's output, a comparison). */
  show(name: string, lines: readonly string[]): void {
    this.viewer = { name, lines: lines.map(expandTabs), top: 0 };
  }

  /** F4: the host's editor program (as $EDITOR, unless Use internal edit is on) or nano; `create` opens a new file empty. */
  edit(path: string, create = false): void {
    if (this.fs.edit && !this.setup.useInternalEdit) { this.external(this.fs.edit, path); return; }
    const r = this.fs.read(path);
    if (typeof r !== 'string' && !create) { this.cannotOpen(path, r.error); return; }
    this.remember(path);
    // nano shows and takes paths as the system writes them (C:\... on Windows).
    const save = (p: string, c: string): string | null => {
      const to = this.fs.parse ? this.fs.parse(p, this.panel.dir) : p;
      return to === null ? NO_DRIVE : this.fs.write(to, c);
    };
    this.editor = new NanoEditor({ editor: 'nano', path: this.shown(path), content: typeof r === 'string' ? r : '', exists: typeof r === 'string', readOnly: false }, { save });
  }

  private editorKey(k: KeyInput): void {
    this.editor?.key(k);
    if (this.editor?.closed) {
      this.editor = null;
      this.reload();
    }
  }

  // ------------------------------------------------------------ screen

  frame(width: number, height: number): Frame {
    this.rows = height;
    this.columns = width;
    if (this.editor) return this.editor.frame(width, height);
    if (this.viewer) return viewerFrame(this.viewer, width, height);
    if (this.output) return outputFrame(this.output, width, height);
    const s = this.setup;
    const bar = s.menubarVisible || this.menu !== null;
    const rows: Span[][] = bar ? [menuBar(width, this.menu, s.horizontalSplit)] : [];
    rows.push(...this.panelRows(width, Math.max(6, height - Number(bar) - Number(s.commandPrompt) - Number(s.keybarVisible))));
    const prompt = this.fs.prompt(this.panel.dir);
    if (s.commandPrompt) rows.push([{ text: fit(prompt + this.line, width) }]);
    if (s.keybarVisible) rows.push(keyBar(width));
    if (this.menu) drawMenu(rows, this.menu, width, s.horizontalSplit);
    const cursor = this.dialog ? drawDialog(this.dialog, rows, width)
      : s.commandPrompt && !this.menu ? { row: rows.length - 1 - Number(s.keybarVisible), col: Math.min(width - 1, prompt.length + this.line.length) } : null;
    return { rows: rows.slice(0, height), cursor };
  }

  /** Both panels in `height` rows: side by side, or one over the other (the top one gets the odd row). */
  private panelRows(width: number, height: number): Span[][] {
    const draw = (i: 0 | 1, w: number, h: number): Span[][] => this.panels[i].render(w, h, this.active === i, this.fsOf(this.panels[i]), asideLines(this, i), this.setup.showMiniInfo);
    if (this.setup.horizontalSplit) {
      const topH = Math.ceil(height / 2);
      return [...draw(0, width, topH), ...draw(1, width, height - topH)];
    }
    const leftW = Math.floor(width / 2);
    const right = draw(1, width - leftW, height);
    return draw(0, leftW, height).map((row, i) => [...row, ...(right[i] ?? [])]);
  }
}
